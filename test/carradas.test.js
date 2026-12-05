import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { criarApp } from '../src/app.js';
import { criarCarradas } from '../src/carradas.js';
import { abrirBanco } from '../src/db.js';
import { resumo, romaneio } from '../src/relatorios.js';
import { recomecarTreinamento } from '../src/treinamento.js';

// O cenário de treino já traz 12 pedidos pagos, 3 deles entregues, e outros ainda na fila do caixa.
function cenario(t) {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-carradas-'));
  const app = criarApp({ pastaDados: pasta, pastaPublica: path.resolve('public'), timers: false, treinamento: true });
  t.after(async () => {
    await app.fechar();
    fs.rmSync(pasta, { recursive: true, force: true });
  });
  const carradas = criarCarradas(app.db, app.vendas);
  const admin = app.db.prepare("SELECT id, papel FROM usuarios WHERE papel = 'admin'").get();
  const lista = () => romaneio(app.db, app.vendas);
  const codigos = (p) => p.itens.map((i) => i.codigo);
  // Um pedido com três móveis e outros de qualquer tamanho.
  const grande = lista().find((p) => p.itens.length === 3);
  const outros = lista().filter((p) => p.id !== grande.id);
  return { ...app, pasta, carradas, admin, lista, codigos, grande, outros };
}

const erro = (status, trecho) => (e) => e.status === status && e.message.includes(trecho);

test('cliente com três móveis: sobem dois, um volta, e só fecha quando o último chega', (t) => {
  const { vendas, carradas, admin, lista, codigos, grande } = cenario(t);
  const [a, b, c] = codigos(grande);
  const primeira = carradas.criar(admin, { entregador: ' João ', moveis: [a, b] });
  assert.equal(primeira.entregador, 'João');
  assert.deepEqual(primeira.pedidos[0].itens.map((i) => i.codigo), [a, b]);
  assert.deepEqual(primeira.pedidos[0].outros.map((i) => i.codigo), [c]);
  assert.equal(primeira.pedidos[0].cobra, true, 'cobra na primeira viagem');
  const naLista = lista().find((p) => p.id === grande.id).itens;
  assert.deepEqual(naLista.map((i) => i.carrada?.na_rua ?? 0), [1, 1, 0]);

  carradas.chegada(admin, primeira.id, { entregues: [a] });
  assert.equal(vendas.pedido(grande.id).entregue, 0);
  assert.deepEqual(vendas.pedido(grande.id).itens.map((i) => Boolean(i.entregue_em)), [true, false, false]);
  assert.throws(() => carradas.criar(admin, { entregador: 'Zé', moveis: [a] }), erro(409, 'já foi entregue'));

  const segunda = carradas.criar(admin, { entregador: 'Zé', moveis: [b, c] });
  assert.equal(segunda.pedidos[0].cobra, false, 'já foi cobrado na primeira');
  carradas.chegada(admin, segunda.id, { entregues: [b, c] });
  assert.equal(vendas.pedido(grande.id).entregue, 1);
  assert.ok(vendas.pedido(grande.id).entregue_em);

  const { na_rua, voltaram, entregadores } = carradas.listar();
  assert.equal(na_rua.length, 0);
  assert.deepEqual(voltaram.map((x) => [x.qtd_entregues, x.qtd_moveis]), [[2, 2], [1, 2]]);
  assert.deepEqual(entregadores, ['João', 'Zé']);
});

test('com o pedido em dois caminhões, só o primeiro cobra, mesmo que volte depois', (t) => {
  const { db, vendas, carradas, admin, codigos, grande } = cenario(t);
  const [a, b, c] = codigos(grande);
  const um = carradas.criar(admin, { entregador: 'João', moveis: [a] });
  const dois = carradas.criar(admin, { entregador: 'Zé', moveis: [b, c] });
  const cobra = (c) => carradas.comPedidos(c.id).pedidos[0].cobra;
  assert.deepEqual([cobra(um), cobra(dois)], [true, false]);
  // Chega um milissegundo depois da saída, como na vida real.
  db.prepare('UPDATE carradas SET saiu_em = saiu_em - 1000').run();
  carradas.chegada(admin, dois.id, { entregues: [b, c] });
  assert.deepEqual([cobra(um), cobra(dois)], [true, false]);
  assert.equal(vendas.pedido(grande.id).entregue, 0);
});

test('caminhão voltou sem entregar nada do pedido: quem cobra é a viagem seguinte', (t) => {
  const { carradas, admin, codigos, grande } = cenario(t);
  const um = carradas.criar(admin, { entregador: 'João', moveis: codigos(grande) });
  carradas.chegada(admin, um.id, { entregues: [] });
  assert.equal(carradas.criar(admin, { entregador: 'Zé', moveis: codigos(grande) }).pedidos[0].cobra, true);
});

test('painel: pagamento na entrega conta como recebido quando chega o primeiro móvel', (t) => {
  const { db, carradas, admin, lista, codigos } = cenario(t);
  const p = lista().find((x) => x.itens.length > 1 && x.pagamentos.some((g) => g.forma === 'entrega'));
  const valor = p.pagamentos.find((g) => g.forma === 'entrega').valor_centavos;
  const antes = resumo(db).entregas;
  const { id } = carradas.criar(admin, { entregador: 'João', moveis: codigos(p) });
  carradas.chegada(admin, id, { entregues: [codigos(p)[0]] });
  const depois = resumo(db).entregas;
  assert.equal(depois.recebido_na_entrega - antes.recebido_na_entrega, valor);
  assert.equal(antes.a_receber - depois.a_receber, valor);
});

test('móvel no caminhão não vai em outra carrada, não é cancelado nem recebe baixa avulsa', (t) => {
  const { vendas, carradas, admin, codigos, grande } = cenario(t);
  const [a, b, c] = codigos(grande);
  const { id } = carradas.criar(admin, { entregador: 'João', moveis: [a] });
  assert.throws(() => carradas.criar(admin, { entregador: 'Zé', moveis: [b, a] }), erro(409, 'João'));
  assert.equal(carradas.listar().na_rua.length, 1, 'a carrada recusada não fica pela metade');
  assert.throws(() => vendas.cancelar(admin, grande.id), erro(409, 'no caminhão'));
  assert.throws(() => vendas.marcarEntrega(admin, grande.id, true), erro(409, 'no caminhão'));
  // O que ficou no galpão o cliente pode vir buscar.
  assert.equal(vendas.marcarEntrega(admin, grande.id, true, [b, c]).entregue, 0);
  assert.throws(() => vendas.marcarEntrega(admin, grande.id, true, [9999]), erro(400, 'não é do pedido'));

  assert.throws(() => carradas.chegada(admin, id, {}), erro(400, 'quais móveis'));
  assert.throws(() => carradas.chegada(admin, id, { entregues: [b] }), erro(400, 'não está na carrada'));
  carradas.chegada(admin, id, { entregues: [a] });
  assert.equal(vendas.pedido(grande.id).entregue, 1);
  assert.throws(() => carradas.chegada(admin, id, { entregues: [a] }), erro(409, 'já foi conferida'));

  // Baixa errada: desmarca só aquele móvel, e a carrada acompanha.
  assert.equal(vendas.marcarEntrega(admin, grande.id, false, [a]).entregue, 0);
  assert.equal(vendas.pedido(grande.id).itens.filter((i) => i.entregue_em).length, 2);
  assert.equal(carradas.listar().voltaram[0].qtd_entregues, 0);
});

test('muda a carga de um caminhão que já saiu, sem trocar o número', (t) => {
  const { carradas, admin, codigos, grande, outros } = cenario(t);
  const [a, b, c] = codigos(grande);
  const [x] = codigos(outros[0]);
  const { id } = carradas.criar(admin, { entregador: 'João', moveis: [a, b] });
  const outra = carradas.criar(admin, { entregador: 'Zé', moveis: [x] });
  assert.throws(() => carradas.alterar(admin, id, { entregador: 'João', moveis: [a, x] }), erro(409, 'Zé'));
  assert.equal(carradas.comPedidos(id).qtd_moveis, 2, 'mudança recusada não mexe na carga');
  carradas.desfazer(admin, outra.id);

  const nova = carradas.alterar(admin, id, { entregador: 'Pedro', moveis: [a, c, x] });
  assert.deepEqual([nova.id, nova.entregador, nova.qtd_moveis], [id, 'Pedro', 3]);
  carradas.chegada(admin, id, { entregues: [a, c, x] });
  assert.throws(() => carradas.alterar(admin, id, { entregador: 'Pedro', moveis: [a] }), erro(409, 'já foi conferida'));
});

test('carrada só aceita móvel pago, e precisa de entregador', (t) => {
  const { db, carradas, admin, codigos, grande } = cenario(t);
  const esperando = db.prepare(`SELECT movel_codigo AS n FROM itens i JOIN pedidos p ON p.id = i.pedido_id WHERE p.status = 'aguardando'`).get().n;
  assert.throws(() => carradas.criar(admin, { entregador: '', moveis: codigos(grande) }), erro(400, 'entregador'));
  assert.throws(() => carradas.criar(admin, { entregador: 'João', moveis: [] }), erro(400, 'pelo menos um'));
  assert.throws(() => carradas.criar(admin, { entregador: 'João', moveis: [esperando] }), erro(409, 'pedido pago'));
});

test('saída cancelada libera os móveis, e o treino recomeça mesmo com carradas', (t) => {
  const { db, vendas, pasta, carradas, admin, lista, codigos, grande } = cenario(t);
  const { id } = carradas.criar(admin, { entregador: 'João', moveis: codigos(grande) });
  carradas.desfazer(admin, id);
  assert.throws(() => carradas.chegada(admin, id, { entregues: [] }), erro(409, 'desfeita'));
  assert.equal(lista().find((p) => p.id === grande.id).itens[0].carrada, null);
  carradas.criar(admin, { entregador: 'Zé', moveis: codigos(grande) });

  recomecarTreinamento(db, vendas, pasta);
  assert.deepEqual(carradas.listar(), { na_rua: [], voltaram: [], entregadores: [] });
});

test('banco antigo, com a entrega por pedido, é convertido para entrega por móvel', (t) => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-migra-'));
  const arquivo = path.join(pasta, 'bazar.db');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  abrirBanco(arquivo).close();
  const antigo = new DatabaseSync(arquivo);
  antigo.exec(`
    ALTER TABLE itens DROP COLUMN entregue_em;
    DROP TABLE carrada_itens;
    CREATE TABLE carrada_pedidos (carrada_id INTEGER, pedido_id INTEGER, entregue INTEGER);
    INSERT INTO moveis (codigo, status, atualizado_em) VALUES (1, 'vendido', 1), (2, 'vendido', 1), (3, 'vendido', 1);
    INSERT INTO pedidos (id, vendedor_id, status, criado_em, pago_em, entregue, entregue_em) VALUES (1, 1, 'pago', 1, 5, 1, 9), (2, 1, 'pago', 1, 5, 0, NULL);
    INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (1, 1, 100), (1, 2, 100), (2, 3, 100);
    INSERT INTO carradas (id, entregador, saiu_em, criada_por) VALUES (1, 'João', 7, 1);
    INSERT INTO carrada_pedidos VALUES (1, 1, 1), (1, 2, NULL);`);
  antigo.close();

  for (let vez = 0; vez < 2; vez++) {
    const db = abrirBanco(arquivo);
    assert.deepEqual(db.prepare('SELECT entregue_em AS e FROM itens ORDER BY movel_codigo').all().map((l) => l.e), [9, 9, null]);
    assert.deepEqual(db.prepare('SELECT movel_codigo AS m, entregue AS e FROM carrada_itens ORDER BY m').all().map((l) => [l.m, l.e]),
      [[1, 1], [2, 1], [3, null]]);
    db.close();
  }
});

test('banco que já teve a tabela de pagamentos recriada abre e aceita "pagar depois"', (t) => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-migra-'));
  const arquivo = path.join(pasta, 'bazar.db');
  t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
  abrirBanco(arquivo).close();
  const antigo = new DatabaseSync(arquivo);
  antigo.exec(`
    DROP TABLE pagamentos;
    CREATE TABLE "pagamentos" (
      id INTEGER PRIMARY KEY, pedido_id INTEGER NOT NULL, forma TEXT NOT NULL CHECK (forma IN ('dinheiro', 'pix', 'cartao', 'entrega')),
      valor_centavos INTEGER NOT NULL, caixa_id INTEGER NOT NULL, criado_em INTEGER NOT NULL);
    INSERT INTO pagamentos VALUES (1, 1, 'pix', 500, 1, 1);`);
  antigo.close();
  const db = abrirBanco(arquivo);
  db.exec("INSERT INTO pagamentos VALUES (2, 1, 'depois', 300, 1, 1)");
  assert.equal(db.prepare('SELECT SUM(valor_centavos) AS s FROM pagamentos').get().s, 800);
  db.close();
});
