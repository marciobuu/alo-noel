'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function abrirBanco(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'videos'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'noel.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS videos (
      id            TEXT PRIMARY KEY,
      arquivo       TEXT NOT NULL,          -- nome do arquivo dentro de dados/videos
      mime          TEXT NOT NULL,
      bytes         INTEGER NOT NULL,
      sha256        TEXT NOT NULL,
      nome_original TEXT,
      plano         TEXT NOT NULL,          -- plano do pedido que recebeu o upload
      nome_chave    TEXT NOT NULL,          -- nome falado normalizado (para reaproveitar no plano "nome")
      pronuncia     TEXT NOT NULL DEFAULT '',
      aprovado_em   TEXT,                   -- primeira aprovação; só vídeo aprovado pode ser reaproveitado
      criado_em     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pedidos (
      id                      TEXT PRIMARY KEY,          -- interno (painel)
      referencia              TEXT NOT NULL UNIQUE,      -- curto, para humanos e para o pagamento
      codigo                  TEXT NOT NULL UNIQUE,      -- público, 256 bits, nunca muda
      chave_origem            TEXT UNIQUE,               -- idempotência do formulário / reprocessamento
      plano                   TEXT NOT NULL CHECK (plano IN ('nome','familia')),
      preco_centavos          INTEGER NOT NULL,
      nome_exibicao           TEXT NOT NULL,
      nome_falado             TEXT NOT NULL,
      pronuncia               TEXT NOT NULL DEFAULT '',
      detalhes                TEXT NOT NULL DEFAULT '[]', -- JSON, até 3 (plano familia)
      responsavel_nome        TEXT NOT NULL,
      responsavel_whatsapp    TEXT NOT NULL,
      aceite_link_publico     INTEGER NOT NULL,
      pagamento_status        TEXT NOT NULL DEFAULT 'pendente', -- pendente | confirmado | recusado
      pagamento_confirmado_em TEXT,
      producao_status         TEXT NOT NULL DEFAULT 'aguardando_video', -- aguardando_video | em_revisao | aprovado
      video_id                TEXT REFERENCES videos(id),
      video_aprovado_em       TEXT,
      liberado_em             TEXT,
      entregue_em             TEXT,
      origem                  TEXT NOT NULL,
      criado_em               TEXT NOT NULL,
      atualizado_em           TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eventos_pagamento (
      evento_id   TEXT PRIMARY KEY,   -- repetição do mesmo evento é ignorada
      pedido_id   TEXT NOT NULL REFERENCES pedidos(id),
      status      TEXT NOT NULL,
      valor       INTEGER,
      recebido_em TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS historico (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      pedido_id TEXT NOT NULL REFERENCES pedidos(id),
      acao      TEXT NOT NULL,
      detalhe   TEXT,
      em        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS historico_pedido ON historico(pedido_id);
  `);
  // Migrações simples (colunas novas em bancos já criados)
  const colunas = db.prepare('PRAGMA table_info(pedidos)').all().map((c) => c.name);
  if (!colunas.includes('aberturas')) db.exec('ALTER TABLE pedidos ADD COLUMN aberturas INTEGER NOT NULL DEFAULT 0');
  if (!colunas.includes('ultima_abertura_em')) db.exec('ALTER TABLE pedidos ADD COLUMN ultima_abertura_em TEXT');
  return db;
}

module.exports = { abrirBanco };
