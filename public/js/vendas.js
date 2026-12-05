// Todas as vendas, da mais nova para a mais antiga, com filtros de pagamento e de entrega.
import { api, aviso, esc, reais, dataHora, iniciarPagina, ouvirMudancas, ROTULO_FORMA } from './comum.js';

await iniciarPagina({ titulo: 'Histórico de vendas', papeis: ['caixa', 'admin'] });
const $ = (s) => document.querySelector(s);

let vendas = [];
const escolhido = { pagamento: 'todas', entrega: 'todas' };

// O pagamento na entrega é cobrado quando o cliente recebe o primeiro móvel.
const pagouNaEntrega = (p) => (p.qtd_entregues ? p.por_forma.entrega ?? 0 : 0);
const falta = (p) => (p.status === 'aguardando'
  ? p.total_centavos
  : (p.por_forma.depois ?? 0) + (p.por_forma.entrega ?? 0) - pagouNaEntrega(p));

// Cada filtro de pagamento diz quanto da venda conta nele. Venda dividida aparece em mais de um.
const PAGAMENTO = {
  todas: ['Todas', (p) => p.total_centavos, 'Total'],
  dinheiro: ['Dinheiro', (p) => p.por_forma.dinheiro, 'Recebido em dinheiro'],
  pix: ['Pix', (p) => p.por_forma.pix, 'Recebido em Pix'],
  cartao: ['Cartão', (p) => p.por_forma.cartao, 'Recebido em cartão'],
  entrega: ['Pago na entrega', pagouNaEntrega, 'Recebido na entrega'],
  falta: ['Não pagas', falta, 'Falta receber'],
};
const ENTREGA = {
  todas: ['Todas', () => true],
  sim: ['Entregues', (p) => p.entregue],
  nao: ['Não entregues', (p) => !p.entregue],
};

const filtrar = (pagamento, entrega) => vendas.filter((p) => PAGAMENTO[pagamento][1](p) && ENTREGA[entrega][1](p));

function selosPagamento(p) {
  if (p.status === 'aguardando') return '<span class="selo nao-pago">Não pagou · está no caixa</span>';
  return Object.entries(p.por_forma).map(([forma, valor]) => {
    if (forma === 'depois') return `<span class="selo nao-pago">Não pagou ${reais(valor)}</span>`;
    if (forma === 'entrega') {
      return pagouNaEntrega(p)
        ? `<span class="selo pago">Pago na entrega ${reais(valor)}</span>`
        : `<span class="selo nao-pago">Vai pagar na entrega ${reais(valor)}</span>`;
    }
    return `<span class="selo pago">${ROTULO_FORMA[forma]} ${reais(valor)}</span>`;
  }).join(' ');
}

function seloEntrega(p) {
  if (p.entregue) return '<span class="selo entregue">Entregue</span>';
  return `<span class="selo rascunho">${p.qtd_entregues ? `Entregue ${p.qtd_entregues} de ${p.qtd_itens}` : 'Não entregue'}</span>`;
}

function desenhar() {
  // O número em cada botão já considera o outro filtro.
  const botoes = (grupo, opcoes, contar) => Object.entries(opcoes).map(([valor, [nome]]) => `
    <button type="button" data-valor="${valor}" class="${escolhido[grupo] === valor ? 'ativo' : ''}" aria-pressed="${escolhido[grupo] === valor}">${nome} (${contar(valor)})</button>`).join('');
  $('#filtro-pagamento').innerHTML = botoes('pagamento', PAGAMENTO, (v) => filtrar(v, escolhido.entrega).length);
  $('#filtro-entrega').innerHTML = botoes('entrega', ENTREGA, (v) => filtrar(escolhido.pagamento, v).length);

  const lista = filtrar(escolhido.pagamento, escolhido.entrega);
  const [, valor, nomeTotal] = PAGAMENTO[escolhido.pagamento];
  $('#resumo').innerHTML = `<span>${lista.length} ${lista.length === 1 ? 'venda' : 'vendas'}</span>
    <span>${nomeTotal} <strong>${reais(lista.reduce((s, p) => s + valor(p), 0))}</strong></span>`;
  $('#lista').innerHTML = lista.map((p) => `
    <a class="venda" href="/caixa.html?pedido=${p.id}">
      <span class="quando"><strong>#${p.id}</strong> <small>${dataHora(p.finalizado_em)}</small></span>
      <span class="quem"><strong>${esc(p.cliente_nome)}</strong>
        <small>${p.qtd_itens} ${p.qtd_itens === 1 ? 'móvel' : 'móveis'} · vendido por ${esc(p.vendedor_nome)}</small></span>
      <span class="selos">${selosPagamento(p)} ${seloEntrega(p)}</span>
      <strong class="valor">${reais(p.total_centavos)}</strong>
    </a>`).join('') || `<p class="vazio">${vendas.length ? 'Nenhuma venda com esses filtros.' : 'Nenhuma venda ainda.'}</p>`;
}

for (const grupo of Object.keys(escolhido)) {
  $(`#filtro-${grupo}`).addEventListener('click', (e) => {
    const b = e.target.closest('[data-valor]');
    if (!b) return;
    escolhido[grupo] = b.dataset.valor;
    desenhar();
    $(`#filtro-${grupo} .ativo`).focus();
  });
}

// Ao conectar, já carrega tudo pela primeira vez.
ouvirMudancas(async () => {
  try {
    vendas = await api('GET', '/api/pedidos?status=pago,aguardando&limite=2000');
    desenhar();
  } catch (erro) {
    if (erro.status !== 401) aviso(erro.message, 'erro');
  }
});
