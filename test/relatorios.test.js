import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from '../src/db.js';
import { resumo, diaDe, movimentosGaveta } from '../src/relatorios.js';

// Um pedido pago em cada dia; o do dia 1 ficou com parte para "pagar depois", que o cliente pagou no dia 2.
test('resumo separa o dinheiro por dia; estoque e previsão continuam do bazar inteiro', () => {
  const db = abrirBanco(':memory:');
  const dia1 = new Date(2026, 11, 1, 23, 50).getTime();
  const dia2 = new Date(2026, 11, 2, 0, 10).getTime();
  const caixa = Number(db.prepare(`INSERT INTO usuarios (nome, pin, papel) VALUES ('Carla', 'x', 'caixa')`).run().lastInsertRowid);
  const tipo = db.prepare('SELECT id FROM tipos LIMIT 1').get().id;

  function venda(codigo, preco, quando, pagamentos) {
    const id = Number(db.prepare(`INSERT INTO pedidos (vendedor_id, status, criado_em, finalizado_em, pago_em, caixa_id)
      VALUES (?, 'pago', ?, ?, ?, ?)`).run(caixa, quando, quando, quando, caixa).lastInsertRowid);
    db.prepare(`INSERT INTO moveis (codigo, tipo_id, preco_centavos, status, pedido_id, atualizado_em) VALUES (?, ?, ?, 'vendido', ?, ?)`)
      .run(codigo, tipo, preco, id, quando);
    db.prepare('INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (?, ?, ?)').run(id, codigo, preco);
    for (const [forma, valor, em] of pagamentos) {
      db.prepare('INSERT INTO pagamentos (pedido_id, forma, valor_centavos, caixa_id, criado_em) VALUES (?, ?, ?, ?, ?)')
        .run(id, forma, valor, caixa, em ?? quando);
    }
  }
  venda(1, 10000, dia1, [['dinheiro', 6000], ['pix', 4000, dia2]]);
  venda(2, 25000, dia2, [['dinheiro', 20000], ['entrega', 5000]]);
  db.prepare(`INSERT INTO moveis (codigo, tipo_id, preco_centavos, status, atualizado_em) VALUES (3, ?, 7000, 'disponivel', ?)`).run(tipo, dia2);

  const ontem = resumo(db, { dia: diaDe(dia1) });
  assert.equal(ontem.dia, '2026-12-01');
  assert.deepEqual([ontem.formas.dinheiro, ontem.formas.pix, ontem.formas.total], [6000, 0, 6000]);
  assert.equal(ontem.caixas[0].dinheiro, 6000);
  assert.equal(ontem.pedidos.pago, 1);
  assert.equal(ontem.vendedores[0].total, 10000);

  const hoje = resumo(db, { dia: '2026-12-02' });
  assert.deepEqual([hoje.formas.dinheiro, hoje.formas.pix, hoje.formas.entrega, hoje.formas.total], [20000, 4000, 5000, 29000]);
  assert.equal(hoje.entregas.a_receber, 5000);
  assert.equal(hoje.pedidos.pago, 1);

  const tudo = resumo(db);
  assert.equal(tudo.dia, null);
  assert.equal(tudo.formas.total, 35000);
  assert.deepEqual(tudo.dias, [{ dia: '2026-12-01', total: 6000 }, { dia: '2026-12-02', total: 29000 }]);
  for (const r of [ontem, hoje, tudo]) {
    assert.equal(r.previsao.vendido, 35000, 'a previsão é sempre do bazar inteiro');
    assert.equal(r.previsao.total, 42000);
    assert.equal(r.moveis.vendido, 2);
  }
  assert.equal(resumo(db, { dia: 'lixo' }).dia, null, 'dia inválido mostra todos os dias');
});

test('sangria sai da gaveta do caixa no dia em que foi feita; cancelada volta a contar', async () => {
  const { criarSangrias } = await import('../src/sangrias.js');
  const { montarSangria } = await import('../src/cupom.js');
  const db = abrirBanco(':memory:');
  const admin = db.prepare(`SELECT id, papel FROM usuarios WHERE papel = 'admin'`).get();
  const novo = (nome) => ({ id: Number(db.prepare(`INSERT INTO usuarios (nome, pin, papel) VALUES (?, 'x', 'caixa')`).run(nome).lastInsertRowid), papel: 'caixa' });
  const carla = novo('Carla');
  const dani = novo('Dani');
  const agora = Date.now();
  const pedido = Number(db.prepare(`INSERT INTO pedidos (vendedor_id, status, criado_em, pago_em, caixa_id) VALUES (?, 'pago', ?, ?, ?)`)
    .run(carla.id, agora, agora, carla.id).lastInsertRowid);
  db.prepare(`INSERT INTO pagamentos (pedido_id, forma, valor_centavos, caixa_id, criado_em) VALUES (?, 'dinheiro', 80000, ?, ?)`).run(pedido, carla.id, agora);

  const sangrias = criarSangrias(db);
  assert.throws(() => sangrias.criar(carla, { valor_centavos: 0 }), /valor/);
  assert.throws(() => sangrias.criar(carla, { caixa_id: dani.id, valor_centavos: 100 }), /seu caixa/, 'caixa não mexe na gaveta de outro');
  const s = sangrias.criar(carla, { valor_centavos: 50000, observacao: '  Entregue para a Lia ' });
  assert.deepEqual([s.caixa_nome, s.feita_por_nome, s.observacao], ['Carla', 'Carla', 'Entregue para a Lia']);
  sangrias.criar(admin, { caixa_id: dani.id, valor_centavos: 2000 });

  const hoje = resumo(db, { dia: diaDe(agora) });
  const c = hoje.caixas.find((x) => x.nome === 'Carla');
  assert.deepEqual([c.dinheiro, c.sangria, c.gaveta], [80000, 50000, 30000]);
  assert.equal(hoje.caixas.find((x) => x.nome === 'Dani').gaveta, -2000, 'caixa sem venda no dia também aparece');
  assert.deepEqual([hoje.formas.sangria, hoje.formas.gaveta, hoje.formas.total], [52000, 28000, 80000], 'sangria não muda o total vendido');
  assert.equal(resumo(db, { dia: '2020-01-01' }).formas.sangria, 0);
  assert.equal(sangrias.listar({ dia: diaDe(agora) }).sangrias.length, 2);

  sangrias.cancelar(admin, s.id);
  assert.throws(() => sangrias.cancelar(admin, s.id), /já foi cancelada/);
  assert.equal(resumo(db).caixas.find((x) => x.nome === 'Carla').gaveta, 80000);

  const cupom = montarSangria(sangrias.exigir(s.id), { nome_evento: 'Bazar' }).toString('latin1');
  assert.match(cupom, /SANGRIA/);
  assert.match(cupom, /R\$ 500,00/);
  assert.match(cupom, /CANCELADA/);
  assert.match(cupom, /Recebido por/);
});

test('movimentos da gaveta seguem a ordem de registro mesmo se o relógio voltar, e somam o "na gaveta"', () => {
  const db = abrirBanco(':memory:');
  const caixa = Number(db.prepare(`INSERT INTO usuarios (nome, pin, papel) VALUES ('Carla', 'x', 'caixa')`).run().lastInsertRowid);
  const as = (h) => new Date(2026, 11, 4, h).getTime();
  const historico = (quando, acao, detalhe) => db.prepare('INSERT INTO historico (quando, usuario_id, acao, detalhe) VALUES (?, ?, ?, ?)')
    .run(quando, caixa, acao, JSON.stringify(detalhe));
  function venda(quando, valor, forma = 'dinheiro') {
    const id = Number(db.prepare(`INSERT INTO pedidos (vendedor_id, status, criado_em, pago_em, caixa_id) VALUES (?, 'pago', ?, ?, ?)`)
      .run(caixa, quando, quando, caixa).lastInsertRowid);
    db.prepare('INSERT INTO pagamentos (pedido_id, forma, valor_centavos, caixa_id, criado_em) VALUES (?, ?, ?, ?, ?)')
      .run(id, forma, valor, caixa, quando);
    historico(quando + 5, 'pagou', { pedido: id });
    return id;
  }
  const a = venda(as(9), 10000);
  venda(as(10), 7000, 'pix');
  const s = Number(db.prepare('INSERT INTO sangrias (caixa_id, valor_centavos, feita_por, criado_em) VALUES (?, 10000, ?, ?)')
    .run(caixa, caixa, as(11)).lastInsertRowid);
  historico(as(11), 'sangria', { sangria: s });
  const b = venda(as(8), 3000); // o relógio voltou 3 horas

  const lista = movimentosGaveta(db, { dia: '2026-12-04' });
  assert.deepEqual(lista.map((m) => [m.pedido ?? `s${m.sangria}`, m.valor]), [[a, 10000], [`s${s}`, -10000], [b, 3000]]);
  assert.equal(lista.reduce((soma, m) => soma + m.valor, 0), resumo(db, { dia: '2026-12-04' }).caixas[0].gaveta);
  assert.deepEqual(movimentosGaveta(db, { dia: '2026-12-05' }), []);
});
