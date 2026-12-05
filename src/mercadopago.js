'use strict';
// Mercado Pago (Checkout Pro). Sem dependências: usa fetch do Node.
// Segurança: o pedido só vira "pago" depois que ESTE servidor consulta o pagamento direto na API do
// Mercado Pago com o nosso token (o aviso que chega não é levado em conta sozinho). Também confere a
// referência, o valor e a moeda. O aviso (webhook) ainda tem a assinatura conferida quando há segredo.
const crypto = require('node:crypto');

const ROTULO_ITEM = { nome: 'Ligação do Papai Noel · Pelo nome', familia: 'Ligação do Papai Noel · Do seu jeito' };

function criarMercadoPago(config) {
  const token = config.MP_ACCESS_TOKEN;
  const api = config.MP_API_URL;
  const ativo = !!token;
  const https = config.BASE_URL.startsWith('https://');

  async function chamar(metodo, caminho, corpo, extra = {}) {
    const r = await fetch(api + caminho, {
      method: metodo,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(`mercadopago ${metodo} ${caminho} -> ${r.status}`);
      e.status = r.status;
      e.dados = dados;
      throw e;
    }
    return dados;
  }

  // Cria o link de pagamento (Pix e cartão) de um pedido. O preço vem do servidor, nunca do navegador.
  async function criarCheckout(pedido) {
    const retorno = `${config.BASE_URL}/pedido?ref=${encodeURIComponent(pedido.referencia)}`;
    const corpo = {
      items: [{
        id: pedido.plano,
        title: ROTULO_ITEM[pedido.plano] || 'Ligação do Papai Noel',
        quantity: 1,
        currency_id: 'BRL',
        unit_price: pedido.preco_centavos / 100,
      }],
      external_reference: pedido.referencia,
      statement_descriptor: 'ALO NOEL',
      back_urls: { success: retorno, pending: retorno, failure: retorno },
      payment_methods: { installments: 1, excluded_payment_types: [{ id: 'ticket' }] },
      metadata: { pedido_id: pedido.id },
    };
    // O Mercado Pago só aceita voltar sozinho e mandar avisos para endereço público com HTTPS.
    if (https) {
      corpo.auto_return = 'approved';
      corpo.notification_url = `${config.BASE_URL}/api/pagamentos/mercadopago`;
    }
    const d = await chamar('POST', '/checkout/preferences', corpo, { 'X-Idempotency-Key': 'pref-' + pedido.id });
    const url = config.MP_SANDBOX ? (d.sandbox_init_point || d.init_point) : d.init_point;
    if (!url) throw new Error('mercadopago sem init_point');
    return { preferencia_id: d.id, url };
  }

  // Consulta o pagamento na fonte. Devolve o que interessa já traduzido para o nosso status.
  async function consultarPagamento(id) {
    if (!/^\d{1,30}$/.test(String(id))) return null;
    const p = await chamar('GET', '/v1/payments/' + id);
    const mapa = { approved: 'confirmado', rejected: 'recusado', cancelled: 'recusado', refunded: 'recusado', charged_back: 'recusado' };
    return {
      id: String(p.id),
      referencia: p.external_reference,
      status_mp: p.status,
      status: mapa[p.status] || 'pendente',
      valor_centavos: Math.round(Number(p.transaction_amount) * 100),
      moeda: p.currency_id,
    };
  }

  // Assinatura do aviso: x-signature "ts=...,v1=..." sobre "id:{data.id};request-id:{x-request-id};ts:{ts};"
  function assinaturaValida(headers, dataId) {
    const segredo = config.MP_WEBHOOK_SEGREDO;
    if (!segredo) return true; // sem segredo cadastrado: a consulta direta na API continua sendo a garantia
    const partes = Object.fromEntries(String(headers['x-signature'] || '').split(',').map((s) => s.trim().split('=')));
    if (!partes.ts || !partes.v1) return false;
    const id = /^[a-z0-9]+$/i.test(dataId) ? String(dataId).toLowerCase() : String(dataId);
    let manifesto = `id:${id};`;
    if (headers['x-request-id']) manifesto += `request-id:${headers['x-request-id']};`;
    manifesto += `ts:${partes.ts};`;
    const esperado = crypto.createHmac('sha256', segredo).update(manifesto).digest('hex');
    const a = Buffer.from(esperado), b = Buffer.from(String(partes.v1));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return { ativo, criarCheckout, consultarPagamento, assinaturaValida };
}

module.exports = { criarMercadoPago };
