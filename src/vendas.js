import { ErroHttp, reais, codigoFmt, texto, textoCurto } from './util.js';
import { transacao, lerConfig, buscarMovel } from './db.js';
import { carradaNaRua, fecharEntrega } from './carradas.js';

// 'entrega': o cliente paga ao entregador quando recebe o móvel.
// 'depois': o móvel fica separado para o cliente, que volta para pagar no caixa (ver receberDepois).
export const FORMAS = ['dinheiro', 'pix', 'cartao', 'entrega', 'depois'];
// Os mesmos limites estão no maxlength dos campos (public/js/comum.js).
const LIMITES_CLIENTE = { cliente_nome: 100, bairro: 80, rua: 120, numero: 20, complemento: 150, observacao: 500 };
const TROCO_MAXIMO = 10_000_000; // R$ 100.000,00

const ROTULO = {
  rascunho: 'em andamento',
  aguardando: 'aguardando pagamento',
  pago: 'pago',
  cancelado: 'cancelado',
  expirado: 'expirado',
};

const SQL_PEDIDO = `
  SELECT p.*, v.nome AS vendedor_nome, c.nome AS caixa_nome, ci.nome AS cidade_nome
  FROM pedidos p
  JOIN usuarios v ON v.id = p.vendedor_id
  LEFT JOIN usuarios c ON c.id = p.caixa_id
  LEFT JOIN cidades ci ON ci.id = p.cidade_id`;

export function criarVendas(db, aoMudar = () => {}) {
  const prazo = () => Date.now() + (Number(lerConfig(db).reserva_minutos) || 20) * 60_000;

  function registrar(usuarioId, acao, detalhe) {
    db.prepare('INSERT INTO historico (quando, usuario_id, acao, detalhe) VALUES (?, ?, ?, ?)')
      .run(Date.now(), usuarioId ?? null, acao, detalhe == null ? null : JSON.stringify(detalhe));
  }

  function pedido(id) {
    const p = db.prepare(`${SQL_PEDIDO} WHERE p.id = ?`).get(id);
    if (!p) return null;
    p.itens = db.prepare(`
      SELECT i.movel_codigo AS codigo, i.preco_centavos, i.entregue_em, m.preco_centavos AS preco_tabela_centavos, m.descricao, t.nome AS tipo_nome
      FROM itens i
      JOIN moveis m ON m.codigo = i.movel_codigo
      LEFT JOIN tipos t ON t.id = m.tipo_id
      WHERE i.pedido_id = ?
      ORDER BY i.movel_codigo`).all(id);
    p.total_centavos = p.itens.reduce((soma, i) => soma + i.preco_centavos, 0);
    p.pagamentos = db.prepare('SELECT forma, valor_centavos FROM pagamentos WHERE pedido_id = ? ORDER BY id').all(id);
    p.comprovantes = db.prepare('SELECT id, criado_em FROM comprovantes WHERE pedido_id = ? ORDER BY id').all(id);
    return p;
  }

  function exigirPedido(id) {
    const p = pedido(Number(id));
    if (!p) throw new ErroHttp(404, `Pedido #${id} não encontrado.`);
    return p;
  }

  function podeVer(usuario, p) {
    if (usuario.papel === 'vendedor' && p.vendedor_id !== usuario.id) {
      throw new ErroHttp(403, 'Esse pedido é de outro vendedor.');
    }
  }

  // Com o móvel no caminhão, quem resolve é a conferência da chegada.
  function exigirForaDoCaminhao(p, codigo = null) {
    const c = carradaNaRua(db, p.id, codigo);
    if (c) throw new ErroHttp(409, `${codigo ? `O ${codigoFmt(codigo)}` : `O pedido #${p.id}`} está no caminhão (carrada ${c.id}, com ${c.entregador}). Confira a chegada em Entregas primeiro.`);
  }

  function liberarReservas(pedidoId) {
    db.prepare(`UPDATE moveis SET status = 'disponivel', pedido_id = NULL, atualizado_em = ?
                WHERE pedido_id = ? AND status = 'reservado'`).run(Date.now(), pedidoId);
  }

  function expirarVencidos() {
    const vencidos = db.prepare(`SELECT id FROM pedidos WHERE status IN ('rascunho', 'aguardando') AND expira_em < ?`)
      .all(Date.now());
    if (!vencidos.length) return 0;
    transacao(db, () => {
      for (const { id } of vencidos) {
        liberarReservas(id);
        db.prepare(`UPDATE pedidos SET status = 'expirado' WHERE id = ?`).run(id);
        registrar(null, 'expirou', { pedido: id });
      }
    });
    aoMudar();
    return vencidos.length;
  }

  function rascunhoId(usuarioId) {
    return db.prepare(`SELECT id FROM pedidos WHERE vendedor_id = ? AND status = 'rascunho' ORDER BY id DESC LIMIT 1`)
      .get(usuarioId)?.id ?? null;
  }

  function rascunho(usuarioId) {
    expirarVencidos();
    const id = rascunhoId(usuarioId);
    return id ? pedido(id) : null;
  }

  function motivoIndisponivel(m) {
    const cod = codigoFmt(m.codigo);
    if (m.status === 'sem_cadastro') return `O ${cod} ainda não tem tipo e preço cadastrados. Chame o responsável.`;
    if (m.status === 'reservado') return `O ${cod} já está reservado por ${m.vendedor_nome} (pedido #${m.pedido_id}).`;
    if (m.status === 'vendido') return `O ${cod} já foi vendido (pedido #${m.pedido_id}).`;
    if (m.status === 'nao_achado') return `O ${cod} foi marcado como não achado na conferência. Chame o responsável para liberar.`;
    return `O ${cod} não está disponível.`;
  }

  // O coração do sistema: só um pedido consegue tirar o móvel de "disponivel".
  function reservar(usuario, codigoBruto) {
    const codigo = Number(codigoBruto);
    if (!Number.isInteger(codigo) || codigo <= 0) throw new ErroHttp(400, 'Digite o número da etiqueta.');
    expirarVencidos();
    const id = transacao(db, () => {
      const m = buscarMovel(db, codigo);
      let pedidoId = rascunhoId(usuario.id);
      if (!m) throw new ErroHttp(404, `Não existe móvel com o número ${codigoFmt(codigo)}.`);
      if (m.status !== 'disponivel') {
        if (m.status === 'reservado' && m.pedido_id === pedidoId) {
          throw new ErroHttp(409, `O ${codigoFmt(codigo)} já está nesta venda.`);
        }
        throw new ErroHttp(409, motivoIndisponivel(m));
      }
      const agora = Date.now();
      if (pedidoId) {
        db.prepare('UPDATE pedidos SET expira_em = ? WHERE id = ?').run(prazo(), pedidoId);
      } else {
        pedidoId = Number(db.prepare(`INSERT INTO pedidos (vendedor_id, status, criado_em, expira_em)
                                      VALUES (?, 'rascunho', ?, ?)`).run(usuario.id, agora, prazo()).lastInsertRowid);
      }
      const r = db.prepare(`UPDATE moveis SET status = 'reservado', pedido_id = ?, atualizado_em = ?
                            WHERE codigo = ? AND status = 'disponivel'`).run(pedidoId, agora, codigo);
      if (r.changes !== 1) throw new ErroHttp(409, `O ${codigoFmt(codigo)} acabou de ser reservado por outro vendedor.`);
      db.prepare('INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (?, ?, ?)')
        .run(pedidoId, codigo, m.preco_centavos);
      registrar(usuario.id, 'reservou', { pedido: pedidoId, codigo });
      return pedidoId;
    });
    aoMudar();
    return pedido(id);
  }

  function removerItem(usuario, pedidoId, codigoBruto) {
    const codigo = Number(codigoBruto);
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(pedidoId);
      podeVer(usuario, p);
      if (!['rascunho', 'aguardando'].includes(p.status)) {
        throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}; não dá para remover móveis.`);
      }
      const r = db.prepare('DELETE FROM itens WHERE pedido_id = ? AND movel_codigo = ?').run(p.id, codigo);
      if (r.changes !== 1) throw new ErroHttp(404, `O ${codigoFmt(codigo)} não está nesse pedido.`);
      db.prepare(`UPDATE moveis SET status = 'disponivel', pedido_id = NULL, atualizado_em = ?
                  WHERE codigo = ? AND pedido_id = ? AND status = 'reservado'`).run(Date.now(), codigo, p.id);
      if (p.status === 'aguardando' && p.itens.length === 1) {
        db.prepare(`UPDATE pedidos SET status = 'cancelado', cancelado_em = ?, cancelado_por = ? WHERE id = ?`)
          .run(Date.now(), usuario.id, p.id);
      }
      registrar(usuario.id, 'removeu_item', { pedido: p.id, codigo });
    });
    aoMudar();
    return pedido(pedidoId);
  }

  // O caixa acrescenta um móvel a um pedido que ainda não foi pago (ex.: venda reaberta).
  function adicionarItem(usuario, pedidoId, codigoBruto) {
    const codigo = Number(codigoBruto);
    if (!Number.isInteger(codigo) || codigo <= 0) throw new ErroHttp(400, 'Digite o número da etiqueta.');
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(pedidoId);
      if (p.status !== 'aguardando') throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}; não dá para colocar móveis.`);
      if (p.itens.some((i) => i.codigo === codigo)) throw new ErroHttp(409, `O ${codigoFmt(codigo)} já está neste pedido.`);
      const m = buscarMovel(db, codigo);
      if (!m) throw new ErroHttp(404, `Não existe móvel com o número ${codigoFmt(codigo)}.`);
      if (m.status !== 'disponivel') throw new ErroHttp(409, motivoIndisponivel(m));
      const r = db.prepare(`UPDATE moveis SET status = 'reservado', pedido_id = ?, atualizado_em = ?
                            WHERE codigo = ? AND status = 'disponivel'`).run(p.id, Date.now(), codigo);
      if (r.changes !== 1) throw new ErroHttp(409, `O ${codigoFmt(codigo)} acabou de ser reservado por outro vendedor.`);
      db.prepare('INSERT INTO itens (pedido_id, movel_codigo, preco_centavos) VALUES (?, ?, ?)').run(p.id, codigo, m.preco_centavos);
      db.prepare('UPDATE pedidos SET expira_em = ? WHERE id = ?').run(prazo(), p.id);
      registrar(usuario.id, 'adicionou_item', { pedido: p.id, codigo });
    });
    aoMudar();
    return pedido(pedidoId);
  }

  // O caixa muda o preço de um móvel só neste pedido (desconto na hora); a etiqueta/catálogo não muda.
  function alterarPreco(usuario, pedidoId, codigoBruto, precoBruto) {
    const codigo = Number(codigoBruto);
    const preco = Number(precoBruto);
    if (!Number.isSafeInteger(preco) || preco <= 0 || preco > TROCO_MAXIMO) {
      throw new ErroHttp(400, 'Digite um preço válido, maior que zero.');
    }
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(pedidoId);
      if (p.status === 'expirado') {
        throw new ErroHttp(409, 'A reserva desse pedido expirou. Clique em "Reativar" antes de mudar o preço.');
      }
      if (p.status !== 'aguardando') throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}; não dá para mudar o preço.`);
      const item = p.itens.find((i) => i.codigo === codigo);
      if (!item) throw new ErroHttp(404, `O ${codigoFmt(codigo)} não está nesse pedido.`);
      if (item.preco_centavos === preco) return;
      db.prepare('UPDATE itens SET preco_centavos = ? WHERE pedido_id = ? AND movel_codigo = ?').run(preco, p.id, codigo);
      registrar(usuario.id, 'alterou_preco', { pedido: p.id, codigo, de: item.preco_centavos, para: preco });
    });
    aoMudar();
    return pedido(pedidoId);
  }

  function validarCliente(dados) {
    const c = {
      cliente_nome: textoCurto(dados.cliente_nome, LIMITES_CLIENTE.cliente_nome, 'Nome do cliente'),
      telefone: textoCurto(dados.telefone, 30, 'Telefone').replace(/\D/g, ''),
      cidade_id: Number(dados.cidade_id) || null,
      bairro: textoCurto(dados.bairro, LIMITES_CLIENTE.bairro, 'Bairro'),
      rua: textoCurto(dados.rua, LIMITES_CLIENTE.rua, 'Rua'),
      numero: textoCurto(dados.numero, LIMITES_CLIENTE.numero, 'Número'),
      complemento: textoCurto(dados.complemento, LIMITES_CLIENTE.complemento, 'Complemento'),
      observacao: textoCurto(dados.observacao, LIMITES_CLIENTE.observacao, 'Observação'),
    };
    const faltando = [];
    if (!c.cliente_nome) faltando.push('nome do cliente');
    if (c.telefone.length < 10 || c.telefone.length > 11) faltando.push('telefone com DDD');
    if (!c.cidade_id || !db.prepare('SELECT 1 FROM cidades WHERE id = ?').get(c.cidade_id)) faltando.push('cidade');
    if (!c.bairro) faltando.push('bairro');
    if (!c.rua) faltando.push('rua');
    if (!c.numero) faltando.push('número');
    if (faltando.length) throw new ErroHttp(400, `Preencha: ${faltando.join(', ')}.`);
    return c;
  }

  function gravarCliente(id, c) {
    db.prepare(`UPDATE pedidos SET cliente_nome = ?, telefone = ?, cidade_id = ?, bairro = ?, rua = ?, numero = ?,
                complemento = ?, observacao = ? WHERE id = ?`)
      .run(c.cliente_nome, c.telefone, c.cidade_id, c.bairro, c.rua, c.numero, c.complemento, c.observacao, id);
  }

  function finalizar(usuario, dados) {
    expirarVencidos();
    const c = validarCliente(dados);
    const id = rascunhoId(usuario.id);
    if (!id) throw new ErroHttp(409, 'Nenhuma venda em andamento. A reserva pode ter expirado.');
    transacao(db, () => {
      const p = pedido(id);
      if (!p.itens.length) throw new ErroHttp(400, 'Reserve pelo menos um móvel antes de finalizar.');
      gravarCliente(id, c);
      db.prepare(`UPDATE pedidos SET status = 'aguardando', finalizado_em = ?, expira_em = ? WHERE id = ?`)
        .run(Date.now(), prazo(), id);
      registrar(usuario.id, 'finalizou', { pedido: id });
    });
    aoMudar();
    return pedido(id);
  }

  function atualizarCliente(usuario, id, dados) {
    const p = exigirPedido(id);
    podeVer(usuario, p);
    if (p.status === 'cancelado') throw new ErroHttp(409, 'Esse pedido foi cancelado.');
    if (p.status === 'pago' && usuario.papel === 'vendedor') {
      throw new ErroHttp(403, 'Pedido já pago. Peça ao caixa para corrigir o endereço.');
    }
    const c = validarCliente(dados);
    gravarCliente(p.id, c);
    registrar(usuario.id, 'editou_cliente', { pedido: p.id });
    aoMudar();
    return pedido(p.id);
  }

  function cancelar(usuario, id) {
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(id);
      podeVer(usuario, p);
      if (p.status === 'cancelado') throw new ErroHttp(409, 'Esse pedido já está cancelado.');
      if (p.status === 'pago') {
        if (usuario.papel !== 'admin') throw new ErroHttp(403, 'Só o administrador pode cancelar um pedido já pago.');
        exigirForaDoCaminhao(p);
        db.prepare(`UPDATE moveis SET status = 'disponivel', pedido_id = NULL, atualizado_em = ?
                    WHERE pedido_id = ? AND status = 'vendido'`).run(Date.now(), p.id);
      } else {
        liberarReservas(p.id);
      }
      db.prepare(`UPDATE pedidos SET status = 'cancelado', cancelado_em = ?, cancelado_por = ?, expira_em = NULL WHERE id = ?`)
        .run(Date.now(), usuario.id, p.id);
      registrar(usuario.id, 'cancelou', { pedido: p.id, status_anterior: p.status });
    });
    aoMudar();
    return pedido(id);
  }

  function descartar(usuario) {
    const id = rascunhoId(usuario.id);
    return id ? cancelar(usuario, id) : null;
  }

  // Cliente demorou na fila do caixa: tenta reservar de novo o que ainda estiver livre.
  function reativar(usuario, id) {
    expirarVencidos();
    const perdidos = transacao(db, () => {
      const p = exigirPedido(id);
      if (p.status !== 'expirado') throw new ErroHttp(409, 'Só pedidos expirados podem ser reativados.');
      if (!p.finalizado_em) throw new ErroHttp(409, 'Essa venda não chegou a ser finalizada pelo vendedor.');
      const perdidos = [];
      for (const item of p.itens) {
        const r = db.prepare(`UPDATE moveis SET status = 'reservado', pedido_id = ?, atualizado_em = ?
                              WHERE codigo = ? AND status = 'disponivel'`).run(p.id, Date.now(), item.codigo);
        if (r.changes !== 1) {
          perdidos.push(item.codigo);
          db.prepare('DELETE FROM itens WHERE pedido_id = ? AND movel_codigo = ?').run(p.id, item.codigo);
        }
      }
      if (perdidos.length === p.itens.length) {
        throw new ErroHttp(409, 'Nenhum móvel desse pedido está mais disponível: foram vendidos, reservados para outra pessoa ou não achados na conferência.');
      }
      db.prepare(`UPDATE pedidos SET status = 'aguardando', expira_em = ? WHERE id = ?`).run(prazo(), p.id);
      registrar(usuario.id, 'reativou', { pedido: p.id, perdidos });
      return perdidos;
    });
    aoMudar();
    return { pedido: pedido(id), perdidos };
  }

  // Pedido pago por engano: volta para a fila do caixa com os móveis reservados. O pagamento sai do
  // fechamento (fica anotado no histórico) e é lançado de novo quando o caixa receber.
  function reabrir(usuario, id) {
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(id);
      if (p.status !== 'pago') throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}; só dá para reabrir um pedido pago.`);
      if (p.entregue || p.itens.some((i) => i.entregue_em)) {
        throw new ErroHttp(409, 'Esse pedido já tem móvel entregue. Desmarque a entrega antes de reabrir.');
      }
      const agora = Date.now();
      const r = db.prepare(`UPDATE moveis SET status = 'reservado', atualizado_em = ? WHERE pedido_id = ? AND status = 'vendido'`)
        .run(agora, p.id);
      if (r.changes !== p.itens.length) throw new ErroHttp(409, 'Algum móvel desse pedido não está mais com ele. Atualize a tela.');
      const pagamentos = db.prepare('SELECT forma, valor_centavos, caixa_id, criado_em FROM pagamentos WHERE pedido_id = ? ORDER BY id').all(p.id);
      db.prepare('DELETE FROM pagamentos WHERE pedido_id = ?').run(p.id);
      db.prepare(`UPDATE pedidos SET status = 'aguardando', pago_em = NULL, caixa_id = NULL, troco_centavos = 0, expira_em = ? WHERE id = ?`)
        .run(prazo(), p.id);
      registrar(usuario.id, 'reabriu', { pedido: p.id, pago_em: p.pago_em, troco: p.troco_centavos, pagamentos });
    });
    aoMudar();
    return pedido(id);
  }

  // Confere o que o caixa mandou: formas conhecidas, valores inteiros e soma igual ao `devido`.
  function lerPagamentos(corpo, devido, nomeDevido) {
    const pagamentos = (Array.isArray(corpo.pagamentos) ? corpo.pagamentos : [])
      .map((x) => ({ forma: x?.forma, valor: Number(x?.valor_centavos) }))
      .filter((x) => x.valor !== 0);
    if (!pagamentos.length) throw new ErroHttp(400, 'Informe como o cliente pagou.');
    for (const x of pagamentos) {
      if (!FORMAS.includes(x.forma) || !Number.isSafeInteger(x.valor) || x.valor < 0) {
        throw new ErroHttp(400, 'Pagamento inválido.');
      }
    }
    const soma = pagamentos.reduce((s, x) => s + x.valor, 0);
    if (soma !== devido) {
      throw new ErroHttp(400, `A soma dos pagamentos (${reais(soma)}) não bate com ${nomeDevido} (${reais(devido)}).`);
    }
    // Um número gigante gravado aqui não volta mais do banco e quebraria o fechamento de vez.
    const troco = Number(corpo.troco_centavos) || 0;
    if (!Number.isInteger(troco) || troco < 0 || troco > TROCO_MAXIMO) {
      throw new ErroHttp(400, 'Troco inválido. Confira quanto o cliente entregou em dinheiro.');
    }
    if (troco > 0 && !pagamentos.some((x) => x.forma === 'dinheiro')) {
      throw new ErroHttp(400, 'Só existe troco quando parte do pagamento é em dinheiro.');
    }
    return { pagamentos, troco };
  }

  const faltaPagar = (p) => p.pagamentos.filter((x) => x.forma === 'depois').reduce((s, x) => s + x.valor_centavos, 0);

  function pagar(usuario, id, corpo = {}) {
    expirarVencidos();
    transacao(db, () => {
      const p = exigirPedido(id);
      if (p.status === 'expirado') {
        throw new ErroHttp(409, 'A reserva desse pedido expirou. Clique em "Reativar" para reservar os móveis de novo.');
      }
      if (p.status !== 'aguardando') throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}.`);
      if (!p.itens.length) throw new ErroHttp(409, 'Esse pedido não tem móveis.');

      const { pagamentos, troco } = lerPagamentos(corpo, p.total_centavos, 'o total');

      const agora = Date.now();
      const inserir = db.prepare('INSERT INTO pagamentos (pedido_id, forma, valor_centavos, caixa_id, criado_em) VALUES (?, ?, ?, ?, ?)');
      for (const x of pagamentos) inserir.run(p.id, x.forma, x.valor, usuario.id, agora);
      const r = db.prepare(`UPDATE moveis SET status = 'vendido', atualizado_em = ? WHERE pedido_id = ? AND status = 'reservado'`)
        .run(agora, p.id);
      if (r.changes !== p.itens.length) {
        throw new ErroHttp(409, 'Algum móvel desse pedido não está mais reservado. Atualize a tela.');
      }
      db.prepare(`UPDATE pedidos SET status = 'pago', pago_em = ?, caixa_id = ?, troco_centavos = ?, expira_em = NULL WHERE id = ?`)
        .run(agora, usuario.id, troco, p.id);
      registrar(usuario.id, 'pagou', { pedido: p.id, pagamentos, troco });
    });
    aoMudar();
    return pedido(id);
  }

  // Cliente que ficou de "pagar depois" voltou ao caixa. O que ele paga agora entra no fechamento
  // de quem recebeu, na hora em que recebeu; se ainda não pagou tudo, o resto volta como "depois".
  function receberDepois(usuario, id, corpo = {}) {
    transacao(db, () => {
      const p = exigirPedido(id);
      if (p.status !== 'pago') throw new ErroHttp(409, `Esse pedido está ${ROTULO[p.status]}.`);
      const falta = faltaPagar(p);
      if (!falta) throw new ErroHttp(409, 'Esse pedido não tem nada para pagar depois.');
      const { pagamentos, troco } = lerPagamentos(corpo, falta, 'o que falta pagar');
      const recebido = pagamentos.filter((x) => x.forma !== 'depois').reduce((s, x) => s + x.valor, 0);
      if (!recebido) throw new ErroHttp(400, 'Informe quanto o cliente pagou agora.');

      const agora = Date.now();
      db.prepare(`DELETE FROM pagamentos WHERE pedido_id = ? AND forma = 'depois'`).run(p.id);
      const inserir = db.prepare('INSERT INTO pagamentos (pedido_id, forma, valor_centavos, caixa_id, criado_em) VALUES (?, ?, ?, ?, ?)');
      for (const x of pagamentos) inserir.run(p.id, x.forma, x.valor, usuario.id, agora);
      db.prepare('UPDATE pedidos SET troco_centavos = troco_centavos + ? WHERE id = ?').run(troco, p.id);
      registrar(usuario.id, 'recebeu_depois', { pedido: p.id, pagamentos, troco });
    });
    aoMudar();
    return pedido(id);
  }

  // Baixa (ou correção) fora da chegada do caminhão. Sem `codigos`, vale para o pedido todo.
  function marcarEntrega(usuario, id, entregue, codigos) {
    const p = exigirPedido(id);
    if (p.status !== 'pago') throw new ErroHttp(409, 'Só pedidos pagos vão para entrega.');
    const moveis = Array.isArray(codigos) ? codigos.map(Number) : p.itens.map((i) => i.codigo);
    const estranho = moveis.find((c) => !p.itens.some((i) => i.codigo === c));
    if (!moveis.length || estranho !== undefined) throw new ErroHttp(400, `Móvel que não é do pedido #${p.id}.`);
    for (const codigo of moveis) exigirForaDoCaminhao(p, codigo);
    const agora = Date.now();
    transacao(db, () => {
      for (const codigo of moveis) {
        if (entregue) {
          db.prepare('UPDATE itens SET entregue_em = ? WHERE pedido_id = ? AND movel_codigo = ? AND entregue_em IS NULL').run(agora, p.id, codigo);
        } else {
          db.prepare('UPDATE itens SET entregue_em = NULL WHERE pedido_id = ? AND movel_codigo = ?').run(p.id, codigo);
          // Baixa errada na chegada do caminhão: na carrada, o móvel passa a constar como "voltou".
          db.prepare('UPDATE carrada_itens SET entregue = 0 WHERE pedido_id = ? AND movel_codigo = ? AND entregue = 1').run(p.id, codigo);
        }
      }
      fecharEntrega(db, p.id);
      registrar(usuario.id, entregue ? 'entregou' : 'desmarcou_entrega', { pedido: p.id, moveis });
    });
    aoMudar();
    return pedido(p.id);
  }

  function adicionarComprovante(usuario, id, arquivo) {
    const p = exigirPedido(id);
    const r = db.prepare('INSERT INTO comprovantes (pedido_id, arquivo, criado_em) VALUES (?, ?, ?)').run(p.id, arquivo, Date.now());
    registrar(usuario.id, 'anexou_comprovante', { pedido: p.id });
    aoMudar();
    return { id: Number(r.lastInsertRowid) };
  }

  function listarPedidos(filtro = {}) {
    expirarVencidos();
    const onde = [];
    const args = [];
    const status = String(filtro.status ?? '').split(',').filter((s) => ROTULO[s]);
    if (status.length) {
      onde.push(`p.status IN (${status.map(() => '?').join(',')})`);
      args.push(...status);
    }
    // Vendas que nunca saíram do celular do vendedor não interessam ao caixa.
    if (!status.includes('rascunho')) onde.push('p.finalizado_em IS NOT NULL');
    if (filtro.vendedor_id) {
      onde.push('p.vendedor_id = ?');
      args.push(Number(filtro.vendedor_id));
    }
    if (Number(filtro.falta_pagar)) {
      onde.push(`EXISTS (SELECT 1 FROM pagamentos pg WHERE pg.pedido_id = p.id AND pg.forma = 'depois')`);
    }
    if (filtro.entregue !== undefined && filtro.entregue !== '') {
      onde.push('p.entregue = ?');
      args.push(Number(filtro.entregue) ? 1 : 0);
    }
    let ordemExata = 0;
    const busca = texto(filtro.busca);
    if (busca) {
      const digitos = busca.replace(/^#/, '');
      if (/^\d+$/.test(digitos)) {
        onde.push('(p.id = ? OR p.telefone LIKE ?)');
        args.push(Number(digitos), `%${digitos}%`);
        ordemExata = Number(digitos);
      } else {
        onde.push('p.cliente_nome LIKE ?');
        args.push(`%${busca}%`);
      }
    }
    // O SQLite recusa LIMIT com fração ("datatype mismatch") e trata negativo como "sem limite".
    const limite = Math.min(Math.max(Math.trunc(Number(filtro.limite)) || 300, 1), 2000);
    const lista = db.prepare(`
      SELECT p.id, p.status, p.cliente_nome, p.telefone, p.bairro, ci.nome AS cidade_nome, v.nome AS vendedor_nome,
             p.criado_em, p.finalizado_em, p.expira_em, p.pago_em, p.entregue,
             (SELECT COUNT(*) FROM itens i WHERE i.pedido_id = p.id) AS qtd_itens,
             (SELECT COUNT(i.entregue_em) FROM itens i WHERE i.pedido_id = p.id) AS qtd_entregues,
             (SELECT COALESCE(SUM(i.preco_centavos), 0) FROM itens i WHERE i.pedido_id = p.id) AS total_centavos,
             (SELECT COALESCE(SUM(pg.valor_centavos), 0) FROM pagamentos pg
              WHERE pg.pedido_id = p.id AND pg.forma = 'depois') AS falta_pagar_centavos,
             (SELECT json_group_object(forma, total) FROM (
                SELECT pg.forma, SUM(pg.valor_centavos) AS total FROM pagamentos pg
                WHERE pg.pedido_id = p.id GROUP BY pg.forma)) AS por_forma
      FROM pedidos p
      JOIN usuarios v ON v.id = p.vendedor_id
      LEFT JOIN cidades ci ON ci.id = p.cidade_id
      WHERE ${onde.length ? onde.join(' AND ') : '1'}
      ORDER BY (p.id = ?) DESC, p.id DESC
      LIMIT ?`).all(...args, ordemExata, limite);
    // Quanto foi lançado em cada forma de pagamento: { pix: 15000, depois: 5000 }
    for (const p of lista) p.por_forma = JSON.parse(p.por_forma);
    return lista;
  }

  return {
    pedido, exigirPedido, podeVer, expirarVencidos, rascunho, reservar, adicionarItem, removerItem, alterarPreco, finalizar,
    atualizarCliente, cancelar, descartar, reativar, reabrir, pagar, receberDepois, marcarEntrega, adicionarComprovante, listarPedidos,
  };
}
