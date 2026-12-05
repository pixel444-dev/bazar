import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApp } from '../src/app.js';
import { abrirBanco } from '../src/db.js';

const USUARIO = 1; // Admin, criado junto com o banco

function pedidoPago(db, id, codigos, entregue = 0) {
  db.prepare(`INSERT INTO pedidos (id, vendedor_id, status, criado_em, pago_em, entregue, entregue_em) VALUES (?, ?, 'pago', 5, 10, ?, ?)`)
    .run(id, USUARIO, entregue, entregue ? 20 : null);
  for (const c of codigos) {
    db.prepare(`INSERT INTO moveis (codigo, preco_centavos, status, pedido_id, atualizado_em) VALUES (?, 1000, 'vendido', ?, 0)`).run(c, id);
    db.prepare('INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (?, ?, 1000)').run(id, c);
  }
}

test('entrega em partes: o pedido só sai das pendências quando o último móvel é entregue', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-entrega-'));
  const arquivo = path.join(pasta, 'bazar.db');
  const antes = abrirBanco(arquivo);
  pedidoPago(antes, 1, [11, 12, 13]);
  pedidoPago(antes, 2, [21]);
  antes.close();
  const app = criarApp({ pastaDados: pasta, pastaPublica: path.resolve('public'), timers: false });
  await new Promise((r) => app.servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.servidor.address().port}`;
  let cookie = '';
  const req = async (metodo, url, corpo) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: corpo && JSON.stringify(corpo) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: r.status, dados: await r.json() };
  };
  try {
    await req('POST', '/api/login', { usuario_id: USUARIO, pin: '1234' });
    const marcar = (corpo) => req('POST', '/api/pedidos/1/entrega', corpo);
    const pendentes = async () => (await req('GET', '/api/relatorios/romaneio')).dados.map((p) => p.id);
    const entregues = (p) => p.itens.filter((i) => i.entregue_em).map((i) => i.codigo);

    let r = await marcar({ entregue: true, movel: 12 });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.deepEqual([r.dados.entregue, entregues(r.dados)], [0, [12]]);
    assert.deepEqual(await pendentes(), [1, 2]);

    assert.equal((await marcar({ entregue: true, movel: 21 })).status, 400, 'móvel de outro pedido');

    await marcar({ entregue: true, movel: 11 });
    r = await marcar({ entregue: true, movel: 13 });
    assert.equal(r.dados.entregue, 1);
    assert.deepEqual(await pendentes(), [2]);

    r = await marcar({ entregue: false, movel: 13 });
    assert.deepEqual([r.dados.entregue, r.dados.entregue_em, entregues(r.dados)], [0, null, [11, 12]]);
    r = await marcar({ entregue: true });
    assert.deepEqual([r.dados.entregue, entregues(r.dados)], [1, [11, 12, 13]]);
    r = await marcar({ entregue: false });
    assert.deepEqual([r.dados.entregue, entregues(r.dados)], [0, []]);
  } finally {
    await app.fechar();
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test('banco antigo: os móveis dos pedidos já entregues continuam entregues', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-antigo-'));
  const arquivo = path.join(pasta, 'bazar.db');
  let db = abrirBanco(arquivo);
  db.exec('ALTER TABLE itens DROP COLUMN entregue_em');
  pedidoPago(db, 1, [11, 12], 1);
  pedidoPago(db, 2, [21]);
  db.close();
  for (let vez = 0; vez < 2; vez++) {
    db = abrirBanco(arquivo);
    assert.deepEqual(db.prepare('SELECT movel_codigo, entregue_em FROM itens ORDER BY 1').all().map((i) => Object.values(i)), [[11, 20], [12, 20], [21, null]]);
    db.close();
  }
  fs.rmSync(pasta, { recursive: true, force: true });
});
