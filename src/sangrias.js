// Sangria: dinheiro retirado da gaveta de um caixa durante o dia (para guardar ou entregar a alguém).
// Fica registrada, sai do "dinheiro na gaveta" do fechamento e imprime um cupom para as duas assinaturas.
import { ErroHttp, texto } from './util.js';
import { faixaDoDia } from './relatorios.js';

const VALOR_MAXIMO = 10_000_000; // R$ 100.000,00: tecla presa não vira um número absurdo

const SQL_SANGRIA = `
  SELECT s.id, s.caixa_id, c.nome AS caixa_nome, s.valor_centavos, s.observacao,
         s.feita_por, f.nome AS feita_por_nome, s.criado_em, s.cancelada_em
  FROM sangrias s
  JOIN usuarios c ON c.id = s.caixa_id
  JOIN usuarios f ON f.id = s.feita_por`;

export function criarSangrias(db, aoMudar = () => {}) {
  function registrar(usuarioId, acao, detalhe) {
    db.prepare('INSERT INTO historico (quando, usuario_id, acao, detalhe) VALUES (?, ?, ?, ?)')
      .run(Date.now(), usuarioId, acao, JSON.stringify(detalhe));
  }

  function exigir(id) {
    const s = db.prepare(`${SQL_SANGRIA} WHERE s.id = ?`).get(Number(id));
    if (!s) throw new ErroHttp(404, 'Sangria não encontrada.');
    return s;
  }

  // Quem pode ter gaveta: caixas e administradores ativos (e quem já teve sangria, mesmo desativado).
  const caixas = () => db.prepare(`SELECT id, nome FROM usuarios WHERE papel IN ('caixa', 'admin') AND ativo = 1
                                   ORDER BY nome COLLATE NOCASE`).all();

  function listar({ dia } = {}) {
    const faixa = faixaDoDia(dia);
    const sangrias = db.prepare(`${SQL_SANGRIA} ${faixa ? 'WHERE s.criado_em >= ? AND s.criado_em < ?' : ''}
                                 ORDER BY s.criado_em DESC, s.id DESC`).all(...(faixa ?? []));
    return { sangrias, caixas: caixas() };
  }

  function criar(usuario, corpo = {}) {
    const valor = Number(corpo.valor_centavos);
    if (!Number.isInteger(valor) || valor <= 0 || valor > VALOR_MAXIMO) throw new ErroHttp(400, 'Informe o valor da sangria.');
    const caixaId = Number(corpo.caixa_id) || usuario.id;
    const caixa = db.prepare(`SELECT id FROM usuarios WHERE id = ? AND papel IN ('caixa', 'admin')`).get(caixaId);
    if (!caixa) throw new ErroHttp(400, 'Escolha de qual caixa saiu o dinheiro.');
    // Um caixa só tira da própria gaveta; o administrador pode fazer a sangria de qualquer caixa.
    if (usuario.papel !== 'admin' && caixaId !== usuario.id) throw new ErroHttp(403, 'Você só pode fazer sangria do seu caixa.');
    const observacao = texto(corpo.observacao).slice(0, 200);
    const id = Number(db.prepare(`INSERT INTO sangrias (caixa_id, valor_centavos, observacao, feita_por, criado_em)
                                  VALUES (?, ?, ?, ?, ?)`).run(caixaId, valor, observacao, usuario.id, Date.now()).lastInsertRowid);
    registrar(usuario.id, 'sangria', { sangria: id, caixa: caixaId, valor, observacao });
    aoMudar();
    return exigir(id);
  }

  // Sangria lançada errado: o administrador cancela e o valor volta para a gaveta no fechamento.
  function cancelar(usuario, id) {
    const s = exigir(id);
    if (s.cancelada_em) throw new ErroHttp(409, 'Essa sangria já foi cancelada.');
    db.prepare('UPDATE sangrias SET cancelada_em = ?, cancelada_por = ? WHERE id = ?').run(Date.now(), usuario.id, s.id);
    registrar(usuario.id, 'cancelou_sangria', { sangria: s.id });
    aoMudar();
    return exigir(s.id);
  }

  return { listar, criar, cancelar, exigir };
}
