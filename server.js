'use strict';
// Alô, Noel! — backend do piloto. Node puro (sem dependências), SQLite em dados/noel.sqlite.
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('./src/config');
const { abrirBanco } = require('./src/db');
const { criarServico, ErroNegocio, AVISO_LINK, PLANOS } = require('./src/servico');

const { criarMercadoPago } = require('./src/mercadopago');

const db = abrirBanco(config.DATA_DIR);
const svc = criarServico(db, config);
const mp = criarMercadoPago(config);
const PUBLICO = path.join(__dirname, 'public');
const NEUTRO = { erro: 'chamada_indisponivel', mensagem: 'Esta chamada ainda não está disponível. Confira o link recebido ou fale com quem enviou.' };

// ---------- utilidades HTTP ----------
const CABECALHOS_BASE = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

function json(res, status, corpo, extra = {}) {
  const dados = JSON.stringify(corpo);
  res.writeHead(status, { ...CABECALHOS_BASE, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(dados);
}

function lerJson(req, limite = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      return reject(new ErroNegocio(415, 'json_obrigatorio', 'Envie Content-Type: application/json.'));
    }
    let tam = 0;
    const partes = [];
    req.on('data', (c) => {
      tam += c.length;
      if (tam > limite) { reject(new ErroNegocio(413, 'corpo_grande', 'Corpo grande demais.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); }
      catch { reject(new ErroNegocio(400, 'json_invalido', 'JSON inválido.')); }
    });
    req.on('error', reject);
  });
}

// Pelo túnel da Cloudflare tudo chega de 127.0.0.1; o IP real vem em CF-Connecting-IP.
// Só confia nesse cabeçalho quando a conexão é local (o servidor escuta só em 127.0.0.1).
function ipDe(req) {
  const r = req.socket.remoteAddress || '?';
  const local = r === '127.0.0.1' || r === '::1' || r === '::ffff:127.0.0.1';
  const cf = req.headers['cf-connecting-ip'];
  return local && cf ? 'cf:' + String(cf).slice(0, 64) : r;
}

const limites = new Map();
function limitar(chave, max, janelaMs) {
  const t = Date.now();
  let e = limites.get(chave);
  if (!e || e.reinicia < t) { e = { n: 0, reinicia: t + janelaMs }; limites.set(chave, e); }
  e.n++;
  if (e.n > max) throw new ErroNegocio(429, 'muitas_tentativas', 'Muitas tentativas. Espere alguns minutos.');
}

function iguais(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function servirArquivo(req, res, caminho, mime, extra = {}) {
  let st;
  try { st = await fsp.stat(caminho); } catch { return json(res, 404, { erro: 'video_indisponivel', mensagem: 'O vídeo não está disponível agora. Tente de novo.' }); }
  const total = st.size;
  const h = { ...CABECALHOS_BASE, 'Content-Type': mime, 'Accept-Ranges': 'bytes', ...extra };
  const faixa = req.headers.range;
  let ini = 0, fim = total - 1, status = 200;
  if (faixa) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(faixa.trim());
    if (m && (m[1] !== '' || m[2] !== '')) {
      if (m[1] === '') { ini = Math.max(0, total - Number(m[2])); }
      else { ini = Number(m[1]); if (m[2] !== '') fim = Math.min(Number(m[2]), total - 1); }
    } else { ini = total; }
    if (ini > fim || ini >= total) {
      res.writeHead(416, { ...h, 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    status = 206;
    h['Content-Range'] = `bytes ${ini}-${fim}/${total}`;
  }
  h['Content-Length'] = fim - ini + 1;
  res.writeHead(status, h);
  if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(caminho, { start: ini, end: fim });
  s.on('error', () => res.destroy());
  s.pipe(res);
}

function servirPagina(res, arquivo, csp) {
  const corpo = fs.readFileSync(path.join(PUBLICO, arquivo));
  res.writeHead(200, {
    ...CABECALHOS_BASE, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache',
    'Content-Security-Policy': csp, 'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(corpo);
}
const CSP_CHAMADA = "default-src 'self'; media-src 'self' blob: " + config.BASE_URL + "; connect-src 'self' " + config.BASE_URL + "; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'";
const CSP_PAINEL = "default-src 'self'; media-src 'self' blob:; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'";

// A landing do Codex carrega as fontes Baskervville e DM Sans do Google Fonts.
// Pixels (Meta/TikTok) só entram na CSP quando têm ID no .env.
const PIX_SCRIPT = (config.META_PIXEL_ID ? ' https://connect.facebook.net' : '') + (config.TIKTOK_PIXEL_ID ? ' https://analytics.tiktok.com' : '');
const PIX_CONECTA = (config.META_PIXEL_ID ? ' https://www.facebook.com https://connect.facebook.net' : '') + (config.TIKTOK_PIXEL_ID ? ' https://analytics.tiktok.com https://*.tiktok.com https://*.tiktokw.us' : '');
const CSP_SITE = "default-src 'self'; img-src 'self' data:" + PIX_CONECTA + "; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'" + PIX_SCRIPT + "; connect-src 'self'" + PIX_CONECTA + "; media-src 'self'; frame-ancestors 'none'";

// /pixel.js: liga o pixel da Meta e do TikTok se houver ID; senão é só um stub. Uso: alomPixel('Purchase', {value, currency}, 'ID-unico').
function scriptPixel() {
  const meta = config.META_PIXEL_ID, tt = config.TIKTOK_PIXEL_ID;
  let js = "'use strict';\n";
  if (meta) js += `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${meta}');fbq('track','PageView');\n`;
  if (tt) js += `!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.load=function(e){var n="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._u=n;var s=d.createElement("script");s.async=!0;s.src=n+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(s,a)};ttq.load('${tt}');ttq.page()}(window,document,'ttq');\n`;
  js += `window.alomPixel=function(evento,dados,id){try{${meta ? "window.fbq&&fbq('track',evento,dados||{},id?{eventID:id}:{});" : ''}${tt ? "var m={InitiateCheckout:'InitiateCheckout',Purchase:'CompletePayment',ViewContent:'ViewContent',AddPaymentInfo:'AddPaymentInfo',Lead:'SubmitForm'};window.ttq&&ttq.track(m[evento]||evento,Object.assign({content_type:'product'},dados||{}),id?{event_id:id}:{});" : ''}}catch(e){}};\n`;
  return js;
}

const ESTATICOS = {
  'painel.js': 'text/javascript', 'painel.css': 'text/css', 'chamada.js': 'text/javascript', 'estilo.css': 'text/css',
  'noel.webp': 'image/webp', 'pedido.js': 'text/javascript', 'pedido.css': 'text/css',
};
// Cópia local da landing do Codex (public/landing), servida na raiz.
const LANDING = { 'style.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8', 'noel.webp': 'image/webp', 'anim.css': 'text/css; charset=utf-8', 'anim.js': 'text/javascript; charset=utf-8' };
function servirEstatico(res, caminho, tipo) {
  res.writeHead(200, { ...CABECALHOS_BASE, 'Content-Type': tipo, 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(path.join(PUBLICO, caminho)));
}

// ---------- sessões do painel ----------
const sessoes = new Map(); // token -> expira (ms)
const COOKIE = 'noel_sessao';
const SEGURO = config.BASE_URL.startsWith('https://');

function lerCookie(req, nome) {
  for (const parte of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return v.join('=');
  }
  return null;
}
function sessaoValida(req) {
  const t = lerCookie(req, COOKIE);
  const exp = t && sessoes.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessoes.delete(t); return false; }
  return true;
}
function cookieSessao(token, maxAge) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${SEGURO ? '; Secure' : ''}`;
}

// ---------- CORS (só para o frontend do Codex, se ele estiver em outra origem) ----------
function aplicarCors(req, res, publicoTotal) {
  const origem = req.headers.origin;
  if (!origem) return {};
  if (publicoTotal) return { 'Access-Control-Allow-Origin': '*' };
  if (config.CORS_ORIGENS.includes(origem)) {
    return { 'Access-Control-Allow-Origin': origem, Vary: 'Origin' };
  }
  return {};
}

// ---------- rotas ----------
const rotas = [];
function rota(metodo, padrao, fn, opcoes = {}) {
  const re = new RegExp('^' + padrao.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
  rotas.push({ metodo, re, fn, ...opcoes });
}

// Público
rota('GET', '/', (req, res) => servirPagina(res, 'landing/index.html', CSP_SITE));
rota('GET', '/index.html', (req, res) => servirPagina(res, 'landing/index.html', CSP_SITE));
for (const [arquivo, tipo] of Object.entries(LANDING)) {
  rota('GET', '/' + arquivo.replace('.', '\\.'), (req, res) => servirEstatico(res, 'landing/' + arquivo, tipo));
}
rota('GET', '/pedido', (req, res) => servirPagina(res, 'pedido.html', CSP_SITE));
rota('GET', '/pixel\.js', (req, res) => {
  res.writeHead(200, { ...CABECALHOS_BASE, 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(scriptPixel());
});
rota('GET', '/saude', (req, res) => json(res, 200, { ok: true, ambiente: 'teste' }));

rota('GET', '/c/:codigo', (req, res) => servirPagina(res, 'chamada.html', CSP_CHAMADA));
// Teste do site: a mesma tela da chamada de verdade, com uma prévia estática e a marca TESTE.
rota('GET', '/teste', (req, res) => servirPagina(res, 'chamada.html', CSP_CHAMADA));

rota('GET', '/api/chamadas/:codigo', (req, res, p) => {
  const cors = aplicarCors(req, res, true);
  // Quem abre logado no painel (o Márcio conferindo) não conta como abertura da família.
  const c = svc.chamadaPublica(p.codigo, { contar: !sessaoValida(req) });
  if (!c) return json(res, 404, NEUTRO, { ...cors, 'X-Robots-Tag': 'noindex' });
  return json(res, 200, c, { ...cors, 'X-Robots-Tag': 'noindex' });
});

rota('GET', '/media/:codigo', (req, res, p, url) => {
  const v = svc.videoDaChamada(p.codigo, url.searchParams.get('exp'), url.searchParams.get('sig'));
  if (!v) return json(res, 403, { erro: 'endereco_do_video_expirado', mensagem: 'Peça de novo GET /api/chamadas/{codigo} para um endereço novo.' }, { 'Access-Control-Allow-Origin': '*' });
  return servirArquivo(req, res, v.caminho, v.mime, { 'Cache-Control': 'private, max-age=3600', 'Access-Control-Allow-Origin': '*', 'X-Robots-Tag': 'noindex' });
}, { head: true });

rota('GET', '/api/planos', (req, res) => json(res, 200, {
  planos: Object.entries(PLANOS).map(([id, p]) => ({ id, rotulo: p.rotulo, preco_centavos: p.preco, max_detalhes: id === 'familia' ? 3 : 0 })),
  aviso_link: AVISO_LINK,
  pagamento_teste: config.PAGAMENTO_TESTE,
  pagamento_online: mp.ativo,
}, aplicarCors(req, res, true)));

// ---------- Mercado Pago ----------
// Link de pagamento (Pix e cartão). O preço sai do pedido salvo no servidor.
rota('POST', '/api/pedidos/:referencia/checkout', async (req, res, p) => {
  if (!mp.ativo) return json(res, 404, { erro: 'nao_encontrado' });
  limitar('checkout:' + ipDe(req), 30, 60 * 60 * 1000);
  const pedido = svc.pedidoPorReferencia(p.referencia);
  if (!pedido) return json(res, 404, { erro: 'pedido_nao_encontrado', mensagem: 'Pedido não encontrado.' });
  if (pedido.pagamento_status === 'confirmado') return json(res, 200, { ja_pago: true });
  try {
    return json(res, 200, await mp.criarCheckout(pedido));
  } catch (e) {
    console.error('[mercadopago] checkout', pedido.referencia, e.message, JSON.stringify(e.dados || {}).slice(0, 400));
    return json(res, 502, { erro: 'pagamento_indisponivel', mensagem: 'O pagamento não abriu agora. Tente de novo em instantes.' });
  }
});

// Volta do Mercado Pago para /pedido?ref=...&payment_id=... A página pergunta aqui; o servidor
// confere o pagamento direto na API (funciona mesmo sem o aviso automático, como no teste local).
rota('GET', '/api/pedidos/:referencia/retorno', async (req, res, p, url) => {
  limitar('retorno:' + ipDe(req), 120, 60 * 60 * 1000);
  const pedido = svc.pedidoPorReferencia(p.referencia);
  const pid = url.searchParams.get('payment_id');
  if (!mp.ativo || !pedido || !pid) return json(res, 404, { erro: 'nao_encontrado' });
  let info;
  try { info = await mp.consultarPagamento(pid); } catch (e) {
    console.error('[mercadopago] retorno', pid, e.message);
    return json(res, 502, { erro: 'pagamento_indisponivel' });
  }
  // O pagamento informado tem que ser deste pedido; senão não revela nada.
  if (!info || info.referencia !== pedido.referencia) return json(res, 404, { erro: 'nao_encontrado' });
  try { svc.aplicarPagamentoMP(info); } catch (e) { if (!(e instanceof ErroNegocio)) throw e; }
  return json(res, 200, svc.resumoPublicoDoPedido(svc.pedidoPorReferencia(p.referencia)));
});

// Aviso automático do Mercado Pago (webhook). Responde rápido; erro de consulta = 500 para ele tentar de novo.
rota('POST', '/api/pagamentos/mercadopago', async (req, res, p, url) => {
  if (!mp.ativo) return json(res, 404, { erro: 'nao_encontrado' });
  const corpo = await lerJson(req).catch(() => ({}));
  const tipo = url.searchParams.get('type') || url.searchParams.get('topic') || corpo.type || corpo.topic;
  const id = url.searchParams.get('data.id') || url.searchParams.get('id') || (corpo.data && corpo.data.id);
  if (tipo !== 'payment' || !id) return json(res, 200, { ignorado: true });
  if (!mp.assinaturaValida(req.headers, String(id))) return json(res, 401, { erro: 'assinatura_invalida' });
  let info;
  try { info = await mp.consultarPagamento(id); } catch (e) {
    console.error('[mercadopago] aviso', id, e.message);
    return json(res, e.status === 404 ? 200 : 500, { erro: 'consulta_falhou' });
  }
  try { return json(res, 200, svc.aplicarPagamentoMP(info)); } catch (e) {
    if (e instanceof ErroNegocio) return json(res, 200, { ignorado: e.codigo });
    throw e;
  }
});

// Pagamento SIMULADO pela própria página de pedido. Só existe com PAGAMENTO_TESTE=1 (piloto local).
// Em produção fica desligado e quem confirma é o gateway, em /api/pagamentos/confirmacao.
rota('POST', '/api/pedidos/:referencia/pagamento-teste', (req, res, p) => {
  if (!config.PAGAMENTO_TESTE) return json(res, 404, { erro: 'nao_encontrado' });
  limitar('pagteste:' + ipDe(req), 30, 60 * 60 * 1000);
  const r = svc.registrarPagamento({ evento_id: `teste-site:${p.referencia}`, referencia: p.referencia, status: 'confirmado' });
  return json(res, 200, { pagamento_status: r.pagamento_status, teste: true });
});

// Formulário do responsável (Codex). Cria pedido com pagamento pendente. Não devolve o link.
rota('POST', '/api/pedidos', async (req, res) => {
  const cors = aplicarCors(req, res, false);
  limitar('pedido:' + ipDe(req), 30, 60 * 60 * 1000);
  const corpo = await lerJson(req);
  if (req.headers['idempotency-key'] && !corpo.chave_origem) corpo.chave_origem = String(req.headers['idempotency-key']);
  const { pedido, reutilizado } = svc.criarPedido(corpo, 'formulario');
  return json(res, reutilizado ? 200 : 201, { ...svc.resumoPublicoDoPedido(pedido), reutilizado }, cors);
});

// Confirmação de pagamento — MODO TESTE. Gateway real fica para o lançamento.
rota('POST', '/api/pagamentos/confirmacao', async (req, res) => {
  if (!iguais(req.headers['x-webhook-segredo'] || '', config.WEBHOOK_SEGREDO)) return json(res, 401, { erro: 'nao_autorizado' });
  const corpo = await lerJson(req);
  return json(res, 200, svc.registrarPagamento(corpo));
});

// Painel
rota('GET', '/painel', (req, res) => servirPagina(res, 'painel.html', CSP_PAINEL));
rota('GET', '/static/:arquivo', (req, res, p) => {
  const tipo = ESTATICOS[p.arquivo];
  if (!tipo) return json(res, 404, { erro: 'nao_encontrado' });
  res.writeHead(200, { ...CABECALHOS_BASE, 'Content-Type': tipo + '; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(path.join(PUBLICO, p.arquivo)));
});

rota('POST', '/api/admin/login', async (req, res) => {
  limitar('login:' + ipDe(req), 10, 15 * 60 * 1000);
  const { senha } = await lerJson(req);
  if (!iguais(senha || '', config.ADMIN_SENHA)) return json(res, 401, { erro: 'senha_incorreta', mensagem: 'Senha incorreta.' });
  const token = crypto.randomBytes(32).toString('base64url');
  sessoes.set(token, Date.now() + 12 * 3600 * 1000);
  return json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao(token, 12 * 3600) });
});
rota('POST', '/api/admin/logout', (req, res) => {
  const t = lerCookie(req, COOKIE);
  if (t) sessoes.delete(t);
  return json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao('', 0) });
}, { admin: true });
rota('GET', '/api/admin/sessao', (req, res) => json(res, 200, { ok: true }), { admin: true });

rota('GET', '/api/admin/pedidos', (req, res, p, url) => json(res, 200, { pedidos: svc.listarPedidos(url.searchParams.get('busca')) }), { admin: true });
rota('POST', '/api/admin/pedidos', async (req, res) => {
  const { pedido, reutilizado } = svc.criarPedido(await lerJson(req), 'painel');
  return json(res, reutilizado ? 200 : 201, { pedido: svc.visaoPainel(pedido, true), reutilizado });
}, { admin: true });
rota('GET', '/api/admin/pedidos/:id', (req, res, p) => json(res, 200, { pedido: svc.visaoPainel(svc.exigirPedido(p.id), true) }), { admin: true });

// Upload: corpo = bytes do vídeo (fetch/XHR com o File como body). Grava direto no disco.
rota('PUT', '/api/admin/pedidos/:id/video', async (req, res, p, url) => {
  svc.exigirPedido(p.id);
  const max = config.MAX_VIDEO_MB * 1024 * 1024;
  const declarado = Number(req.headers['content-length'] || 0);
  if (declarado > max) throw new ErroNegocio(413, 'video_grande', `Máximo ${config.MAX_VIDEO_MB} MB.`);
  const temp = path.join(config.DATA_DIR, 'videos', `.envio-${crypto.randomBytes(8).toString('hex')}`);
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(temp);
    req.on('data', (c) => {
      bytes += c.length;
      if (bytes > max) { req.destroy(); out.destroy(); reject(new ErroNegocio(413, 'video_grande', `Máximo ${config.MAX_VIDEO_MB} MB.`)); return; }
      hash.update(c);
      if (!out.write(c)) { req.pause(); out.once('drain', () => req.resume()); }
    });
    req.on('end', () => out.end());
    req.on('error', reject);
    out.on('finish', resolve);
    out.on('error', reject);
  }).catch((e) => { fs.rmSync(temp, { force: true }); throw e; });
  if (bytes < 12) { fs.rmSync(temp, { force: true }); throw new ErroNegocio(400, 'video_vazio', 'Arquivo vazio.'); }
  const nomeOriginal = req.headers['x-nome-arquivo'] ? decodeURIComponent(String(req.headers['x-nome-arquivo'])) : null;
  const pedido = svc.anexarVideo(p.id, temp, { sha256: hash.digest('hex'), bytes, nomeOriginal, confirmarTroca: url.searchParams.get('confirmar_troca') === '1' });
  return json(res, 200, { pedido: svc.visaoPainel(pedido, true) });
}, { admin: true });

rota('GET', '/api/admin/pedidos/:id/videos-compativeis', (req, res, p) => json(res, 200, { videos: svc.videosCompativeis(p.id) }), { admin: true });
rota('POST', '/api/admin/pedidos/:id/reutilizar-video', async (req, res, p) => {
  const b = await lerJson(req);
  return json(res, 200, { pedido: svc.visaoPainel(svc.reutilizarVideo(p.id, String(b.video_id || ''), b.confirmar_troca === true), true) });
}, { admin: true });
rota('POST', '/api/admin/pedidos/:id/aprovar-video', (req, res, p) => json(res, 200, { pedido: svc.visaoPainel(svc.aprovarVideo(p.id), true) }), { admin: true });
rota('POST', '/api/admin/pedidos/:id/reprovar-video', async (req, res, p) => {
  const b = await lerJson(req);
  return json(res, 200, { pedido: svc.visaoPainel(svc.reprovarVideo(p.id, b.motivo), true) });
}, { admin: true });
rota('POST', '/api/admin/pedidos/:id/pagamento-teste', async (req, res, p) => {
  const b = await lerJson(req);
  const r = svc.registrarPagamento({ evento_id: `painel:${p.id}:${b.status}`, pedido_id: p.id, status: b.status || 'confirmado' });
  return json(res, 200, { ...r, pedido: svc.visaoPainel(svc.exigirPedido(p.id), true) });
}, { admin: true });
rota('POST', '/api/admin/liberar-lote', async (req, res) => {
  const { ids } = await lerJson(req);
  return json(res, 200, { resultados: svc.liberarLote(ids) });
}, { admin: true });
rota('POST', '/api/admin/pedidos/:id/liberar', (req, res, p) => {
  const r = svc.liberar(p.id);
  return json(res, 200, { ja_liberado: r.ja_liberado, pedido: svc.visaoPainel(r.pedido, true) });
}, { admin: true });
rota('GET', '/api/admin/pedidos/:id/mensagem', (req, res, p) => json(res, 200, svc.mensagemWhatsApp(p.id)), { admin: true });
rota('POST', '/api/admin/pedidos/:id/marcar-enviado', (req, res, p) => json(res, 200, svc.marcarEnviado(p.id)), { admin: true });

rota('GET', '/api/admin/videos/:id/arquivo', (req, res, p) => {
  const v = svc.videoParaPrevia(p.id);
  if (!v) return json(res, 404, { erro: 'video_nao_encontrado' });
  return servirArquivo(req, res, v.caminho, v.mime, { 'Cache-Control': 'private, no-store' });
}, { admin: true, head: true });

// ---------- servidor ----------
async function tratar(req, res) {
  const url = new URL(req.url, 'http://local');
  const metodo = req.method === 'HEAD' ? 'GET' : req.method;

  if (req.method === 'OPTIONS') {
    const origem = req.headers.origin;
    const h = { ...CABECALHOS_BASE, 'Access-Control-Max-Age': '600' };
    if (url.pathname.startsWith('/api/chamadas/') || url.pathname === '/api/planos') { h['Access-Control-Allow-Origin'] = '*'; h['Access-Control-Allow-Methods'] = 'GET'; }
    else if (url.pathname === '/api/pedidos' && origem && config.CORS_ORIGENS.includes(origem)) {
      Object.assign(h, { 'Access-Control-Allow-Origin': origem, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, Idempotency-Key', Vary: 'Origin' });
    }
    res.writeHead(204, h);
    return res.end();
  }

  for (const r of rotas) {
    if (r.metodo !== metodo) continue;
    if (req.method === 'HEAD' && !r.head) continue;
    const m = r.re.exec(url.pathname);
    if (!m) continue;
    const params = Object.fromEntries(Object.entries(m.groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
    if (r.admin) {
      if (!sessaoValida(req)) return json(res, 401, { erro: 'login_necessario' });
      // Proteção contra CSRF: o painel sempre manda este cabeçalho nas ações.
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-painel'] !== '1') return json(res, 403, { erro: 'cabecalho_x_painel_ausente' });
    }
    return r.fn(req, res, params, url);
  }
  return json(res, 404, { erro: 'nao_encontrado' });
}

const servidor = http.createServer((req, res) => {
  tratar(req, res).catch((e) => {
    if (res.headersSent) return res.destroy();
    if (e instanceof ErroNegocio) return json(res, e.status, { erro: e.codigo, mensagem: e.message, ...(e.extra || {}) });
    console.error(e);
    return json(res, 500, { erro: 'erro_interno', mensagem: 'Erro inesperado.' });
  });
});

if (require.main === module) {
  servidor.listen(config.PORTA, config.HOST, () => {
    console.log(`Alô, Noel! backend (teste) em ${config.BASE_URL}`);
    console.log(`Painel: ${config.BASE_URL}/painel   (senha em .env -> ADMIN_SENHA)`);
  });
}
module.exports = { servidor, db };
