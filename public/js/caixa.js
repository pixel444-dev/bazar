import {
  api, aviso, esc, reais, codigo, hora, dataHora, iniciarPagina, ouvirMudancas, ativarAbas, camposCliente, lerFormulario,
  seloStatus, descricaoMovel, telefoneFmt, enderecoFmt, paraCentavos, centavosParaTexto, imprimirComprovante, imprimirSangria, imprimirFolha, reduzirImagem,
  atualizarContadores, ROTULO_FORMA, aReceberNaEntrega, recebeuAlgum, faltaPagar, diaHoje, nomeDia, botoesDias,
} from './comum.js';

const { usuario, config } = await iniciarPagina({ titulo: 'Caixa', papeis: ['caixa', 'admin'] });
const $ = (s) => document.querySelector(s);

let filtro = 'aguardando';
let selecionado = null;
let ultimoDesenhado = '';
let editandoCliente = false;
let aba = 'pedidos';

// ---------- Lista ----------

async function carregarLista() {
  const busca = $('#busca').value.trim();
  // "Pagar depois": pedidos já fechados (móveis separados) em que o cliente ainda deve uma parte.
  const params = new URLSearchParams(busca ? { busca } : filtro === 'depois' ? { status: 'pago', falta_pagar: 1 } : { status: filtro });
  const lista = await api('GET', `/api/pedidos?${params}`);
  $('#lista-pedidos').innerHTML = lista.length
    ? lista.map((p) => `
      <button class="pedido-item ${p.id === selecionado ? 'ativo' : ''}" data-id="${p.id}">
        <div class="linha-topo"><span class="num">#${p.id}</span>${seloStatus(p.status)}</div>
        <div>${esc(p.cliente_nome)}</div>
        <div class="linha-topo">
          <small>${esc(p.vendedor_nome)} · ${p.qtd_itens} ${p.qtd_itens === 1 ? 'móvel' : 'móveis'}</small>
          <strong>${reais(p.total_centavos)}</strong>
        </div>
        ${p.status === 'aguardando' ? `<span class="contador" data-expira="${p.expira_em}"></span>` : ''}
        ${p.falta_pagar_centavos ? `<small class="falta-pagar">Falta pagar ${reais(p.falta_pagar_centavos)}</small>` : ''}
      </button>`).join('')
    : `<p class="vazio">${busca ? 'Nada encontrado.' : 'Nenhum pedido aqui.'}</p>`;
  atualizarContadores();
}

$('#filtros').addEventListener('click', (e) => {
  const b = e.target.closest('[data-status]');
  if (!b) return;
  filtro = b.dataset.status;
  $('#busca').value = '';
  for (const x of $('#filtros').children) x.classList.toggle('ativo', x === b);
  carregarLista().catch((erro) => aviso(erro.message, 'erro'));
});

$('#lista-pedidos').addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]');
  if (b) abrir(Number(b.dataset.id), true);
});

$('#form-busca').addEventListener('submit', async (e) => {
  e.preventDefault();
  const busca = $('#busca').value.trim().replace(/^#/, '');
  if (/^\d{1,6}$/.test(busca)) {
    const abriu = await abrir(Number(busca), true);
    if (abriu) {
      $('#busca').value = '';
      $('#busca').focus();
    }
  }
  carregarLista().catch((erro) => aviso(erro.message, 'erro'));
});
$('#busca').addEventListener('input', () => {
  clearTimeout($('#busca')._espera);
  $('#busca')._espera = setTimeout(() => carregarLista().catch(() => {}), 250);
});

// ---------- Detalhe ----------

async function abrir(id, forcar = false) {
  try {
    const p = await api('GET', `/api/pedidos/${id}`);
    const json = JSON.stringify(p);
    if (!forcar && (json === ultimoDesenhado || editandoCliente)) return true;
    selecionado = id;
    ultimoDesenhado = json;
    editandoCliente = false;
    desenharDetalhe(p);
    for (const b of document.querySelectorAll('.pedido-item')) b.classList.toggle('ativo', Number(b.dataset.id) === id);
    return true;
  } catch (erro) {
    aviso(erro.message, 'erro');
    return false;
  }
}

function blocoCliente(p) {
  return `
    <div class="linha-topo"><h3>Entrega</h3>
      ${p.status !== 'cancelado' ? '<button class="botao pequeno secundario" id="editar-cliente">Corrigir dados</button>' : ''}
    </div>
    <p><strong>${esc(p.cliente_nome)}</strong> · ${esc(telefoneFmt(p.telefone))}</p>
    <p>${esc(enderecoFmt(p))}</p>
    ${p.observacao ? `<p class="suave">Obs.: ${esc(p.observacao)}</p>` : ''}`;
}

const FORMAS_CAIXA = ['dinheiro', 'pix', 'cartao', 'entrega', 'depois'];

// O mesmo formulário serve para pagar o pedido e para receber o que o cliente deixou para depois.
function formPagamento({ titulo, botao, recebendoDepois = false }) {
  return `
    <form id="form-pagamento" class="pagamento" autocomplete="off">
      <h3>${titulo}</h3>
      <div class="atalhos">
        <button type="button" class="botao secundario" data-tudo="dinheiro">Tudo em dinheiro</button>
        <button type="button" class="botao secundario" data-tudo="pix">Tudo no Pix</button>
        <button type="button" class="botao secundario" data-tudo="cartao">Tudo no cartão</button>
        <button type="button" class="botao secundario" data-tudo="entrega">Tudo na entrega</button>
        ${recebendoDepois ? '' : '<button type="button" class="botao secundario" data-tudo="depois">Tudo para pagar depois</button>'}
      </div>
      <div class="grade-pagamento">
        <label>Dinheiro<input name="dinheiro" inputmode="decimal" placeholder="0,00"></label>
        <label>Pix<input name="pix" inputmode="decimal" placeholder="0,00"></label>
        <label>Cartão<input name="cartao" inputmode="decimal" placeholder="0,00"></label>
        <label>Na entrega<input name="entrega" inputmode="decimal" placeholder="0,00"></label>
        <label>${recebendoDepois ? 'Continua para depois' : 'Pagar depois'}<input name="depois" inputmode="decimal" placeholder="0,00"></label>
      </div>
      <p class="dica aviso-entrega" hidden>O cliente paga esse valor ao entregador quando receber o móvel. Ele sai no romaneio para o entregador cobrar.</p>
      <p class="dica aviso-depois" hidden>${recebendoDepois
        ? 'O cliente pagou só uma parte: esse valor continua em aberto, no filtro "Pagar depois".'
        : 'Os móveis ficam separados no nome do cliente e não voltam para a venda. Quando ele vier pagar, ache o pedido no filtro "Pagar depois" (ou pelo número, nome ou telefone).'}</p>
      <label class="recebido" hidden>Quanto o cliente entregou em dinheiro? (para calcular o troco)
        <input name="recebido" inputmode="decimal" placeholder="0,00">
      </label>
      <div class="conta" id="conta"></div>
      <button class="botao primario grande" id="confirmar" disabled>${botao}</button>
    </form>`;
}

function blocoPago(p) {
  return `
    <div class="bloco">
      <h3>Pagamento</h3>
      ${p.pagamentos.map((x) => `<div class="linha-topo"><span>${ROTULO_FORMA[x.forma]}</span><strong>${reais(x.valor_centavos)}</strong></div>`).join('')}
      ${p.troco_centavos ? `<div class="linha-topo"><span>Recebido em dinheiro</span><span>${reais(p.pagamentos.filter((x) => x.forma === 'dinheiro').reduce((s, x) => s + x.valor_centavos, 0) + p.troco_centavos)}</span></div>
      <div class="linha-topo"><span>Troco dado</span><span>${reais(p.troco_centavos)}</span></div>` : ''}
      ${aReceberNaEntrega(p) ? `<div class="mensagem alerta">${recebeuAlgum(p)
        ? `Na entrega, o entregador recebeu ${reais(aReceberNaEntrega(p))} do cliente.`
        : `O entregador vai cobrar <strong>${reais(aReceberNaEntrega(p))}</strong> do cliente na entrega.`}</div>` : ''}
      ${faltaPagar(p) ? `<div class="mensagem alerta">O cliente ficou de <strong>pagar depois</strong>: falta pagar
        <strong>${reais(faltaPagar(p))}</strong>. Os móveis estão separados no nome dele.</div>` : ''}
      <p class="suave">Confirmado por ${esc(p.caixa_nome)} às ${hora(p.pago_em)}${p.entregue ? ' · <strong>já entregue</strong>' : ''}</p>
      <div class="grupo-botoes">
        <button class="botao primario" id="imprimir">Imprimir comprovante</button>
        <a class="botao secundario" href="/imprimir/ficha.html?pedido=${p.id}&auto=1" target="_blank">Imprimir ficha para o móvel (A4)</a>
      </div>
    </div>
    ${faltaPagar(p) ? formPagamento({ titulo: `O cliente veio pagar? Falta ${reais(faltaPagar(p))}`, botao: 'Confirmar recebimento', recebendoDepois: true }) : ''}`;
}

function blocoComprovantes(p) {
  return `
    <div class="bloco">
      <h3>Comprovantes de Pix</h3>
      ${p.comprovantes.length
        ? `<div class="miniaturas">${p.comprovantes.map((c) => `<a href="/api/comprovantes/${c.id}" target="_blank" rel="noopener"><img src="/api/comprovantes/${c.id}" alt="Comprovante enviado às ${hora(c.criado_em)}"></a>`).join('')}</div>`
        : '<p class="suave">Nenhuma foto anexada.</p>'}
      <label class="botao secundario" style="margin:0">Anexar foto do comprovante
        <input type="file" accept="image/*" capture="environment" id="arquivo-comprovante" hidden>
      </label>
    </div>`;
}

function desenharDetalhe(p) {
  const alteravel = p.status === 'aguardando';
  const podeCancelar = ['aguardando', 'expirado'].includes(p.status) || (p.status === 'pago' && usuario.papel === 'admin');
  $('#detalhe').innerHTML = `
    <div class="detalhe-topo"><h2>Pedido #${p.id}</h2>${seloStatus(p.status)}</div>
    <p class="suave">Vendedor: <strong>${esc(p.vendedor_nome)}</strong> · ${dataHora(p.finalizado_em)}
      ${p.status === 'aguardando' ? ` · <span class="contador" data-expira="${p.expira_em}"></span>` : ''}
      ${p.vendedor_id !== usuario.id ? `<button class="botao pequeno secundario" id="chamar-do-pedido">📣 Chamar ${esc(p.vendedor_nome)}</button>` : ''}</p>

    <section class="bloco" id="bloco-cliente">${blocoCliente(p)}</section>

    <div class="rolagem">
      <table class="tabela">
        <thead><tr><th>Nº</th><th>Móvel</th><th class="num">Preço</th>${alteravel ? '<th></th>' : ''}</tr></thead>
        <tbody>
          ${p.itens.map((i) => `<tr>
            <td><span class="cod">${codigo(i.codigo)}</span></td>
            <td>${descricaoMovel(i)}</td>
            <td class="num">${reais(i.preco_centavos)}${i.preco_tabela_centavos && i.preco_tabela_centavos !== i.preco_centavos
              ? `<br><small class="suave">etiqueta: <s>${reais(i.preco_tabela_centavos)}</s></small>` : ''}</td>
            ${alteravel ? `<td class="num"><span class="grupo-botoes" style="justify-content:flex-end">
              <button class="botao pequeno secundario" data-preco="${i.codigo}">Alterar preço</button>
              <button class="botao pequeno secundario" data-remover="${i.codigo}">Tirar</button></span></td>` : ''}
          </tr>`).join('')}
        </tbody>
        <tfoot><tr><th colspan="2">Total</th><th class="num total-grande">${reais(p.total_centavos)}</th>${alteravel ? '<th></th>' : ''}</tr></tfoot>
      </table>
    </div>

    ${p.pode_adicionar ? `
      <form id="form-adicionar" autocomplete="off">
        <label for="novo-movel">Colocar mais um móvel neste pedido</label>
        <div class="linha-input">
          <input id="novo-movel" inputmode="numeric" placeholder="Nº da etiqueta">
          <button class="botao secundario">Colocar</button>
        </div>
      </form>` : ''}

    ${p.status === 'aguardando' ? formPagamento({ titulo: 'Como o cliente vai pagar?', botao: 'Confirmar pagamento' }) : ''}
    ${p.status === 'pago' ? blocoPago(p) : ''}
    ${p.status === 'expirado' ? `
      <div class="mensagem alerta">A reserva expirou e os móveis voltaram para a venda. Se o cliente ainda quer,
        clique em Reativar: o sistema tenta reservar de novo o que ainda estiver livre.</div>
      <button class="botao primario" id="reativar">Reativar pedido</button>` : ''}
    ${['aguardando', 'pago'].includes(p.status) ? blocoComprovantes(p) : ''}

    <div class="acoes-rodape">
      ${p.pode_reabrir ? '<button class="botao secundario" id="reabrir">Reabrir venda para corrigir</button>' : '<span></span>'}
      ${podeCancelar ? `<button class="botao perigo-texto" id="cancelar">${p.status === 'pago' ? 'Cancelar pedido pago (devolver dinheiro)' : 'Cancelar pedido'}</button>` : ''}
    </div>`;
  atualizarContadores();
  ligarDetalhe(p);
}

function ligarDetalhe(p) {
  const detalhe = $('#detalhe');

  detalhe.querySelector('#editar-cliente')?.addEventListener('click', () => {
    editandoCliente = true;
    $('#bloco-cliente').innerHTML = `<form id="form-cliente" autocomplete="off">${camposCliente(config.cidades, p)}
      <div class="grupo-botoes"><button class="botao primario">Salvar</button><button type="button" class="botao secundario" id="cancelar-edicao">Cancelar</button></div></form>`;
    $('#cancelar-edicao').addEventListener('click', () => abrir(p.id, true));
    $('#form-cliente').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('PUT', `/api/pedidos/${p.id}/cliente`, lerFormulario(e.target));
        aviso('Dados de entrega atualizados.', 'ok');
        abrir(p.id, true);
      } catch (erro) {
        aviso(erro.message, 'erro', 6000);
      }
    });
  });

  for (const b of detalhe.querySelectorAll('[data-remover]')) {
    b.addEventListener('click', async () => {
      if (!confirm(`Tirar o ${codigo(b.dataset.remover)} do pedido? Ele volta a ficar disponível.`)) return;
      try {
        await api('DELETE', `/api/pedidos/${p.id}/itens/${b.dataset.remover}`);
        abrir(p.id, true);
        carregarLista();
      } catch (erro) {
        aviso(erro.message, 'erro');
      }
    });
  }

  for (const b of detalhe.querySelectorAll('[data-preco]')) {
    b.addEventListener('click', () => editarPreco(p, Number(b.dataset.preco), b.closest('tr')));
  }

  const form = detalhe.querySelector('#form-pagamento');
  if (form) ligarPagamento(form, p, p.status === 'pago');

  detalhe.querySelector('#imprimir')?.addEventListener('click', () => imprimirComprovante(p.id));
  detalhe.querySelector('#chamar-do-pedido')?.addEventListener('click', (e) => chamarVendedor(p.vendedor_id, p.id, e.currentTarget));

  detalhe.querySelector('#reativar')?.addEventListener('click', async () => {
    try {
      const r = await api('POST', `/api/pedidos/${p.id}/reativar`);
      if (r.perdidos.length) {
        aviso(`Reativado, mas ${r.perdidos.map(codigo).join(', ')} já foi vendido para outra pessoa e saiu do pedido.`, 'erro', 10000);
      } else {
        aviso('Pedido reativado. Pode receber.', 'ok');
      }
      abrir(p.id, true);
      carregarLista();
    } catch (erro) {
      aviso(erro.message, 'erro', 8000);
    }
  });

  detalhe.querySelector('#form-adicionar')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const campo = detalhe.querySelector('#novo-movel');
    const cod = Number(campo.value.replace(/\D/g, ''));
    if (!cod) return campo.focus();
    const botao = e.target.querySelector('button');
    botao.disabled = true;
    try {
      await api('POST', `/api/pedidos/${p.id}/itens`, { codigo: cod });
      aviso(`${codigo(cod)} entrou no pedido.`, 'ok');
      await abrir(p.id, true);
      carregarLista();
    } catch (erro) {
      aviso(erro.message, 'erro', 7000);
      botao.disabled = false;
    }
  });

  detalhe.querySelector('#reabrir')?.addEventListener('click', async () => {
    const outroDia = new Date(p.pago_em).toDateString() !== new Date().toDateString();
    if (!confirm(`Reabrir o pedido #${p.id} para corrigir?\n\nO pagamento sai do fechamento${outroDia ? ` do dia ${new Date(p.pago_em).toLocaleDateString('pt-BR')}` : ''} e você confirma de novo no final. Os móveis continuam reservados para o cliente.`)) return;
    try {
      await api('POST', `/api/pedidos/${p.id}/reabrir`);
      aviso('Venda reaberta. Corrija e confirme o pagamento de novo.', 'ok', 7000);
      await abrir(p.id, true);
      carregarLista();
      $('#detalhe').scrollIntoView({ block: 'start' });
    } catch (erro) {
      aviso(erro.message, 'erro', 7000);
    }
  });

  detalhe.querySelector('#cancelar')?.addEventListener('click', async () => {
    const pergunta = p.status === 'pago'
      ? `Cancelar o pedido #${p.id} que JÁ FOI PAGO? Os móveis voltam para venda e o valor sai do fechamento. Devolva o dinheiro ao cliente.`
      : `Cancelar o pedido #${p.id}? Os móveis voltam a ficar disponíveis.`;
    if (!confirm(pergunta)) return;
    try {
      await api('POST', `/api/pedidos/${p.id}/cancelar`);
      aviso('Pedido cancelado.', 'ok');
      abrir(p.id, true);
      carregarLista();
    } catch (erro) {
      aviso(erro.message, 'erro');
    }
  });

  detalhe.querySelector('#arquivo-comprovante')?.addEventListener('change', async (e) => {
    const arquivo = e.target.files[0];
    if (!arquivo) return;
    try {
      const foto = await reduzirImagem(arquivo);
      await api('POST', `/api/pedidos/${p.id}/comprovantes`, foto);
      aviso('Comprovante anexado.', 'ok');
      abrir(p.id, true);
    } catch (erro) {
      aviso(erro.message, 'erro', 7000);
    } finally {
      e.target.value = ''; // deixa escolher a mesma foto de novo depois de um erro
    }
  });
}

// Troca o preço de um móvel só neste pedido. Enquanto edita, a atualização automática não redesenha a tela.
function editarPreco(p, cod, linha) {
  const item = p.itens.find((i) => i.codigo === cod);
  if (!item || !linha) return;
  editandoCliente = true;
  const celPreco = linha.cells[2];
  const celAcoes = linha.cells[3];
  celPreco.innerHTML = `<form class="form-preco" autocomplete="off" style="display:flex;gap:6px;justify-content:flex-end;align-items:center">
      R$ <input name="preco" inputmode="decimal" value="${centavosParaTexto(item.preco_centavos)}" style="width:110px;margin:0;padding:6px 8px;text-align:right">
    </form>
    ${item.preco_tabela_centavos ? `<small class="suave">etiqueta: ${reais(item.preco_tabela_centavos)}</small>` : ''}`;
  celAcoes.innerHTML = `<span class="grupo-botoes" style="justify-content:flex-end">
      <button class="botao pequeno primario" data-salvar>Salvar</button>
      <button class="botao pequeno secundario" data-voltar>Cancelar</button></span>`;
  const form = celPreco.querySelector('form');
  const campo = form.preco;
  campo.focus();
  campo.select();

  let salvando = false;
  async function salvar() {
    if (salvando) return;
    const novo = paraCentavos(campo.value);
    if (!(novo > 0)) {
      aviso('Digite o novo preço (maior que zero).', 'erro');
      campo.focus();
      return;
    }
    if (novo === item.preco_centavos) return abrir(p.id, true);
    salvando = true;
    try {
      await api('PUT', `/api/pedidos/${p.id}/itens/${cod}/preco`, { preco_centavos: novo });
      aviso(`${codigo(cod)}: preço alterado de ${reais(item.preco_centavos)} para ${reais(novo)}.`, 'ok');
      await abrir(p.id, true);
      carregarLista();
    } catch (erro) {
      aviso(erro.message, 'erro', 7000);
      salvando = false;
    }
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    salvar();
  });
  campo.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') abrir(p.id, true);
  });
  celAcoes.querySelector('[data-salvar]').addEventListener('click', salvar);
  celAcoes.querySelector('[data-voltar]').addEventListener('click', () => abrir(p.id, true));
}

function ligarPagamento(form, p, recebendoDepois) {
  const devido = recebendoDepois ? faltaPagar(p) : p.total_centavos;
  const campos = form.elements;
  const conta = form.querySelector('#conta');
  const botao = form.querySelector('#confirmar');
  let calculo = null;
  let enviando = false;

  function recalcular() {
    const v = (nome) => paraCentavos(campos[nome].value);
    const din = v('dinheiro');
    const pix = v('pix');
    const cartao = v('cartao');
    const entrega = v('entrega');
    const depois = v('depois');
    const recebido = v('recebido');
    const invalido = [din, pix, cartao, entrega, depois, recebido].some(Number.isNaN);
    const soma = din + pix + cartao + entrega + depois;
    const falta = devido - soma;
    // Se passou do total e o excesso cabe no dinheiro, o que passou é troco:
    // o campo Dinheiro vira "quanto o cliente entregou".
    const trocoDoExcesso = !invalido && falta < 0 && -falta < din;
    const dinNoCaixa = trocoDoExcesso ? din + falta : din;
    form.querySelector('.recebido').hidden = !(din > 0) || trocoDoExcesso;
    form.querySelector('.aviso-entrega').hidden = !(entrega > 0);
    form.querySelector('.aviso-depois').hidden = !(depois > 0);
    // Recebendo o que faltava, deixar tudo para depois de novo não muda nada.
    const nadaRecebido = recebendoDepois && depois === devido;
    let ok = !invalido && (falta === 0 || trocoDoExcesso) && !nadaRecebido;
    let html;
    let troco = 0;
    if (invalido) html = '<span class="erro">Algum valor está inválido.</span>';
    else if (falta > 0) html = `Falta <strong>${reais(falta)}</strong>`;
    else if (trocoDoExcesso) {
      troco = -falta;
      html = `<span class="ok">✓ Fica ${reais(dinNoCaixa)} em dinheiro no caixa</span> · Troco: <strong class="troco">${reais(troco)}</strong>`;
    } else if (falta < 0) html = `<span class="erro">Passou ${reais(-falta)} do total — o troco só pode sair da parte em dinheiro</span>`;
    else if (nadaRecebido) html = 'Digite quanto o cliente está pagando agora.';
    else html = '<span class="ok">✓ Valor confere</span>';
    if (!invalido && !trocoDoExcesso && din > 0 && recebido > 0) {
      troco = recebido - din;
      if (troco < 0) {
        ok = false;
        html += ' · <span class="erro">entregou menos que a parte em dinheiro</span>';
      } else {
        html += ` · Troco: <strong class="troco">${reais(troco)}</strong>`;
      }
    }
    conta.innerHTML = html;
    botao.disabled = !ok || enviando;
    calculo = {
      pagamentos: [['dinheiro', dinNoCaixa], ['pix', pix], ['cartao', cartao], ['entrega', entrega], ['depois', depois]]
        .filter(([, valor]) => valor > 0)
        .map(([forma, valor]) => ({ forma, valor_centavos: valor })),
      troco_centavos: Math.max(0, troco),
    };
  }

  form.addEventListener('input', recalcular);
  form.querySelector('.atalhos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tudo]');
    if (!b) return;
    for (const nome of FORMAS_CAIXA) campos[nome].value = nome === b.dataset.tudo ? centavosParaTexto(devido) : '';
    campos.recebido.value = '';
    recalcular();
    if (b.dataset.tudo === 'dinheiro') campos.recebido.focus();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!calculo || botao.disabled || enviando) return;
    // Digitar enquanto envia recalcula e reativaria o botão: a trava evita mandar duas vezes.
    enviando = true;
    botao.disabled = true;
    try {
      await api('POST', `/api/pedidos/${p.id}/${recebendoDepois ? 'receber-depois' : 'pagar'}`, calculo);
      const naEntrega = calculo.pagamentos.find((x) => x.forma === 'entrega')?.valor_centavos;
      const depois = calculo.pagamentos.find((x) => x.forma === 'depois')?.valor_centavos;
      const titulo = recebendoDepois ? `Pagamento do pedido #${p.id} recebido!` : `Pedido #${p.id} confirmado!`;
      aviso(`${titulo}${calculo.troco_centavos ? ` Troco: ${reais(calculo.troco_centavos)}` : ''}${naEntrega ? ` ${reais(naEntrega)} a cobrar na entrega.` : ''}${depois ? ` Ficou ${reais(depois)} para pagar depois.` : ''}`, 'ok', 6000);
      imprimirComprovante(p.id);
      await abrir(p.id, true);
      carregarLista();
    } catch (erro) {
      aviso(erro.message, 'erro', 8000);
    } finally {
      enviando = false;
      recalcular();
    }
  });
  recalcular();
}

// ---------- Fechamento ----------

// Dia do fechamento: undefined segue "hoje", "" é todos os dias.
let diaFechamento;

$('#fechamento').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dia]');
  if (!b) return;
  diaFechamento = b.dataset.dia;
  carregarFechamento().catch((erro) => aviso(erro.message, 'erro'));
});

async function carregarFechamento() {
  const dia = diaFechamento ?? diaHoje();
  const [r, s] = await Promise.all([api('GET', `/api/relatorios/resumo?dia=${dia}`), api('GET', `/api/sangrias?dia=${dia}`)]);
  const doDia = r.dia ? ` (${nomeDia(r.dia)})` : ' (todos os dias)';
  mostrarSangrias(s, doDia);
  const linha = (c, destaque) => `<tr ${destaque ? 'style="font-weight:700"' : ''}>
      <td>${esc(c.nome)}</td><td class="num">${c.pedidos ?? 0}</td><td class="num">${reais(c.dinheiro)}</td>
      <td class="num">${c.sangria ? `− ${reais(c.sangria)}` : reais(0)}</td><td class="num">${reais(c.gaveta)}</td>
      <td class="num">${reais(c.pix)}</td><td class="num">${reais(c.cartao)}</td><td class="num">${reais(c.entrega)}</td><td class="num">${reais(c.depois)}</td><td class="num">${reais(c.total)}</td></tr>`;
  const meu = r.caixas.find((c) => c.caixa_id === usuario.id);
  $('#fechamento').innerHTML = `
    ${botoesDias(r)}
    <div class="estatisticas">
      <div class="estatistica principal"><small>Meu caixa: dinheiro na gaveta${doDia}</small><strong>${reais(meu?.gaveta ?? 0)}</strong></div>
      <div class="estatistica"><small>Meu caixa: sangrias</small><strong>${reais(meu?.sangria ?? 0)}</strong></div>
      <div class="estatistica"><small>Meu caixa: Pix</small><strong>${reais(meu?.pix ?? 0)}</strong></div>
      <div class="estatistica"><small>Meu caixa: cartão</small><strong>${reais(meu?.cartao ?? 0)}</strong></div>
      <div class="estatistica"><small>Meu caixa: pago na entrega</small><strong>${reais(meu?.entrega ?? 0)}</strong></div>
      <div class="estatistica"><small>Meus pedidos pagos</small><strong>${meu?.pedidos ?? 0}</strong></div>
      <div class="estatistica"><small>Todos: falta receber (pagar depois)${doDia}</small><strong>${reais(r.depois.a_receber)}</strong></div>
    </div>
    <div class="cartao">
      <div class="linha-topo"><h2>Todos os caixas${doDia}</h2><button class="botao secundario nao-imprimir" data-imprimir-tela>Imprimir</button></div>
      <p class="dica">O valor em dinheiro já desconta o troco. "Na gaveta" é o dinheiro menos as sangrias: some o fundo de troco que a gaveta tinha no início.
        "Na entrega" não está na gaveta: é o que os entregadores cobram dos clientes.
        "Depois" também não: é o que os clientes ainda vão pagar no caixa. Quando o cliente paga, o valor
        sai de "Depois" e entra no caixa de quem recebeu.</p>
      <div class="rolagem"><table class="tabela">
        <thead><tr><th>Caixa</th><th class="num">Pedidos</th><th class="num">Dinheiro</th><th class="num">Sangria</th><th class="num">Na gaveta</th><th class="num">Pix</th><th class="num">Cartão</th><th class="num">Na entrega</th><th class="num">Depois</th><th class="num">Total</th></tr></thead>
        <tbody>${r.caixas.map((c) => linha(c)).join('') || `<tr><td colspan="10" class="vazio">Nenhum pagamento${r.dia ? ' nesse dia' : ' ainda'}.</td></tr>`}</tbody>
        <tfoot>${linha({ nome: 'Total geral', pedidos: r.pedidos.pago, ...r.formas }, true)}</tfoot>
      </table></div>
      <p class="suave">Atualizado às ${hora(Date.now())}</p>
    </div>
    ${conferirGaveta(r, doDia)}`;
}

// Caixas com a lista aberta: a tela se atualiza sozinha e não pode fechar o que a pessoa está conferindo.
const gavetasAbertas = new Set();
$('#fechamento').addEventListener('toggle', (e) => {
  const id = e.target.dataset?.gaveta;
  if (id) gavetasAbertas[e.target.open ? 'add' : 'delete'](id);
}, true);

// De onde vem o "na gaveta" de cada caixa: cada venda em dinheiro e cada sangria, com o que ia ficando.
function conferirGaveta(r, doDia) {
  if (!r.movimentos?.length) return ''; // central ainda não reiniciada, ou nenhum dinheiro no período
  const quando = r.dia ? hora : dataHora;
  const listas = r.caixas.map((c) => {
    const movimentos = r.movimentos.filter((m) => m.caixa_id === c.caixa_id);
    if (!movimentos.length) return '';
    let saldo = 0;
    let negativo = false;
    const linhas = movimentos.map((m) => {
      saldo += m.valor;
      negativo ||= saldo < 0;
      const oQue = m.sangria
        ? `Sangria nº ${m.sangria}${m.observacao ? `: ${esc(m.observacao)}` : ''}`
        : `Pedido #${m.pedido}${m.cliente ? `: ${esc(m.cliente)}` : ''}`;
      return `<tr ${m.sangria ? 'style="color:var(--erro)"' : ''}><td>${quando(m.quando)}</td><td>${oQue}</td>
        <td class="num">${m.valor < 0 ? '−' : '+'} ${reais(Math.abs(m.valor))}</td>
        <td class="num">${saldo < 0 ? '− ' : ''}${reais(Math.abs(saldo))}</td></tr>`;
    }).join('');
    const foraDeOrdem = movimentos.some((m, i) => i && m.quando < movimentos[i - 1].quando);
    return `<details class="extra" data-gaveta="${c.caixa_id}" style="margin-top:12px" ${gavetasAbertas.has(String(c.caixa_id)) ? 'open' : ''}>
      <summary>${esc(c.nome)}: ${reais(c.gaveta)} na gaveta</summary>
      <div class="rolagem"><table class="tabela">
        <thead><tr><th>Hora</th><th>O que foi</th><th class="num">Valor</th><th class="num">Ficou na gaveta</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table></div>
      ${negativo ? '<p class="dica">Valor negativo: a sangria levou também um pouco do fundo de troco.</p>' : ''}
      ${foraDeOrdem ? '<p class="dica">Há horários fora de ordem porque o relógio do notebook estava errado. A lista segue a ordem em que tudo foi registrado.</p>' : ''}
    </details>`;
  }).join('');
  return `<div class="cartao">
    <h2>Conferir a gaveta${doDia}</h2>
    <p class="dica">Toque no nome do caixa para ver cada venda em dinheiro e cada sangria.</p>
    ${listas}
  </div>`;
}

// ---------- Sangria ----------

const formSangria = $('#form-sangria');
const seletorCaixa = $('#sangria-caixa');

// A lista atualiza sozinha; o formulário fica fixo para não perder o que está sendo digitado.
function mostrarSangrias({ sangrias, caixas }, doDia) {
  // O caixa só tira da própria gaveta; o administrador escolhe de qual.
  const opcoes = usuario.papel === 'admin' ? caixas : caixas.filter((c) => c.id === usuario.id);
  const assinatura = opcoes.map((c) => `${c.id}:${c.nome}`).join('|');
  if (seletorCaixa.dataset.opcoes !== assinatura) {
    const atual = seletorCaixa.value || String(usuario.id);
    seletorCaixa.innerHTML = opcoes.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('');
    seletorCaixa.value = opcoes.some((c) => String(c.id) === atual) ? atual : String(opcoes[0]?.id ?? '');
    seletorCaixa.dataset.opcoes = assinatura;
  }
  seletorCaixa.disabled = opcoes.length < 2;

  const total = sangrias.filter((x) => !x.cancelada_em).reduce((soma, x) => soma + x.valor_centavos, 0);
  $('#lista-sangrias').innerHTML = `
    <h3 style="margin-top:16px">Sangrias${doDia}: ${reais(total)}</h3>
    <div class="rolagem"><table class="tabela">
      <thead><tr><th>Nº</th><th>Quando</th><th>Caixa</th><th class="num">Valor</th><th>Observação</th><th>Feita por</th><th class="nao-imprimir"></th></tr></thead>
      <tbody>${sangrias.map((x) => `<tr ${x.cancelada_em ? 'style="text-decoration:line-through;color:var(--suave)"' : ''}>
        <td>${x.id}</td><td>${dataHora(x.criado_em)}</td><td>${esc(x.caixa_nome)}</td><td class="num">${reais(x.valor_centavos)}</td>
        <td>${esc(x.observacao)}${x.cancelada_em ? ' <strong>(cancelada)</strong>' : ''}</td><td>${esc(x.feita_por_nome)}</td>
        <td class="nao-imprimir" style="white-space:nowrap">
          <button class="botao secundario pequeno" data-reimprimir-sangria="${x.id}">Reimprimir</button>
          ${usuario.papel === 'admin' && !x.cancelada_em ? `<button class="botao perigo-texto pequeno" data-cancelar-sangria="${x.id}">Cancelar</button>` : ''}
        </td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhuma sangria nesse período.</td></tr>'}</tbody>
    </table></div>`;
}

let fazendoSangria = false;
formSangria.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (fazendoSangria) return;
  const valor = paraCentavos(formSangria.valor.value);
  if (!(valor > 0)) {
    aviso('Digite o valor que saiu da gaveta.', 'erro');
    formSangria.valor.focus();
    return;
  }
  const caixa = seletorCaixa.selectedOptions[0]?.textContent ?? 'meu caixa';
  if (!confirm(`Confirmar a sangria de ${reais(valor)} da gaveta de ${caixa}?`)) return;
  fazendoSangria = true;
  formSangria.querySelector('button').disabled = true;
  try {
    const s = await api('POST', '/api/sangrias', {
      caixa_id: Number(seletorCaixa.value) || usuario.id, valor_centavos: valor, observacao: formSangria.observacao.value,
    });
    formSangria.valor.value = '';
    formSangria.observacao.value = '';
    aviso(`Sangria nº ${s.id} de ${reais(s.valor_centavos)} registrada. Imprimindo o cupom…`, 'ok', 5000);
    imprimirSangria(s.id);
    diaFechamento = undefined; // volta para hoje, onde a sangria nova aparece
    await carregarFechamento();
  } catch (erro) {
    aviso(erro.message, 'erro', 8000);
  } finally {
    fazendoSangria = false;
    formSangria.querySelector('button').disabled = false;
  }
});

document.addEventListener('click', (e) => {
  const botao = e.target.closest('[data-imprimir-tela]');
  if (botao) imprimirFolha(botao);
});

$('#lista-sangrias').addEventListener('click', async (e) => {
  const reimprimir = e.target.closest('[data-reimprimir-sangria]');
  if (reimprimir) {
    imprimirSangria(reimprimir.dataset.reimprimirSangria);
    return;
  }
  const cancelar = e.target.closest('[data-cancelar-sangria]');
  if (!cancelar || !confirm(`Cancelar a sangria nº ${cancelar.dataset.cancelarSangria}? O valor volta a contar como dinheiro na gaveta.`)) return;
  try {
    await api('POST', `/api/sangrias/${cancelar.dataset.cancelarSangria}/cancelar`);
    await carregarFechamento();
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

// ---------- Chamar vendedor ----------

let chamados = [];
let respondidosVistos = null; // ids de chamados já respondidos, para avisar só uma vez

const haQuanto = (ms) => {
  const min = Math.floor((Date.now() - ms) / 60_000);
  return min < 1 ? 'agora' : `há ${min} min`;
};

async function chamarVendedor(vendedorId, pedidoId, botao) {
  if (botao) botao.disabled = true;
  try {
    const c = await api('POST', '/api/chamados', { vendedor_id: vendedorId, pedido_id: pedidoId });
    aviso(c.conectado
      ? `Chamando ${c.vendedor_nome}: o aviso apareceu no celular.`
      : `Chamando ${c.vendedor_nome}. O celular está bloqueado ou com o sistema fechado: o aviso aparece assim que abrir.`,
    c.conectado ? 'ok' : 'info', 7000);
    $('#escolher-vendedor').hidden = true;
    $('#abrir-chamar').setAttribute('aria-expanded', 'false');
    await carregarChamados();
  } catch (erro) {
    aviso(erro.message, 'erro');
  } finally {
    if (botao) botao.disabled = false;
  }
}

function desenharChamados() {
  $('#meus-chamados').innerHTML = chamados.filter((c) => c.caixa_id === usuario.id).map((c) => `
    <div class="chamado ${c.respondido_em ? 'respondido' : ''}">
      <div>
        ${c.respondido_em
          ? `<strong>✓ ${esc(c.vendedor_nome)} está vindo</strong>`
          : `<strong>Chamando ${esc(c.vendedor_nome)}…</strong>`}
        <small>${c.pedido_id ? `Pedido #${c.pedido_id} · ` : ''}${haQuanto(c.criado_em)}${!c.respondido_em && !c.conectado ? ' · celular fechado, vê quando abrir' : ''}</small>
      </div>
      ${c.respondido_em ? '' : `<span class="grupo-botoes">
        <button class="botao pequeno secundario" data-rechamar="${c.vendedor_id}" data-pedido="${c.pedido_id ?? ''}">Chamar de novo</button>
        <button class="botao pequeno perigo-texto" data-cancelar-chamado="${c.id}">Cancelar</button>
      </span>`}
    </div>`).join('');
}

async function carregarChamados() {
  chamados = await api('GET', '/api/chamados');
  const respondidos = chamados.filter((c) => c.caixa_id === usuario.id && c.respondido_em);
  if (respondidosVistos) {
    for (const c of respondidos) if (!respondidosVistos.has(c.id)) aviso(`✓ ${c.vendedor_nome} viu o chamado e está vindo ao caixa.`, 'ok', 8000);
  }
  respondidosVistos = new Set(respondidos.map((c) => c.id));
  desenharChamados();
}
setInterval(desenharChamados, 30_000); // atualiza o "há X min"

$('#abrir-chamar').addEventListener('click', async () => {
  const caixa = $('#escolher-vendedor');
  if (!caixa.hidden) {
    caixa.hidden = true;
    $('#abrir-chamar').setAttribute('aria-expanded', 'false');
    return;
  }
  try {
    const vendedores = await api('GET', '/api/vendedores');
    $('#lista-vendedores').innerHTML = vendedores.length
      ? vendedores.map((v) => `<button class="chip" data-chamar="${v.id}" title="${v.conectado ? 'Com o sistema aberto no celular' : 'Celular bloqueado ou sistema fechado'}">
          <span class="ponto ${v.conectado ? 'on' : ''}"></span>${esc(v.nome)}</button>`).join('')
      : '<span class="suave">Nenhum vendedor cadastrado.</span>';
    caixa.hidden = false;
    $('#abrir-chamar').setAttribute('aria-expanded', 'true');
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

$('#lista-vendedores').addEventListener('click', (e) => {
  const b = e.target.closest('[data-chamar]');
  if (b) chamarVendedor(Number(b.dataset.chamar), null, b);
});

$('#meus-chamados').addEventListener('click', async (e) => {
  const de = e.target.closest('[data-rechamar]');
  if (de) return chamarVendedor(Number(de.dataset.rechamar), Number(de.dataset.pedido) || null, de);
  const cancelar = e.target.closest('[data-cancelar-chamado]');
  if (!cancelar) return;
  try {
    await api('POST', `/api/chamados/${cancelar.dataset.cancelarChamado}/cancelar`);
    await carregarChamados();
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

// ---------- Atualização ----------

async function atualizar() {
  carregarChamados().catch(() => {});
  try {
    if (aba === 'pedidos') {
      await carregarLista();
      if (selecionado) await abrir(selecionado);
    } else {
      await carregarFechamento();
    }
  } catch (erro) {
    if (erro.status !== 401) aviso(erro.message, 'erro');
  }
}

const mostrarAba = ativarAbas((nome) => {
  aba = nome;
  atualizar();
});
ouvirMudancas(atualizar, { chamado: () => carregarChamados().catch(() => {}) });
$('#busca').focus();

// Veio da tela Histórico, que abre o pedido aqui.
const pedidoDoLink = Number(new URLSearchParams(location.search).get('pedido'));
if (pedidoDoLink) {
  mostrarAba('pedidos');
  await abrir(pedidoDoLink, true);
  // No celular o pedido fica embaixo da lista: desce até ele, sem esconder o começo atrás do menu.
  const { top } = $('#detalhe').getBoundingClientRect();
  if (top > innerHeight / 2) window.scrollBy(0, top - $('#topo').offsetHeight - 12);
}
