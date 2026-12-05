// Funções compartilhadas por todas as telas.

export const ROTULO_STATUS = {
  rascunho: 'Em andamento',
  aguardando: 'Aguardando pagamento',
  pago: 'Pago',
  cancelado: 'Cancelado',
  expirado: 'Expirado',
};
export const ROTULO_MOVEL = { sem_cadastro: 'Sem cadastro', disponivel: 'Disponível', reservado: 'Reservado', vendido: 'Vendido', nao_achado: 'Não achado' };
export const ROTULO_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', entrega: 'Pagamento na entrega', depois: 'Pagar depois' };
export const ROTULO_PAPEL = { vendedor: 'Vendedor', caixa: 'Caixa', admin: 'Administrador' };
export const PAGINA_INICIAL = { vendedor: '/vendedor.html', caixa: '/caixa.html', admin: '/admin.html' };

// Diferença entre o relógio do celular e o do notebook central, para os contadores de reserva.
let diferencaRelogio = 0;
export const agora = () => Date.now() + diferencaRelogio;

export class ErroApi extends Error {
  constructor(mensagem, status) {
    super(mensagem);
    this.status = status;
  }
}

export async function api(metodo, url, corpo, espera = corpo instanceof Blob ? 120_000 : 30_000) {
  const init = { method: metodo, headers: {} };
  if (corpo instanceof Blob) {
    init.body = corpo;
    init.headers['Content-Type'] = corpo.type || 'application/octet-stream';
  } else if (corpo !== undefined) {
    init.body = JSON.stringify(corpo);
    init.headers['Content-Type'] = 'application/json';
  }
  // Com Wi-Fi fraco o navegador pode esperar minutos sem resposta, com o botão travado.
  // Desiste antes e avisa (foto demora mais para subir).
  const controle = new AbortController();
  const limite = setTimeout(() => controle.abort(), espera);
  init.signal = controle.signal;
  let r;
  let dados;
  try {
    r = await fetch(url, init);
    const ehJson = (r.headers.get('content-type') || '').includes('application/json');
    dados = ehJson ? await r.json() : await r.text();
  } catch {
    throw new ErroApi(controle.signal.aborted
      ? 'A central demorou demais para responder. Confira o Wi-Fi e tente de novo.'
      : 'Sem conexão com a central. Confira se você está no Wi-Fi do bazar.', 0);
  } finally {
    clearTimeout(limite);
  }
  if (r.status === 401 && location.pathname !== '/' && location.pathname !== '/index.html') {
    location.href = '/';
  }
  if (!r.ok) throw new ErroApi(dados?.erro || `Erro ${r.status}`, r.status);
  return dados;
}

// ---------- Formatação ----------

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const reais = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const codigo = (n) => String(n).padStart(3, '0');
export const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
export const dataHora = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
export const centavosParaTexto = (c) => (c ? (c / 100).toFixed(2).replace('.', ',') : '');
// Quanto o entregador tem que cobrar do cliente ao entregar o pedido.
export const aReceberNaEntrega = (p) => p.pagamentos.filter((x) => x.forma === 'entrega').reduce((s, x) => s + x.valor_centavos, 0);
// O cliente paga ao entregador quando recebe o primeiro móvel do pedido.
export const recebeuAlgum = (p) => p.itens.some((i) => i.entregue_em);
// Quanto o cliente que ficou de "pagar depois" ainda tem que pagar no caixa.
export const faltaPagar = (p) => p.pagamentos.filter((x) => x.forma === 'depois').reduce((s, x) => s + x.valor_centavos, 0);

// Móveis que ainda faltam entregar. Se o pedido todo já foi entregue, devolve todos (para reimprimir).
export const porEntregar = (p) => (p.entregue ? p.itens : p.itens.filter((i) => !i.entregue_em));

// ---------- Dias de venda ----------

// "2026-12-02" no fuso deste aparelho (o mesmo do computador do bazar).
export const diaHoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// "2026-12-02" → "hoje", "ontem" ou "ter, 01/12"
export function nomeDia(dia) {
  if (!dia) return 'todos os dias';
  const [a, m, d] = dia.split('-').map(Number);
  const data = new Date(a, m - 1, d);
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const diff = Math.round((hoje - data) / 86_400_000);
  if (diff === 0) return 'hoje';
  if (diff === 1) return 'ontem';
  return data.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
}
// Botões para escolher o dia (r = resposta de /api/relatorios/resumo). Hoje aparece mesmo sem venda.
// Cada botão leva data-dia ("" = todos os dias).
export function botoesDias(r) {
  const hoje = diaHoje();
  const dias = r.dias.some((d) => d.dia === hoje) ? r.dias : [...r.dias, { dia: hoje, total: 0 }];
  const botao = (dia, rotulo) => `<button type="button" data-dia="${dia}" class="${(r.dia ?? '') === dia ? 'ativo' : ''}">${rotulo}</button>`;
  return `<div class="filtros nao-imprimir" role="group" aria-label="Escolher o dia">
    ${dias.map((d) => botao(d.dia, `${esc(nomeDia(d.dia))} · ${reais(d.total)}`)).join('')}
    ${botao('', 'Todos os dias')}
  </div>`;
}

// "150" → 15000, "150,50" → 15050, "1.500" → 150000, "" → 0, lixo → NaN
export function paraCentavos(valor) {
  let s = String(valor ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  // Até R$ 999 milhões: tecla presa ("99999999999…") vira "valor inválido" em vez de um número absurdo.
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

// "88999998888" → "(88) 9-9999-8888", "8833334444" → "(88) 3333-4444".
// Também formata número pela metade, para ir montando enquanto o vendedor digita.
export function mascaraTelefone(t) {
  let d = String(t ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2); // colou com +55
  d = d.slice(0, 11);
  if (d.length <= 2) return d && `(${d}`;
  const ddd = `(${d.slice(0, 2)}) `;
  const r = d.slice(2);
  if (r[0] === '9') return ddd + [r.slice(0, 1), r.slice(1, 5), r.slice(5)].filter(Boolean).join('-');
  return ddd + [r.slice(0, 4), r.slice(4)].filter(Boolean).join('-');
}

export function telefoneFmt(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? mascaraTelefone(d) : d;
}

// Campos com data-mascara="telefone" se formatam sozinhos enquanto digita.
document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el.matches?.('input[data-mascara="telefone"]')) return;
  let valor = el.value;
  let pos = el.selectionStart ?? valor.length;
  // Apagou só um separador ("-", ")" ou espaço): apaga o número antes dele.
  const refeito = mascaraTelefone(valor);
  if (e.inputType === 'deleteContentBackward' && refeito.length === valor.length + 1 && /\D/.test(refeito[pos])) {
    const antes = valor.slice(0, pos).replace(/\d(\D*)$/, '$1');
    valor = antes + valor.slice(pos);
    pos = antes.length;
  }
  const digitosAntes = valor.slice(0, pos).replace(/\D/g, '').length;
  el.value = mascaraTelefone(valor);
  // Cursor volta para depois do mesmo número de dígitos.
  let novo = 0;
  for (let n = 0; novo < el.value.length && n < digitosAntes; novo++) if (/\d/.test(el.value[novo])) n++;
  while (novo < el.value.length && /\D/.test(el.value[novo])) novo++;
  el.setSelectionRange(novo, novo);
});

export function enderecoFmt(p) {
  return [`${p.rua ?? ''}, ${p.numero ?? ''}`, p.complemento, p.bairro, p.cidade_nome].filter(Boolean).join(' · ');
}

export const seloStatus = (status) => `<span class="selo ${status}">${ROTULO_STATUS[status] ?? status}</span>`;
export const seloMovel = (status) => `<span class="selo ${status}">${ROTULO_MOVEL[status] ?? status}</span>`;

export function descricaoMovel(m) {
  return `${esc(m.tipo_nome ?? 'Sem tipo')}${m.descricao ? ` <small>${esc(m.descricao)}</small>` : ''}`;
}

// ---------- Faixas de etiquetas: [[305, 312], [12, 12]] ----------

export const nomeFaixa = ([de, ate]) => (de === ate ? codigo(de) : `${codigo(de)} a ${codigo(ate)}`);

// "12, 40-45" ou "12 e 40 a 45" → [[12, 12], [40, 45]]
export function lerFaixas(texto) {
  const faixas = [...String(texto ?? '').matchAll(/(\d+)(?:\s*(?:-|até|a)\s*(\d+))?/gi)]
    .map(([, de, ate]) => [de, ate ?? de].map((n) => Math.min(Number(n), 99_999)).sort((x, y) => x - y));
  return juntarFaixas(faixas);
}

// Põe em ordem e junta as repetidas ou seguidas: [[5, 6], [1, 4]] → [[1, 6]]
export function juntarFaixas(faixas) {
  const juntas = [];
  for (const [de, ate] of [...faixas].sort((x, y) => x[0] - y[0])) {
    const ultima = juntas.at(-1);
    if (ultima && de <= ultima[1] + 1) ultima[1] = Math.max(ultima[1], ate);
    else juntas.push([de, ate]);
  }
  return juntas;
}

// ---------- Avisos ----------

export function aviso(mensagem, tipo = 'info', duracao = 4000) {
  let caixa = document.getElementById('avisos');
  if (!caixa) {
    caixa = document.createElement('div');
    caixa.id = 'avisos';
    document.body.append(caixa);
  }
  const el = document.createElement('div');
  el.className = `aviso ${tipo}`;
  el.setAttribute('role', tipo === 'erro' ? 'alert' : 'status');
  el.textContent = mensagem;
  el.addEventListener('click', () => el.remove());
  caixa.append(el);
  if (tipo === 'erro' && navigator.vibrate) navigator.vibrate([120, 60, 120]);
  setTimeout(() => el.remove(), duracao);
}

// ---------- Tempo real ----------

function marcarConexao(ok) {
  document.body.classList.toggle('desconectado', !ok);
  const el = document.getElementById('conexao');
  if (el) el.title = ok ? 'Conectado à central' : 'Sem conexão com a central';
}

// `eventos`: { nome: função } para avisos com nome próprio (ex.: 'chamado'), que não recarregam a tela toda.
export function ouvirMudancas(aoMudar, eventos = {}) {
  let espera;
  let fonte = null;
  let religar;
  const disparar = () => {
    clearTimeout(espera);
    espera = setTimeout(aoMudar, 120);
  };
  function conectar() {
    clearTimeout(religar);
    fonte?.close();
    fonte = new EventSource('/api/eventos');
    fonte.onmessage = disparar;
    for (const [nome, fn] of Object.entries(eventos)) fonte.addEventListener(nome, fn);
    fonte.onopen = () => {
      marcarConexao(true);
      disparar();
    };
    fonte.onerror = () => {
      marcarConexao(false);
      // Se a central responde com erro (ex.: reiniciando), o navegador desiste de vez e a tela
      // para de atualizar sozinha. Nesse caso tenta de novo.
      if (fonte.readyState === EventSource.CLOSED) religar = setTimeout(conectar, 5000);
    };
  }
  // Aba escondida devolve a conexão: o navegador só mantém 6 abertas com a central e, passando
  // disso (várias abas do sistema abertas), todas as telas desse navegador travam.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(religar);
      fonte?.close();
      fonte = null;
    } else {
      conectar();
      disparar();
    }
  });
  if (!document.hidden) conectar();
}

// Contadores "Reserva: 12:34" em qualquer elemento com data-expira.
export function atualizarContadores() {
  for (const el of document.querySelectorAll('[data-expira]')) {
    const ms = Number(el.dataset.expira) - agora();
    if (ms <= 0) {
      el.textContent = 'Reserva expirada';
      el.classList.add('urgente');
      continue;
    }
    const s = Math.ceil(ms / 1000);
    // Reservas longas (até 4 h nas Configurações, 12 h nos pedidos de exemplo do treino) em horas.
    el.textContent = s >= 3600
      ? `Reserva: ${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
      : `Reserva: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    el.classList.toggle('urgente', ms < 5 * 60_000);
  }
}
setInterval(atualizarContadores, 1000);

// ---------- Página ----------

// Na central de treinamento tudo fica laranja e com uma faixa no alto, para ninguém
// confundir com a central de verdade no dia do bazar.
export function marcarTreinamento(ativo, onde = document.getElementById('topo')) {
  if (!ativo) return;
  document.body.classList.add('treinamento');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#b45309');
  if (!onde || onde.querySelector('.faixa-treino')) return;
  onde.insertAdjacentHTML('afterbegin',
    '<div class="faixa-treino">MODO TREINAMENTO · dados de mentira, nada aqui vale para o bazar</div>');
}

function montarTopo(usuario, titulo, config) {
  const topo = document.getElementById('topo');
  if (!topo) return;
  const links = [];
  if (usuario.papel !== 'vendedor') links.push(['/vendedor.html', 'Vender'], ['/caixa.html', 'Caixa'], ['/vendas.html', 'Histórico']);
  if (usuario.papel === 'admin') links.push(['/entregas.html', 'Entregas'], ['/admin.html', 'Admin'], ['/conferencia.html', 'Conferir']);
  topo.className = 'topo';
  topo.innerHTML = `
    <div class="topo-titulo">
      <span id="conexao" class="conexao" title="Conectado à central"></span>
      <div><strong>${esc(titulo)}</strong><small>${esc(config.nome_evento)}</small></div>
    </div>
    <nav class="topo-nav">
      ${links.map(([href, nome]) => `<a href="${href}" ${location.pathname === href ? 'aria-current="page"' : ''}>${nome}</a>`).join('')}
      <span class="topo-usuario">${esc(usuario.nome)}</span>
      <button id="sair" class="botao pequeno secundario">Sair</button>
    </nav>`;
  marcarTreinamento(config.treinamento, topo);
  document.getElementById('sair').addEventListener('click', async () => {
    await api('POST', '/api/logout').catch(() => {});
    location.href = '/';
  });
}

export async function iniciarPagina({ titulo, papeis }) {
  const falhou = (e) => {
    if (e.status !== 401) document.body.innerHTML = `<main><div class="mensagem erro">${esc(e.message)}</div><button class="botao primario" onclick="location.reload()">Tentar de novo</button></main>`;
    return e;
  };
  let usuario;
  try {
    usuario = await api('GET', '/api/eu');
  } catch (e) {
    throw falhou(e);
  }
  if (papeis && !papeis.includes(usuario.papel)) {
    location.href = PAGINA_INICIAL[usuario.papel];
    throw new Error('Sem permissão para esta página.');
  }
  let config;
  try {
    config = await api('GET', '/api/config');
  } catch (e) {
    throw falhou(e);
  }
  diferencaRelogio = config.servidor_agora - Date.now();
  document.title = `${titulo} · ${config.nome_evento}`;
  montarTopo(usuario, titulo, config);
  return { usuario, config };
}

// Abas: botões com data-aba="x" mostram a seção com data-painel="x".
export function ativarAbas(aoTrocar) {
  const botoes = [...document.querySelectorAll('[data-aba]')];
  const chave = `aba:${location.pathname}`;
  function mostrar(nome) {
    for (const b of botoes) b.classList.toggle('ativa', b.dataset.aba === nome);
    for (const s of document.querySelectorAll('[data-painel]')) s.hidden = s.dataset.painel !== nome;
    try { sessionStorage.setItem(chave, nome); } catch { /* sem armazenamento */ }
    aoTrocar?.(nome);
  }
  for (const b of botoes) b.addEventListener('click', () => mostrar(b.dataset.aba));
  let inicial = null;
  try { inicial = sessionStorage.getItem(chave); } catch { /* sem armazenamento */ }
  mostrar(botoes.some((b) => b.dataset.aba === inicial) ? inicial : botoes[0].dataset.aba);
  return mostrar;
}

// ---------- Cliente ----------

export function camposCliente(cidades, v = {}) {
  const val = (k) => esc(v[k] ?? '');
  if (!cidades.length) {
    return '<p class="mensagem erro">Nenhuma cidade de entrega cadastrada. Peça ao administrador para cadastrar.</p>';
  }
  return `
    <label>Nome do cliente
      <input name="cliente_nome" maxlength="100" required autocomplete="off" autocapitalize="words" value="${val('cliente_nome')}">
    </label>
    <label>Telefone com DDD
      <input name="telefone" type="tel" inputmode="tel" data-mascara="telefone" required autocomplete="off" placeholder="(88) 9-8765-4321" value="${esc(telefoneFmt(v.telefone))}">
    </label>
    <label>Cidade
      <select name="cidade_id" required>
        <option value="">Escolha a cidade…</option>
        ${cidades.map((c) => `<option value="${c.id}" ${c.id === v.cidade_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}
      </select>
    </label>
    <label>Bairro
      <input name="bairro" maxlength="80" required autocomplete="off" autocapitalize="words" value="${val('bairro')}">
    </label>
    <div class="duas-colunas">
      <label>Rua
        <input name="rua" maxlength="120" required autocomplete="off" autocapitalize="words" value="${val('rua')}">
      </label>
      <label class="estreito">Número
        <input name="numero" maxlength="20" required autocomplete="off" value="${val('numero')}">
      </label>
    </div>
    <label>Complemento / ponto de referência
      <input name="complemento" maxlength="150" autocomplete="off" value="${val('complemento')}">
    </label>
    <label>Observação para a entrega
      <textarea name="observacao" rows="2" maxlength="500">${val('observacao')}</textarea>
    </label>`;
}

export const lerFormulario = (form) => Object.fromEntries(new FormData(form));

// ---------- Impressão e fotos ----------

// Com impressora de cupom configurada, a central imprime direto na térmica; senão, imprime
// pelo navegador deste caixa.
let configImpressao;
// `central`: rota que imprime na térmica; `pagina`: o mesmo cupom para imprimir pelo navegador.
async function imprimirCupom(central, pagina, botao) {
  configImpressao ??= api('GET', '/api/config').catch((e) => { configImpressao = undefined; throw e; });
  let naCentral = false;
  try {
    naCentral = (await configImpressao).cupom_na_central;
  } catch { /* central sem resposta: tenta pelo navegador */ }
  if (naCentral) {
    try {
      await api('POST', central);
    } catch (e) {
      aviso(`${e.message} Clique em "${botao}" para tentar de novo.`, 'erro', 12000);
    }
    return;
  }
  let quadro = document.getElementById('quadro-impressao');
  if (!quadro) {
    quadro = document.createElement('iframe');
    quadro.id = 'quadro-impressao';
    quadro.title = 'Impressão do cupom';
    quadro.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.append(quadro);
  }
  quadro.dataset.botao = botao;
  quadro.src = `${pagina}&auto=1&t=${Date.now()}`;
}

export const imprimirComprovante = (pedidoId) =>
  imprimirCupom(`/api/pedidos/${pedidoId}/imprimir`, `/imprimir/comprovante.html?pedido=${pedidoId}`, 'Imprimir comprovante');
export const imprimirSangria = (sangriaId) =>
  imprimirCupom(`/api/sangrias/${sangriaId}/imprimir`, `/imprimir/sangria.html?id=${sangriaId}`, 'Reimprimir');

// O cupom imprime num quadro escondido: se ele não carregar, avisa o caixa aqui.
window.addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data?.erroImpressao) {
    const botao = document.getElementById('quadro-impressao')?.dataset.botao ?? 'Imprimir comprovante';
    aviso(`O cupom não imprimiu: ${e.data.erroImpressao} Clique em "${botao}" para tentar de novo.`, 'erro', 10000);
  }
});

// Folha A4: com a impressora comum configurada, a central imprime a página que está na tela, sem
// precisar da impressora neste computador. Sem ela, abre a janela de impressão do navegador.
export async function folhaNaCentral() {
  try {
    return Boolean((await api('GET', '/api/config')).folha_na_central);
  } catch {
    return false;
  }
}

async function paginaPronta() {
  const copia = document.documentElement.cloneNode(true);
  // O estilo da tela vai junto, dentro da página: a central não busca nada para montar a folha.
  for (const link of copia.querySelectorAll('link[rel="stylesheet"]')) {
    const estilo = document.createElement('style');
    estilo.textContent = await (await fetch(link.getAttribute('href'))).text();
    link.replaceWith(estilo);
  }
  copia.querySelectorAll('script, link, iframe, .barra, #avisos').forEach((e) => e.remove());
  return copia.outerHTML;
}

// `botao` fica travado enquanto imprime, para ninguém mandar a mesma folha duas vezes.
export async function imprimirFolha(botao) {
  if (botao?.disabled) return;
  const texto = botao?.textContent;
  const mostrar = (t) => { if (botao) botao.textContent = t; };
  if (botao) botao.disabled = true;
  try {
    if (!(await folhaNaCentral())) {
      window.print();
      return;
    }
    mostrar('Imprimindo…');
    // Vai como Blob porque montar a folha demora mais que um pedido comum (veja o limite em `api`).
    const dados = JSON.stringify({ html: await paginaPronta(), titulo: document.title });
    await api('POST', '/api/imprimir-folha', new Blob([dados], { type: 'application/json' }));
    mostrar('Enviado para a impressora ✓');
    await new Promise((r) => setTimeout(r, 2500));
  } catch (e) {
    alert(e.message);
  } finally {
    mostrar(texto);
    if (botao) botao.disabled = false;
  }
}

// Páginas de impressão: o botão principal imprime na central; o outro abre a janela deste computador
// (para salvar em PDF ou usar outra impressora) e só aparece quando a central imprime.
export async function prepararImpressao(botao, { antes = () => true, depois = () => {}, automatico = false } = {}) {
  const naCentral = await folhaNaCentral();
  if (naCentral) {
    const outro = document.createElement('button');
    outro.textContent = 'Imprimir neste computador / PDF';
    outro.style.cssText = 'background:transparent;color:#fff;border:1px solid rgba(255,255,255,.6)';
    outro.addEventListener('click', () => { if (antes()) window.print(); });
    botao.after(outro);
  }
  botao.addEventListener('click', () => { if (antes()) imprimirFolha(botao).then(depois); });
  if (automatico) {
    // Recarregar a página não pode gastar outra folha.
    const url = new URL(location.href);
    url.searchParams.delete('auto');
    history.replaceState(null, '', url);
    setTimeout(() => imprimirFolha(botao), 300);
  }
}

export async function reduzirImagem(arquivo, ladoMaximo = 1600) {
  let imagem;
  try {
    imagem = await createImageBitmap(arquivo);
  } catch {
    throw new Error('Não consegui abrir essa foto. Tire a foto de novo ou escolha uma imagem JPG ou PNG.');
  }
  const escala = Math.min(1, ladoMaximo / Math.max(imagem.width, imagem.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(imagem.width * escala);
  canvas.height = Math.round(imagem.height * escala);
  canvas.getContext('2d').drawImage(imagem, 0, 0, canvas.width, canvas.height);
  imagem.close?.();
  // Sem memória para a imagem, o navegador devolve null em vez de dar erro.
  const foto = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!foto) throw new Error('Não consegui preparar a foto. Tente de novo.');
  return foto;
}

// Navegadores antigos (iPhone com iOS antes do 15.4) não informam qual botão enviou o formulário.
export const botaoDoEnvio = (e) => e.submitter ?? e.target.querySelector('button:not([type="button"])');
