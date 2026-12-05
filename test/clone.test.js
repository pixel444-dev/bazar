import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApp } from '../src/app.js';
import { ARQUIVO_MUDOU } from '../src/clone.js';

let pasta;
let dados;
let pendrive;
let app;
let base;
let desligou = 0;
let cookie;

async function req(metodo, url, corpo, servidor = base) {
  const r = await fetch(servidor + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Cookie: cookie ?? '' },
    body: corpo && JSON.stringify(corpo),
  });
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  return { status: r.status, dados: await r.json() };
}

before(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-clone-'));
  dados = path.join(pasta, 'central');
  pendrive = path.join(pasta, 'pendrive com espaço');
  app = criarApp({ pastaDados: dados, pastaPublica: path.resolve('public'), timers: false, aoMudarDeComputador: () => { desligou++; } });
  await new Promise((resolve) => app.servidor.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.servidor.address().port}`;
  const { usuarios } = (await req('GET', '/api/login/usuarios')).dados;
  await req('POST', '/api/login', { usuario_id: usuarios[0].id, pin: '1234' });
  await req('POST', '/api/admin/etiquetas', { quantidade: 7 });
  fs.writeFileSync(path.join(dados, 'comprovantes', 'pedido-1-1.jpg'), 'foto');
});

after(async () => {
  await app.fechar();
  fs.rmSync(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// Liga uma central de verdade, do jeito que o iniciar.bat liga, e devolve quando ela responder ou sair.
async function ligar(raiz, args = []) {
  const node = process.platform === 'win32' ? path.join(raiz, 'node.exe') : process.execPath;
  const p = spawn(node, ['--disable-warning=ExperimentalWarning', 'server.js', '--porta', '0', ...args], { cwd: raiz });
  let saida = '';
  const codigo = new Promise((resolve) => p.on('exit', resolve));
  const porta = new Promise((resolve) => {
    const ler = (d) => {
      saida += d;
      if (saida.includes('NÃO FECHE')) resolve(true);
    };
    p.stdout.on('data', ler);
    p.stderr.on('data', ler);
  });
  const ligou = await Promise.race([porta, codigo.then(() => false)]);
  if (ligou) p.kill();
  return { ligou, codigo: await codigo, saida };
}

test('só aceita uma pasta que existe, fora da pasta da central', async () => {
  for (const ruim of ['', 'pendrive', path.resolve('copia'), path.join(dados, 'copia')]) {
    assert.equal((await req('POST', '/api/admin/clone', { pasta: ruim })).status, 400, ruim);
  }
});

test('a cópia liga sozinha com todos os dados e a central segue funcionando', async () => {
  const r = await req('POST', '/api/admin/clone', { pasta: pendrive });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.moveis, 7);
  const copia = r.dados.pasta;
  assert.equal(fs.readFileSync(path.join(copia, 'data', 'comprovantes', 'pedido-1-1.jpg'), 'utf8'), 'foto');

  const ligada = await ligar(copia);
  assert.ok(ligada.ligou, ligada.saida);
  // A cópia abriu os dados dela, e não criou um banco vazio em outro lugar.
  assert.ok(ligada.saida.includes(path.join(copia, 'data')), ligada.saida);
  const clonada = criarApp({ pastaDados: path.join(copia, 'data'), pastaPublica: path.resolve('public'), timers: false });
  assert.equal(clonada.db.prepare('SELECT COUNT(*) AS n FROM moveis').get().n, 7);
  clonada.db.close();

  assert.equal(desligou, 0);
  assert.equal((await req('POST', '/api/admin/etiquetas', { quantidade: 1 })).status, 200);
});

test('mudando de computador, a central antiga para de vender e não liga mais', async () => {
  const r = await req('POST', '/api/admin/clone', { pasta: pendrive, desligar: true });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.moveis, 8, 'leva o que mudou desde a cópia anterior');
  assert.equal((await req('POST', '/api/admin/etiquetas', { quantidade: 1 })).status, 503);
  assert.equal(desligou, 1);

  const antiga = await ligar(r.dados.pasta, ['--dados', dados]);
  assert.equal(antiga.codigo, 2);
  assert.match(antiga.saida, /MUDOU PARA OUTRO COMPUTADOR/);
  assert.ok(!fs.existsSync(path.join(r.dados.pasta, 'data', ARQUIVO_MUDOU)), 'a central nova liga normalmente');
});
