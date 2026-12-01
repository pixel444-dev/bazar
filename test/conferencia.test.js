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

test('conferência: achar, repetir, desfazer e tirar do cadastro o que não existe', async () => {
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

  // O 3 não existe: sai do cadastro sozinho. O 4 está reservado e não pode sair.
  ok(await req('POST', '/api/admin/conferencia/moveis/3/tirar'));
  const tres = await movel(3);
  assert.equal(tres.status, 'sem_cadastro');
  assert.equal(tres.tipo_id, null);
  assert.equal(tres.preco_centavos, null);
  ok(await req('POST', '/api/rascunho/itens', { codigo: 4 }));
  assert.equal((await req('POST', '/api/admin/conferencia/moveis/4/tirar')).status, 409);

  // "Terminei": tira os disponíveis que ninguém achou (o 2), deixa o achado (1) e o reservado (4).
  const { codigos } = ok(await req('POST', '/api/admin/conferencia/tirar-nao-achados'));
  assert.deepEqual(codigos, [2]);
  assert.equal((await movel(1)).status, 'disponivel');
  assert.equal((await movel(4)).status, 'reservado');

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
