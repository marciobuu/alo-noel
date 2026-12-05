'use strict';
// Testes de aceite do backend. Sobem um servidor isolado (banco e .env temporários).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noel-teste-'));
const tokenFalso = `teste-${crypto.randomBytes(16).toString('hex')}`;
const segredoWebhookFalso = crypto.randomBytes(32).toString('hex');
process.env.DATA_DIR = path.join(tmp, 'dados');
process.env.NOEL_ENV = path.join(tmp, '.env');
process.env.PORTA = '8799';
process.env.BASE_URL = 'http://127.0.0.1:8799';
process.env.PAGAMENTO_TESTE = '1';
// Mercado Pago falso (porta 8798): guarda as preferências criadas e responde pagamentos cadastrados no teste.
process.env.MP_ACCESS_TOKEN = tokenFalso;
process.env.MP_API_URL = 'http://127.0.0.1:8798';
process.env.MP_WEBHOOK_SEGREDO = segredoWebhookFalso;
const http = require('node:http');
const mpFalso = { prefs: [], pagamentos: {} };
const servidorMP = http.createServer((rq, rs) => {
  let b = ''; rq.on('data', (c) => (b += c)); rq.on('end', () => {
    const fim = (st, o) => { rs.writeHead(st, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
    if (rq.headers.authorization !== `Bearer ${tokenFalso}`) return fim(401, {});
    if (rq.method === 'POST' && rq.url === '/checkout/preferences') { mpFalso.prefs.push(JSON.parse(b)); return fim(201, { id: 'pref-' + mpFalso.prefs.length, init_point: 'https://mp.exemplo/checkout/' + mpFalso.prefs.length }); }
    const m = rq.url.match(/^\/v1\/payments\/(\d+)$/);
    if (rq.method === 'GET' && m && mpFalso.pagamentos[m[1]]) return fim(200, mpFalso.pagamentos[m[1]]);
    return fim(404, {});
  });
});
const config = require('../src/config');
const { servidor, db } = require('../server');
const B = config.BASE_URL;

let cookie = '';
async function req(metodo, url, corpo, h = {}) {
  const headers = { ...h };
  if (cookie) headers.Cookie = cookie;
  let body;
  if (corpo instanceof Buffer) body = corpo;
  else if (corpo !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(corpo); }
  const r = await fetch(B + url, { method: metodo, headers, body });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, dados: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const adm = (m, u, c, h = {}) => req(m, u, c, { 'X-Painel': '1', ...h });
const mp4Falso = (marca) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4), Buffer.from(marca.repeat(500))]);

const pedidoBase = (extra) => ({ plano: 'nome', nome_exibicao: 'Miller', responsavel_nome: 'Fulano Teste', responsavel_whatsapp: '(31) 90000-0000', aceite_link_publico: true, ...extra });

test.before(() => new Promise((r) => servidor.listen(8799, '127.0.0.1', () => servidorMP.listen(8798, '127.0.0.1', r))));
test.after(() => { servidorMP.close(); servidor.close(); servidor.closeAllConnections?.(); db.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

let A, Bp; // dois Miller
test('painel exige login', async () => {
  assert.equal((await req('GET', '/api/admin/pedidos')).status, 401);
  assert.equal((await req('POST', '/api/admin/login', { senha: 'errada' })).status, 401);
  assert.equal((await req('POST', '/api/admin/login', { senha: config.ADMIN_SENHA })).status, 200);
  assert.equal((await req('POST', '/api/admin/pedidos', pedidoBase())).status, 403, 'sem X-Painel = bloqueado (CSRF)');
});

test('formulário cria pedido sem expor o link, e repetir a mesma chave reaproveita', async () => {
  const r1 = await req('POST', '/api/pedidos', pedidoBase({ chave_origem: 'form-abc-12345' }));
  assert.equal(r1.status, 201);
  assert.equal(r1.dados.preco_formatado, 'R$ 19,90');
  assert.equal(r1.dados.codigo, undefined);
  assert.match(r1.dados.aviso_link, /Qualquer pessoa com o link/);
  const r2 = await req('POST', '/api/pedidos', pedidoBase(), { 'Idempotency-Key': 'form-abc-12345' });
  assert.equal(r2.status, 200);
  assert.equal(r2.dados.reutilizado, true);
  assert.equal(r2.dados.referencia, r1.dados.referencia);
  const familiaSemDetalhe = await req('POST', '/api/pedidos', pedidoBase({ plano: 'familia' }));
  assert.equal(familiaSemDetalhe.status, 422);
  const semAceite = await req('POST', '/api/pedidos', pedidoBase({ aceite_link_publico: false }));
  assert.equal(semAceite.status, 422);
});

test('dois Miller com roteiros diferentes recebem links e vídeos diferentes', async () => {
  A = (await adm('POST', '/api/admin/pedidos', pedidoBase())).dados.pedido;
  Bp = (await adm('POST', '/api/admin/pedidos', pedidoBase({ plano: 'familia', detalhes: ['Tem um gato', 'Gosta de bolo'] }))).dados.pedido;
  assert.notEqual(A.codigo, Bp.codigo);
  assert.equal(A.codigo.length, 43);
  assert.equal(Bp.preco_formatado, 'R$ 49,90');

  // antes de liberar: mensagem neutra, igual a código inexistente
  const antes = await req('GET', '/api/chamadas/' + A.codigo);
  const inexistente = await req('GET', '/api/chamadas/' + 'x'.repeat(43));
  assert.equal(antes.status, 404);
  assert.deepEqual(antes.dados, inexistente.dados);

  for (const [p, marca] of [[A, 'A'], [Bp, 'B']]) {
    assert.equal((await adm('PUT', `/api/admin/pedidos/${p.id}/video`, mp4Falso(marca), { 'Content-Type': 'video/mp4' })).status, 200);
  }
  // não libera sem pagamento e sem conferência
  assert.equal((await adm('POST', `/api/admin/pedidos/${A.id}/liberar`)).status, 409);
  assert.equal((await adm('GET', `/api/admin/pedidos/${A.id}/mensagem`)).status, 409, 'mensagem só depois de liberar');
});

test('pagamento: pendente não libera; confirmação repetida não duplica', async () => {
  const seg = { 'X-Webhook-Segredo': config.WEBHOOK_SEGREDO };
  const ref = (await adm('GET', `/api/admin/pedidos/${A.id}`)).dados.pedido.referencia;
  assert.equal((await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e1', referencia: ref, status: 'confirmado' })).status, 401);
  assert.equal((await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e0', referencia: ref, status: 'pendente' }, seg)).dados.pagamento_status, 'pendente');
  assert.equal((await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e1', referencia: ref, status: 'confirmado', valor_centavos: 999 }, seg)).status, 422);
  const c1 = await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e1', referencia: ref, status: 'confirmado', valor_centavos: 1990 }, seg);
  const c2 = await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e1', referencia: ref, status: 'confirmado', valor_centavos: 1990 }, seg);
  assert.equal(c1.dados.duplicado, false);
  assert.equal(c2.dados.duplicado, true);
  const atrasado = await req('POST', '/api/pagamentos/confirmacao', { evento_id: 'e2', referencia: ref, status: 'pendente' }, seg);
  assert.equal(atrasado.dados.pagamento_status, 'confirmado', 'evento atrasado não desfaz o pagamento');
  const hist = (await adm('GET', `/api/admin/pedidos/${A.id}`)).dados.pedido.historico.filter((h) => h.acao === 'pagamento_confirmado');
  assert.equal(hist.length, 1);
  // vídeo ainda em revisão: não libera
  const r = await adm('POST', `/api/admin/pedidos/${A.id}/liberar`);
  assert.equal(r.status, 409);
  assert.deepEqual(r.dados.faltando, ['vídeo conferido e aprovado']);
});

test('liberar e abrir: cada link mostra só o próprio nome e vídeo', async () => {
  await adm('POST', `/api/admin/pedidos/${Bp.id}/pagamento-teste`, { status: 'confirmado' });
  for (const p of [A, Bp]) {
    assert.equal((await adm('POST', `/api/admin/pedidos/${p.id}/aprovar-video`)).status, 200);
    assert.equal((await adm('POST', `/api/admin/pedidos/${p.id}/liberar`)).status, 200);
    assert.equal((await adm('POST', `/api/admin/pedidos/${p.id}/liberar`)).dados.ja_liberado, true);
  }
  const ca = await req('GET', `/api/chamadas/${A.codigo}?nome=Outro&video=${Bp.codigo}`);
  const cb = await req('GET', `/api/chamadas/${Bp.codigo}`);
  assert.equal(ca.status, 200);
  assert.deepEqual(Object.keys(ca.dados).sort(), ['codigo', 'nome', 'video_expira_em', 'video_tipo', 'video_url']);
  assert.equal(ca.dados.nome, 'Miller');
  assert.equal(ca.dados.codigo, A.codigo, 'parâmetros na URL não mudam a chamada');
  const va = await fetch(ca.dados.video_url).then((r) => r.arrayBuffer());
  const vb = await fetch(cb.dados.video_url).then((r) => r.arrayBuffer());
  assert.ok(Buffer.from(va).includes('AAAA') && !Buffer.from(va).includes('BBBB'));
  assert.ok(Buffer.from(vb).includes('BBBB'));
  // nada do pedido vaza no JSON público
  assert.doesNotMatch(JSON.stringify(ca.dados), /Fulano|90000|whatsapp|gato/i);
  // página pública abre sem login
  const pag = await fetch(`${B}/c/${A.codigo}`);
  assert.equal(pag.status, 200);
  assert.match(pag.headers.get('x-robots-tag'), /noindex/);
});

test('vídeo: Range (iPhone), endereço adulterado ou expirado não toca', async () => {
  const { video_url } = (await req('GET', '/api/chamadas/' + A.codigo)).dados;
  const parcial = await fetch(video_url, { headers: { Range: 'bytes=0-9' } });
  assert.equal(parcial.status, 206);
  assert.equal((await parcial.arrayBuffer()).byteLength, 10);
  const u = new URL(video_url);
  assert.equal((await fetch(`${B}/media/${Bp.codigo}${u.search}`)).status, 403, 'assinatura de um não abre o vídeo do outro');
  u.searchParams.set('exp', String(Math.floor(Date.now() / 1000) - 10));
  assert.equal((await fetch(u)).status, 403);
  // o link da família continua: basta pedir a chamada de novo
  assert.equal((await req('GET', '/api/chamadas/' + A.codigo)).status, 200);
});

test('mensagem do WhatsApp e entrega sem duplicar', async () => {
  const m = await adm('GET', `/api/admin/pedidos/${A.id}/mensagem`);
  assert.equal(m.status, 200);
  assert.ok(m.dados.texto.includes(`${B}/c/${A.codigo}`));
  assert.match(m.dados.texto, /^A chamada do Papai Noel para Miller está pronta 🎅/);
  assert.equal((await adm('POST', `/api/admin/pedidos/${A.id}/marcar-enviado`)).dados.ja_estava_enviado, false);
  assert.equal((await adm('POST', `/api/admin/pedidos/${A.id}/marcar-enviado`)).dados.ja_estava_enviado, true);
});

test('plano nome reaproveita gravação aprovada, mas com link próprio; família não', async () => {
  const C = (await adm('POST', '/api/admin/pedidos', pedidoBase({ responsavel_nome: 'Outra Pessoa' }))).dados.pedido;
  const { videos } = (await adm('GET', `/api/admin/pedidos/${C.id}/videos-compativeis`)).dados;
  assert.equal(videos.length, 1, 'só a gravação do plano nome do Miller');
  const r = await adm('POST', `/api/admin/pedidos/${C.id}/reutilizar-video`, { video_id: videos[0].id });
  assert.equal(r.status, 200);
  assert.notEqual(r.dados.pedido.codigo, A.codigo);
  const vidB = (await adm('GET', `/api/admin/pedidos/${Bp.id}`)).dados.pedido.video.id;
  assert.equal((await adm('POST', `/api/admin/pedidos/${C.id}/reutilizar-video`, { video_id: vidB })).status, 422);
  const N = (await adm('POST', '/api/admin/pedidos', pedidoBase({ nome_exibicao: 'Natanael' }))).dados.pedido;
  assert.equal((await adm('GET', `/api/admin/pedidos/${N.id}/videos-compativeis`)).dados.videos.length, 0);
});

test('trocar vídeo de pedido liberado exige confirmação e mantém o mesmo link', async () => {
  assert.equal((await adm('PUT', `/api/admin/pedidos/${A.id}/video`, mp4Falso('Z'), { 'Content-Type': 'video/mp4' })).status, 409);
  const r = await adm('PUT', `/api/admin/pedidos/${A.id}/video?confirmar_troca=1`, mp4Falso('Z'), { 'Content-Type': 'video/mp4' });
  assert.equal(r.status, 200);
  assert.equal(r.dados.pedido.codigo, A.codigo);
  assert.equal(r.dados.pedido.liberado, false);
  assert.equal((await req('GET', '/api/chamadas/' + A.codigo)).status, 404, 'fora do ar até conferir de novo');
  assert.equal((await adm('PUT', `/api/admin/pedidos/${Bp.id}/video`, Buffer.from('isto nao e video'), { 'Content-Type': 'video/mp4' })).status, 415);
});

test('aberturas: família conta, painel logado não conta', async () => {
  const D = (await adm('POST', '/api/admin/pedidos', pedidoBase({ nome_exibicao: 'Davi' }))).dados.pedido;
  await adm('PUT', `/api/admin/pedidos/${D.id}/video`, mp4Falso('D'), { 'Content-Type': 'video/mp4' });
  await adm('POST', `/api/admin/pedidos/${D.id}/aprovar-video`);
  await adm('POST', `/api/admin/pedidos/${D.id}/pagamento-teste`, { status: 'confirmado' });
  await adm('POST', `/api/admin/pedidos/${D.id}/liberar`);
  await req('GET', '/api/chamadas/' + D.codigo); // com cookie do painel
  const semLogin = await fetch(`${B}/api/chamadas/${D.codigo}`);
  assert.equal(semLogin.status, 200);
  await fetch(`${B}/api/chamadas/${D.codigo}`);
  assert.equal((await adm('GET', `/api/admin/pedidos/${D.id}`)).dados.pedido.aberturas, 2);
});

test('liberar em lote libera só os prontos', async () => {
  const ok = (await adm('POST', '/api/admin/pedidos', pedidoBase({ nome_exibicao: 'Theo' }))).dados.pedido;
  const semPagar = (await adm('POST', '/api/admin/pedidos', pedidoBase({ nome_exibicao: 'Laura' }))).dados.pedido;
  for (const p of [ok, semPagar]) {
    await adm('PUT', `/api/admin/pedidos/${p.id}/video`, mp4Falso('T'), { 'Content-Type': 'video/mp4' });
    await adm('POST', `/api/admin/pedidos/${p.id}/aprovar-video`);
  }
  await adm('POST', `/api/admin/pedidos/${ok.id}/pagamento-teste`, { status: 'confirmado' });
  const r = (await adm('POST', '/api/admin/liberar-lote', { ids: [ok.id, semPagar.id] })).dados.resultados;
  assert.equal(r[0].ok, true);
  assert.equal(r[1].ok, false);
  assert.equal(r[1].erro, 'nao_pode_liberar');
  const lista = (await adm('GET', '/api/admin/pedidos')).dados.pedidos;
  assert.equal(lista.find((p) => p.id === ok.id).liberado, true);
  assert.equal(lista.find((p) => p.id === semPagar.id).liberado, false);
  assert.ok(lista.every((p) => !('responsavel_whatsapp' in p)), 'lista não traz o WhatsApp');
});

test('site: landing na raiz, planos levam ao pedido, pagamento de teste simulado', async () => {
  const home = await fetch(B + '/');
  const html = await home.text();
  assert.equal(home.status, 200);
  assert.match(html, /href="\/pedido\?plano=nome"/);
  assert.match(html, /href="\/pedido\?plano=familia"/);
  assert.doesNotMatch(html, /chamada-demo\.mp4/);
  assert.match(html, /id="foto-teste"/);
  const teste = await fetch(B + '/teste');
  assert.equal(teste.status, 200);
  assert.match(await teste.text(), /id="foto-teste"/);
  assert.equal((await fetch(B + '/chamada-demo.mp4')).status, 404);
  for (const a of ['/style.css', '/app.js', '/noel.webp', '/static/noel.webp', '/pedido', '/static/pedido.js', '/static/pedido.css']) {
    assert.equal((await fetch(B + a)).status, 200, a);
  }
  assert.equal((await (await fetch(B + '/api/planos')).json()).pagamento_teste, true);
  const r = await fetch(B + '/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pedidoBase({ plano: 'familia', nome_exibicao: 'Cecília', detalhes: ['Ama dinossauros'], chave_origem: 'web-teste-0001' })) });
  const ped = await r.json();
  assert.equal(r.status, 201);
  assert.equal(ped.pagamento_status, 'pendente');
  const s1 = await fetch(`${B}/api/pedidos/${ped.referencia}/pagamento-teste`, { method: 'POST' });
  const s2 = await fetch(`${B}/api/pedidos/${ped.referencia}/pagamento-teste`, { method: 'POST' });
  assert.equal((await s1.json()).pagamento_status, 'confirmado');
  assert.equal(s2.status, 200);
  const lista = (await adm('GET', '/api/admin/pedidos?busca=' + ped.referencia)).dados.pedidos;
  assert.equal(lista[0].pagamento_status, 'confirmado');
  const det = (await adm('GET', '/api/admin/pedidos/' + lista[0].id)).dados.pedido;
  assert.equal(det.historico.filter((h) => h.acao === 'pagamento_confirmado').length, 1, 'simular duas vezes não duplica');
  assert.equal(det.origem, 'formulario');
  assert.equal((await fetch(`${B}/api/pedidos/NOEL-XXXXXX/pagamento-teste`, { method: 'POST' })).status, 404);
});

test('mercado pago: checkout com preço do servidor, só confirma o que a API do MP confirma', async () => {
  const post = (u, c, h = {}) => fetch(B + u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(c ?? {}) });
  assert.equal((await (await fetch(B + '/api/planos')).json()).pagamento_online, true);
  const ped = await (await post('/api/pedidos', pedidoBase({ nome_exibicao: 'Henrique', chave_origem: 'web-mp-0001', preco_centavos: 1 }))).json();
  assert.equal(ped.preco_centavos, 1990, 'preço mandado pelo navegador é ignorado');

  const ck = await (await post(`/api/pedidos/${ped.referencia}/checkout`)).json();
  assert.match(ck.url, /^https:\/\/mp\.exemplo\//);
  const pref = mpFalso.prefs.at(-1);
  assert.equal(pref.items[0].unit_price, 19.9);
  assert.equal(pref.external_reference, ped.referencia);
  assert.equal((await post('/api/pedidos/NOEL-NAOEXI/checkout')).status, 404);

  // aviso falso (sem assinatura) é recusado
  const aviso = (id, h) => post(`/api/pagamentos/mercadopago?type=payment&data.id=${id}`, { type: 'payment', data: { id } }, h);
  assert.equal((await aviso('111')).status, 401);
  const assinar = (id, rid) => { const ts = '1700000000'; const v1 = crypto.createHmac('sha256', segredoWebhookFalso).update(`id:${id};request-id:${rid};ts:${ts};`).digest('hex'); return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid }; };

  // pagamento de outro valor não confirma
  mpFalso.pagamentos['111'] = { id: 111, status: 'approved', external_reference: ped.referencia, transaction_amount: 1.0, currency_id: 'BRL' };
  assert.equal((await (await aviso('111', assinar('111', 'r1'))).json()).ignorado, 'valor_divergente');

  // pendente (Pix gerado) e depois aprovado; o mesmo aviso repetido não duplica
  mpFalso.pagamentos['222'] = { id: 222, status: 'pending', external_reference: ped.referencia, transaction_amount: 19.9, currency_id: 'BRL' };
  assert.equal((await (await fetch(`${B}/api/pedidos/${ped.referencia}/retorno?payment_id=222`)).json()).pagamento_status, 'pendente');
  mpFalso.pagamentos['222'].status = 'approved';
  assert.equal((await (await aviso('222', assinar('222', 'r2'))).json()).pagamento_status, 'confirmado');
  assert.equal((await (await aviso('222', assinar('222', 'r3'))).json()).duplicado, true);
  assert.equal((await (await fetch(`${B}/api/pedidos/${ped.referencia}/retorno?payment_id=222`)).json()).pagamento_status, 'confirmado');

  // pagamento de OUTRO pedido não revela nem confirma este
  const outro = await (await post('/api/pedidos', pedidoBase({ nome_exibicao: 'Bruna', chave_origem: 'web-mp-0002' }))).json();
  assert.equal((await fetch(`${B}/api/pedidos/${outro.referencia}/retorno?payment_id=222`)).status, 404);
  assert.equal((await fetch(`${B}/api/pedidos/${outro.referencia}/retorno`)).status, 404);
  assert.equal((await post(`/api/pedidos/${ped.referencia}/checkout`).then((r) => r.json())).ja_pago, true);
});
