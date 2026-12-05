'use strict';
// Configuração. Lê .env (criado sozinho no primeiro uso com segredos aleatórios de teste).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RAIZ = path.resolve(__dirname, '..');

function lerEnv(arquivo) {
  const saida = {};
  if (!fs.existsSync(arquivo)) return saida;
  for (const linha of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) saida[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return saida;
}

function garantirEnv(arquivo) {
  if (fs.existsSync(arquivo)) return;
  const r = (n) => crypto.randomBytes(n).toString('base64url');
  fs.writeFileSync(arquivo, [
    '# Gerado no primeiro uso. Valores de TESTE. Não versionar nem enviar para ninguém.',
    `ADMIN_SENHA=${r(12)}`,
    `SEGREDO_ASSINATURA=${r(32)}`,
    `PAGAMENTO_WEBHOOK_SEGREDO=${r(24)}`,
    '# Piloto: a página de pedido pode simular o pagamento. Desligar (0) em produção.',
    'PAGAMENTO_TESTE=1',
    '',
  ].join('\n'));
}

const arquivoEnv = process.env.NOEL_ENV || path.join(RAIZ, '.env');
garantirEnv(arquivoEnv);
const env = { ...lerEnv(arquivoEnv), ...process.env };

const PORTA = Number(env.PORTA || 8787);
const BASE_URL = (env.BASE_URL || `http://localhost:${PORTA}`).replace(/\/$/, '');

module.exports = {
  RAIZ,
  PORTA,
  HOST: env.HOST || '127.0.0.1',
  BASE_URL,
  // Onde fica a página /c/{codigo} que a família abre. Padrão: este mesmo servidor.
  LINK_BASE_URL: (env.LINK_BASE_URL || BASE_URL).replace(/\/$/, ''),
  DATA_DIR: path.resolve(RAIZ, env.DATA_DIR || 'dados'),
  ADMIN_SENHA: env.ADMIN_SENHA,
  SEGREDO: env.SEGREDO_ASSINATURA,
  WEBHOOK_SEGREDO: env.PAGAMENTO_WEBHOOK_SEGREDO,
  CORS_ORIGENS: (env.CORS_ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean),
  MAX_VIDEO_MB: Number(env.MAX_VIDEO_MB || 300),
  VIDEO_URL_HORAS: Number(env.VIDEO_URL_HORAS || 6),
  PAGAMENTO_TESTE: env.PAGAMENTO_TESTE === '1',
  // Mercado Pago (Checkout Pro). Sem token, o pagamento online fica desligado.
  // Pixels de anúncio (Meta e TikTok). Vazio = desligado.
  META_PIXEL_ID: /^\d{5,20}$/.test(env.META_PIXEL_ID || '') ? env.META_PIXEL_ID : '',
  TIKTOK_PIXEL_ID: /^[A-Z0-9]{8,30}$/.test(env.TIKTOK_PIXEL_ID || '') ? env.TIKTOK_PIXEL_ID : '',
  MP_ACCESS_TOKEN: env.MP_ACCESS_TOKEN || '',
  MP_WEBHOOK_SEGREDO: env.MP_WEBHOOK_SEGREDO || '',
  MP_SANDBOX: env.MP_SANDBOX === '1',
  MP_API_URL: (env.MP_API_URL || 'https://api.mercadopago.com').replace(/\/$/, ''),
};

if (!module.exports.ADMIN_SENHA || !module.exports.SEGREDO || !module.exports.WEBHOOK_SEGREDO) {
  throw new Error('Faltam ADMIN_SENHA, SEGREDO_ASSINATURA ou PAGAMENTO_WEBHOOK_SEGREDO no .env');
}
