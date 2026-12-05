// Módulo de entregas: carregar o caminhão, conferir a volta e consultar o que já foi entregue.
import {
  api, aviso, esc, reais, codigo, dataHora, iniciarPagina, ouvirMudancas, ativarAbas, telefoneFmt,
  aReceberNaEntrega, recebeuAlgum, faltaPagar,
} from './comum.js';
import { localidade, porLocalidade } from './localidades.js';

await iniciarPagina({ titulo: 'Entregas', papeis: ['admin'] });
const $ = (s) => document.querySelector(s);

let pedidos = []; // todos os pagos, na ordem da viagem: cidade, bairro, rua
let carradas = { na_rua: [], voltaram: [], entregadores: [] };
let cidadeEscolhida = '';

// O que está sendo carregado agora. Fica guardado neste aparelho: carregar o caminhão demora, e
// recarregar a página no meio não pode perder a carga.
const CHAVE_CARGA = 'entregas:carga';
// `moveis`: códigos do que subiu. É por móvel porque nem sempre cabe tudo o que o cliente comprou.
const rascunho = lerRascunho();
// Mudando a carga de um caminhão que já saiu: { id, moveis, entregador }. O rascunho fica de lado.
let edicao = null;
const carga = () => edicao ?? rascunho;

// Móveis que voltaram, em cada carrada aberta na tela (todos começam como entregues).
const voltaram = new Map();
const voltaramDa = (id) => {
  if (!voltaram.has(id)) voltaram.set(id, new Set());
  return voltaram.get(id);
};

function lerRascunho() {
  try {
    const r = JSON.parse(localStorage.getItem(CHAVE_CARGA)) ?? {};
    return { moveis: new Set(r.moveis), entregador: r.entregador ?? '' };
  } catch {
    return { moveis: new Set(), entregador: '' };
  }
}
function guardarRascunho() {
  try {
    localStorage.setItem(CHAVE_CARGA, JSON.stringify({ moveis: [...rascunho.moveis], entregador: rascunho.entregador }));
  } catch { /* sem armazenamento */ }
}

// ---------- Ajudas ----------

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const somar = (lista, valor) => lista.reduce((s, p) => s + valor(p), 0);
const resumoCarga = (clientes, moveis) => `${plural(clientes, 'cliente', 'clientes')} · ${plural(moveis, 'móvel', 'móveis')}`;
const listaMoveis = (p, itens) => `${itens.map((i) => `${codigo(i.codigo)} ${i.tipo_nome}`).join(', ')} (${p.cliente_nome})`;

// "Sítio Alegre", "sitio  alegre" e "Sitio Alegre " são o mesmo lugar.
const simples = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cidadeDe = (p) => p.cidade_nome ?? 'Sem cidade';
// O lugar vem do endereço, mesmo escrito de jeitos diferentes ("Pinho", "bairro do pim"…): veja localidades.js.
const lugarDe = (p) => localidade(p);
const porLugar = (lista) => [...porLocalidade(lista)].map(([titulo, l]) => ({ titulo, pedidos: l }));

// Móveis que ainda estão no galpão e podem ir para a carga que está na tela.
const livrePara = (c, i) => !i.entregue_em && (!i.carrada?.na_rua || i.carrada.id === c.id);
const livres = (p) => p.itens.filter((i) => livrePara(carga(), i));
const codigosLivres = (p) => livres(p).map((i) => i.codigo);
const disponivel = (p) => livres(p).length > 0;
const subiu = (i) => carga().moveis.has(i.codigo);
const naCarga = () => pedidos.filter((p) => livres(p).some(subiu));
// O pagamento na entrega é cobrado na primeira viagem do pedido (a central decide igual, em carradas.js).
const cobraNestaViagem = (p) => !recebeuAlgum(p)
  && !p.itens.some((i) => i.carrada?.na_rua && i.carrada.id < (edicao?.id ?? Infinity));

function agrupar(lista, chave) {
  const grupos = new Map();
  for (const p of lista) {
    if (!grupos.has(chave(p))) grupos.set(chave(p), []);
    grupos.get(chave(p)).push(p);
  }
  return [...grupos.values()];
}

const nomeMovel = (i, destaque) => `<span class="cod${i.codigo === destaque ? ' achado' : ''}">${codigo(i.codigo)}</span> ${esc(i.tipo_nome)}`;
// Com a caixinha, para dizer se este móvel subiu no caminhão.
const movelMarcavel = (i, destaque) => `
  <label class="movel marcavel${subiu(i) ? '' : ' fora'}"><input type="checkbox" data-movel="${i.codigo}" ${subiu(i) ? 'checked' : ''}>${nomeMovel(i, destaque)}</label>`;
const movelParado = (i, destaque) => {
  const onde = i.entregue_em ? ' <small>já entregue</small>' : livrePara(carga(), i) ? '' : ` <small>na rua com ${esc(i.carrada.entregador)}</small>`;
  return `<span class="movel${onde ? ' fora' : ''}">${nomeMovel(i, destaque)}${onde}</span>`;
};
const dinheiro = (p, cobra = cobraNestaViagem(p)) => [
  aReceberNaEntrega(p) && cobra && `<span class="selo aguardando">Cobrar ${reais(aReceberNaEntrega(p))}</span>`,
  faltaPagar(p) && `<span class="selo nao-pago">Não pagou ${reais(faltaPagar(p))}</span>`,
].filter(Boolean).join(' ');

// ---------- Pesquisa ----------

// "#10" é o pedido 10; "010", como está na etiqueta, é o móvel 10; "10" acha os dois.
// Texto acha pelo nome ou pelo endereço, sem ligar para acento ou maiúscula. null = nada digitado.
function pesquisa() {
  const t = $('#busca').value.trim();
  const numero = /^#?\d+$/.test(t) ? Number(t.replace('#', '')) : null;
  if (numero !== null) {
    const movel = !t.startsWith('#') ? numero : null;
    const pedido = !t.startsWith('0') ? numero : null;
    return { movel, combina: (p) => p.id === pedido || p.itens.some((i) => i.codigo === movel) };
  }
  const nome = simples(t);
  const onde = (p) => simples(`${p.cliente_nome} ${p.rua} ${p.bairro} ${p.complemento ?? ''} ${lugarDe(p)}`);
  return nome ? { combina: (p) => onde(p).includes(nome) } : null;
}

// Primeiro quem foi procurado; embaixo, quem ainda espera entrega perto dele: o mesmo bairro
// (ou sítio) e depois o resto da cidade, para aproveitar a viagem.
function gruposDaPesquisa(achados) {
  const ids = new Set(achados.map((p) => p.id));
  const outros = pedidos.filter((p) => !ids.has(p.id) && disponivel(p));
  const lugares = new Set(achados.map(lugarDe));
  const cidades = new Set(achados.map(cidadeDe));
  return [
    { titulo: achados.length === 1 ? 'Cliente procurado' : 'Encontrados', pedidos: achados },
    ...agrupar(outros.filter((p) => lugares.has(lugarDe(p))), lugarDe)
      .map((l) => ({ titulo: `Também em ${lugarDe(l[0])}`, pedidos: l })),
    ...agrupar(outros.filter((p) => cidades.has(cidadeDe(p)) && !lugares.has(lugarDe(p))), cidadeDe)
      .map((l) => ({ titulo: `Outros bairros de ${cidadeDe(l[0])}`, pedidos: l })),
  ];
}

// ---------- 1. Carregar caminhão ----------

function blocoCliente(p, destaque) {
  const aqui = livres(p);
  const livre = aqui.length > 0;
  const n = aqui.filter(subiu).length;
  const dentro = n > 0;
  let acao;
  if (p.entregue) acao = `<span class="selo pago">Entregue ${dataHora(p.entregue_em)}</span>`;
  else if (!livre) acao = '<span class="selo vendido">Na rua</span>';
  else {
    acao = `<button type="button" class="botao ${dentro ? 'primario' : 'secundario'}" data-carga="${codigosLivres(p).join(',')}" aria-pressed="${dentro}">${
      !dentro ? '+ Pôr no caminhão' : n === aqui.length ? '✓ No caminhão' : `✓ ${n} de ${aqui.length} no caminhão`}</button>`;
  }
  return `
    <div class="cliente${dentro ? ' dentro' : ''}">
      <div class="info">
        <div><strong class="nome">${esc(p.cliente_nome)}</strong> <small>pedido #${p.id}</small> ${dinheiro(p)}</div>
        <div><b>${esc(p.bairro)}</b> · ${esc(cidadeDe(p))} · ${esc(p.rua)}, ${esc(p.numero)}${p.complemento ? ` · ${esc(p.complemento)}` : ''}</div>
        <div class="moveis">${p.itens.map((i) => (dentro && aqui.length > 1 && aqui.includes(i) ? movelMarcavel : movelParado)(i, destaque)).join('')}</div>
        ${p.observacao ? `<div class="suave">Obs.: ${esc(p.observacao)}</div>` : ''}
        ${aqui.filter((i) => i.carrada?.entregue === 0).map((i) => `<div class="suave">O ${codigo(i.codigo)} já saiu com ${esc(i.carrada.entregador)} e voltou.</div>`).join('')}
        <div class="links">
          <a href="tel:${esc(p.telefone)}">${esc(telefoneFmt(p.telefone))}</a>
          <a href="/imprimir/ficha.html?pedido=${p.id}&auto=1" target="_blank">Imprimir ficha</a>
          ${livre && !edicao ? `<button type="button" data-baixa="${p.id}" data-moveis="${codigosLivres(p).join(',')}">Já recebeu</button>` : ''}
        </div>
      </div>
      ${acao}
    </div>`;
}

function desenharLista() {
  const busca = pesquisa();
  const esperando = pedidos.filter(disponivel);
  const porCidade = agrupar(esperando, cidadeDe);
  if (!porCidade.some((l) => cidadeDe(l[0]) === cidadeEscolhida)) cidadeEscolhida = '';

  $('#cidades').hidden = Boolean(busca) || porCidade.length < 2;
  $('#cidades').innerHTML = [['', 'Todas', esperando.length], ...porCidade.map((l) => [cidadeDe(l[0]), cidadeDe(l[0]), l.length])]
    .map(([valor, nome, n]) => `<button type="button" data-cidade="${esc(valor)}" class="${valor === cidadeEscolhida ? 'ativo' : ''}">${esc(nome)} (${n})</button>`).join('');

  let grupos;
  if (busca) {
    const achados = pedidos.filter(busca.combina);
    if (!achados.length) {
      $('#lista').innerHTML = `<p class="vazio">Nada encontrado para "${esc($('#busca').value.trim())}".<br>Só aparecem aqui pedidos já pagos no caixa.</p>`;
      return;
    }
    grupos = gruposDaPesquisa(achados);
  } else if (!esperando.length) {
    $('#lista').innerHTML = '<p class="vazio">Ninguém esperando entrega.</p>';
    return;
  } else if (cidadeEscolhida) {
    grupos = porLugar(esperando.filter((p) => cidadeDe(p) === cidadeEscolhida));
  } else {
    grupos = porLugar(esperando);
  }

  $('#lista').innerHTML = grupos.map((g) => {
    const grupo = g.pedidos.filter(disponivel);
    const codigos = grupo.flatMap(codigosLivres);
    const todos = codigos.every((n) => carga().moveis.has(n));
    return `
      <div class="grupo-entrega">
        <h3>${esc(g.titulo)} <small>(${g.pedidos.length})</small>
          ${grupo.length > 1 ? `<button type="button" class="botao pequeno secundario" data-carga="${codigos.join(',')}">${todos ? 'Tirar todos' : 'Pôr todos'}</button>` : ''}</h3>
        ${g.pedidos.map((p) => blocoCliente(p, busca?.movel)).join('')}
      </div>`;
  }).join('') + (busca && grupos.length === 1
    ? '<p class="vazio">Mais ninguém esperando entrega nessa cidade.</p>'
    : busca ? '' : '<p class="centro-link"><a href="/imprimir/romaneio.html" target="_blank">Imprimir a lista de quem está esperando</a></p>');
}

// O mesmo cliente (mesmo telefone) com outro pedido esperando, que ainda não está na carga.
const outrasCompras = (p) => pedidos.filter((o) => o.id !== p.id && o.telefone === p.telefone && disponivel(o) && !livres(o).some(subiu));

function desenharCaminhao() {
  const lista = naCarga();
  const cobrar = somar(lista.filter(cobraNestaViagem), aReceberNaEntrega);
  const ficam = lista.filter((p) => !livres(p).every(subiu)).map((p) => listaMoveis(p, livres(p).filter((i) => !subiu(i))));
  const devendo = lista.filter(faltaPagar);
  $('#caminhao').classList.toggle('vazia', !lista.length && !edicao);
  $('#caminhao-titulo').textContent = edicao ? `Mudar carrada ${edicao.id}` : 'Caminhão';
  $('#caminhao-resumo').textContent = lista.length ? resumoCarga(lista.length, carga().moveis.size) : 'vazio';
  $('#carga-dica').hidden = !lista.length;
  $('#carga').innerHTML = lista.map((p) => `
    <li><div class="desc"><strong>${esc(p.cliente_nome)}</strong> <small>${esc(p.bairro)} · ${esc(cidadeDe(p))}</small>
      <div class="moveis">${livres(p).map((i) => movelMarcavel(i)).join('')}</div>
      ${outrasCompras(p).map((o) => `<button type="button" class="chip" data-carga="${codigosLivres(o).join(',')}">+ Outra compra: #${o.id} (${plural(livres(o).length, 'móvel', 'móveis')})</button>`).join('')}</div>
      <button type="button" class="botao-icone" data-carga="${codigosLivres(p).filter((n) => carga().moveis.has(n)).join(',')}" aria-label="Tirar ${esc(p.cliente_nome)} do caminhão">✕</button></li>`).join('')
    || '<li class="suave">Toque em "Pôr no caminhão" nos clientes da viagem, ou digite o nº do móvel e aperte Enter.</li>';
  $('#carga-avisos').innerHTML = `
    ${ficam.length ? `<div class="mensagem info">Não ${ficam.length === 1 ? 'sobe' : 'sobem'} agora: ${esc(ficam.join('; '))}</div>` : ''}
    ${cobrar ? `<div class="mensagem alerta">Cobrar na entrega: ${reais(cobrar)}</div>` : ''}
    ${devendo.length ? `<div class="mensagem erro">Ainda não pagou no caixa: ${devendo.map((p) => `${esc(p.cliente_nome)} (${reais(faltaPagar(p))})`).join(', ')}</div>` : ''}`;
  $('#form-saida').hidden = !lista.length;
  $('#entregadores').innerHTML = carradas.entregadores.map((n) => `<button type="button" class="chip" data-entregador="${esc(n)}">${esc(n)}</button>`).join('');
  $('#botao-saida').textContent = edicao ? 'Salvar e imprimir a folha nova' : 'Caminhão saiu: imprimir folha';
  $('#acoes-edicao').hidden = !edicao;
}

function mudarCarga(codigos) {
  const atual = carga().moveis;
  // Com todos já dentro, o mesmo botão tira.
  const tirar = codigos.every((n) => atual.has(n));
  for (const n of codigos) if (tirar) atual.delete(n); else atual.add(n);
  if (!edicao) guardarRascunho();
  desenharLista();
  desenharCaminhao();
}

function trocarEdicao(nova) {
  edicao = nova;
  $('#entregador').value = carga().entregador;
  desenhar();
}

$('#busca').addEventListener('input', desenharLista);
// Enter com o número do móvel põe só aquele móvel no caminhão; com nome ou pedido, tudo o que o cliente
// tem para receber. O texto fica selecionado para o próximo número.
$('#form-busca').addEventListener('submit', (e) => {
  e.preventDefault();
  const busca = pesquisa();
  if (!busca) return;
  const achados = pedidos.filter(busca.combina);
  const esperando = achados.filter(disponivel);
  const movel = achados.flatMap((p) => p.itens).find((i) => i.codigo === busca.movel);
  if (achados.length === 1 && movel && !livrePara(carga(), movel)) {
    aviso(movel.entregue_em ? `O ${codigo(movel.codigo)} já foi entregue.` : `O ${codigo(movel.codigo)} já está na rua com ${movel.carrada.entregador}.`, 'erro');
  } else if (esperando.length === 1) {
    const [p] = esperando;
    const codigos = codigosLivres(p).includes(busca.movel) ? [busca.movel] : codigosLivres(p);
    if (codigos.every((n) => carga().moveis.has(n))) aviso('Já está no caminhão.', 'info', 2500);
    else mudarCarga(codigos);
  } else if (esperando.length) {
    aviso('Tem mais de um. Toque em "Pôr no caminhão" no cliente certo.', 'info', 3500);
  } else if (achados.length) {
    aviso(achados[0].entregue ? `${achados[0].cliente_nome} já recebeu.` : `Os móveis de ${achados[0].cliente_nome} já estão na rua.`, 'erro');
  } else {
    aviso('Nada encontrado.', 'erro', 2500);
  }
  $('#busca').select();
});

$('#cidades').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cidade]');
  if (!b) return;
  cidadeEscolhida = b.dataset.cidade;
  desenharLista();
});

// No celular o caminhão é uma barra embaixo, que abre ao tocar.
function abrirCaminhao(aberto) {
  $('#caminhao').classList.toggle('aberto', aberto);
  $('#abrir-caminhao').setAttribute('aria-expanded', String(aberto));
}
$('#abrir-caminhao').addEventListener('click', () => abrirCaminhao(!$('#caminhao').classList.contains('aberto')));

function digitouEntregador(nome) {
  carga().entregador = nome;
  if (!edicao) guardarRascunho();
}
$('#entregador').addEventListener('input', (e) => digitouEntregador(e.target.value));
$('#entregadores').addEventListener('click', (e) => {
  const b = e.target.closest('[data-entregador]');
  if (!b) return;
  $('#entregador').value = b.dataset.entregador;
  digitouEntregador(b.dataset.entregador);
});

$('#form-saida').addEventListener('submit', async (e) => {
  e.preventDefault();
  const botao = $('#botao-saida');
  const corpo = { entregador: $('#entregador').value, moveis: [...carga().moveis] };
  botao.disabled = true;
  try {
    const c = edicao ? await api('PUT', `/api/carradas/${edicao.id}`, corpo) : await api('POST', '/api/carradas', corpo);
    if (edicao) edicao = null;
    else {
      rascunho.moveis.clear();
      rascunho.entregador = '';
      guardarRascunho();
    }
    $('#entregador').value = carga().entregador;
    $('#busca').value = '';
    abrirCaminhao(false);
    const folha = window.open(`/imprimir/romaneio.html?carrada=${c.id}&auto=1`, '_blank');
    aviso(`Carrada ${c.id} na rua com ${c.entregador}.${folha ? '' : ' Toque em "Imprimir folha".'}`, 'ok', 5000);
    await atualizar();
    mostrarAba('rua');
  } catch (erro) {
    aviso(erro.message, 'erro', 8000);
  } finally {
    botao.disabled = false;
  }
});

$('#nao-mudar').addEventListener('click', () => {
  trocarEdicao(null);
  abrirCaminhao(false);
  mostrarAba('rua');
});
$('#cancelar-saida').addEventListener('click', async () => {
  if (!confirm(`Cancelar a saída da carrada ${edicao.id}?\n\nTodos os clientes dela voltam a esperar entrega.`)) return;
  try {
    await api('POST', `/api/carradas/${edicao.id}/desfazer`);
    aviso(`Saída da carrada ${edicao.id} cancelada.`, 'ok');
    abrirCaminhao(false);
    trocarEdicao(null);
    await atualizar();
  } catch (erro) {
    aviso(erro.message, 'erro', 8000);
  }
});

// Baixa sem caminhão: o cliente veio buscar, ou ficou esquecido na conferência.
async function darBaixa(id, codigos, entregue) {
  const p = pedidos.find((x) => x.id === id);
  const quais = listaMoveis(p, p.itens.filter((i) => codigos.includes(i.codigo)));
  const cobrar = cobraNestaViagem(p) && aReceberNaEntrega(p);
  const pergunta = entregue
    ? [`Já foi entregue?\n${quais}`,
      cobrar && `Confirme também que pagou os ${reais(cobrar)} da entrega.`,
      faltaPagar(p) && `Atenção: ainda deve ${reais(faltaPagar(p))} no caixa.`]
    : [`Não foi entregue?\n${quais}\n\nVolta a esperar entrega.`];
  if (!confirm(pergunta.filter(Boolean).join('\n\n'))) return;
  try {
    await api('POST', `/api/pedidos/${id}/entrega`, { entregue, moveis: codigos });
    aviso(entregue ? 'Baixa feita.' : 'Voltou para a lista de quem espera.', 'ok', 2500);
    await atualizar();
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
}

document.querySelector('main').addEventListener('click', (e) => {
  const b = e.target.closest('[data-carga], [data-baixa], [data-desfazer-baixa]');
  if (!b) return;
  if (b.dataset.carga) mudarCarga(b.dataset.carga.split(',').map(Number));
  else if (b.dataset.baixa) darBaixa(Number(b.dataset.baixa), b.dataset.moveis.split(',').map(Number), true);
  else darBaixa(Number(b.dataset.desfazerBaixa), [Number(b.dataset.codigo)], false);
});
document.querySelector('main').addEventListener('change', (e) => {
  const caixa = e.target.closest('[data-movel]');
  if (!caixa) return;
  const dono = caixa.closest('#lista, #carga').id;
  mudarCarga([Number(caixa.dataset.movel)]);
  $(`#${dono} [data-movel="${caixa.dataset.movel}"]`)?.focus();
});

// ---------- 2. Na rua ----------

// O que foi entregue desta carrada, segundo as caixinhas da tela: [pedido, móveis entregues, móveis que voltaram]
function conferencia(c) {
  const fora = voltaramDa(c.id);
  return c.pedidos.map((p) => ({ p, chegou: p.itens.filter((i) => !fora.has(i.codigo)), voltou: p.itens.filter((i) => fora.has(i.codigo)) }));
}
// Só paga ao entregador quem recebeu pelo menos um móvel.
const receberDoEntregador = (conf) => somar(conf.filter((x) => x.p.cobra && x.chegou.length), (x) => aReceberNaEntrega(x.p));

function desenharRua() {
  $('#rua').innerHTML = carradas.na_rua.map((c) => {
    const conf = conferencia(c);
    const entregues = somar(conf, (x) => x.chegou.length);
    const receber = receberDoEntregador(conf);
    return `
      <div class="cartao" data-carrada="${c.id}">
        <div class="linha-topo">
          <div><h2 class="entregador">${esc(c.entregador)}</h2>
            <small>Carrada ${c.id} · saiu ${dataHora(c.saiu_em)} · ${resumoCarga(c.pedidos.length, c.qtd_moveis)}</small></div>
          <div class="grupo-botoes">
            <a class="botao pequeno secundario" href="/imprimir/romaneio.html?carrada=${c.id}" target="_blank">Imprimir folha</a>
            <button type="button" class="botao pequeno secundario" data-mudar>Mudar carga</button>
          </div>
        </div>
        <p class="dica">Quando o caminhão voltar, confira com a folha e desmarque só o que <strong>não</strong> foi entregue.</p>
        ${conf.map(({ p, chegou, voltou }) => `
          <div class="conferir${chegou.length ? '' : ' voltou'}">
            <input type="checkbox" id="recebeu-${p.id}" data-recebeu="${p.itens.map((i) => i.codigo).join(',')}" ${voltou.length ? '' : 'checked'} ${chegou.length && voltou.length ? 'data-parte' : ''}>
            <div class="info"><label for="recebeu-${p.id}"><strong>${esc(p.cliente_nome)}</strong> <small>#${p.id} · ${esc(p.bairro)} · ${esc(cidadeDe(p))}</small> ${dinheiro(p, p.cobra)}</label>
              <div class="moveis">${p.itens.map((i) => (p.itens.length > 1
                ? `<label class="movel marcavel${voltou.includes(i) ? ' fora' : ''}"><input type="checkbox" data-recebeu="${i.codigo}" ${voltou.includes(i) ? '' : 'checked'}>${nomeMovel(i)}</label>`
                : `<span class="movel">${nomeMovel(i)}</span>`)).join('')}</div></div>
            ${voltou.length ? `<span class="selo nao-pago">${chegou.length ? `Voltou ${voltou.map((i) => codigo(i.codigo)).join(', ')}` : 'Não recebeu'}</span>` : ''}
          </div>`).join('')}
        ${receber ? `<div class="mensagem alerta">Receber do entregador: ${reais(receber)}</div>` : ''}
        <button type="button" class="botao primario grande" data-chegou>${entregues
          ? `Caminhão voltou: dar baixa em ${plural(entregues, 'móvel', 'móveis')}`
          : 'Caminhão voltou: nada foi entregue'}</button>
      </div>`;
  }).join('') || '<div class="cartao"><p class="vazio">Nenhum caminhão na rua.</p></div>';
  // Cliente que recebeu só uma parte: a caixinha dele fica com o traço.
  for (const caixa of document.querySelectorAll('#rua [data-parte]')) caixa.indeterminate = true;
}

$('#rua').addEventListener('change', (e) => {
  const caixa = e.target.closest('[data-recebeu]');
  if (!caixa) return;
  const fora = voltaramDa(Number(caixa.closest('[data-carrada]').dataset.carrada));
  for (const n of caixa.dataset.recebeu.split(',').map(Number)) if (caixa.checked) fora.delete(n); else fora.add(n);
  desenharRua();
  $(`#rua ${caixa.id ? `#${caixa.id}` : `[data-recebeu="${caixa.dataset.recebeu}"]`}`)?.focus();
});

$('#rua').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-mudar], [data-chegou]');
  if (!b) return;
  const c = carradas.na_rua.find((x) => x.id === Number(b.closest('[data-carrada]').dataset.carrada));
  if ('mudar' in b.dataset) {
    $('#busca').value = '';
    trocarEdicao({ id: c.id, moveis: new Set(c.pedidos.flatMap((p) => p.itens.map((i) => i.codigo))), entregador: c.entregador });
    abrirCaminhao(true);
    mostrarAba('carregar');
    return;
  }
  const conf = conferencia(c);
  const entregues = conf.flatMap((x) => x.chegou.map((i) => i.codigo));
  const faltou = conf.filter((x) => x.voltou.length);
  const receber = receberDoEntregador(conf);
  const divida = somar(conf.filter((x) => x.chegou.length), (x) => faltaPagar(x.p));
  const pergunta = [
    `${c.entregador} voltou: ${plural(entregues.length, 'móvel entregue', 'móveis entregues')}.`,
    faltou.length && `Não ${somar(faltou, (x) => x.voltou.length) === 1 ? 'foi entregue' : 'foram entregues'}:\n${faltou.map((x) => listaMoveis(x.p, x.voltou)).join('\n')}`,
    receber && `Confirme que trouxe ${reais(receber)} dos clientes.`,
    divida && `Atenção: entre os que receberam, ainda falta pagar ${reais(divida)} no caixa.`,
  ];
  if (!confirm(pergunta.filter(Boolean).join('\n\n'))) return;
  b.disabled = true;
  try {
    await api('POST', `/api/carradas/${c.id}/chegada`, { entregues });
    voltaram.delete(c.id);
    aviso(`Baixa feita: ${plural(entregues.length, 'móvel entregue', 'móveis entregues')}.`, 'ok');
    await atualizar();
  } catch (erro) {
    b.disabled = false;
    aviso(erro.message, 'erro', 8000);
  }
});

// ---------- 3. Entregues ----------

function desenharEntregues() {
  // Um por linha, para poder corrigir só o móvel que foi baixado errado.
  const entregues = pedidos.flatMap((p) => p.itens.filter((i) => i.entregue_em).map((i) => ({ p, i })));
  const linhas = (lista) => lista.map(({ p, i }) => `
    <li><div class="desc">${nomeMovel(i)} · <strong>${esc(p.cliente_nome)}</strong>
      <small>#${p.id} · ${esc(p.bairro)} · ${esc(cidadeDe(p))} · ${dataHora(i.entregue_em)}</small></div>
      <button type="button" class="botao pequeno secundario" data-desfazer-baixa="${p.id}" data-codigo="${i.codigo}">Não recebeu</button></li>`).join('');
  const semCaminhao = entregues.filter(({ i }) => !i.carrada?.entregue);
  $('#entregues').innerHTML = carradas.voltaram.map((c) => `
    <div class="cartao">
      <div class="linha-topo">
        <div><h2 class="entregador">${esc(c.entregador)}</h2>
          <small>Carrada ${c.id} · saiu ${dataHora(c.saiu_em)} · voltou ${dataHora(c.chegou_em)} · ${c.qtd_entregues} de ${plural(c.qtd_moveis, 'móvel entregue', 'móveis entregues')}</small></div>
        <a class="botao pequeno secundario" href="/imprimir/romaneio.html?carrada=${c.id}" target="_blank">Ver folha</a>
      </div>
      <ul class="itens">${linhas(entregues.filter(({ i }) => i.carrada?.entregue && i.carrada.id === c.id))}</ul>
    </div>`).join('')
    + (semCaminhao.length ? `<div class="cartao"><h2>Entregues sem caminhão</h2><ul class="itens">${linhas(semCaminhao)}</ul></div>` : '')
    || '<div class="cartao"><p class="vazio">Nenhuma entrega feita ainda.</p></div>';
}

// ---------- Atualização ----------

function desenhar() {
  const esperando = pedidos.filter((p) => p.itens.some((i) => !i.entregue_em && !i.carrada?.na_rua)).length;
  $('[data-aba="carregar"]').textContent = `1. Carregar caminhão (${esperando})`;
  $('[data-aba="rua"]').textContent = `2. Na rua (${carradas.na_rua.length})`;
  $('[data-aba="entregues"]').textContent = `3. Entregues (${pedidos.filter((p) => p.itens.some((i) => i.entregue_em)).length})`;
  desenharLista();
  desenharCaminhao();
  desenharRua();
  desenharEntregues();
}

// Alguém cancelou o pedido, deu baixa ou pôs em outro caminhão por outro aparelho.
function tirarIndisponiveis(c) {
  const esperando = new Set(pedidos.flatMap((p) => p.itens).filter((i) => livrePara(c, i)).map((i) => i.codigo));
  const sairam = [...c.moveis].filter((n) => !esperando.has(n));
  for (const n of sairam) c.moveis.delete(n);
  if (sairam.length) aviso(`Saiu da carga, porque não está mais esperando entrega: ${sairam.map(codigo).join(', ')}.`, 'info', 8000);
}

async function atualizar() {
  [pedidos, carradas] = await Promise.all([api('GET', '/api/relatorios/romaneio?pendentes=0'), api('GET', '/api/carradas')]);
  if (edicao && !carradas.na_rua.some((c) => c.id === edicao.id)) {
    edicao = null;
    $('#entregador').value = rascunho.entregador;
  }
  tirarIndisponiveis(carga());
  if (!edicao) guardarRascunho();
  desenhar();
}

$('#entregador').value = rascunho.entregador;
const mostrarAba = ativarAbas(() => window.scrollTo(0, 0));
// Ao conectar, já carrega tudo pela primeira vez.
ouvirMudancas(() => atualizar().catch((erro) => {
  if (erro.status !== 401) aviso(erro.message, 'erro');
}));
