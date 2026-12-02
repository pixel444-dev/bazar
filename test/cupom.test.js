import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarCupom, montarTeste, linhaValor, quebrar, paraImpressora, COLUNAS } from '../src/cupom.js';

const pedido = {
  id: 47, status: 'pago', pago_em: Date.UTC(2026, 10, 30, 15, 0), total_centavos: 135000, troco_centavos: 5000,
  itens: [
    { codigo: 7, tipo_nome: 'Guarda-roupa', descricao: 'casal 6 portas com espelho e gavetas', preco_centavos: 95000 },
    { codigo: 123, tipo_nome: 'Cômoda', descricao: '', preco_centavos: 40000 },
  ],
  pagamentos: [
    { forma: 'dinheiro', valor_centavos: 35000 },
    { forma: 'entrega', valor_centavos: 100000 },
  ],
  cliente_nome: 'João da Conceição', telefone: '11987654321',
  rua: 'Rua das Acácias', numero: '120', complemento: 'fundos', bairro: 'Jardim São José', cidade_nome: 'Itapecerica',
  vendedor_nome: 'Ana', caixa_nome: 'Márcio',
};

// Tira os comandos ESC/POS e devolve só as linhas de texto impressas.
function linhasImpressas(buf) {
  const texto = buf.toString('latin1')
    .replace(/\x1b@|\x1c\.|\x1bt.|\x1b3.|\x1b2|\x1ba.|\x1bE.|\x1d!.|\x1bd.|\x1dVB./gs, '');
  return texto.split('\n');
}

const config = { nome_evento: 'Bazar de Móveis', telefone_loja: '(11) 9 1234-5678' };

test('cupom cabe em 32 colunas e sai sem acentos', () => {
  const buf = montarCupom(pedido, config);
  const linhas = linhasImpressas(buf);
  for (const l of linhas) assert.ok(l.length <= COLUNAS, `linha passou de ${COLUNAS} colunas: "${l}"`);
  const tudo = linhas.join('\n');
  assert.match(tudo, /^ *Bazar de Moveis$/m);
  assert.match(tudo, /^ *\d\d\/\d\d\/26 \d\d:\d\d$/m);
  assert.match(tudo, /Joao da Conceicao/);
  assert.match(tudo, /Comoda/);
  assert.match(tudo, /^Dinheiro +R\$ 350,00$/m);
  assert.match(tudo, /^Troco \(de R\$ 400,00\) +R\$ 50,00$/m);
  assert.match(tudo, /^PAGAR AO ENTREGADOR +R\$ 1\.000,00$/m);
  assert.ok(!/^Na entrega/m.test(tudo), 'o valor da entrega só aparece na linha em destaque');
  assert.match(tudo, /^Duvidas: \(11\) 9 1234-5678$/m);
  assert.match(tudo, /\(11\) 9-8765-4321/);
  // A MTP-II some com letras acentuadas (e as seguintes): nenhum byte acima de 127 pode ir no texto.
  assert.ok(linhas.every((l) => /^[\x20-\x7e]*$/.test(l)), 'só ASCII');
  assert.ok(!tudo.includes('?'));
});

test('pagar depois sai em destaque com o valor que falta', () => {
  const p = { ...pedido, troco_centavos: 0, pagamentos: [{ forma: 'pix', valor_centavos: 35000 }, { forma: 'depois', valor_centavos: 100000 }] };
  const linhas = linhasImpressas(montarCupom(p, config));
  for (const l of linhas) assert.ok(l.length <= COLUNAS, `linha passou de ${COLUNAS} colunas: "${l}"`);
  const tudo = linhas.join('\n');
  assert.match(tudo, /^Pix +R\$ 350,00$/m);
  assert.match(tudo, /^FALTA PAGAR +R\$ 1\.000,00$/m);
  assert.ok(!/^Pagar depois/m.test(tudo), 'o valor só aparece na linha em destaque');
  assert.match(tudo, /Movel separado no seu nome/);
});

test('número do pedido sai em letra grande e centralizado', () => {
  const texto = montarCupom(pedido, config).toString('latin1');
  assert.ok(texto.includes('\x1d!\x11Pedido #47\n\x1d!\x00'), 'Pedido #47 em letra dupla');
  assert.ok(texto.lastIndexOf('\x1ba\x01', texto.indexOf('Pedido #47')) > texto.lastIndexOf('\x1ba\x00', texto.indexOf('Pedido #47')), 'centralizado');
  assert.doesNotMatch(texto, /NAO PAGO/);
  const naoPago = linhasImpressas(montarCupom({ ...pedido, status: 'aberto', pago_em: null }, config));
  assert.ok(naoPago.includes('NAO PAGO'));
  // Em letra dupla cabem 16 colunas: números grandes ainda cabem numa linha só.
  const grande = linhasImpressas(montarCupom({ ...pedido, id: 123456 }, config));
  assert.ok(grande.includes('Pedido #123456'));
});

test('cupom gasta pouco papel', () => {
  // Linhas juntas; letra dupla só no número do pedido.
  const buf = montarCupom(pedido, config);
  assert.ok(buf.includes(Buffer.from([0x1b, 0x33, 26])));
  const tamanhos = buf.toString('latin1').match(/\x1d!./gs);
  assert.deepEqual(tamanhos, ['\x1d!\x11', '\x1d!\x00'], 'letra dupla só uma vez');
  const impressas = linhasImpressas(buf).filter((l) => l.trim());
  assert.ok(impressas.length <= 19, `cupom com ${impressas.length} linhas:\n${impressas.join('\n')}`);

  // Pix à vista: a forma de pagamento vai na própria linha do total.
  const pix = { ...pedido, itens: pedido.itens.slice(1), total_centavos: 40000, troco_centavos: 0, pagamentos: [{ forma: 'pix', valor_centavos: 40000 }] };
  const linhasPix = linhasImpressas(montarCupom(pix, config));
  assert.ok(linhasPix.includes('TOTAL (Pix)            R$ 400,00'));
  assert.ok(!linhasPix.some((l) => l.startsWith('Pix ')));
});

test('texto que não cabe quebra e o valor fica alinhado à direita', () => {
  const ls = linhaValor('007 Guarda-roupa casal 6 portas com espelho', 'R$ 950,00');
  assert.ok(ls.length > 1);
  assert.ok(ls.every((l) => l.length <= COLUNAS));
  assert.ok(ls.at(-1).endsWith('R$ 950,00'));
  assert.deepEqual(quebrar('x'.repeat(40)), ['x'.repeat(32), 'x'.repeat(8)]);
});

test('acentos e símbolos viram letras simples', () => {
  assert.equal(paraImpressora('“Sofá” – 2 lugares 😀 ŝ'), '"Sofa" - 2 lugares ? s');
  assert.equal(paraImpressora('Bazar de Móveis, Conceição, Antônio, ÚNICO'), 'Bazar de Moveis, Conceicao, Antonio, UNICO');
  assert.equal(paraImpressora('Apto nº 3, 2ª casa'), 'Apto no 3, 2a casa');
  assert.equal(paraImpressora('R$ 1,00'), 'R$ 1,00');
});

test('página de teste da impressora', () => {
  const linhas = linhasImpressas(montarTeste({ nome_evento: 'Bazar' }));
  assert.ok(linhas.includes('12345678901234567890123456789012'));
  for (const l of linhas) assert.ok(l.length <= COLUNAS);
});
