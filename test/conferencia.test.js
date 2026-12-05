import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApp } from '../src/app.js';
import { abrirBanco } from '../src/db.js';

let app;
let base;
let pasta;
let cookie = '';

before(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-conferencia-'));
  app = criarApp({ pastaDados: pasta, pastaPublica: path.resolve('public'), timers: false });
  await new Promise((resolve) => app.servidor.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.servidor.address().port}`;
  const { usuarios } = await (await fetch(`${base}/api/login/usuarios`)).json();
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario_id: usuarios.find((u) => u.papel === 'admin').id, pin: '1234' }),
  });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

after(async () => {
  await app.fechar();
  fs.rmSync(pasta, { recursive: true, force: true });
});

async function req(metodo, url, corpo) {
  const r = await fetch(base + url, {
    method: metodo,
    headers: { Cookie: cookie, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, dados: await r.json() };
}
const ok = (r) => {
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  return r.dados;
};
const movel = async (n) => ok(await req('GET', `/api/moveis/${n}`));

test('conferência: achar, repetir, desfazer e marcar o que não foi achado', async () => {
  ok(await req('POST', '/api/admin/etiquetas', { quantidade: 6 }));
  const { tipos } = ok(await req('GET', '/api/config'));
  ok(await req('POST', '/api/admin/moveis/lote', { de: 1, ate: 4, tipo_id: tipos[0].id, preco_centavos: 15000 }));

  // Achou o 1: fica marcado. Digitou o 1 de novo: avisa que já tinha sido achado.
  const primeiro = ok(await req('POST', '/api/admin/conferencia/moveis/1'));
  assert.ok(primeiro.movel.conferido_em);
  assert.equal(primeiro.ja_conferido_em, null);
  const repetido = ok(await req('POST', '/api/admin/conferencia/moveis/1'));
  assert.equal(repetido.ja_conferido_em, primeiro.movel.conferido_em);

  // Etiqueta que não existe.
  const fora = await req('POST', '/api/admin/conferencia/moveis/999');
  assert.equal(fora.status, 404);
  assert.match(fora.dados.erro, /999 não existe/);

  // Achou o 2 e o 5 (este sem cadastro); o 2 foi engano e é desfeito.
  ok(await req('POST', '/api/admin/conferencia/moveis/2'));
  ok(await req('POST', '/api/admin/conferencia/moveis/5'));
  ok(await req('DELETE', '/api/admin/conferencia/moveis/2'));
  assert.equal((await movel(2)).conferido_em, null);
  assert.equal((await movel(5)).status, 'sem_cadastro');

  // O 3 não foi achado: sai da venda e da previsão, mas guarda tipo e preço. O 4 está reservado e não muda.
  const resumo = async () => ok(await req('GET', '/api/relatorios/resumo'));
  assert.equal((await resumo()).previsao.total, 60000);
  ok(await req('POST', '/api/admin/conferencia/moveis/3/nao-achado'));
  const tres = await movel(3);
  assert.equal(tres.status, 'nao_achado');
  assert.equal(tres.preco_centavos, 15000);
  const semTres = await resumo();
  assert.equal(semTres.previsao.total, 45000);
  assert.equal(semTres.previsao.nao_achados, 1);
  assert.equal(semTres.tipos[0].total, 3);
  assert.equal(semTres.tipos[0].valor_total, 45000);
  const venda = await req('POST', '/api/rascunho/itens', { codigo: 3 });
  assert.equal(venda.status, 409);
  assert.match(venda.dados.erro, /não achado/);
  assert.equal((await req('POST', '/api/admin/conferencia/moveis/3/nao-achado')).status, 409);
  // O cadastro em lote não traz de volta sem querer.
  assert.deepEqual(ok(await req('POST', '/api/admin/moveis/lote', { de: 3, ate: 3, tipo_id: tipos[0].id, preco_centavos: 1 })).pulados, [3]);
  ok(await req('POST', '/api/rascunho/itens', { codigo: 4 }));
  assert.equal((await req('POST', '/api/admin/conferencia/moveis/4/nao-achado')).status, 409);

  // "Terminei": marca os disponíveis que ninguém achou (o 2), deixa o achado (1) e o reservado (4).
  const { codigos } = ok(await req('POST', '/api/admin/conferencia/terminar'));
  assert.deepEqual(codigos, [2]);
  assert.equal((await movel(1)).status, 'disponivel');
  assert.equal((await movel(4)).status, 'reservado');

  // Apareceu depois: digitar o número põe de volta à venda. Salvar o cadastro também.
  const voltou = ok(await req('POST', '/api/admin/conferencia/moveis/3'));
  assert.equal(voltou.voltou, true);
  assert.equal(voltou.movel.status, 'disponivel');
  assert.equal(voltou.movel.preco_centavos, 15000);
  assert.equal(ok(await req('PUT', '/api/admin/moveis/2', { preco_centavos: 9000 })).status, 'disponivel');

  ok(await req('POST', '/api/admin/conferencia/recomecar'));
  assert.equal((await movel(1)).conferido_em, null);
});

test('conferência é só do administrador', async () => {
  const anonimo = await fetch(`${base}/api/admin/conferencia/moveis/1`, { method: 'POST' });
  assert.equal(anonimo.status, 401);
});

test('banco antigo ganha a coluna da conferência sem perder nada', () => {
  const arquivo = path.join(pasta, 'antigo.db');
  const velho = abrirBanco(arquivo);
  velho.exec('ALTER TABLE moveis DROP COLUMN conferido_em');
  velho.prepare('INSERT INTO moveis (codigo, atualizado_em) VALUES (7, 1)').run();
  velho.close();
  const db = abrirBanco(arquivo);
  assert.deepEqual(db.prepare('SELECT codigo, conferido_em FROM moveis').all().map((r) => ({ ...r })), [{ codigo: 7, conferido_em: null }]);
  db.close();
});

test('banco antigo passa a aceitar "não achado" sem perder móveis nem vendas', () => {
  const arquivo = path.join(pasta, 'antigo2.db');
  const velho = abrirBanco(arquivo);
  // Recria a tabela como era antes, com uma venda apontando para o móvel.
  const { sql } = velho.prepare("SELECT sql FROM sqlite_master WHERE name = 'moveis'").get();
  velho.exec('PRAGMA foreign_keys = OFF');
  velho.exec(`DROP TABLE moveis; ${sql.replace(", 'nao_achado'", '')}`);
  velho.exec('PRAGMA foreign_keys = ON');
  velho.exec(`INSERT INTO pedidos (id, vendedor_id, status, criado_em) VALUES (1, 1, 'pago', 1);
              INSERT INTO moveis (codigo, tipo_id, preco_centavos, status, pedido_id, atualizado_em) VALUES (7, 1, 500, 'vendido', 1, 1), (8, 1, 900, 'disponivel', NULL, 1);
              INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (1, 7, 500)`);
  assert.throws(() => velho.exec("UPDATE moveis SET status = 'nao_achado' WHERE codigo = 8"), /CHECK/);
  velho.close();

  for (let vez = 0; vez < 2; vez++) {
    const db = abrirBanco(arquivo);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM moveis').get().n, 2);
    assert.equal(db.prepare('SELECT m.status FROM itens i JOIN moveis m ON m.codigo = i.movel_codigo').get().status, 'vendido');
    db.exec("UPDATE moveis SET status = 'nao_achado' WHERE codigo = 8");
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.throws(() => db.exec('DELETE FROM moveis WHERE codigo = 7'), /FOREIGN KEY/);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_moveis_pedido'").get());
    db.close();
  }
});
