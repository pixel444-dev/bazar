import { codigoFmt } from './util.js';
import { SQL_MOVEL } from './db.js';

const porNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');

export function estoquePorTipo(db) {
  return db.prepare(`
    SELECT t.id, t.nome, COUNT(m.codigo) AS total,
           COALESCE(SUM(m.status = 'disponivel'), 0) AS disponiveis,
           COALESCE(SUM(m.status = 'reservado'), 0) AS reservados,
           COALESCE(SUM(m.status = 'vendido'), 0) AS vendidos,
           COALESCE(SUM(m.preco_centavos), 0) AS valor_total,
           COALESCE(SUM(CASE WHEN m.status = 'vendido' THEN m.preco_centavos END), 0) AS valor_vendido
    FROM tipos t JOIN moveis m ON m.tipo_id = t.id AND m.status <> 'nao_achado'
    GROUP BY t.id`).all().sort(porNome);
}

// "2026-12-01" no fuso do computador do bazar, para separar o caixa de cada dia.
const DIA = /^\d{4}-\d{2}-\d{2}$/;
export const diaDe = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function faixaDoDia(dia) {
  if (!DIA.test(dia ?? '')) return null;
  const [a, m, d] = dia.split('-').map(Number);
  return [new Date(a, m - 1, d).getTime(), new Date(a, m - 1, d + 1).getTime()];
}

// Dias em que entrou pagamento, com o total de cada um (do mais antigo ao mais novo).
function diasComVenda(db) {
  const dias = new Map();
  for (const pg of db.prepare(`
    SELECT pg.criado_em, pg.valor_centavos FROM pagamentos pg
    JOIN pedidos p ON p.id = pg.pedido_id AND p.status = 'pago'`).all()) {
    const dia = diaDe(pg.criado_em);
    dias.set(dia, (dias.get(dia) ?? 0) + pg.valor_centavos);
  }
  return [...dias].sort(([a], [b]) => a.localeCompare(b)).map(([dia, total]) => ({ dia, total }));
}

// Com `dia`, o dinheiro (formas, caixas, vendedores, pedidos pagos, a receber) conta só o que entrou
// naquele dia. Estoque, previsão, pedidos aguardando e entregas pendentes são sempre do bazar inteiro.
export function resumo(db, { dia } = {}) {
  const faixa = faixaDoDia(dia);
  const filtroPg = faixa ? 'AND pg.criado_em >= ? AND pg.criado_em < ?' : '';
  const filtroPedido = faixa ? 'AND p.pago_em >= ? AND p.pago_em < ?' : '';
  const args = faixa ?? [];
  const moveis = { sem_cadastro: 0, disponivel: 0, reservado: 0, vendido: 0, nao_achado: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM moveis GROUP BY status').all()) moveis[r.status] = r.n;

  const pedidos = { aguardando: 0, pago: 0, cancelado: 0, expirado: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM pedidos WHERE finalizado_em IS NOT NULL GROUP BY status').all()) {
    pedidos[r.status] = r.n;
  }

  const formas = { dinheiro: 0, pix: 0, cartao: 0, entrega: 0, depois: 0, total: 0 };
  const caixas = new Map();
  const linhas = db.prepare(`
    SELECT pg.caixa_id, u.nome, pg.forma, SUM(pg.valor_centavos) AS total, COUNT(DISTINCT pg.pedido_id) AS pedidos
    FROM pagamentos pg
    JOIN pedidos p ON p.id = pg.pedido_id AND p.status = 'pago'
    JOIN usuarios u ON u.id = pg.caixa_id
    WHERE 1 ${filtroPg}
    GROUP BY pg.caixa_id, pg.forma`).all(...args);
  for (const l of linhas) {
    formas[l.forma] += l.total;
    formas.total += l.total;
    const c = caixas.get(l.caixa_id) ?? { caixa_id: l.caixa_id, nome: l.nome, dinheiro: 0, pix: 0, cartao: 0, entrega: 0, depois: 0, total: 0 };
    c[l.forma] += l.total;
    c.total += l.total;
    caixas.set(l.caixa_id, c);
  }
  // Sangrias tiram dinheiro da gaveta. O caixa entra na lista mesmo que não tenha recebido nada no dia.
  formas.sangria = 0;
  for (const s of db.prepare(`
    SELECT s.caixa_id, u.nome, SUM(s.valor_centavos) AS total FROM sangrias s JOIN usuarios u ON u.id = s.caixa_id
    WHERE s.cancelada_em IS NULL ${faixa ? 'AND s.criado_em >= ? AND s.criado_em < ?' : ''}
    GROUP BY s.caixa_id`).all(...args)) {
    const c = caixas.get(s.caixa_id) ?? { caixa_id: s.caixa_id, nome: s.nome, dinheiro: 0, pix: 0, cartao: 0, entrega: 0, depois: 0, total: 0 };
    c.sangria = s.total;
    formas.sangria += s.total;
    caixas.set(s.caixa_id, c);
  }
  for (const c of caixas.values()) {
    c.sangria ??= 0;
    c.gaveta = c.dinheiro - c.sangria;
  }
  formas.gaveta = formas.dinheiro - formas.sangria;
  const pedidosPorCaixa = db.prepare(`SELECT caixa_id, COUNT(*) AS n, SUM(troco_centavos) AS troco FROM pedidos p
    WHERE status = 'pago' ${filtroPedido} GROUP BY caixa_id`).all(...args);
  for (const r of pedidosPorCaixa) {
    const c = caixas.get(r.caixa_id);
    if (c) { c.pedidos = r.n; c.troco = r.troco; }
  }

  const vendedores = db.prepare(`
    SELECT u.nome, COUNT(DISTINCT p.id) AS pedidos, COUNT(i.movel_codigo) AS itens, COALESCE(SUM(i.preco_centavos), 0) AS total
    FROM pedidos p
    JOIN usuarios u ON u.id = p.vendedor_id
    JOIN itens i ON i.pedido_id = p.id
    WHERE p.status = 'pago' ${filtroPedido}
    GROUP BY u.id
    ORDER BY total DESC`).all(...args);

  const entregas = db.prepare(`
    SELECT COALESCE(SUM(entregue = 1), 0) AS entregues, COALESCE(SUM(entregue = 0), 0) AS pendentes
    FROM pedidos WHERE status = 'pago'`).get();
  // Pagamento na entrega: o que o entregador ainda vai cobrar e o que já cobrou (na chegada do primeiro móvel do pedido).
  const comecou = 'EXISTS (SELECT 1 FROM itens i WHERE i.pedido_id = p.id AND i.entregue_em IS NOT NULL)';
  const naEntrega = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN NOT ${comecou} THEN pg.valor_centavos END), 0) AS a_receber,
           COALESCE(SUM(CASE WHEN ${comecou} THEN pg.valor_centavos END), 0) AS recebido
    FROM pagamentos pg JOIN pedidos p ON p.id = pg.pedido_id AND p.status = 'pago'
    WHERE pg.forma = 'entrega' ${filtroPg}`).get(...args);
  entregas.a_receber = naEntrega.a_receber;
  entregas.recebido_na_entrega = naEntrega.recebido;

  // Pagar depois: móveis já separados para o cliente, que ainda vai voltar ao caixa para pagar.
  const depois = db.prepare(`
    SELECT COALESCE(SUM(pg.valor_centavos), 0) AS a_receber, COUNT(DISTINCT pg.pedido_id) AS pedidos
    FROM pagamentos pg JOIN pedidos p ON p.id = pg.pedido_id AND p.status = 'pago'
    WHERE pg.forma = 'depois' ${filtroPg}`).get(...args);

  // Quanto entra se tudo o que tem preço for vendido: o que já foi pago mais o preço de quem ainda está no galpão.
  // Ficam de fora as etiquetas sem cadastro (ainda não têm preço) e os não achados na conferência.
  const precos = { disponivel: 0, reservado: 0 };
  for (const r of db.prepare(`
    SELECT status, SUM(preco_centavos) AS total FROM moveis WHERE status IN ('disponivel', 'reservado') GROUP BY status`).all()) {
    precos[r.status] = r.total;
  }
  const dias = diasComVenda(db);
  const vendidoGeral = dias.reduce((s, d) => s + d.total, 0);
  const previsao = {
    vendido: vendidoGeral,
    reservado: precos.reservado,
    disponivel: precos.disponivel,
    total: vendidoGeral + precos.reservado + precos.disponivel,
    sem_preco: moveis.sem_cadastro,
    nao_achados: moveis.nao_achado,
  };

  if (faixa) {
    pedidos.pago = db.prepare(`SELECT COUNT(*) AS n FROM pedidos p WHERE status = 'pago' ${filtroPedido}`).get(...args).n;
  }

  return {
    dia: faixa ? dia : null,
    dias,
    moveis,
    pedidos,
    formas,
    previsao,
    caixas: [...caixas.values()].sort(porNome),
    vendedores,
    entregas,
    depois,
    tipos: estoquePorTipo(db),
  };
}

// Tudo o que entrou e saiu da gaveta de cada caixa, para conferir de onde vem o "na gaveta" do resumo.
// A ordem é a do histórico, não a da hora: se o relógio do notebook voltar no meio do dia, o que foi recebido
// depois de uma sangria continua aparecendo depois dela.
export function movimentosGaveta(db, { dia } = {}) {
  const faixa = faixaDoDia(dia);
  const args = faixa ?? [];
  const registros = new Map();
  for (const h of db.prepare(`
    SELECT id, quando, CASE WHEN acao = 'sangria' THEN 's' || json_extract(detalhe, '$.sangria')
                            ELSE 'p' || json_extract(detalhe, '$.pedido') END AS chave
    FROM historico WHERE acao IN ('pagou', 'recebeu_depois', 'sangria') ORDER BY quando, id`).all()) {
    registros.set(h.chave, [...(registros.get(h.chave) ?? []), h]);
  }
  // O histórico é gravado logo depois do movimento, então vale o primeiro registro a partir da hora dele.
  const ordem = (m) => registros.get(m.sangria ? `s${m.sangria}` : `p${m.pedido}`)?.find((h) => h.quando >= m.quando)?.id ?? 0;

  const entradas = db.prepare(`
    SELECT pg.caixa_id, pg.criado_em AS quando, pg.pedido_id AS pedido, p.cliente_nome AS cliente, pg.valor_centavos AS valor
    FROM pagamentos pg JOIN pedidos p ON p.id = pg.pedido_id AND p.status = 'pago'
    WHERE pg.forma = 'dinheiro' ${faixa ? 'AND pg.criado_em >= ? AND pg.criado_em < ?' : ''}`).all(...args);
  const saidas = db.prepare(`
    SELECT caixa_id, criado_em AS quando, id AS sangria, observacao, -valor_centavos AS valor
    FROM sangrias WHERE cancelada_em IS NULL ${faixa ? 'AND criado_em >= ? AND criado_em < ?' : ''}`).all(...args);
  return [...entradas, ...saidas]
    .map((m) => ({ ...m, ordem: ordem(m) }))
    .sort((a, b) => a.ordem - b.ordem || a.quando - b.quando);
}

// Ranking que os vendedores acompanham no celular: só conta venda paga no caixa.
// Entra todo vendedor ativo (mesmo sem venda) e quem mais tiver vendido (caixa ou admin que vendeu).
// Empate no valor divide a posição: 1º, 1º, 3º.
export function ranking(db) {
  const linhas = db.prepare(`
    SELECT u.id, u.nome,
           COUNT(DISTINCT p.id) AS pedidos, COUNT(i.movel_codigo) AS itens, COALESCE(SUM(i.preco_centavos), 0) AS total
    FROM usuarios u
    LEFT JOIN pedidos p ON p.vendedor_id = u.id AND p.status = 'pago'
    LEFT JOIN itens i ON i.pedido_id = p.id
    GROUP BY u.id
    HAVING (u.papel = 'vendedor' AND u.ativo = 1) OR total > 0`).all()
    .sort((a, b) => b.total - a.total || b.itens - a.itens || porNome(a, b));
  let posicao = 0;
  return linhas.map((l, i) => {
    if (i === 0 || l.total !== linhas[i - 1].total) posicao = i + 1;
    return { ...l, posicao };
  });
}

export function romaneio(db, vendas, { pendentes = true } = {}) {
  const ids = db.prepare(`
    SELECT p.id FROM pedidos p LEFT JOIN cidades ci ON ci.id = p.cidade_id
    WHERE p.status = 'pago' ${pendentes ? 'AND p.entregue = 0' : ''}
    ORDER BY ci.nome COLLATE NOCASE, p.bairro COLLATE NOCASE, p.rua COLLATE NOCASE, p.id`).all();
  // A última carrada de cada móvel: diz o que está no caminhão agora e quem entregou o que já foi.
  const carradas = new Map(db.prepare(`
    SELECT x.pedido_id, x.movel_codigo, x.entregue, c.id, c.entregador, c.chegou_em IS NULL AS na_rua
    FROM carrada_itens x JOIN carradas c ON c.id = x.carrada_id
    WHERE c.desfeita_em IS NULL
    ORDER BY c.id`).all()
    .map(({ pedido_id, movel_codigo, ...c }) => [`${pedido_id}-${movel_codigo}`, c]));
  return ids.map(({ id }) => {
    const p = vendas.pedido(id);
    for (const i of p.itens) i.carrada = carradas.get(`${id}-${i.codigo}`) ?? null;
    return p;
  });
}

// Relatório completo para entregar ao dono do bazar: o resumo, cada venda paga e tudo o que sobrou.
export function relatorioFinal(db, vendas) {
  const pagos = db.prepare(`SELECT id FROM pedidos WHERE status = 'pago' ORDER BY pago_em, id`).all();
  return {
    resumo: resumo(db),
    pedidos: pagos.map(({ id }) => vendas.pedido(id)),
    nao_vendidos: db.prepare(`${SQL_MOVEL} WHERE m.status IN ('disponivel', 'reservado') ORDER BY t.nome COLLATE NOCASE, m.codigo`).all(),
    nao_achados: db.prepare(`SELECT codigo FROM moveis WHERE status = 'nao_achado' ORDER BY codigo`).all().map((r) => r.codigo),
    sem_cadastro: db.prepare(`SELECT codigo FROM moveis WHERE status = 'sem_cadastro' ORDER BY codigo`).all().map((r) => r.codigo),
  };
}

const NOME_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', entrega: 'Na entrega', depois: 'Falta pagar' };
const valorBr = (centavos) => (centavos / 100).toFixed(2).replace('.', ',');
const celula = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;

// CSV com ";" e BOM para abrir direto no Excel em português.
export function vendasCsv(db) {
  const pagamentos = new Map();
  for (const pg of db.prepare('SELECT pedido_id, forma, valor_centavos FROM pagamentos ORDER BY id').all()) {
    const lista = pagamentos.get(pg.pedido_id) ?? [];
    lista.push(`${NOME_FORMA[pg.forma]} ${valorBr(pg.valor_centavos)}`);
    pagamentos.set(pg.pedido_id, lista);
  }
  const linhas = db.prepare(`
    SELECT p.id, p.pago_em, v.nome AS vendedor, c.nome AS caixa, p.cliente_nome, p.telefone, ci.nome AS cidade,
           p.bairro, p.rua, p.numero, p.complemento, p.observacao, i.entregue_em,
           i.movel_codigo, t.nome AS tipo, m.descricao, i.preco_centavos
    FROM pedidos p
    JOIN itens i ON i.pedido_id = p.id
    JOIN moveis m ON m.codigo = i.movel_codigo
    LEFT JOIN tipos t ON t.id = m.tipo_id
    JOIN usuarios v ON v.id = p.vendedor_id
    LEFT JOIN usuarios c ON c.id = p.caixa_id
    LEFT JOIN cidades ci ON ci.id = p.cidade_id
    WHERE p.status = 'pago'
    ORDER BY p.id, i.movel_codigo`).all();
  const cabecalho = ['Pedido', 'Pago em', 'Vendedor', 'Caixa', 'Cliente', 'Telefone', 'Cidade', 'Bairro', 'Rua', 'Número',
    'Complemento', 'Observação', 'Etiqueta', 'Tipo', 'Descrição', 'Preço', 'Pagamento do pedido', 'Entregue'];
  const corpo = linhas.map((l) => [
    l.id, new Date(l.pago_em).toLocaleString('pt-BR'), l.vendedor, l.caixa, l.cliente_nome, l.telefone, l.cidade, l.bairro,
    l.rua, l.numero, l.complemento, l.observacao, codigoFmt(l.movel_codigo), l.tipo, l.descricao, valorBr(l.preco_centavos),
    (pagamentos.get(l.id) ?? []).join(' + '), l.entregue_em ? 'Sim' : 'Não',
  ]);
  return '﻿' + [cabecalho, ...corpo].map((linha) => linha.map(celula).join(';')).join('\r\n');
}
