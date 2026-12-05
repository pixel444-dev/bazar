import test from 'node:test';
import assert from 'node:assert/strict';
import { localidade, porLocalidade } from '../public/js/localidades.js';

const em = (bairro, rua = '', complemento = '', cidade_nome = 'MORRINHOS') => localidade({ bairro, rua, complemento, cidade_nome });

test('junta o mesmo lugar escrito de jeitos diferentes', () => {
  const pinho = 'Sítio Alegre · Pinho';
  assert.equal(em('Pinho'), pinho);
  assert.equal(em('bairro do pim', 'rua padre raimundo nonato'), pinho);
  assert.equal(em('Sítio Alegre', 'Bairro Do Pinho'), pinho);
  assert.equal(em('São Luiz'), em('São Luís'));
  assert.equal(em('SITIO ALEGRE', 'PERTO DO COLEGIO JONAS ROBERTO'), 'Sítio Alegre · Rua do Ginásio');
});

test('o bairro vale mais que a rua e a referência', () => {
  assert.equal(em('Carveiro', 'Rua do Ginásio', 'perto do Pinho'), 'Carveiro');
  assert.equal(em('Pilões', '...', 'depois da Caucaia'), 'Pilões');
});

test('outra cidade não se mistura e lugar desconhecido vai para conferir', () => {
  assert.equal(em('PEBA', '', '', 'SANTANA'), 'Peba (SANTANA)');
  assert.equal(em('SANTA FÉ', '', '', 'ACARAÚ'), em('Santa Fé')); // é o mesmo lugar
  assert.equal(em('Caucaia', '', '', 'ITAREMA').includes('ITAREMA'), true);
  assert.equal(em('...', '..', 'casa azul'), 'Conferir o lugar com o cliente');
  assert.equal(localidade({}), 'Sem bairro (sem cidade)');
});

test('nenhum pedido some ao separar, e o que falta conferir fica no fim', () => {
  const p = (id, bairro) => ({ id, bairro, rua: 'x', cidade_nome: 'MORRINHOS' });
  const grupos = porLocalidade([p(1, '...'), p(2, 'lagoa grande'), p(3, 'Pinho'), p(4, 'LAGOA GRANDE')]);
  assert.deepEqual([...grupos].map(([n, l]) => [n, l.map((x) => x.id)]), [
    ['Sítio Alegre · Pinho', [3]], ['Lagoa Grande', [2, 4]], ['Conferir o lugar com o cliente', [1]],
  ]);
});
