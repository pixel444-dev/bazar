import { ErroHttp } from './util.js';

// Caixa chamando um vendedor (dúvida que só o vendedor responde). Fica só na memória da central:
// um chamado vale minutos, e se a central reiniciar o caixa chama de novo.
const VALIDADE_MS = 10 * 60_000; // sem resposta, o chamado some sozinho
const MOSTRA_RESPOSTA_MS = 2 * 60_000; // o "está indo" fica na tela do caixa por um tempo

export function criarChamados(db, aoMudar, agora = () => Date.now()) {
  const chamados = new Map();
  let proximoId = 1;

  function limpar() {
    const t = agora();
    for (const [id, c] of chamados) {
      if (c.respondido_em ? t - c.respondido_em > MOSTRA_RESPOSTA_MS : t - c.criado_em > VALIDADE_MS) chamados.delete(id);
    }
  }

  function chamar(caixa, corpo) {
    limpar();
    const vendedor = db.prepare('SELECT id, nome FROM usuarios WHERE id = ? AND ativo = 1').get(Number(corpo.vendedor_id));
    if (!vendedor) throw new ErroHttp(404, 'Vendedor não encontrado.');
    if (vendedor.id === caixa.id) throw new ErroHttp(400, 'Você não pode chamar você mesmo.');
    const pedidoId = Number(corpo.pedido_id) || null;
    // Chamar de novo quem ainda não respondeu só renova o aviso (o celular toca de novo).
    for (const c of chamados.values()) {
      if (c.caixa_id === caixa.id && c.vendedor_id === vendedor.id && !c.respondido_em) chamados.delete(c.id);
    }
    const c = {
      id: proximoId++,
      caixa_id: caixa.id,
      caixa_nome: caixa.nome,
      vendedor_id: vendedor.id,
      vendedor_nome: vendedor.nome,
      pedido_id: pedidoId,
      cliente_nome: pedidoId ? db.prepare('SELECT cliente_nome FROM pedidos WHERE id = ?').get(pedidoId)?.cliente_nome ?? null : null,
      criado_em: agora(),
      respondido_em: null,
    };
    chamados.set(c.id, c);
    aoMudar();
    return c;
  }

  // O vendedor vê os chamados para ele ainda sem resposta; o caixa, os que ele fez.
  function listar(usuario) {
    limpar();
    return [...chamados.values()]
      .filter((c) => (usuario.papel === 'vendedor'
        ? c.vendedor_id === usuario.id && !c.respondido_em
        : c.caixa_id === usuario.id || (c.vendedor_id === usuario.id && !c.respondido_em)))
      .sort((a, b) => a.criado_em - b.criado_em);
  }

  function exigir(id) {
    limpar();
    const c = chamados.get(Number(id));
    if (!c) throw new ErroHttp(404, 'Esse chamado já acabou.');
    return c;
  }

  function responder(usuario, id) {
    const c = exigir(id);
    if (c.vendedor_id !== usuario.id) throw new ErroHttp(403, 'Esse chamado não é para você.');
    c.respondido_em ??= agora();
    aoMudar();
    return c;
  }

  function cancelar(usuario, id) {
    const c = exigir(id);
    if (c.caixa_id !== usuario.id && usuario.papel !== 'admin') throw new ErroHttp(403, 'Só quem chamou pode cancelar.');
    chamados.delete(c.id);
    aoMudar();
  }

  return { chamar, listar, responder, cancelar };
}
