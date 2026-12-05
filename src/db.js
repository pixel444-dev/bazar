import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { hashPin } from './seguranca.js';

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pin TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('vendedor', 'caixa', 'admin')),
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  criado_em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tipos (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS cidades (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY,
  vendedor_id INTEGER NOT NULL REFERENCES usuarios(id),
  status TEXT NOT NULL CHECK (status IN ('rascunho', 'aguardando', 'pago', 'cancelado', 'expirado')),
  cliente_nome TEXT,
  telefone TEXT,
  cidade_id INTEGER REFERENCES cidades(id),
  bairro TEXT,
  rua TEXT,
  numero TEXT,
  complemento TEXT,
  observacao TEXT,
  criado_em INTEGER NOT NULL,
  expira_em INTEGER,
  finalizado_em INTEGER,
  pago_em INTEGER,
  caixa_id INTEGER REFERENCES usuarios(id),
  troco_centavos INTEGER NOT NULL DEFAULT 0,
  cancelado_em INTEGER,
  cancelado_por INTEGER REFERENCES usuarios(id),
  entregue INTEGER NOT NULL DEFAULT 0,
  entregue_em INTEGER
);

-- Cada móvel aponta para o pedido que o está segurando (reservado) ou que o comprou (vendido).
-- nao_achado: estava à venda, mas ninguém achou na conferência do galpão. Guarda tipo e preço.
CREATE TABLE IF NOT EXISTS moveis (
  codigo INTEGER PRIMARY KEY,
  tipo_id INTEGER REFERENCES tipos(id),
  descricao TEXT NOT NULL DEFAULT '',
  preco_centavos INTEGER,
  status TEXT NOT NULL DEFAULT 'sem_cadastro' CHECK (status IN ('sem_cadastro', 'disponivel', 'reservado', 'vendido', 'nao_achado')),
  pedido_id INTEGER REFERENCES pedidos(id),
  atualizado_em INTEGER NOT NULL,
  -- Conferência do galpão: quando alguém achou esta etiqueta num móvel (null = ainda não achou).
  conferido_em INTEGER
);

-- Itens guardam o preço do momento da reserva.
CREATE TABLE IF NOT EXISTS itens (
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
  movel_codigo INTEGER NOT NULL REFERENCES moveis(codigo),
  preco_centavos INTEGER NOT NULL,
  -- Quando este móvel chegou ao cliente. O pedido só fica "entregue" quando todos chegaram.
  entregue_em INTEGER,
  PRIMARY KEY (pedido_id, movel_codigo)
);

CREATE TABLE IF NOT EXISTS pagamentos (
  id INTEGER PRIMARY KEY,
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
  forma TEXT NOT NULL CHECK (forma IN ('dinheiro', 'pix', 'cartao', 'entrega', 'depois')),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  caixa_id INTEGER NOT NULL REFERENCES usuarios(id),
  criado_em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS comprovantes (
  id INTEGER PRIMARY KEY,
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
  arquivo TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS historico (
  id INTEGER PRIMARY KEY,
  quando INTEGER NOT NULL,
  usuario_id INTEGER,
  acao TEXT NOT NULL,
  detalhe TEXT
);

-- Dinheiro retirado da gaveta de um caixa (sangria). Cancelada continua registrada, mas não conta.
CREATE TABLE IF NOT EXISTS sangrias (
  id INTEGER PRIMARY KEY,
  caixa_id INTEGER NOT NULL REFERENCES usuarios(id),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  observacao TEXT NOT NULL DEFAULT '',
  feita_por INTEGER NOT NULL REFERENCES usuarios(id),
  criado_em INTEGER NOT NULL,
  cancelada_em INTEGER,
  cancelada_por INTEGER REFERENCES usuarios(id)
);

-- Carrada: móveis que saíram juntos no caminhão. Na rua enquanto não chegou nem foi desfeita.
CREATE TABLE IF NOT EXISTS carradas (
  id INTEGER PRIMARY KEY,
  entregador TEXT NOT NULL,
  saiu_em INTEGER NOT NULL,
  criada_por INTEGER NOT NULL REFERENCES usuarios(id),
  chegou_em INTEGER,
  conferida_por INTEGER REFERENCES usuarios(id),
  desfeita_em INTEGER
);

-- entregue: null = ainda não conferido, 1 = entregue, 0 = voltou no caminhão.
CREATE TABLE IF NOT EXISTS carrada_itens (
  carrada_id INTEGER NOT NULL REFERENCES carradas(id),
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
  movel_codigo INTEGER NOT NULL REFERENCES moveis(codigo),
  entregue INTEGER,
  PRIMARY KEY (carrada_id, movel_codigo)
);

CREATE INDEX IF NOT EXISTS idx_carrada_itens_pedido ON carrada_itens(pedido_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_status ON pedidos(status);
CREATE INDEX IF NOT EXISTS idx_pedidos_vendedor ON pedidos(vendedor_id);
CREATE INDEX IF NOT EXISTS idx_moveis_pedido ON moveis(pedido_id);
CREATE INDEX IF NOT EXISTS idx_itens_movel ON itens(movel_codigo);
CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido ON pagamentos(pedido_id);
`;

const CONFIG_PADRAO = {
  nome_evento: 'Bazar de Móveis',
  reserva_minutos: '20',
  backup_pasta: '',
  wifi_nome: '',
  wifi_senha: '',
  impressora_cupom: '',
  impressora_folha: '',
  telefone_loja: '',
};

// Cada posição é uma leva de tipos padrão. Bancos já existentes recebem só as levas que
// ainda não tinham (controle pelo PRAGMA user_version), sem recriar tipos que o admin excluiu.
const TIPOS_POR_VERSAO = [
  [
    'Armário', 'Balcão', 'Cadeira', 'Cama', 'Colchão', 'Cômoda', 'Criado-mudo', 'Escrivaninha',
    'Estante', 'Guarda-roupa', 'Mesa', 'Poltrona', 'Rack', 'Sofá',
  ],
  [
    'Aparador', 'Armário de cozinha', 'Banco', 'Banqueta', 'Baú', 'Beliche', 'Berço', 'Bicama',
    'Buffet', 'Cabeceira', 'Cadeira de escritório', 'Cama box', 'Cristaleira', 'Espelho', 'Gaveteiro',
    'Mesa de centro', 'Mesa de jantar', 'Nicho', 'Outros', 'Painel de TV', 'Paneleiro', 'Penteadeira',
    'Prateleira', 'Puff', 'Sapateira', 'Sofá-cama',
  ],
];

export const PIN_ADMIN_INICIAL = '1234';

export function abrirBanco(arquivo) {
  if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  // Se outro programa (antivírus, cópia do arquivo) segurar o banco por um instante, espera
  // até 5 s em vez de falhar na hora com "database is locked".
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(ESQUEMA);
  migrar(db);
  popular(db);
  return db;
}

// Bancos criados antes da conferência ganham a coluna nova. E, como o SQLite não altera o CHECK
// de uma tabela, bancos criados antes do pagamento na entrega ou do "pagar depois" têm a tabela de
// pagamentos recriada com a regra nova, mantendo os dados.
function migrar(db) {
  const colunasMoveis = db.prepare('PRAGMA table_info(moveis)').all().map((c) => c.name);
  if (!colunasMoveis.includes('conferido_em')) db.exec('ALTER TABLE moveis ADD COLUMN conferido_em INTEGER');

  // A entrega era do pedido inteiro e passou a ser de cada móvel.
  const colunasItens = db.prepare('PRAGMA table_info(itens)').all().map((c) => c.name);
  if (!colunasItens.includes('entregue_em')) {
    transacao(db, () => db.exec(`
      ALTER TABLE itens ADD COLUMN entregue_em INTEGER;
      UPDATE itens SET entregue_em = (SELECT COALESCE(p.entregue_em, p.pago_em) FROM pedidos p WHERE p.id = itens.pedido_id AND p.entregue = 1);`));
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'carrada_pedidos'").get()) {
    transacao(db, () => db.exec(`
      INSERT INTO carrada_itens (carrada_id, pedido_id, movel_codigo, entregue)
        SELECT cp.carrada_id, i.pedido_id, i.movel_codigo, cp.entregue
        FROM carrada_pedidos cp JOIN itens i ON i.pedido_id = cp.pedido_id;
      DROP TABLE carrada_pedidos;`));
  }

  aceitarNaoAchado(db);

  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'pagamentos'").get();
  if (sql.includes("'depois'")) return;
  transacao(db, () => {
    // Numa tabela que já foi recriada antes, o SQLite guarda o nome entre aspas.
    db.exec(sql.replace(/CREATE TABLE "?pagamentos"?/, 'CREATE TABLE pagamentos_novo')
      .replace(/forma IN \([^)]*\)/, "forma IN ('dinheiro', 'pix', 'cartao', 'entrega', 'depois')"));
    db.exec(`INSERT INTO pagamentos_novo SELECT * FROM pagamentos;
             DROP TABLE pagamentos;
             ALTER TABLE pagamentos_novo RENAME TO pagamentos;
             CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido ON pagamentos(pedido_id);`);
  });
}

// Bancos criados antes da situação "não achado": recria a tabela de móveis com a regra nova.
// Itens e carradas apontam para ela, então as chaves estrangeiras ficam desligadas durante a troca
// (o SQLite só deixa mudar isso fora de uma transação).
function aceitarNaoAchado(db) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'moveis'").get();
  if (sql.includes("'nao_achado'")) return;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    transacao(db, () => {
      db.exec(sql.replace(/CREATE TABLE "?moveis"?/, 'CREATE TABLE moveis_novo')
        .replace(/status IN \([^)]*\)/, "status IN ('sem_cadastro', 'disponivel', 'reservado', 'vendido', 'nao_achado')"));
      db.exec(`INSERT INTO moveis_novo SELECT * FROM moveis;
               DROP TABLE moveis;
               ALTER TABLE moveis_novo RENAME TO moveis;
               CREATE INDEX IF NOT EXISTS idx_moveis_pedido ON moveis(pedido_id);`);
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

export function popular(db) {
  const inserir = db.prepare('INSERT OR IGNORE INTO config (chave, valor) VALUES (?, ?)');
  for (const [chave, valor] of Object.entries(CONFIG_PADRAO)) inserir.run(chave, valor);

  const novo = !db.prepare('SELECT 1 FROM usuarios LIMIT 1').get();
  if (novo) db.prepare("INSERT INTO usuarios (nome, pin, papel) VALUES ('Admin', ?, 'admin')").run(hashPin(PIN_ADMIN_INICIAL));

  // Bancos criados antes deste controle já têm a primeira leva.
  let versao = db.prepare('PRAGMA user_version').get().user_version || (novo ? 0 : 1);
  const tipo = db.prepare('INSERT OR IGNORE INTO tipos (nome) VALUES (?)');
  for (; versao < TIPOS_POR_VERSAO.length; versao++) {
    for (const nome of TIPOS_POR_VERSAO[versao]) tipo.run(nome);
  }
  db.exec(`PRAGMA user_version = ${versao}`);
}

// O node:sqlite é síncrono: tudo o que roda dentro de `fn` acontece sem nenhuma outra
// requisição no meio, e o BEGIN IMMEDIATE garante que ninguém mais grava no arquivo.
export function transacao(db, fn) {
  try {
    db.exec('BEGIN IMMEDIATE');
  } catch (e) {
    // Uma transação que ficou aberta por erro travaria todas as próximas. Como tudo é
    // síncrono, aqui nunca há uma legítima em andamento: desfaz a que sobrou e começa de novo.
    if (!String(e.message).includes('within a transaction')) throw e;
    db.exec('ROLLBACK');
    db.exec('BEGIN IMMEDIATE');
  }
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (e) {
    // Em erros de disco o SQLite já desfaz sozinho e o ROLLBACK falharia, escondendo o erro real.
    try { db.exec('ROLLBACK'); } catch { /* já desfeita */ }
    throw e;
  }
}

export function lerConfig(db) {
  return Object.fromEntries(db.prepare('SELECT chave, valor FROM config').all().map((r) => [r.chave, r.valor]));
}

export const SQL_MOVEL = `
  SELECT m.codigo, m.tipo_id, t.nome AS tipo_nome, m.descricao, m.preco_centavos, m.status,
         m.pedido_id, u.nome AS vendedor_nome, m.atualizado_em, m.conferido_em
  FROM moveis m
  LEFT JOIN tipos t ON t.id = m.tipo_id
  LEFT JOIN pedidos p ON p.id = m.pedido_id
  LEFT JOIN usuarios u ON u.id = p.vendedor_id`;

export function buscarMovel(db, codigo) {
  return db.prepare(`${SQL_MOVEL} WHERE m.codigo = ?`).get(codigo) ?? null;
}
