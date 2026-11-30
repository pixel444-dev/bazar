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
    .replace(/\x1b@|\x1c\.|\x1bt.|\x1ba.|\x1bE.|\x1d!.|\x1bd.|\x1dVB./gs, '');
  return texto.split('\n');
}

test('cupom cabe em 32 colunas e mantém os acentos em Windows-1252', () => {
  const buf = montarCupom(pedido, { nome_evento: 'Bazar de Móveis', telefone_loja: '(11) 9 1234-5678' });
  const linhas = linhasImpressas(buf);
  for (const l of linhas) assert.ok(l.length <= COLUNAS, `linha passou de ${COLUNAS} colunas: "${l}"`);
  const tudo = linhas.join('\n');
  assert.match(tudo, /#47/);
  assert.match(tudo, /João da Conceição/);
  assert.match(tudo, /Cômoda/);
  assert.match(tudo, /A PAGAR NA ENTREGA/);
  assert.ok(tudo.includes('Dúvidas? Fale com a gente:\n(11) 9 1234-5678\n'), 'telefone da loja no rodapé');
  assert.match(tudo, /\(11\) 9-8765-4321/);
  assert.match(tudo, /Troco +R\$ 50,00$/m);
  // "ç" em Windows-1252 é o byte 0xE7; nenhum caractere fora de um byte escapa.
  assert.ok(buf.includes(0xe7));
  assert.ok(!tudo.replace('Dúvidas?', '').includes('?'));
});

test('texto que não cabe quebra e o valor fica alinhado à direita', () => {
  const ls = linhaValor('007 Guarda-roupa casal 6 portas com espelho', 'R$ 950,00');
  assert.ok(ls.length > 1);
  assert.ok(ls.every((l) => l.length <= COLUNAS));
  assert.ok(ls.at(-1).endsWith('R$ 950,00'));
  assert.deepEqual(quebrar('x'.repeat(40)), ['x'.repeat(32), 'x'.repeat(8)]);
});

test('caracteres fora da tabela da impressora viram equivalentes simples', () => {
  assert.equal(paraImpressora('“Sofá” – 2 lugares 😀 ŝ'), '"Sofá" - 2 lugares ? s');
  assert.equal(paraImpressora('R$ 1,00'), 'R$ 1,00');
});

test('página de teste da impressora', () => {
  const linhas = linhasImpressas(montarTeste({ nome_evento: 'Bazar' }));
  assert.ok(linhas.includes('12345678901234567890123456789012'));
  for (const l of linhas) assert.ok(l.length <= COLUNAS);
});
