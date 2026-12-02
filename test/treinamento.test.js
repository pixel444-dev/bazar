import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApp } from '../src/app.js';
import { montarCupom } from '../src/cupom.js';

let treino;
let real;
const pastas = [];

async function ligar(treinamento) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), treinamento ? 'bazar-treino-' : 'bazar-real-'));
  pastas.push(pasta);
  const app = criarApp({ pastaDados: pasta, pastaPublica: path.resolve('public'), timers: false, treinamento });
  await new Promise((resolve) => app.servidor.listen(0, '127.0.0.1', resolve));
  return { app, pasta, base: `http://127.0.0.1:${app.servidor.address().port}` };
}

before(async () => {
  treino = await ligar(true);
  real = await ligar(false);
});

after(async () => {
  await treino.app.fechar();
  await real.app.fechar();
  for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
});

async function entrar(base, nome, pin) {
  const { usuarios } = await (await fetch(`${base}/api/login/usuarios`)).json();
  const u = usuarios.find((x) => x.nome === nome);
  assert.ok(u, `usuário ${nome} existe`);
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario_id: u.id, pin }),
  });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}

const contar = (db, sql) => db.prepare(sql).get().n;

test('a central de treino já nasce com equipe, estoque e vendas de mentira', async () => {
  const db = treino.app.db;
  assert.equal(contar(db, "SELECT COUNT(*) n FROM moveis WHERE status = 'sem_cadastro'"), 20);
  assert.ok(contar(db, "SELECT COUNT(*) n FROM moveis WHERE status = 'disponivel'") >= 80);
  assert.equal(contar(db, "SELECT COUNT(*) n FROM pedidos WHERE status = 'pago'"), 12);
  assert.equal(contar(db, "SELECT COUNT(*) n FROM pedidos WHERE status = 'aguardando'"), 3);
  assert.equal(contar(db, "SELECT COUNT(*) n FROM pedidos WHERE status = 'expirado'"), 1);
  for (const forma of ['dinheiro', 'pix', 'cartao', 'entrega', 'depois']) {
    assert.ok(contar(db, `SELECT COUNT(*) n FROM pagamentos WHERE forma = '${forma}'`) > 0, forma);
  }
  const usuarios = await (await fetch(`${treino.base}/api/login/usuarios`)).json();
  assert.equal(usuarios.treinamento, true);
  assert.match(usuarios.nome_evento, /TREINAMENTO/);

  // A central de verdade continua vazia e sem a marca de treino.
  assert.equal(contar(real.app.db, 'SELECT COUNT(*) n FROM moveis'), 0);
  assert.equal((await (await fetch(`${real.base}/api/login/usuarios`)).json()).treinamento, false);
});

test('PINs do treino funcionam e o login usa outro cookie', async () => {
  const cookie = await entrar(treino.base, 'Ana', '1111');
  assert.match(cookie, /^sid_treino=/);
  await entrar(treino.base, 'Caixa 1', '2222');
  const config = await (await fetch(`${treino.base}/api/config`, { headers: { Cookie: cookie } })).json();
  assert.equal(config.treinamento, true);
  assert.equal(config.cupom_na_central, true, 'o treino imprime na térmica da central');

  // O login da central de verdade não vale no treino (e vice-versa).
  const cookieReal = await entrar(real.base, 'Admin', '1234');
  assert.match(cookieReal, /^sid=/);
  assert.equal((await fetch(`${treino.base}/api/eu`, { headers: { Cookie: cookieReal } })).status, 401);
});

test('o cupom do treino sai marcado como sem valor', () => {
  const p = treino.app.vendas.exigirPedido(1);
  const texto = (config) => montarCupom(p, config).toString('latin1');
  assert.match(texto({ nome_evento: 'X', treinamento: true }), /TREINO - SEM VALOR/);
  assert.doesNotMatch(texto({ nome_evento: 'X' }), /TREINO/);
});

test('o backup do treino nunca vai para o pendrive', () => {
  const pendrive = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-pendrive-'));
  pastas.push(pendrive);
  treino.app.catalogo.salvarConfig({ backup_pasta: pendrive });
  const b = treino.app.backup.fazer();
  assert.equal(b.extra, null);
  assert.deepEqual(fs.readdirSync(pendrive), []);
});

test('Recomeçar treinamento volta ao cenário de exemplo; na central de verdade não existe', async () => {
  const admin = await entrar(treino.base, 'Admin', '1234');
  const db = treino.app.db;
  db.prepare("UPDATE moveis SET preco_centavos = 1, status = 'disponivel' WHERE codigo = 121").run();
  treino.app.catalogo.criarUsuario({ nome: 'Fulano', pin: '9999', papel: 'vendedor' });
  fs.writeFileSync(path.join(treino.pasta, 'comprovantes', 'pedido-1-foto.jpg'), 'x');

  const r = await fetch(`${treino.base}/api/admin/treinamento/recomecar`, { method: 'POST', headers: { Cookie: admin } });
  assert.equal(r.status, 200);
  assert.equal(contar(db, "SELECT COUNT(*) n FROM usuarios WHERE nome = 'Fulano'"), 0);
  assert.equal(db.prepare('SELECT status FROM moveis WHERE codigo = 121').get().status, 'sem_cadastro');
  assert.equal(contar(db, "SELECT COUNT(*) n FROM pedidos WHERE status = 'pago'"), 12);
  assert.equal(contar(db, 'SELECT COUNT(*) n FROM sessoes'), 0, 'todo mundo entra de novo');
  assert.deepEqual(fs.readdirSync(path.join(treino.pasta, 'comprovantes')), []);
  await entrar(treino.base, 'Admin', '1234');

  const adminReal = await entrar(real.base, 'Admin', '1234');
  const r2 = await fetch(`${real.base}/api/admin/treinamento/recomecar`, { method: 'POST', headers: { Cookie: adminReal } });
  assert.equal(r2.status, 403);
});

test('a central de treino se recusa a abrir a pasta de dados reais', () => {
  const pastaReal = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-dados-reais-'));
  pastas.push(pastaReal);
  for (const dados of [pastaReal, path.join(pastaReal, 'sub'), path.dirname(pastaReal)]) {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js', '--treinamento', '--dados', dados, '--porta', '0'], {
      env: { ...process.env, BAZAR_DADOS: pastaReal }, encoding: 'utf8', timeout: 20_000,
    });
    assert.equal(r.status, 2, `${dados}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /não pode usar a pasta/);
  }
  assert.deepEqual(fs.readdirSync(pastaReal), [], 'nada foi criado na pasta real');
});
