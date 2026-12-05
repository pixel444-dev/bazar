import {
  api, aviso, esc, reais, codigo, hora, iniciarPagina, ouvirMudancas, seloMovel, paraCentavos, centavosParaTexto,
} from './comum.js';

// Conferência do galpão: a pessoa anda com o celular digitando o número de cada etiqueta que acha.
// Só entra na conta o que está à venda: vendido e reservado já têm dono. O que ninguém achar vira "não achado"
// e sai da venda e da previsão. Etiqueta achada sem cadastro = faltou cadastrar.

let { config } = await iniciarPagina({ titulo: 'Conferência', papeis: ['admin'] });
const $ = (s) => document.querySelector(s);
const campoCodigo = $('#codigo');

let moveis = [];
let lista = 'faltam';

const vibrar = (padrao) => navigator.vibrate?.(padrao);
const cadastrado = (m) => m.status !== 'sem_cadastro';
const aVenda = (m) => m.status === 'disponivel';
const temDono = (m) => ['reservado', 'vendido'].includes(m.status);
// Reservado ou vendido não muda aqui: o preço já está no pedido, e quem altera é o caixa.
const podeCorrigir = (m) => !temDono(m);
const tipoPreco = (m) => `${esc(m.tipo_nome ?? 'Sem tipo')} · ${reais(m.preco_centavos)}`;

function separar() {
  return {
    faltam: moveis.filter((m) => aVenda(m) && !m.conferido_em),
    sem_cadastro: moveis.filter((m) => !cadastrado(m) && m.conferido_em),
    achados: moveis.filter((m) => aVenda(m) && m.conferido_em).sort((a, b) => b.conferido_em - a.conferido_em),
    nao_achados: moveis.filter((m) => m.status === 'nao_achado'),
  };
}

// ---------- Progresso e listas ----------

async function carregar() {
  moveis = await api('GET', '/api/moveis');
  desenhar();
}

function desenhar() {
  const g = separar();
  const total = moveis.filter(aVenda).length;
  const achados = total - g.faltam.length;
  const pct = total ? Math.round((achados / total) * 100) : 0;
  $('#progresso').innerHTML = total
    ? `<div class="conf-placar"><strong>${achados}</strong> de ${total} móveis à venda já foram achados</div>
       <div class="barra-progresso" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
       <p class="suave">${g.faltam.length ? `Faltam achar <strong>${g.faltam.length}</strong>.` : '<strong>Todos os que estão à venda foram achados.</strong>'}
         ${g.sem_cadastro.length ? ` <strong style="color:var(--alerta)">${g.sem_cadastro.length} achado${g.sem_cadastro.length > 1 ? 's' : ''} sem cadastro.</strong>` : ''}</p>`
    : '<p class="suave">Nenhum móvel à venda para conferir.</p>';

  const rotulos = { faltam: 'Faltam achar', sem_cadastro: 'Sem cadastro', achados: 'Achados', nao_achados: 'Não achados' };
  for (const b of document.querySelectorAll('[data-lista]')) {
    b.textContent = `${rotulos[b.dataset.lista]} (${g[b.dataset.lista].length})`;
    b.classList.toggle('ativo', b.dataset.lista === lista);
  }

  const itens = g[lista];
  $('#dica-lista').textContent = {
    faltam: 'Móveis à venda que ninguém achou ainda. Se procurou e não está no galpão, toque em "Não achei".',
    sem_cadastro: 'Etiquetas achadas num móvel, mas sem tipo e preço. Toque em "Cadastrar".',
    achados: 'Os últimos achados aparecem primeiro.',
    nao_achados: 'Fora da venda e da previsão. Se algum aparecer, toque em "Achei" e ele volta a ficar à venda.',
  }[lista];
  $('#lista').innerHTML = itens.map((m) => `
    <li>
      <span class="cod">${codigo(m.codigo)}</span>
      <div class="desc">
        ${cadastrado(m) ? `<strong>${esc(m.tipo_nome)}</strong>` : '<span class="suave">Sem cadastro</span>'}
        ${cadastrado(m) || m.descricao ? `<small>${[cadastrado(m) ? reais(m.preco_centavos) : '', esc(m.descricao)].filter(Boolean).join(' · ')}</small>` : ''}
        ${lista === 'achados' ? `<small>achado às ${hora(m.conferido_em)}</small>` : ''}
      </div>
      ${botoesDaLista(m)}
    </li>`).join('') || `<li class="vazio">${{ faltam: 'Nada faltando.', sem_cadastro: 'Nenhum.', achados: 'Nenhum ainda.', nao_achados: 'Nenhum.' }[lista]}</li>`;

  const sobram = g.faltam.length;
  $('#rodape-lista').innerHTML = lista === 'faltam' && sobram && achados
    ? `<button type="button" class="botao perigo largo" id="terminar" style="margin-top:12px">Terminei: marcar ${sobram} como não achado${sobram > 1 ? 's' : ''}</button>
       <p class="dica">Só faça isso depois de passar pelo galpão inteiro.</p>`
    : '';
}

function botoesDaLista(m) {
  if (lista === 'faltam') {
    return `<div class="conf-acoes">
      <button type="button" class="botao pequeno primario" data-achei="${m.codigo}">Achei</button>
      <button type="button" class="botao pequeno perigo-texto" data-nao-achei="${m.codigo}">Não achei</button>
    </div>`;
  }
  if (lista === 'nao_achados') return `<button type="button" class="botao pequeno primario" data-achei="${m.codigo}">Achei</button>`;
  if (lista === 'sem_cadastro') return `<button type="button" class="botao pequeno primario" data-cadastrar="${m.codigo}">Cadastrar</button>`;
  return `<div class="conf-acoes">
    ${podeCorrigir(m) ? `<button type="button" class="botao pequeno secundario" data-corrigir="${m.codigo}">${cadastrado(m) ? 'Mudar preço' : 'Cadastrar'}</button>` : ''}
    <button type="button" class="botao pequeno perigo-texto" data-desfazer="${m.codigo}">Desfazer</button>
  </div>`;
}

$('#filtros').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lista]');
  if (!b) return;
  lista = b.dataset.lista;
  desenhar();
});

$('#lista').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.achei) {
      await achar(Number(b.dataset.achei));
      $('#form-conferir').scrollIntoView({ behavior: 'smooth' });
    } else if (b.dataset.cadastrar) {
      const m = moveis.find((x) => x.codigo === Number(b.dataset.cadastrar));
      mostrarCadastro(m, `<strong>${codigo(m.codigo)}</strong> está sem cadastro. Escolha o tipo e o preço:`);
      $('#form-conferir').scrollIntoView({ behavior: 'smooth' });
    } else if (b.dataset.corrigir) {
      corrigir(b.dataset.corrigir);
      $('#form-conferir').scrollIntoView({ behavior: 'smooth' });
    } else if (b.dataset.desfazer) {
      await api('DELETE', `/api/admin/conferencia/moveis/${b.dataset.desfazer}`);
      aviso(`${codigo(b.dataset.desfazer)} voltou para "Faltam achar".`, 'ok', 2500);
    } else if (b.dataset.naoAchei) {
      const m = moveis.find((x) => x.codigo === Number(b.dataset.naoAchei));
      if (!confirm(`Marcar o ${codigo(m.codigo)} (${m.tipo_nome}, ${reais(m.preco_centavos)}) como não achado?\n\nEle sai da venda e da previsão. Se aparecer, é só tocar em "Achei".`)) return;
      await api('POST', `/api/admin/conferencia/moveis/${m.codigo}/nao-achado`);
      aviso(`${codigo(m.codigo)} marcado como não achado.`, 'ok', 2500);
    }
    await carregar();
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  }
});

$('#rodape-lista').addEventListener('click', async (e) => {
  if (!e.target.closest('#terminar')) return;
  const qtd = separar().faltam.length;
  if (!confirm(`Marcar como não achado o que falta (${qtd})?\n\nEsses números saem da previsão de faturamento e ninguém consegue vender. Se algum aparecer depois, é só digitar o número aqui de novo.`)) return;
  try {
    const r = await api('POST', '/api/admin/conferencia/terminar');
    aviso(`Marcados como não achados: ${r.codigos.length}.`, 'ok', 5000);
    await carregar();
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  }
});

$('#recomecar').addEventListener('click', async () => {
  if (!confirm('Zerar a conferência e começar de novo?\n\nSó zera a marcação de "achado". Os cadastros e os não achados continuam como estão.')) return;
  try {
    await api('POST', '/api/admin/conferencia/recomecar');
    $('#resultado').innerHTML = '';
    lista = 'faltam';
    await carregar();
    aviso('Conferência zerada.', 'ok');
  } catch (erro) {
    aviso(erro.message, 'erro');
  }
});

// ---------- Digitar o número ----------

async function achar(numero) {
  const r = await api('POST', `/api/admin/conferencia/moveis/${numero}`);
  const m = r.movel;
  if (temDono(m)) {
    vibrar([200, 100, 200]);
    mostrar('alerta', `
      <div class="linha-topo"><div class="conf-numero">${codigo(m.codigo)}</div>${seloMovel(m.status)}</div>
      <div class="conf-tipo">${tipoPreco(m)}</div>
      <p><strong>Já está ${m.status} no pedido #${m.pedido_id}</strong>, não precisa conferir.</p>
      <p>Se esse é <strong>outro móvel com o mesmo número</strong>, ele precisa de um número novo:</p>
      <button type="button" class="botao secundario largo" data-novo-numero>É outro móvel: dar número novo</button>`);
  } else if (r.ja_conferido_em) {
    vibrar([200, 100, 200]);
    mostrar('alerta', `
      <div class="conf-numero">${codigo(m.codigo)}</div>
      <p><strong>Esse número já tinha sido achado às ${hora(r.ja_conferido_em)}.</strong></p>
      ${cadastrado(m) ? `<div class="conf-tipo">${tipoPreco(m)}</div>` : ''}
      ${podeCorrigir(m)
        ? `<button type="button" class="botao secundario largo" data-corrigir="${m.codigo}">${cadastrado(m) ? 'Mudar o preço ou o tipo' : 'Cadastrar tipo e preço'}</button>`
        : `<p>${seloMovel(m.status)} ${m.status === 'vendido' ? 'Já foi vendido; o preço não muda mais.' : `Para mudar o preço, só no caixa, no pedido #${m.pedido_id}, antes de receber.`}</p>`}
      <p>Se digitou de novo o mesmo móvel, tudo certo. Se é <strong>outro móvel com o mesmo número</strong>, ele precisa de um número novo:</p>
      <button type="button" class="botao secundario largo" data-novo-numero>É outro móvel: dar número novo</button>`);
  } else if (!cadastrado(m)) {
    vibrar([200, 100, 200]);
    mostrarCadastro(m, `<strong>${codigo(m.codigo)}</strong> achado, mas está <strong>sem cadastro</strong>. Escolha o tipo e o preço:`);
  } else {
    vibrar(60);
    mostrarAchado(m, r.voltou);
  }
}

function mostrarAchado(m, voltou = false) {
  mostrar('ok', `
    <div class="linha-topo"><div class="conf-numero">✓ ${codigo(m.codigo)}</div></div>
    <div class="conf-tipo">${tipoPreco(m)}</div>
    ${m.descricao ? `<div>${esc(m.descricao)}</div>` : ''}
    ${voltou ? '<p><strong>Estava como não achado e voltou a ficar à venda.</strong></p>' : ''}
    <p class="dica">Confira se o tipo e o preço batem com o móvel.</p>
    <div class="grupo-botoes" style="margin-top:8px">
      <button type="button" class="botao pequeno secundario" data-corrigir="${m.codigo}">Corrigir tipo ou preço</button>
      <button type="button" class="botao pequeno perigo-texto" data-desfazer-ultimo="${m.codigo}">Desfazer</button>
    </div>`);
}

function mostrar(tipo, html) {
  $('#resultado').innerHTML = `<div class="conf-resultado mensagem ${tipo}">${html}</div>`;
}

function mostrarCadastro(m, titulo) {
  const opcoes = config.tipos.map((t) => `<option value="${t.id}" ${t.id === m.tipo_id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('');
  mostrar('alerta', `
    <p style="margin-top:0">${titulo}</p>
    <div class="conf-cadastro" data-codigo="${m.codigo}">
      <label>Tipo<select name="tipo_id"><option value="">Escolha o tipo…</option>${opcoes}</select></label>
      <label>Preço (R$)<input name="preco" inputmode="decimal" placeholder="0,00" value="${centavosParaTexto(m.preco_centavos)}"></label>
      <label>Descrição (opcional)<input name="descricao" placeholder="Ex: casal, madeira escura" value="${esc(m.descricao)}"></label>
      <button type="button" class="botao primario largo" data-salvar>Salvar</button>
    </div>`);
  $('#resultado select').focus();
}

function corrigir(numero) {
  const m = moveis.find((x) => x.codigo === Number(numero));
  mostrarCadastro(m, `${cadastrado(m) ? 'Corrigir' : 'Cadastrar'} o <strong>${codigo(m.codigo)}</strong>:`);
}

campoCodigo.addEventListener('input', () => {
  campoCodigo.value = campoCodigo.value.replace(/\D/g, '');
});

$('#form-conferir').addEventListener('submit', async (e) => {
  e.preventDefault();
  const numero = Number(campoCodigo.value);
  if (!numero) return;
  try {
    await achar(numero);
    campoCodigo.value = '';
    // Só devolve o teclado para o número quando não há nada para preencher.
    if (!$('#resultado [data-salvar]')) campoCodigo.focus();
    await carregar();
  } catch (erro) {
    vibrar([300, 100, 300]);
    mostrar('erro', `<div class="conf-numero">${codigo(numero)}</div><p>${esc(erro.message)}</p>
      <p class="dica">Confira se digitou certo. Se a etiqueta estiver ilegível, use "Achei um móvel sem etiqueta".</p>`);
    campoCodigo.select();
  }
});

// Móvel sem etiqueta (ou com número repetido): cria a próxima etiqueta e já deixa ela achada.
async function numeroNovo() {
  if (!confirm('Criar um número novo para esse móvel?\n\nVocê vai escrever o número numa etiqueta e colar no móvel.')) return;
  try {
    const { de } = await api('POST', '/api/admin/etiquetas', { quantidade: 1 });
    const { movel } = await api('POST', `/api/admin/conferencia/moveis/${de}`);
    mostrarCadastro(movel, `Escreva <span class="conf-numero">${codigo(de)}</span> numa etiqueta e cole no móvel. Depois escolha o tipo e o preço:`);
    await carregar();
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  }
}

$('#sem-etiqueta').addEventListener('click', numeroNovo);

$('#resultado').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.hasAttribute('data-novo-numero')) {
      await numeroNovo();
    } else if (b.dataset.corrigir) {
      corrigir(b.dataset.corrigir);
    } else if (b.dataset.desfazerUltimo) {
      await api('DELETE', `/api/admin/conferencia/moveis/${b.dataset.desfazerUltimo}`);
      $('#resultado').innerHTML = '';
      aviso(`${codigo(b.dataset.desfazerUltimo)} desfeito.`, 'ok', 2000);
      campoCodigo.focus();
      await carregar();
    } else if (b.hasAttribute('data-salvar')) {
      await salvarCadastro(b.closest('.conf-cadastro'));
    }
  } catch (erro) {
    aviso(erro.message, 'erro', 6000);
  }
});

async function salvarCadastro(caixa) {
  const campo = (n) => caixa.querySelector(`[name="${n}"]`);
  const tipoId = Number(campo('tipo_id').value);
  const preco = paraCentavos(campo('preco').value);
  if (!tipoId) return aviso('Escolha o tipo do móvel.', 'erro');
  if (!(preco > 0)) return aviso('Preço inválido.', 'erro');
  const m = await api('PUT', `/api/admin/moveis/${caixa.dataset.codigo}`, {
    tipo_id: tipoId, preco_centavos: preco, descricao: campo('descricao').value,
  });
  aviso(`${codigo(m.codigo)} salvo: ${m.tipo_nome} ${reais(m.preco_centavos)}`, 'ok', 2500);
  mostrarAchado(m);
  campoCodigo.focus();
  await carregar();
}

// Enter no preço ou na descrição salva, como num formulário.
$('#resultado').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.closest('.conf-cadastro input')) return;
  e.preventDefault();
  e.target.closest('.conf-cadastro').querySelector('[data-salvar]').click();
});

// Outras pessoas conferindo ao mesmo tempo, ou tipo novo criado no Admin.
ouvirMudancas(async () => {
  try {
    config = await api('GET', '/api/config');
    await carregar();
  } catch { /* a conexão volta sozinha */ }
});

await carregar();
campoCodigo.focus();
