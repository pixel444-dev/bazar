// Carrada: os móveis que saíram juntos no caminhão, com um entregador. Na volta, confere-se a folha
// do romaneio e os móveis entregues são baixados de uma vez; o que voltou fica pendente de novo.
// Tudo é por móvel: um cliente com três móveis pode receber dois numa viagem e um na outra.
import { ErroHttp, codigoFmt, textoCurto } from './util.js';
import { transacao } from './db.js';

const SQL_CARRADA = `
  SELECT c.id, c.entregador, c.saiu_em, c.chegou_em, c.desfeita_em,
         (SELECT COUNT(*) FROM carrada_itens x WHERE x.carrada_id = c.id) AS qtd_moveis,
         (SELECT COUNT(*) FROM carrada_itens x WHERE x.carrada_id = c.id AND x.entregue = 1) AS qtd_entregues
  FROM carradas c`;

// A carrada que está na rua com algum móvel deste pedido (ou com este móvel dele), se houver.
export function carradaNaRua(db, pedidoId, codigo = null) {
  return db.prepare(`
    SELECT c.id, c.entregador FROM carradas c JOIN carrada_itens x ON x.carrada_id = c.id
    WHERE x.pedido_id = ? AND (? IS NULL OR x.movel_codigo = ?) AND c.chegou_em IS NULL AND c.desfeita_em IS NULL`)
    .get(pedidoId, codigo, codigo) ?? null;
}

// O pedido fica entregue quando o último móvel dele chega ao cliente.
export function fecharEntrega(db, pedidoId) {
  const { falta, ultima } = db.prepare(`
    SELECT SUM(entregue_em IS NULL) AS falta, MAX(entregue_em) AS ultima FROM itens WHERE pedido_id = ?`).get(pedidoId);
  db.prepare('UPDATE pedidos SET entregue = ?, entregue_em = ? WHERE id = ?').run(falta ? 0 : 1, falta ? null : ultima, pedidoId);
}

export function criarCarradas(db, vendas, aoMudar = () => {}) {
  function registrar(usuarioId, acao, detalhe) {
    db.prepare('INSERT INTO historico (quando, usuario_id, acao, detalhe) VALUES (?, ?, ?, ?)')
      .run(Date.now(), usuarioId, acao, JSON.stringify(detalhe));
  }

  const levouAntes = db.prepare(`
    SELECT 1 FROM carrada_itens x JOIN carradas c ON c.id = x.carrada_id
    WHERE x.pedido_id = ? AND c.id < ? AND c.desfeita_em IS NULL AND x.entregue IS NOT 0`);

  // Na mesma ordem do romaneio impresso (cidade, bairro, rua), para conferir seguindo a folha.
  // Cada pedido traz em `itens` só o que está nesta carrada; o resto dele vai em `outros`.
  function pedidosDa({ id, saiu_em: saiuEm }) {
    const porPedido = new Map();
    for (const l of db.prepare(`
      SELECT x.pedido_id, x.movel_codigo, x.entregue FROM carrada_itens x
      JOIN pedidos p ON p.id = x.pedido_id
      LEFT JOIN cidades ci ON ci.id = p.cidade_id
      WHERE x.carrada_id = ?
      ORDER BY ci.nome COLLATE NOCASE, p.bairro COLLATE NOCASE, p.rua COLLATE NOCASE, p.id`).all(id)) {
      if (!porPedido.has(l.pedido_id)) porPedido.set(l.pedido_id, new Map());
      porPedido.get(l.pedido_id).set(l.movel_codigo, l.entregue);
    }
    return [...porPedido].map(([pedidoId, daqui]) => {
      const p = vendas.pedido(pedidoId);
      const outros = p.itens.filter((i) => !daqui.has(i.codigo));
      return {
        ...p,
        itens: p.itens.filter((i) => daqui.has(i.codigo)).map((i) => ({ ...i, entregue_na_carrada: daqui.get(i.codigo) })),
        outros,
        // O pagamento na entrega é cobrado na primeira viagem do pedido: só não cobra se, antes desta,
        // o cliente já recebeu algum móvel ou outro caminhão saiu com um (e não voltou sem entregar).
        cobra: !levouAntes.get(pedidoId, id) && !p.itens.some((i) => i.entregue_em && i.entregue_em < saiuEm),
      };
    });
  }

  function exigir(id) {
    const c = db.prepare(`${SQL_CARRADA} WHERE c.id = ?`).get(Number(id));
    if (!c) throw new ErroHttp(404, 'Carrada não encontrada.');
    return c;
  }

  function exigirNaRua(id) {
    const c = exigir(id);
    if (c.desfeita_em) throw new ErroHttp(409, `A carrada ${c.id} foi desfeita.`);
    if (c.chegou_em) throw new ErroHttp(409, `A chegada da carrada ${c.id} já foi conferida.`);
    return c;
  }

  const comPedidos = (id) => {
    const c = exigir(id);
    return { ...c, pedidos: pedidosDa(c) };
  };

  function lerCodigos(lista) {
    const codigos = [...new Set((Array.isArray(lista) ? lista : []).map(Number))];
    if (codigos.some((n) => !Number.isSafeInteger(n) || n <= 0)) throw new ErroHttp(400, 'Lista de móveis inválida.');
    return codigos;
  }

  function listar() {
    const todas = db.prepare(`${SQL_CARRADA} WHERE c.desfeita_em IS NULL ORDER BY c.id DESC`).all();
    return {
      na_rua: todas.filter((c) => !c.chegou_em).map((c) => ({ ...c, pedidos: pedidosDa(c) })),
      voltaram: todas.filter((c) => c.chegou_em),
      // Sugestões ao digitar, para o mesmo entregador sair sempre com o mesmo nome.
      entregadores: [...new Set(todas.map((c) => c.entregador))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
  }

  function lerCarga(corpo) {
    const entregador = textoCurto(corpo.entregador, 60, 'Nome do entregador');
    if (!entregador) throw new ErroHttp(400, 'Escreva o nome do entregador.');
    const moveis = lerCodigos(corpo.moveis);
    if (!moveis.length) throw new ErroHttp(400, 'Marque pelo menos um móvel que subiu no caminhão.');
    return { entregador, moveis };
  }

  function carregar(carrada, moveis) {
    const buscar = db.prepare(`SELECT i.pedido_id, i.entregue_em, p.cliente_nome FROM itens i JOIN pedidos p ON p.id = i.pedido_id
                               WHERE i.movel_codigo = ? AND p.status = 'pago'`);
    const inserir = db.prepare('INSERT INTO carrada_itens (carrada_id, pedido_id, movel_codigo) VALUES (?, ?, ?)');
    for (const codigo of moveis) {
      const i = buscar.get(codigo);
      if (!i) throw new ErroHttp(409, `O ${codigoFmt(codigo)} não está em nenhum pedido pago; só móveis pagos vão para entrega.`);
      if (i.entregue_em) throw new ErroHttp(409, `O ${codigoFmt(codigo)} (${i.cliente_nome}) já foi entregue.`);
      const outra = carradaNaRua(db, i.pedido_id, codigo);
      if (outra) throw new ErroHttp(409, `O ${codigoFmt(codigo)} (${i.cliente_nome}) já saiu na carrada ${outra.id}, com ${outra.entregador}.`);
      inserir.run(carrada, i.pedido_id, codigo);
    }
  }

  // `moveis`: códigos do que subiu no caminhão.
  function criar(usuario, corpo = {}) {
    const { entregador, moveis } = lerCarga(corpo);
    const id = transacao(db, () => {
      const carrada = Number(db.prepare('INSERT INTO carradas (entregador, saiu_em, criada_por) VALUES (?, ?, ?)')
        .run(entregador, Date.now(), usuario.id).lastInsertRowid);
      carregar(carrada, moveis);
      registrar(usuario.id, 'carrada_saiu', { carrada, entregador, moveis });
      return carrada;
    });
    aoMudar();
    return comPedidos(id);
  }

  // Faltou ou sobrou móvel, ou trocou o entregador: a carrada continua com o mesmo número.
  function alterar(usuario, id, corpo = {}) {
    const { entregador, moveis } = lerCarga(corpo);
    transacao(db, () => {
      const c = exigirNaRua(id);
      db.prepare('DELETE FROM carrada_itens WHERE carrada_id = ?').run(c.id);
      carregar(c.id, moveis);
      db.prepare('UPDATE carradas SET entregador = ? WHERE id = ?').run(entregador, c.id);
      registrar(usuario.id, 'alterou_carrada', { carrada: c.id, entregador, moveis });
    });
    aoMudar();
    return comPedidos(id);
  }

  // `entregues`: códigos conferidos na folha. Os outros da carrada voltaram e continuam pendentes.
  function chegada(usuario, id, corpo = {}) {
    if (!Array.isArray(corpo.entregues)) throw new ErroHttp(400, 'Informe quais móveis foram entregues.');
    const entregues = lerCodigos(corpo.entregues);
    transacao(db, () => {
      const c = exigirNaRua(id);
      const daCarrada = db.prepare('SELECT pedido_id, movel_codigo AS codigo FROM carrada_itens WHERE carrada_id = ?').all(c.id);
      const estranho = entregues.find((n) => !daCarrada.some((i) => i.codigo === n));
      if (estranho) throw new ErroHttp(400, `O ${codigoFmt(estranho)} não está na carrada ${c.id}.`);
      const agora = Date.now();
      for (const { pedido_id: pedidoId, codigo } of daCarrada) {
        const chegou = entregues.includes(codigo);
        db.prepare('UPDATE carrada_itens SET entregue = ? WHERE carrada_id = ? AND movel_codigo = ?').run(chegou ? 1 : 0, c.id, codigo);
        if (chegou) db.prepare('UPDATE itens SET entregue_em = ? WHERE pedido_id = ? AND movel_codigo = ?').run(agora, pedidoId, codigo);
      }
      for (const pedidoId of new Set(daCarrada.map((i) => i.pedido_id))) fecharEntrega(db, pedidoId);
      db.prepare('UPDATE carradas SET chegou_em = ?, conferida_por = ? WHERE id = ?').run(agora, usuario.id, c.id);
      registrar(usuario.id, 'carrada_chegou', {
        carrada: c.id, entregues, voltaram: daCarrada.map((i) => i.codigo).filter((n) => !entregues.includes(n)),
      });
    });
    aoMudar();
    return comPedidos(id);
  }

  // Saída cancelada: some da lista e os móveis ficam livres para outra carrada.
  function desfazer(usuario, id) {
    const c = exigirNaRua(id);
    db.prepare('UPDATE carradas SET desfeita_em = ? WHERE id = ?').run(Date.now(), c.id);
    registrar(usuario.id, 'desfez_carrada', { carrada: c.id });
    aoMudar();
    return comPedidos(c.id);
  }

  return { listar, criar, alterar, chegada, desfazer, comPedidos };
}
