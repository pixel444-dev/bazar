import {
  api, aviso, esc, reais, codigo, dataHora, iniciarPagina, ouvirMudancas, ativarAbas, lerFormulario,
  seloMovel, paraCentavos, centavosParaTexto, ROTULO_PAPEL,
  diaHoje, nomeDia, botoesDias, botaoDoEnvio, descricaoMovel, ROTULO_MOVEL, lerFaixas, juntarFaixas, nomeFaixa,
} from './comum.js';

let { config } = await iniciarPagina({ titulo: 'Administração', papeis: ['admin'] });
const $ = (s) => document.querySelector(s);
let aba = 'painel';

async function recarregarConfig() {
  config = await api('GET', '/api/config');
  const opcoes = config.tipos.map((t) => `<option value="${t.id}">${esc(t.nome)}</option>`).join('');
  for (const sel of document.querySelectorAll('.seletor-tipo')) {
    const atual = sel.value;
    sel.innerHTML = `<option value="">Escolha o tipo…</option>${opcoes}<option value="novo">+ Novo tipo…</option>`;
    sel.value = atual;
  }
}

// "+ Novo tipo…" nos seletores: cria o tipo na hora e já deixa ele escolhido.
for (const sel of document.querySelectorAll('.seletor-tipo')) {
  let anterior = '';
  sel.addEventListener('focus', () => { anterior = sel.value; });
  sel.addEventListener('change', async () => {
    if (sel.value !== 'novo') {
      anterior = sel.value;
      return;
    }
    const nome = prompt('Nome do novo tipo de móvel:');
    sel.value = anterior;
    if (!nome?.trim()) return;
    try {
      const { id } = await api('POST', '/api/admin/tipos', { nome });
      await recarregarConfig();
      sel.value = anterior = String(id);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      aviso(`Tipo "${nome.trim()}" adicionado.`, 'ok', 2500);
    } catch (erro) {
      alert(erro.message); // dentro da janela do móvel o aviso ficaria escondido atrás dela
    }
  });
}

// ---------- Painel ----------

// Dia escolhido no painel: undefined segue "hoje" (vira o dia sozinho à meia-noite), "" é todos os dias.
let diaPainel;

$('#painel').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dia]');
  if (!b) return;
  diaPainel = b.dataset.dia;
  carregarAba('painel');
});

async function carregarPainel() {
  const dia = diaPainel ?? diaHoje();
  const [r, backup] = await Promise.all([api('GET', `/api/relatorios/resumo?dia=${dia}`), api('GET', '/api/admin/backup')]);
  const doDia = r.dia ? ` (${nomeDia(r.dia)})` : '';
  const m = r.moveis;
  const totalMoveis = m.sem_cadastro + m.disponivel + m.reservado + m.vendido;
  const pv = r.previsao;
  const atingido = pv.total ? Math.round((pv.vendido / pv.total) * 100) : 0;
  $('#painel').innerHTML = `
    <div class="cartao previsao">
      <h2>Previsão de faturamento</h2>
      <p class="dica">Quanto entra se todos os móveis cadastrados forem vendidos pelo preço da etiqueta.</p>
      <div class="estatisticas">
        <div class="estatistica principal"><small>Se vender tudo</small><strong>${reais(pv.total)}</strong></div>
        <div class="estatistica"><small>Já vendido</small><strong>${reais(pv.vendido)}</strong></div>
        <div class="estatistica"><small>Reservado agora</small><strong>${reais(pv.reservado)}</strong></div>
        <div class="estatistica"><small>Ainda no galpão</small><strong>${reais(pv.disponivel)}</strong></div>
      </div>
      <div class="barra-progresso" role="progressbar" aria-valuenow="${atingido}" aria-valuemin="0" aria-valuemax="100"><span style="width:${atingido}%"></span></div>
      <p class="suave">${atingido}% da previsão já foi vendido.
        ${pv.sem_preco ? `<strong>${pv.sem_preco} etiqueta${pv.sem_preco > 1 ? 's' : ''} sem cadastro</strong> ainda não ${pv.sem_preco > 1 ? 'entram' : 'entra'} na conta.` : ''}
        ${pv.nao_achados ? `<strong>${pv.nao_achados} não achado${pv.nao_achados > 1 ? 's' : ''}</strong> na conferência ${pv.nao_achados > 1 ? 'ficaram' : 'ficou'} de fora.` : ''}</p>
    </div>
    <div class="cartao">
      <h2>Vendas ${r.dia ? `de ${nomeDia(r.dia)}` : 'de todos os dias'}</h2>
      <p class="dica">Escolha o dia para ver só o dinheiro que entrou nele. Quem pagou depois conta no dia em que pagou.</p>
      ${botoesDias(r)}
      <div class="estatisticas">
        <div class="estatistica principal"><small>Total vendido${doDia}</small><strong>${reais(r.formas.total)}</strong></div>
        <div class="estatistica"><small>Dinheiro</small><strong>${reais(r.formas.dinheiro)}</strong></div>
        <div class="estatistica"><small>Sangrias (saiu da gaveta)</small><strong>${reais(r.formas.sangria)}</strong></div>
        <div class="estatistica"><small>Pix</small><strong>${reais(r.formas.pix)}</strong></div>
        <div class="estatistica"><small>Cartão</small><strong>${reais(r.formas.cartao)}</strong></div>
        <div class="estatistica"><small>Na entrega (falta cobrar)</small><strong>${reais(r.entregas.a_receber)}</strong></div>
        <div class="estatistica"><small>Pagar depois (falta receber)</small><strong>${reais(r.depois.a_receber)}</strong></div>
        <div class="estatistica"><small>Pedidos pagos</small><strong>${r.pedidos.pago}</strong></div>
      </div>
    </div>
    <div class="estatisticas">
      <div class="estatistica"><small>Aguardando no caixa agora</small><strong>${r.pedidos.aguardando}</strong></div>
      <div class="estatistica"><small>Móveis no total</small><strong>${totalMoveis}</strong></div>
      <div class="estatistica"><small>Disponíveis</small><strong>${m.disponivel}</strong></div>
      <div class="estatistica"><small>Reservados agora</small><strong>${m.reservado}</strong></div>
      <div class="estatistica"><small>Vendidos</small><strong>${m.vendido}</strong></div>
      <div class="estatistica"><small>Sem cadastro</small><strong>${m.sem_cadastro}</strong></div>
      <div class="estatistica"><small>Não achados</small><strong>${m.nao_achado}</strong></div>
      <div class="estatistica"><small>Entregas pendentes</small><strong>${r.entregas.pendentes}</strong></div>
    </div>
    <div class="grade-cartoes">
      <div class="cartao">
        <h2>Por tipo</h2>
        <div class="rolagem"><table class="tabela">
          <thead><tr><th>Tipo</th><th class="num">Total</th><th class="num">Disponíveis</th><th class="num">Reservados</th><th class="num">Vendidos</th><th class="num">Se vender tudo</th></tr></thead>
          <tbody>${r.tipos.map((t) => `<tr><td>${esc(t.nome)}</td><td class="num">${t.total}</td><td class="num">${t.disponiveis}</td><td class="num">${t.reservados}</td><td class="num">${t.vendidos}</td><td class="num">${reais(t.valor_total)}</td></tr>`).join('')
            || '<tr><td colspan="6" class="vazio">Nenhum móvel cadastrado.</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="cartao">
        <h2>Por vendedor${doDia}</h2>
        <div class="rolagem"><table class="tabela">
          <thead><tr><th>Vendedor</th><th class="num">Pedidos</th><th class="num">Móveis</th><th class="num">Total</th></tr></thead>
          <tbody>${r.vendedores.map((v) => `<tr><td>${esc(v.nome)}</td><td class="num">${v.pedidos}</td><td class="num">${v.itens}</td><td class="num">${reais(v.total)}</td></tr>`).join('')
            || `<tr><td colspan="4" class="vazio">Nenhuma venda paga${r.dia ? ' nesse dia' : ' ainda'}.</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="cartao">
        <h2>Por caixa${doDia}</h2>
        <div class="rolagem"><table class="tabela">
          <thead><tr><th>Caixa</th><th class="num">Dinheiro</th><th class="num">Pix</th><th class="num">Cartão</th><th class="num">Na entrega</th></tr></thead>
          <tbody>${r.caixas.map((c) => `<tr><td>${esc(c.nome)}</td><td class="num">${reais(c.dinheiro)}</td><td class="num">${reais(c.pix)}</td><td class="num">${reais(c.cartao)}</td><td class="num">${reais(c.entrega)}</td></tr>`).join('')
            || `<tr><td colspan="5" class="vazio">Nenhum pagamento${r.dia ? ' nesse dia' : ' ainda'}.</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="cartao">
        <h2>Relatórios</h2>
        <div class="grupo-botoes">
          <a class="botao primario" href="/imprimir/relatorio.html" target="_blank">Relatório de vendas (PDF)</a>
          <a class="botao primario" href="/entregas.html">Entregas e romaneio</a>
          <a class="botao secundario" href="/api/relatorios/vendas.csv">Planilha de vendas (Excel)</a>
        </div>
        <p class="dica" style="margin-top:12px">Último backup: ${backup ? dataHora(backup.quando) : 'ainda não feito'}
          ${backup?.erro_extra ? `<br><span style="color:var(--erro)">${esc(backup.erro_extra)}</span>` : ''}</p>
      </div>
    </div>`;
}

// ---------- Móveis ----------

let moveis = [];
let ultimoCadastro = null;

async function carregarListaMoveis() {
  moveis = await api('GET', '/api/moveis');
  mostrarMoveis();
}

async function carregarMoveis() {
  await Promise.all([recarregarConfig(), carregarListaMoveis()]);
  mostrarAtalhos();
  mostrarFila();
}

// ---- Cadastrar móvel: a etiqueta (número) é criada junto ----

const formNovo = $('#form-novo');
// Se a conexão cair depois de criar os números e antes de confirmar tipo e preço, tentar de novo usa os
// mesmos números. Só vale para o mesmo cadastro: outro móvel nunca pode ficar por cima desse.
let faixaPendente = null;

function mostrarAtalhos() {
  const tipoId = formNovo.elements.tipo_id.value;
  const usados = config.tipos.filter((t) => t.qtd).sort((a, b) => b.qtd - a.qtd).slice(0, 8)
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')); // ordem fixa: os botões não mudam de lugar a cada cadastro
  $('#novo-tipos').innerHTML = usados.map((t) => `
    <button type="button" class="chip${String(t.id) === tipoId ? ' ativo' : ''}" data-tipo="${t.id}">${esc(t.nome)}</button>`).join('');
  $('#novo-tipos').hidden = !usados.length;

  // Os preços mais comuns desse tipo, do menor para o maior.
  const vezes = new Map();
  for (const m of moveis) {
    if (tipoId && String(m.tipo_id) === tipoId && m.preco_centavos) vezes.set(m.preco_centavos, (vezes.get(m.preco_centavos) ?? 0) + 1);
  }
  const precos = [...vezes].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p]) => p).sort((a, b) => a - b);
  const atual = paraCentavos(formNovo.elements.preco.value);
  $('#novo-precos').innerHTML = precos.map((p) => `
    <button type="button" class="chip${p === atual ? ' ativo' : ''}" data-preco="${p}">${reais(p)}</button>`).join('');
  $('#novo-precos').hidden = !precos.length;

  const qtd = Number(formNovo.elements.quantidade.value) || 1;
  $('#novo-salvar').textContent = qtd > 1 ? `Cadastrar ${qtd} móveis` : 'Cadastrar móvel';
}

formNovo.addEventListener('input', mostrarAtalhos);
formNovo.addEventListener('change', mostrarAtalhos);
formNovo.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tipo], [data-preco], [data-somar]');
  if (!b) return;
  const campos = formNovo.elements;
  if (b.dataset.tipo) campos.tipo_id.value = b.dataset.tipo;
  else if (b.dataset.preco) campos.preco.value = centavosParaTexto(Number(b.dataset.preco));
  else campos.quantidade.value = Math.min(200, Math.max(1, (Number(campos.quantidade.value) || 1) + Number(b.dataset.somar)));
  mostrarAtalhos();
});

formNovo.addEventListener('submit', async (e) => {
  e.preventDefault();
  const campos = formNovo.elements;
  const quantidade = Number(campos.quantidade.value);
  const preco = paraCentavos(campos.preco.value);
  if (!(preco > 0 && preco <= 10_000_000)) {
    campos.preco.focus();
    return aviso('Confira o preço. Exemplo: 150', 'erro');
  }
  const salvar = $('#novo-salvar');
  salvar.disabled = true;
  try {
    const dados = { tipo_id: Number(campos.tipo_id.value), preco_centavos: preco, descricao: campos.descricao.value };
    const chave = JSON.stringify([quantidade, dados]);
    if (faixaPendente?.chave !== chave) faixaPendente = { chave, ...await api('POST', '/api/admin/etiquetas', { quantidade }) };
    const faixa = faixaPendente;
    await api('POST', '/api/admin/moveis/lote', { de: faixa.de, ate: faixa.ate, ...dados });
    faixaPendente = null;
    porNaFila([[faixa.de, faixa.ate]]);
    const tipo = config.tipos.find((t) => t.id === dados.tipo_id);
    const pronto = $('#novo-pronto');
    pronto.innerHTML = `Pronto! ${esc(tipo?.nome)} por ${reais(preco)}${quantidade > 1 ? ' cada' : ''}
      <div class="conf-numero">${nomeFaixa([faixa.de, faixa.ate])}</div>
      ${quantidade > 1 ? 'São os números das etiquetas. Elas já estão' : 'É o número da etiqueta. Ela já está'} na lista para imprimir.`;
    pronto.hidden = false;
    // O tipo fica escolhido, porque o próximo móvel costuma ser parecido.
    campos.preco.value = '';
    campos.descricao.value = '';
    campos.quantidade.value = 1;
    await carregarMoveis().catch(() => {});
    pronto.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  } finally {
    salvar.disabled = false;
  }
});

// ---- Etiquetas para imprimir: os móveis novos entram sozinhos na lista ----

const CHAVE_FILA = 'etiquetas-para-imprimir';
let fila = [];
let ultimaImpressao = [];
try { fila = juntarFaixas(JSON.parse(localStorage.getItem(CHAVE_FILA)) ?? []); } catch { /* sem armazenamento */ }

const quantasNaFaixa = (faixas) => faixas.reduce((s, [de, ate]) => s + ate - de + 1, 0);
const plural = (n) => `${n} etiqueta${n === 1 ? '' : 's'}`;

function salvarFila(faixas) {
  fila = juntarFaixas(faixas);
  try { localStorage.setItem(CHAVE_FILA, JSON.stringify(fila)); } catch { /* sem armazenamento */ }
  mostrarFila();
}
const porNaFila = (faixas) => salvarFila([...fila, ...faixas]);

function mostrarFila() {
  const total = quantasNaFaixa(fila);
  $('#fila-info').textContent = total
    ? 'Estas são as que vão sair. Toque em uma para tirar da lista.'
    : 'Quando você cadastrar um móvel, a etiqueta dele aparece aqui.';
  $('#fila-etiquetas').innerHTML = fila.map((f, i) => `
    <button type="button" class="chip" data-tirar="${i}" title="Tirar da lista"><b>${nomeFaixa(f)}</b> ✕</button>`).join('');
  const imprimir = $('#imprimir-fila');
  imprimir.hidden = !total;
  imprimir.textContent = `Imprimir ${plural(total)}`;
  const repetir = $('#repetir-fila');
  repetir.hidden = !ultimaImpressao.length;
  repetir.textContent = `Não saiu certo? Pôr de volta ${plural(quantasNaFaixa(ultimaImpressao))}`;
}

$('#fila-etiquetas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tirar]');
  if (b) salvarFila(fila.filter((_, i) => i !== Number(b.dataset.tirar)));
});
$('#imprimir-fila').addEventListener('click', () => {
  window.open(`/imprimir/etiquetas.html?numeros=${fila.map((f) => f.join('-')).join(',')}`, '_blank');
  ultimaImpressao = fila;
  salvarFila([]);
});
$('#repetir-fila').addEventListener('click', () => {
  const voltar = ultimaImpressao;
  ultimaImpressao = [];
  porNaFila(voltar);
});
$('#form-fila').addEventListener('submit', (e) => {
  e.preventDefault();
  const campo = e.target.elements.numeros;
  const pedidas = lerFaixas(campo.value);
  // Só entra o que existe: imprimir um número sem móvel confundiria o galpão.
  const existem = moveis.filter((m) => pedidas.some(([de, ate]) => m.codigo >= de && m.codigo <= ate)).map((m) => [m.codigo, m.codigo]);
  if (!existem.length) return aviso('Não existe etiqueta com esse número. Exemplos: 12 ou 12 a 20', 'erro');
  porNaFila(existem);
  campo.value = '';
});

// ---- Lista de móveis ----

let filtroStatus = '';
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function mostrarMoveis() {
  const quantos = (s) => moveis.filter((m) => m.status === s).length;
  const semCadastro = moveis.filter((m) => m.status === 'sem_cadastro');
  if (filtroStatus && !quantos(filtroStatus)) filtroStatus = '';
  const botao = (s, rotulo, n) => `<button type="button" data-status="${s}" class="${filtroStatus === s ? 'ativo' : ''}">${rotulo} · ${n}</button>`;
  $('#filtro-status').innerHTML = botao('', 'Todos', moveis.length)
    + Object.entries(ROTULO_MOVEL).filter(([s]) => quantos(s)).map(([s, rotulo]) => botao(s, rotulo, quantos(s))).join('');

  const alerta = $('#aviso-sem-cadastro');
  alerta.hidden = !semCadastro.length;
  alerta.innerHTML = `<span>${plural(semCadastro.length)} sem tipo e preço: ninguém consegue vender ${semCadastro.length === 1 ? 'esse móvel' : 'esses móveis'}.</span>
    <button type="button" class="botao pequeno primario">Completar agora</button>`;

  const lista = moveisFiltrados();
  $('#tabela-moveis').innerHTML = lista.map((m) => `
    <tr class="clicavel" data-codigo="${m.codigo}">
      <td><span class="cod">${codigo(m.codigo)}</span></td>
      <td>${m.tipo_nome ? descricaoMovel(m) : '<span class="suave">Sem tipo e preço</span>'}</td>
      <td class="num">${m.preco_centavos ? reais(m.preco_centavos) : '—'}</td>
      <td>${seloMovel(m.status)}${m.pedido_id ? ` <small>#${m.pedido_id}${m.vendedor_nome ? ` · ${esc(m.vendedor_nome)}` : ''}</small>` : ''}</td>
    </tr>`).join('') || `<tr><td colspan="4" class="vazio">${moveis.length ? 'Nenhum móvel encontrado.' : 'Nenhum móvel cadastrado ainda.'}</td></tr>`;
}

function moveisFiltrados() {
  const termo = $('#busca-moveis').value.trim();
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
  return moveis.filter((m) => {
    if (filtroStatus && m.status !== filtroStatus) return false;
    if (/^\d+$/.test(termo)) return m.codigo === Number(termo);
    const nome = semAcento(`${m.tipo_nome ?? ''} ${m.descricao}`);
    return palavras.every((p) => nome.includes(p));
  });
}

$('#busca-moveis').addEventListener('input', mostrarMoveis);
$('#busca-moveis').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const lista = moveisFiltrados();
  if (lista.length === 1) abrirMovel(lista[0].codigo);
});
$('#filtro-status').addEventListener('click', (e) => {
  const b = e.target.closest('[data-status]');
  if (!b) return;
  filtroStatus = b.dataset.status;
  mostrarMoveis();
});
$('#tabela-moveis').addEventListener('click', (e) => {
  const linha = e.target.closest('[data-codigo]');
  if (linha) abrirMovel(Number(linha.dataset.codigo));
});
$('#aviso-sem-cadastro').addEventListener('click', (e) => {
  if (e.target.closest('button')) abrirMovel(moveis.find((m) => m.status === 'sem_cadastro').codigo);
});

// ---- Janela para corrigir um móvel (ou completar uma etiqueta em branco) ----

const janela = $('#janela-movel');
const formEditar = $('#form-editar');
let movelAberto = null;

function erroNaJanela(mensagem) {
  $('#editar-erro').textContent = mensagem;
  $('#editar-erro').hidden = !mensagem;
}

async function abrirMovel(numero) {
  let m;
  try {
    m = await api('GET', `/api/moveis/${numero}`);
  } catch (erro) {
    if (janela.open) janela.close();
    return aviso(erro.message, 'erro');
  }
  movelAberto = m;
  const emBranco = m.status === 'sem_cadastro';
  const travado = ['reservado', 'vendido'].includes(m.status);
  $('#editar-titulo').innerHTML = `Móvel <span class="cod">${codigo(m.codigo)}</span>`;
  const naoAchado = m.status === 'nao_achado';
  $('#editar-info').hidden = !travado && !naoAchado;
  $('#editar-info').textContent = travado ? `Está ${m.status} no pedido #${m.pedido_id}: o tipo e o preço não podem mudar.`
    : naoAchado ? 'Não foi achado na conferência. Se salvar, ele volta a ficar à venda.' : '';
  const campos = formEditar.elements;
  const base = emBranco && !m.tipo_id && ultimoCadastro ? ultimoCadastro : m;
  campos.tipo_id.value = base.tipo_id ?? '';
  campos.preco.value = centavosParaTexto(base.preco_centavos);
  campos.descricao.value = m.descricao ?? '';
  campos.tipo_id.disabled = travado;
  campos.preco.disabled = travado;
  $('#editar-salvar').textContent = emBranco ? 'Salvar e ir para o próximo' : 'Salvar';
  formEditar.querySelector('[data-apagar]').hidden = m.status !== 'disponivel';
  erroNaJanela('');
  if (!janela.open) janela.showModal();
  (travado ? campos.descricao : campos.tipo_id.value ? campos.preco : campos.tipo_id).focus();
}

formEditar.addEventListener('submit', async (e) => {
  e.preventDefault();
  const campos = formEditar.elements;
  const dados = { descricao: campos.descricao.value };
  if (!campos.tipo_id.disabled) {
    dados.tipo_id = Number(campos.tipo_id.value);
    dados.preco_centavos = paraCentavos(campos.preco.value);
    if (!(dados.preco_centavos > 0)) return erroNaJanela('Confira o preço. Exemplo: 150');
  }
  const salvar = $('#editar-salvar');
  salvar.disabled = true;
  try {
    const emBranco = movelAberto.status === 'sem_cadastro';
    faixaPendente = null;
    const m = await api('PUT', `/api/admin/moveis/${movelAberto.codigo}`, dados);
    if (emBranco) ultimoCadastro = { tipo_id: m.tipo_id, preco_centavos: m.preco_centavos };
    await carregarListaMoveis();
    const proximo = emBranco && moveis.find((x) => x.status === 'sem_cadastro' && x.codigo > m.codigo);
    if (proximo) return await abrirMovel(proximo.codigo);
    janela.close();
    aviso(`${codigo(m.codigo)} salvo: ${m.tipo_nome} ${reais(m.preco_centavos)}`, 'ok', 2500);
  } catch (erro) {
    erroNaJanela(erro.message);
  } finally {
    salvar.disabled = false;
  }
});

formEditar.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-fechar], [data-etiqueta], [data-apagar]');
  if (!b) return;
  const m = movelAberto;
  if (b.hasAttribute('data-fechar')) return janela.close();
  if (b.hasAttribute('data-etiqueta')) {
    porNaFila([[m.codigo, m.codigo]]);
    janela.close();
    $('#imprimir-fila').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return aviso(`Etiqueta ${codigo(m.codigo)} na lista. Agora é só tocar em "Imprimir".`, 'ok');
  }
  if (!confirm(`Apagar o cadastro do ${codigo(m.codigo)} (${m.tipo_nome}, ${reais(m.preco_centavos)})?\n\nNinguém vai conseguir vender esse número até ele ser cadastrado de novo.`)) return;
  try {
    await api('POST', `/api/admin/conferencia/moveis/${m.codigo}/tirar`);
    janela.close();
    aviso(`Cadastro do ${codigo(m.codigo)} apagado.`, 'ok', 2500);
    await carregarListaMoveis();
  } catch (erro) {
    erroNaJanela(erro.message);
  }
});

// ---- Mais opções ----

$('#form-etiquetas').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('POST', '/api/admin/etiquetas', { quantidade: Number(e.target.elements.quantidade.value) });
    porNaFila([[r.de, r.ate]]);
    aviso(`Etiquetas ${nomeFaixa([r.de, r.ate])} criadas. Já estão na lista para imprimir.`, 'ok', 6000);
    e.target.reset();
    carregarMoveis();
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

$('#form-lote').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const preco = paraCentavos(f.preco.value);
  if (!(preco > 0)) return aviso('Preço inválido.', 'erro');
  const tipo = config.tipos.find((t) => t.id === Number(f.tipo_id.value));
  if (!confirm(`Aplicar ${tipo?.nome} por ${reais(preco)} do ${codigo(f.de.value)} ao ${codigo(f.ate.value)}?`)) return;
  try {
    const r = await api('POST', '/api/admin/moveis/lote', { de: Number(f.de.value), ate: Number(f.ate.value), tipo_id: Number(f.tipo_id.value), preco_centavos: preco });
    aviso(`${r.atualizados} móveis atualizados.${r.pulados.length ? ` Ignorados (reservados, vendidos ou não achados): ${r.pulados.map(codigo).join(', ')}.` : ''}${r.inexistentes ? ` ${r.inexistentes} números ainda não existem.` : ''}`, 'ok', 7000);
    carregarMoveis();
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

// ---------- Equipe, cidades e tipos ----------

async function carregarCadastros() {
  const [usuarios] = await Promise.all([api('GET', '/api/admin/usuarios'), recarregarConfig()]);
  $('#lista-usuarios').innerHTML = `<div class="rolagem"><table class="tabela">
    <thead><tr><th>Nome</th><th>Função</th><th></th></tr></thead>
    <tbody>${usuarios.map((u) => `
      <tr ${u.ativo ? '' : 'class="suave"'}>
        <td>${esc(u.nome)}${u.ativo ? '' : ' <small>(desativado)</small>'}</td>
        <td>${ROTULO_PAPEL[u.papel]}</td>
        <td class="num">
          <button class="botao pequeno secundario" data-pin="${u.id}" data-nome="${esc(u.nome)}">Trocar PIN</button>
          <button class="botao pequeno ${u.ativo ? 'perigo-texto' : 'secundario'}" data-ativo="${u.id}" data-valor="${u.ativo ? 0 : 1}">${u.ativo ? 'Desativar' : 'Reativar'}</button>
        </td>
      </tr>`).join('')}</tbody></table></div>`;

  const listaSimples = (itens, tipo, rotuloUso) => itens.length
    ? `<div class="rolagem"><table class="tabela"><tbody>${itens.map((x) => `
        <tr><td>${esc(x.nome)}</td><td class="num suave">${x.qtd} ${rotuloUso}</td>
          <td class="num">
            <button class="botao pequeno secundario" data-renomear="${tipo}" data-id="${x.id}" data-nome="${esc(x.nome)}">Renomear</button>
            <button class="botao pequeno perigo-texto" data-excluir="${tipo}" data-id="${x.id}" data-nome="${esc(x.nome)}">Excluir</button>
          </td></tr>`).join('')}</tbody></table></div>`
    : '<p class="vazio">Nenhum cadastro.</p>';
  $('#lista-cidades').innerHTML = listaSimples(config.cidades, 'cidades', 'pedidos');
  $('#lista-tipos').innerHTML = listaSimples(config.tipos, 'tipos', 'móveis');
}

$('[data-painel="cadastros"]').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-pin], button[data-ativo], button[data-renomear], button[data-excluir]');
  if (!b) return;
  try {
    if (b.dataset.pin) {
      const pin = prompt(`Novo PIN para ${b.dataset.nome} (4 a 6 números):`);
      if (!pin) return;
      await api('PUT', `/api/admin/usuarios/${b.dataset.pin}`, { pin });
      aviso('PIN alterado.', 'ok');
    } else if (b.dataset.ativo) {
      await api('PUT', `/api/admin/usuarios/${b.dataset.ativo}`, { ativo: b.dataset.valor === '1' });
    } else if (b.dataset.renomear) {
      const nome = prompt('Novo nome:', b.dataset.nome);
      if (!nome) return;
      await api('PUT', `/api/admin/${b.dataset.renomear}/${b.dataset.id}`, { nome });
    } else if (b.dataset.excluir) {
      if (!confirm(`Excluir "${b.dataset.nome}"?`)) return;
      await api('DELETE', `/api/admin/${b.dataset.excluir}/${b.dataset.id}`);
    }
    carregarCadastros();
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  }
});

function formSimples(seletor, url, mensagem) {
  $(seletor).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', url, lerFormulario(e.target));
      aviso(mensagem, 'ok');
      e.target.reset();
      carregarCadastros();
    } catch (erro) {
      aviso(erro.message, 'erro', 6000);
    }
  });
}
formSimples('#form-usuario', '/api/admin/usuarios', 'Pessoa adicionada.');
formSimples('#form-cidade', '/api/admin/cidades', 'Cidade adicionada.');
formSimples('#form-tipo', '/api/admin/tipos', 'Tipo adicionado.');

// ---------- Configurações ----------

async function carregarConfig() {
  const [c, backup] = await Promise.all([api('GET', '/api/admin/config'), api('GET', '/api/admin/backup')]);
  const f = $('#form-config').elements;
  for (const chave of ['nome_evento', 'reserva_minutos', 'backup_pasta', 'wifi_nome', 'wifi_senha', 'impressora_cupom', 'telefone_loja']) f[chave].value = c[chave] ?? '';
  mostrarBackup(backup);
  const pasta = $('#form-clone').elements.pasta;
  pasta.value ||= c.backup_pasta.match(/^[a-z]:\\/i)?.[0] ?? '';
  carregarImpressoras(f.impressora_folha, c.impressora_folha);
}

// A lista demora um pouco (vem do Windows), então a escolha atual já fica no campo antes dela chegar.
async function carregarImpressoras(campo, atual) {
  if (atual === undefined) return; // central ainda não reiniciada com esta função
  const opcoes = (nomes, escolhida) => {
    campo.innerHTML = '<option value="">Nenhuma (cada computador usa a sua)</option>'
      + [...new Set([atual, ...nomes])].filter(Boolean).map((n) => `<option>${esc(n)}</option>`).join('');
    campo.value = escolhida;
  };
  opcoes([], atual);
  $('#campo-impressora-folha').hidden = false;
  try {
    const nomes = await api('GET', '/api/admin/impressoras');
    opcoes(nomes, campo.value);
  } catch { /* fica só a escolha atual */ }
}

function mostrarBackup(b) {
  $('#info-backup').innerHTML = b
    ? `Último backup: ${dataHora(b.quando)}<br><small>${esc(b.arquivo)}</small>
       ${b.extra ? `<br>Cópia no pendrive: ${esc(b.extra)}` : ''}
       ${b.erro_extra ? `<p class="mensagem erro">${esc(b.erro_extra)}</p>` : ''}`
    : 'Nenhum backup feito desde que a central foi ligada. Ele é feito sozinho a cada 3 minutos quando há mudanças.';
}

$('#form-config').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('PUT', '/api/admin/config', lerFormulario(e.target));
    aviso('Configurações salvas.', 'ok');
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

$('#testar-impressora').addEventListener('click', async (e) => {
  const botao = e.currentTarget;
  botao.disabled = true;
  try {
    await api('POST', '/api/admin/impressora/teste', { impressora: $('#form-config').elements.impressora_cupom.value });
    aviso('Teste enviado. Confira o papel na impressora.', 'ok');
  } catch (erro) {
    aviso(erro.message, 'erro', 10000);
  } finally {
    botao.disabled = false;
  }
});

$('#fazer-backup').addEventListener('click', async () => {
  try {
    const b = await api('POST', '/api/admin/backup');
    mostrarBackup(b);
    aviso(b.erro_extra ? 'Backup local feito, mas a cópia extra falhou.' : 'Backup feito.', b.erro_extra ? 'erro' : 'ok');
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

$('#form-clone').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { pasta, desligar } = e.target.elements;
  if (desligar.checked && !confirm('Copiar tudo e DESLIGAR esta central?\n\nNinguém consegue vender até a central do outro computador ser ligada.')) return;
  const botao = botaoDoEnvio(e);
  botao.disabled = true;
  botao.textContent = 'Copiando… não tire o pendrive';
  try {
    const c = await api('POST', '/api/admin/clone', { pasta: pasta.value, desligar: desligar.checked }, 15 * 60_000);
    const pronto = $('#clone-pronto');
    pronto.innerHTML = `<strong>Cópia pronta e conferida:</strong> ${c.vendas} vendas pagas e ${c.moveis} móveis.<br>
      Está em <strong>${esc(c.pasta)}</strong>. Copie essa pasta para o outro computador e abra o <strong>iniciar.bat</strong> dela.
      ${c.desligada ? '<br>Esta central foi desligada.' : '<br>Esta central continua ligada: o que for vendido aqui a partir de agora não está na cópia.'}`;
    pronto.hidden = false;
  } catch (erro) {
    aviso(erro.message, 'erro', 10000);
  } finally {
    botao.disabled = false;
    botao.textContent = 'Copiar a central';
  }
});

// ---------- Central de treinamento ----------

$('#form-clone').hidden = config.treinamento;

$('#cartao-treino').hidden = !config.treinamento;
$('#recomecar-treino').addEventListener('click', async (e) => {
  if (!confirm('Apagar tudo o que foi feito no treino e voltar aos dados de exemplo?\n\n(O banco do bazar não é tocado.)')) return;
  e.target.disabled = true;
  try {
    await api('POST', '/api/admin/treinamento/recomecar');
    alert('Treinamento recomeçado. Entre de novo com o Admin (PIN 1234).');
    location.href = '/';
  } catch (erro) {
    aviso(erro.message, 'erro');
    e.target.disabled = false;
  }
});

// ---------- Abas e atualização ----------

const CARREGAR = { painel: carregarPainel, moveis: carregarMoveis, cadastros: carregarCadastros, config: carregarConfig };

async function carregarAba(nome) {
  try {
    await CARREGAR[nome]();
  } catch (erro) {
    if (erro.status !== 401) aviso(erro.message, 'erro');
  }
}

ativarAbas((nome) => {
  aba = nome;
  carregarAba(nome);
});

// Só atualiza sozinho o que não tem formulário sendo digitado.
ouvirMudancas(() => {
  if (aba === 'painel') carregarAba(aba);
  else if (aba === 'moveis') carregarListaMoveis().catch(() => {});
});
