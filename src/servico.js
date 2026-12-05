'use strict';
// Regras de negócio. Usado pelo servidor HTTP e pelo script de dados fictícios.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PLANOS = {
  nome: { preco: 1990, rotulo: 'Pelo nome' },
  familia: { preco: 4990, rotulo: 'Mensagem da família' },
};
const MAX_DETALHES = 3;
const AVISO_LINK = 'Qualquer pessoa com o link da chamada poderá assistir ao vídeo e ouvir os detalhes que a família escolheu incluir.';
const RE_CODIGO = /^[A-Za-z0-9_-]{43}$/;

class ErroNegocio extends Error {
  constructor(status, codigo, mensagem, extra) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra;
  }
}

const agora = () => new Date().toISOString();
const precoFormatado = (c) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
const limpar = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
// "Miller", " miller ", "MÍLLER" -> "miller" (só para comparar gravações reaproveitáveis)
const chaveNome = (s) => limpar(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function gerarCodigo() {
  return crypto.randomBytes(32).toString('base64url'); // 256 bits, 43 caracteres
}
function gerarReferencia() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(6);
  return 'NOEL-' + Array.from(b, (x) => alfabeto[x % alfabeto.length]).join('');
}

function validarPedido(b) {
  const erros = [];
  const plano = String(b?.plano ?? '');
  if (!PLANOS[plano]) erros.push({ campo: 'plano', erro: 'use "nome" ou "familia"' });

  const reNome = /^[\p{L}\p{M}' .-]{1,40}$/u;
  const nomeExibicao = limpar(b?.nome_exibicao);
  if (!reNome.test(nomeExibicao)) erros.push({ campo: 'nome_exibicao', erro: 'obrigatório, até 40 letras' });
  const nomeFalado = limpar(b?.nome_falado || nomeExibicao);
  if (!reNome.test(nomeFalado)) erros.push({ campo: 'nome_falado', erro: 'até 40 letras' });
  const pronuncia = limpar(b?.pronuncia);
  if (pronuncia.length > 80) erros.push({ campo: 'pronuncia', erro: 'até 80 caracteres' });

  let detalhes = Array.isArray(b?.detalhes) ? b.detalhes.map(limpar).filter(Boolean) : [];
  if (b?.detalhes != null && !Array.isArray(b.detalhes)) erros.push({ campo: 'detalhes', erro: 'deve ser uma lista' });
  if (plano === 'familia') {
    if (detalhes.length < 1 || detalhes.length > MAX_DETALHES) erros.push({ campo: 'detalhes', erro: `de 1 a ${MAX_DETALHES} detalhes` });
    if (detalhes.some((d) => d.length > 200)) erros.push({ campo: 'detalhes', erro: 'cada detalhe até 200 caracteres' });
  } else if (detalhes.length) {
    erros.push({ campo: 'detalhes', erro: 'detalhes só no plano "familia"' });
  }

  const responsavelNome = limpar(b?.responsavel_nome);
  if (responsavelNome.length < 2 || responsavelNome.length > 80) erros.push({ campo: 'responsavel_nome', erro: 'obrigatório, 2 a 80 caracteres' });
  const whatsapp = String(b?.responsavel_whatsapp ?? '').replace(/\D/g, '');
  if (whatsapp.length < 10 || whatsapp.length > 13) erros.push({ campo: 'responsavel_whatsapp', erro: 'DDD + número (10 a 13 dígitos)' });

  if (b?.aceite_link_publico !== true) erros.push({ campo: 'aceite_link_publico', erro: 'o responsável precisa aceitar o aviso do link' });

  let chaveOrigem = b?.chave_origem == null ? null : String(b.chave_origem);
  if (chaveOrigem !== null && !/^[A-Za-z0-9_.:-]{8,100}$/.test(chaveOrigem)) erros.push({ campo: 'chave_origem', erro: '8 a 100 caracteres [A-Za-z0-9_.:-]' });

  if (erros.length) throw new ErroNegocio(422, 'dados_invalidos', 'Confira os campos do pedido.', { erros });
  return { plano, nomeExibicao, nomeFalado, pronuncia, detalhes, responsavelNome, whatsapp, chaveOrigem };
}

function criarServico(db, config) {
  const dirVideos = path.join(config.DATA_DIR, 'videos');
  const q = {
    pedidoPorId: db.prepare('SELECT * FROM pedidos WHERE id = ?'),
    pedidoPorCodigo: db.prepare('SELECT * FROM pedidos WHERE codigo = ?'),
    pedidoPorRef: db.prepare('SELECT * FROM pedidos WHERE referencia = ?'),
    pedidoPorChave: db.prepare('SELECT * FROM pedidos WHERE chave_origem = ?'),
    videoPorId: db.prepare('SELECT * FROM videos WHERE id = ?'),
    hist: db.prepare('INSERT INTO historico (pedido_id, acao, detalhe, em) VALUES (?, ?, ?, ?)'),
  };
  const registrar = (pedidoId, acao, detalhe) => q.hist.run(pedidoId, acao, detalhe ?? null, agora());
  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  function exigirPedido(id) {
    const p = q.pedidoPorId.get(String(id));
    if (!p) throw new ErroNegocio(404, 'pedido_nao_encontrado', 'Pedido não encontrado.');
    return p;
  }

  const linkDe = (p) => `${config.LINK_BASE_URL}/c/${p.codigo}`;

  // ---------- pedidos ----------
  function criarPedido(corpo, origem) {
    const d = validarPedido(corpo);
    if (d.chaveOrigem) {
      const existente = q.pedidoPorChave.get(d.chaveOrigem);
      if (existente) return { pedido: existente, reutilizado: true };
    }
    return transacao(() => {
      const t = agora();
      const id = crypto.randomUUID();
      for (let tentativa = 0; ; tentativa++) {
        try {
          db.prepare(`INSERT INTO pedidos (id, referencia, codigo, chave_origem, plano, preco_centavos, nome_exibicao,
              nome_falado, pronuncia, detalhes, responsavel_nome, responsavel_whatsapp, aceite_link_publico, origem,
              criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`).run(
            id, gerarReferencia(), gerarCodigo(), d.chaveOrigem, d.plano, PLANOS[d.plano].preco, d.nomeExibicao,
            d.nomeFalado, d.pronuncia, JSON.stringify(d.detalhes), d.responsavelNome, d.whatsapp, origem, t, t);
          break;
        } catch (e) {
          if (tentativa < 3 && /UNIQUE/.test(e.message) && !/chave_origem/.test(e.message)) continue;
          throw e;
        }
      }
      registrar(id, 'pedido_criado', origem);
      return { pedido: q.pedidoPorId.get(id), reutilizado: false };
    });
  }

  function resumoPublicoDoPedido(p) {
    return {
      referencia: p.referencia,
      plano: p.plano,
      preco_centavos: p.preco_centavos,
      preco_formatado: precoFormatado(p.preco_centavos),
      pagamento_status: p.pagamento_status,
      producao_status: p.producao_status,
      aviso_link: AVISO_LINK,
    };
  }

  function visaoPainel(p, completo = false) {
    const v = p.video_id ? q.videoPorId.get(p.video_id) : null;
    const base = {
      id: p.id,
      referencia: p.referencia,
      codigo: p.codigo,
      link: linkDe(p),
      plano: p.plano,
      plano_rotulo: PLANOS[p.plano].rotulo,
      preco_formatado: precoFormatado(p.preco_centavos),
      nome_exibicao: p.nome_exibicao,
      nome_falado: p.nome_falado,
      pronuncia: p.pronuncia,
      responsavel_nome: p.responsavel_nome,
      pagamento_status: p.pagamento_status,
      producao_status: p.producao_status,
      liberado: !!p.liberado_em,
      liberado_em: p.liberado_em,
      entregue_em: p.entregue_em,
      pode_liberar: !p.liberado_em && p.pagamento_status === 'confirmado' && p.producao_status === 'aprovado',
      pagamento_confirmado_em: p.pagamento_confirmado_em,
      preco_centavos: p.preco_centavos,
      qtd_detalhes: JSON.parse(p.detalhes).length,
      video_previa: v ? `/api/admin/videos/${v.id}/arquivo` : null,
      aberturas: p.aberturas || 0,
      ultima_abertura_em: p.ultima_abertura_em,
      criado_em: p.criado_em,
    };
    if (!completo) return base;
    return {
      ...base,
      detalhes: JSON.parse(p.detalhes),
      responsavel_whatsapp: p.responsavel_whatsapp,
      mensagem_previa: textoMensagem(p),
      video: v && { id: v.id, mime: v.mime, bytes: v.bytes, nome_original: v.nome_original, criado_em: v.criado_em, url_previa: `/api/admin/videos/${v.id}/arquivo` },
      video_aprovado_em: p.video_aprovado_em,
      origem: p.origem,
      historico: db.prepare('SELECT acao, detalhe, em FROM historico WHERE pedido_id = ? ORDER BY id').all(p.id),
    };
  }

  function listarPedidos(busca) {
    const b = limpar(busca);
    const linhas = b
      ? db.prepare(`SELECT * FROM pedidos WHERE nome_exibicao LIKE ?1 OR referencia LIKE ?1 OR responsavel_nome LIKE ?1
                    ORDER BY criado_em DESC LIMIT 200`).all(`%${b}%`)
      : db.prepare('SELECT * FROM pedidos ORDER BY criado_em DESC LIMIT 200').all();
    return linhas.map((p) => visaoPainel(p));
  }

  // ---------- pagamento pelo Mercado Pago ----------
  // `info` vem SEMPRE da consulta direta na API do Mercado Pago (nunca do aviso ou do navegador).
  function aplicarPagamentoMP(info) {
    if (!info || !info.referencia) return { ignorado: 'sem_referencia' };
    const p = q.pedidoPorRef.get(String(info.referencia));
    if (!p) return { ignorado: 'pedido_desconhecido' };
    if (info.moeda && info.moeda !== 'BRL') {
      registrar(p.id, 'pagamento_moeda_divergente', `${info.moeda} (${info.id})`);
      return { ignorado: 'moeda' };
    }
    return registrarPagamento({
      evento_id: `mp:${info.id}:${info.status_mp}`,
      pedido_id: p.id,
      status: info.status,
      valor_centavos: info.status === 'confirmado' ? info.valor_centavos : undefined,
    });
  }

  // ---------- pagamento (teste) ----------
  // Mesmo evento repetido não muda nada. Pagamento confirmado nunca volta para pendente.
  function registrarPagamento({ evento_id, referencia, pedido_id, status, valor_centavos }) {
    if (!['confirmado', 'pendente', 'recusado'].includes(status)) throw new ErroNegocio(422, 'status_invalido', 'status: confirmado | pendente | recusado');
    if (!evento_id || String(evento_id).length > 120) throw new ErroNegocio(422, 'evento_id_obrigatorio', 'evento_id obrigatório (até 120 caracteres).');
    const p = pedido_id ? q.pedidoPorId.get(String(pedido_id)) : q.pedidoPorRef.get(String(referencia ?? ''));
    if (!p) throw new ErroNegocio(404, 'pedido_nao_encontrado', 'Pedido não encontrado.');
    if (status === 'confirmado' && valor_centavos != null && Number(valor_centavos) !== p.preco_centavos) {
      registrar(p.id, 'pagamento_valor_divergente', `${valor_centavos} != ${p.preco_centavos}`);
      throw new ErroNegocio(422, 'valor_divergente', 'Valor pago diferente do preço do plano.');
    }
    return transacao(() => {
      const r = db.prepare('INSERT OR IGNORE INTO eventos_pagamento (evento_id, pedido_id, status, valor, recebido_em) VALUES (?,?,?,?,?)')
        .run(String(evento_id), p.id, status, valor_centavos ?? null, agora());
      if (r.changes === 0) return { duplicado: true, pagamento_status: q.pedidoPorId.get(p.id).pagamento_status };
      if (status === 'confirmado' && p.pagamento_status !== 'confirmado') {
        db.prepare("UPDATE pedidos SET pagamento_status='confirmado', pagamento_confirmado_em=?, atualizado_em=? WHERE id=?").run(agora(), agora(), p.id);
        registrar(p.id, 'pagamento_confirmado', String(evento_id));
      } else if (status === 'recusado' && p.pagamento_status === 'pendente') {
        db.prepare("UPDATE pedidos SET pagamento_status='recusado', atualizado_em=? WHERE id=?").run(agora(), p.id);
        registrar(p.id, 'pagamento_recusado', String(evento_id));
      } else {
        registrar(p.id, 'pagamento_evento_sem_efeito', `${status} (${evento_id})`);
      }
      return { duplicado: false, pagamento_status: q.pedidoPorId.get(p.id).pagamento_status };
    });
  }

  // ---------- vídeo ----------
  function farejarMime(caminho) {
    const fd = fs.openSync(caminho, 'r');
    const b = Buffer.alloc(12);
    fs.readSync(fd, b, 0, 12, 0);
    fs.closeSync(fd);
    if (b.toString('latin1', 4, 8) === 'ftyp') return b.toString('latin1', 8, 12) === 'qt  ' ? ['video/quicktime', 'mov'] : ['video/mp4', 'mp4'];
    if (b.readUInt32BE(0) === 0x1a45dfa3) return ['video/webm', 'webm'];
    return null;
  }

  function suspenderSeLiberado(p, motivo, confirmarTroca) {
    if (!p.liberado_em) return;
    if (!confirmarTroca) {
      throw new ErroNegocio(409, 'pedido_ja_liberado', 'Este pedido já foi liberado. Trocar o vídeo tira a chamada do ar até nova liberação; envie confirmar_troca=1 para continuar.');
    }
    registrar(p.id, 'liberacao_suspensa', motivo);
  }

  // Recebe um arquivo já gravado em disco (upload ou script), valida e vincula ao pedido.
  function anexarVideo(pedidoId, caminhoTemp, { sha256, bytes, nomeOriginal, confirmarTroca }) {
    const p = exigirPedido(pedidoId);
    const tipo = farejarMime(caminhoTemp);
    if (!tipo) { fs.rmSync(caminhoTemp, { force: true }); throw new ErroNegocio(415, 'formato_nao_suportado', 'Envie MP4, MOV ou WEBM.'); }
    try { suspenderSeLiberado(p, 'troca de vídeo', confirmarTroca); } catch (e) { fs.rmSync(caminhoTemp, { force: true }); throw e; }
    const videoId = crypto.randomUUID();
    const arquivo = `${videoId}.${tipo[1]}`;
    fs.renameSync(caminhoTemp, path.join(dirVideos, arquivo));
    return transacao(() => {
      db.prepare(`INSERT INTO videos (id, arquivo, mime, bytes, sha256, nome_original, plano, nome_chave, pronuncia, criado_em)
                  VALUES (?,?,?,?,?,?,?,?,?,?)`).run(videoId, arquivo, tipo[0], bytes, sha256, nomeOriginal ? limpar(nomeOriginal).slice(0, 120) : null,
        p.plano, chaveNome(p.nome_falado), chaveNome(p.pronuncia), agora());
      db.prepare(`UPDATE pedidos SET video_id=?, producao_status='em_revisao', video_aprovado_em=NULL, liberado_em=NULL, atualizado_em=? WHERE id=?`)
        .run(videoId, agora(), p.id);
      registrar(p.id, 'video_anexado', nomeOriginal || videoId);
      return q.pedidoPorId.get(p.id);
    });
  }

  // Plano "nome": a mesma gravação aprovada atende outro pedido com o mesmo nome e a mesma pronúncia.
  function videosCompativeis(pedidoId) {
    const p = exigirPedido(pedidoId);
    if (p.plano !== 'nome') return [];
    return db.prepare(`SELECT v.id, v.nome_original, v.criado_em, v.bytes,
        (SELECT COUNT(*) FROM pedidos x WHERE x.video_id = v.id) AS pedidos_usando
      FROM videos v WHERE v.plano='nome' AND v.aprovado_em IS NOT NULL AND v.nome_chave=? AND v.pronuncia=? ORDER BY v.criado_em DESC`)
      .all(chaveNome(p.nome_falado), chaveNome(p.pronuncia));
  }

  function reutilizarVideo(pedidoId, videoId, confirmarTroca) {
    const p = exigirPedido(pedidoId);
    if (!videosCompativeis(p.id).some((v) => v.id === videoId)) {
      throw new ErroNegocio(422, 'video_incompativel', 'Só dá para reaproveitar vídeo aprovado do plano "Pelo nome" com o mesmo nome falado e a mesma pronúncia.');
    }
    if (p.video_id === videoId) return p;
    suspenderSeLiberado(p, 'troca de vídeo', confirmarTroca);
    return transacao(() => {
      db.prepare(`UPDATE pedidos SET video_id=?, producao_status='em_revisao', video_aprovado_em=NULL, liberado_em=NULL, atualizado_em=? WHERE id=?`)
        .run(videoId, agora(), p.id);
      registrar(p.id, 'video_reaproveitado', videoId);
      return q.pedidoPorId.get(p.id);
    });
  }

  function caminhoVideo(v) { return path.join(dirVideos, v.arquivo); }

  function aprovarVideo(pedidoId) {
    const p = exigirPedido(pedidoId);
    const v = p.video_id && q.videoPorId.get(p.video_id);
    if (!v) throw new ErroNegocio(409, 'sem_video', 'Anexe um vídeo antes de aprovar.');
    if (!fs.existsSync(caminhoVideo(v))) throw new ErroNegocio(409, 'arquivo_ausente', 'O arquivo do vídeo não está no armazenamento. Envie de novo.');
    if (p.producao_status === 'aprovado') return p;
    return transacao(() => {
      const t = agora();
      db.prepare("UPDATE pedidos SET producao_status='aprovado', video_aprovado_em=?, atualizado_em=? WHERE id=?").run(t, t, p.id);
      db.prepare('UPDATE videos SET aprovado_em=COALESCE(aprovado_em, ?) WHERE id=?').run(t, v.id);
      registrar(p.id, 'video_aprovado', v.id);
      return q.pedidoPorId.get(p.id);
    });
  }

  function reprovarVideo(pedidoId, motivo) {
    const p = exigirPedido(pedidoId);
    if (p.liberado_em) throw new ErroNegocio(409, 'pedido_ja_liberado', 'Pedido já liberado; anexe o vídeo certo com confirmar_troca=1.');
    if (!p.video_id) return p;
    return transacao(() => {
      db.prepare("UPDATE pedidos SET video_id=NULL, producao_status='aguardando_video', video_aprovado_em=NULL, atualizado_em=? WHERE id=?").run(agora(), p.id);
      registrar(p.id, 'video_reprovado', limpar(motivo).slice(0, 200) || null);
      return q.pedidoPorId.get(p.id);
    });
  }

  function liberar(pedidoId) {
    const p = exigirPedido(pedidoId);
    if (p.liberado_em) return { pedido: p, ja_liberado: true };
    const faltando = [];
    if (p.pagamento_status !== 'confirmado') faltando.push('pagamento confirmado');
    if (p.producao_status !== 'aprovado') faltando.push('vídeo conferido e aprovado');
    const v = p.video_id && q.videoPorId.get(p.video_id);
    if (v && !fs.existsSync(caminhoVideo(v))) faltando.push('arquivo do vídeo no armazenamento');
    if (faltando.length) throw new ErroNegocio(409, 'nao_pode_liberar', 'Falta: ' + faltando.join(', ') + '.', { faltando });
    return transacao(() => {
      db.prepare('UPDATE pedidos SET liberado_em=?, atualizado_em=? WHERE id=?').run(agora(), agora(), p.id);
      registrar(p.id, 'liberado');
      return { pedido: q.pedidoPorId.get(p.id), ja_liberado: false };
    });
  }

  function textoMensagem(p) {
    const nome = p.nome_exibicao;
    return `A chamada do Papai Noel para ${nome} está pronta 🎅 Abra este link com o som ligado: ${linkDe(p)}. ` +
      `Toque em ‘Receber a chamada’ e entregue o celular para ${nome} atender. ` +
      'Vocês podem abrir o mesmo link de novo quando quiserem rever a chamada.';
  }

  function mensagemWhatsApp(pedidoId) {
    const p = exigirPedido(pedidoId);
    if (!p.liberado_em) throw new ErroNegocio(409, 'nao_liberado', 'A mensagem só fica disponível depois de liberar o pedido.');
    return { texto: textoMensagem(p), link: linkDe(p), ja_enviado_em: p.entregue_em };
  }

  // Libera vários de uma vez. Quem não está pronto fica de fora, com o motivo.
  function liberarLote(ids) {
    if (!Array.isArray(ids) || ids.length > 100) throw new ErroNegocio(422, 'ids_invalidos', 'Envie até 100 ids.');
    return ids.map((id) => {
      try {
        const r = liberar(String(id));
        return { id: String(id), ok: true, ja_liberado: r.ja_liberado };
      } catch (e) {
        if (!(e instanceof ErroNegocio)) throw e;
        return { id: String(id), ok: false, erro: e.codigo, mensagem: e.message };
      }
    });
  }

  function marcarEnviado(pedidoId) {
    const p = exigirPedido(pedidoId);
    if (!p.liberado_em) throw new ErroNegocio(409, 'nao_liberado', 'Libere o pedido antes de entregar.');
    if (p.entregue_em) return { entregue_em: p.entregue_em, ja_estava_enviado: true };
    const t = agora();
    db.prepare('UPDATE pedidos SET entregue_em=?, atualizado_em=? WHERE id=? AND entregue_em IS NULL').run(t, t, p.id);
    registrar(p.id, 'mensagem_enviada', 'WhatsApp (manual)');
    return { entregue_em: t, ja_estava_enviado: false };
  }

  // ---------- público ----------
  function assinarVideo(codigo, videoId, exp) {
    return crypto.createHmac('sha256', config.SEGREDO).update(`${codigo}.${videoId}.${exp}`).digest('base64url');
  }

  // Só nome de exibição + vídeo. Desconhecido e não liberado dão a MESMA resposta.
  function chamadaPublica(codigo, { contar = false } = {}) {
    if (!RE_CODIGO.test(codigo)) return null;
    const p = q.pedidoPorCodigo.get(codigo);
    if (!p || !p.liberado_em || !p.video_id) return null;
    const v = q.videoPorId.get(p.video_id);
    if (!v) return null;
    // Conta quantas vezes a família abriu (o painel não conta).
    if (contar) db.prepare('UPDATE pedidos SET aberturas = aberturas + 1, ultima_abertura_em = ? WHERE id = ?').run(agora(), p.id);
    const exp = Math.floor(Date.now() / 1000) + Math.round(config.VIDEO_URL_HORAS * 3600);
    const sig = assinarVideo(p.codigo, v.id, exp);
    return {
      codigo: p.codigo,
      nome: p.nome_exibicao,
      video_url: `${config.BASE_URL}/media/${p.codigo}?exp=${exp}&sig=${sig}`,
      video_tipo: v.mime,
      video_expira_em: new Date(exp * 1000).toISOString(),
    };
  }

  // Valida o endereço temporário do vídeo. Devolve o arquivo ou null.
  function videoDaChamada(codigo, exp, sig) {
    if (!RE_CODIGO.test(codigo) || !/^\d{9,11}$/.test(String(exp)) || typeof sig !== 'string') return null;
    if (Number(exp) < Date.now() / 1000) return null;
    const p = q.pedidoPorCodigo.get(codigo);
    if (!p || !p.liberado_em || !p.video_id) return null;
    const esperado = Buffer.from(assinarVideo(p.codigo, p.video_id, exp));
    const recebido = Buffer.from(sig);
    if (esperado.length !== recebido.length || !crypto.timingSafeEqual(esperado, recebido)) return null;
    const v = q.videoPorId.get(p.video_id);
    return v ? { caminho: caminhoVideo(v), mime: v.mime } : null;
  }

  function videoParaPrevia(videoId) {
    const v = q.videoPorId.get(String(videoId));
    return v ? { caminho: caminhoVideo(v), mime: v.mime } : null;
  }

  return {
    criarPedido, resumoPublicoDoPedido, visaoPainel, listarPedidos, exigirPedido,
    registrarPagamento, anexarVideo, videosCompativeis, reutilizarVideo, aprovarVideo, reprovarVideo,
    liberar, liberarLote, mensagemWhatsApp, marcarEnviado, chamadaPublica, videoDaChamada, videoParaPrevia,
    pedidoPorChave: (c) => q.pedidoPorChave.get(c),
    pedidoPorReferencia: (r) => q.pedidoPorRef.get(String(r ?? '').toUpperCase()),
    aplicarPagamentoMP,
  };
}

module.exports = { criarServico, ErroNegocio, PLANOS, AVISO_LINK, RE_CODIGO };
