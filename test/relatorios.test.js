import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from '../src/db.js';
import { resumo, diaDe } from '../src/relatorios.js';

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
