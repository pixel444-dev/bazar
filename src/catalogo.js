import { ErroHttp, codigoFmt, texto, textoCurto } from './util.js';
import { transacao, lerConfig, buscarMovel, SQL_MOVEL } from './db.js';
import { hashPin } from './seguranca.js';

const PAPEIS = ['vendedor', 'caixa', 'admin'];
const CHAVES_CONFIG = ['nome_evento', 'reserva_minutos', 'backup_pasta', 'wifi_nome', 'wifi_senha', 'impressora_cupom', 'impressora_folha', 'telefone_loja'];
// O nome do evento vai em toda tela, etiqueta e comprovante. No Wi-Fi, 32 e 63 são os máximos
// do próprio padrão. Os mesmos limites estão no maxlength dos campos (public/admin.html).
const LIMITES_CONFIG = {
  nome_evento: [80, 'Nome do evento'],
  reserva_minutos: [10, 'Tempo de reserva'],
  backup_pasta: [260, 'Pasta do backup'],
  wifi_nome: [32, 'Nome da rede'],
  wifi_senha: [63, 'Senha da rede'],
  impressora_cupom: [200, 'Nome da impressora'],
  impressora_folha: [200, 'Impressora normal (folha A4)'],
  telefone_loja: [40, 'Telefone da loja'],
};
const MAX_FAIXA = 2000;
// Cinco dígitos cabem na etiqueta. Também impede números tão grandes que `codigo++` deixa
// de mudar o valor (acima de 2^53), o que prenderia o cadastro em lote num laço sem fim.
const MAX_CODIGO = 99_999;

const porNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');

export function criarCatalogo(db, aoMudar = () => {}) {
  function nome(valor, oQue) {
    const n = texto(valor);
    if (!n) throw new ErroHttp(400, `Informe o nome ${oQue}.`);
    if (n.length > 60) throw new ErroHttp(400, 'Nome muito longo.');
    return n;
  }

  function preco(valor) {
    const n = Number(valor);
    if (!Number.isInteger(n) || n <= 0 || n > 10_000_000) throw new ErroHttp(400, 'Preço inválido.');
    return n;
  }

  function exigirTipo(id) {
    if (!db.prepare('SELECT 1 FROM tipos WHERE id = ?').get(id)) throw new ErroHttp(400, 'Escolha o tipo do móvel.');
    return id;
  }

  // ---- Móveis ----

  function listarMoveis(filtro = {}) {
    const onde = [];
    const args = [];
    if (filtro.status) {
      const lista = String(filtro.status).split(',');
      onde.push(`m.status IN (${lista.map(() => '?').join(',')})`);
      args.push(...lista);
    }
    if (filtro.tipo_id) {
      onde.push('m.tipo_id = ?');
      args.push(Number(filtro.tipo_id));
    }
    return db.prepare(`${SQL_MOVEL} ${onde.length ? 'WHERE ' + onde.join(' AND ') : ''} ORDER BY m.codigo`).all(...args);
  }

  function gerarEtiquetas(quantidade) {
    const qtd = Number(quantidade);
    if (!Number.isInteger(qtd) || qtd < 1 || qtd > MAX_FAIXA) throw new ErroHttp(400, `Quantidade inválida (de 1 a ${MAX_FAIXA}).`);
    const ultimo = db.prepare('SELECT COALESCE(MAX(codigo), 0) AS m FROM moveis').get().m;
    if (ultimo + qtd > MAX_CODIGO) {
      throw new ErroHttp(400, `As etiquetas vão só até ${MAX_CODIGO}. Dá para criar mais ${Math.max(0, MAX_CODIGO - ultimo)}.`);
    }
    transacao(db, () => {
      const inserir = db.prepare('INSERT INTO moveis (codigo, atualizado_em) VALUES (?, ?)');
      for (let c = ultimo + 1; c <= ultimo + qtd; c++) inserir.run(c, Date.now());
    });
    aoMudar();
    return { de: ultimo + 1, ate: ultimo + qtd };
  }

  function statusDepoisDoCadastro(statusAtual, tipoId, precoCentavos) {
    const completo = Boolean(tipoId && precoCentavos);
    // Salvar o cadastro de um não achado é dizer que ele existe: volta a ficar à venda.
    if (['sem_cadastro', 'nao_achado'].includes(statusAtual) && completo) return 'disponivel';
    if (statusAtual === 'disponivel' && !completo) return 'sem_cadastro';
    return statusAtual;
  }

  function atualizarMovel(codigoBruto, dados) {
    const codigo = Number(codigoBruto);
    const m = buscarMovel(db, codigo);
    if (!m) throw new ErroHttp(404, `Não existe móvel com o número ${codigoFmt(codigo)}.`);
    const tipoId = dados.tipo_id !== undefined ? exigirTipo(Number(dados.tipo_id)) : m.tipo_id;
    const precoNovo = dados.preco_centavos !== undefined ? preco(dados.preco_centavos) : m.preco_centavos;
    const descricao = dados.descricao !== undefined ? texto(dados.descricao).slice(0, 120) : m.descricao;
    if (['reservado', 'vendido'].includes(m.status) && (precoNovo !== m.preco_centavos || tipoId !== m.tipo_id)) {
      throw new ErroHttp(409, `O ${codigoFmt(codigo)} está ${m.status}; não dá para mudar tipo ou preço agora.`);
    }
    db.prepare('UPDATE moveis SET tipo_id = ?, preco_centavos = ?, descricao = ?, status = ?, atualizado_em = ? WHERE codigo = ?')
      .run(tipoId, precoNovo, descricao, statusDepoisDoCadastro(m.status, tipoId, precoNovo), Date.now(), codigo);
    aoMudar();
    return buscarMovel(db, codigo);
  }

  function cadastrarLote(dados) {
    const de = Number(dados.de);
    const ate = Number(dados.ate);
    if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 1 || ate < de || ate > MAX_CODIGO) {
      throw new ErroHttp(400, 'Faixa de números inválida.');
    }
    if (ate - de + 1 > MAX_FAIXA) throw new ErroHttp(400, 'Faixa grande demais.');
    const tipoId = exigirTipo(Number(dados.tipo_id));
    const precoNovo = preco(dados.preco_centavos);
    const descricao = dados.descricao !== undefined ? texto(dados.descricao).slice(0, 120) : null;
    const resultado = { atualizados: 0, pulados: [], inexistentes: 0 };
    transacao(db, () => {
      for (let codigo = de; codigo <= ate; codigo++) {
        const m = db.prepare('SELECT status, descricao FROM moveis WHERE codigo = ?').get(codigo);
        if (!m) { resultado.inexistentes++; continue; }
        if (!['sem_cadastro', 'disponivel'].includes(m.status)) { resultado.pulados.push(codigo); continue; }
        db.prepare('UPDATE moveis SET tipo_id = ?, preco_centavos = ?, descricao = ?, status = ?, atualizado_em = ? WHERE codigo = ?')
          .run(tipoId, precoNovo, descricao ?? m.descricao, 'disponivel', Date.now(), codigo);
        resultado.atualizados++;
      }
    });
    aoMudar();
    return resultado;
  }

  // ---- Conferência do galpão ----
  // Alguém anda pelo galpão digitando o número de cada etiqueta que acha num móvel. No fim, o que
  // está à venda e ninguém achou vira "não achado" (pode ter sido erro na hora de fazer as etiquetas),
  // e etiqueta achada sem cadastro é móvel que ficou faltando cadastrar.

  function exigirMovel(codigoBruto) {
    const codigo = Number(codigoBruto);
    const m = Number.isInteger(codigo) && codigo > 0 ? buscarMovel(db, codigo) : null;
    if (!m) throw new ErroHttp(404, `A etiqueta ${codigoFmt(codigoBruto)} não existe no sistema.`);
    return m;
  }

  // `ja_conferido_em`: a etiqueta já tinha sido achada antes (pode ser o mesmo móvel digitado
  // duas vezes, ou dois móveis com o mesmo número).
  // `voltou`: estava como não achado e apareceu, então volta a ficar à venda.
  function conferir(codigoBruto) {
    const m = exigirMovel(codigoBruto);
    const voltou = m.status === 'nao_achado';
    if (voltou) {
      db.prepare("UPDATE moveis SET status = 'disponivel', atualizado_em = ? WHERE codigo = ?").run(Date.now(), m.codigo);
    }
    if (!m.conferido_em) {
      db.prepare('UPDATE moveis SET conferido_em = ? WHERE codigo = ?').run(Date.now(), m.codigo);
      aoMudar();
    }
    return { movel: buscarMovel(db, m.codigo), ja_conferido_em: m.conferido_em, voltou };
  }

  function desconferir(codigoBruto) {
    const m = exigirMovel(codigoBruto);
    db.prepare('UPDATE moveis SET conferido_em = NULL WHERE codigo = ?').run(m.codigo);
    aoMudar();
    return buscarMovel(db, m.codigo);
  }

  // Saem da venda e da previsão de faturamento, mas guardam tipo e preço para o caso de aparecerem.
  function marcarSeDisponivel(codigo) {
    return db.prepare(`UPDATE moveis SET status = 'nao_achado', conferido_em = NULL, atualizado_em = ?
                       WHERE codigo = ? AND status = 'disponivel'`).run(Date.now(), codigo).changes;
  }

  function marcarNaoAchado(codigoBruto) {
    const m = exigirMovel(codigoBruto);
    if (marcarSeDisponivel(m.codigo) !== 1) {
      throw new ErroHttp(409, {
        sem_cadastro: `O ${codigoFmt(m.codigo)} está sem cadastro.`,
        nao_achado: `O ${codigoFmt(m.codigo)} já está como não achado.`,
      }[m.status] ?? `O ${codigoFmt(m.codigo)} está ${m.status} (pedido #${m.pedido_id}); não dá para marcar como não achado.`);
    }
    aoMudar();
    return buscarMovel(db, m.codigo);
  }

  // Fim da conferência: todos os disponíveis que ninguém achou.
  // Reservados e vendidos ficam como estão (tem pedido em cima).
  function terminarConferencia() {
    const codigos = db.prepare(`SELECT codigo FROM moveis WHERE status = 'disponivel' AND conferido_em IS NULL ORDER BY codigo`)
      .all().map((r) => r.codigo);
    transacao(db, () => codigos.forEach(marcarSeDisponivel));
    aoMudar();
    return { codigos };
  }

  function recomecarConferencia() {
    db.prepare('UPDATE moveis SET conferido_em = NULL').run();
    aoMudar();
    return { ok: true };
  }

  // ---- Tipos e cidades ----

  const listarTipos = () => db.prepare(`
    SELECT t.id, t.nome, COUNT(m.codigo) AS qtd FROM tipos t LEFT JOIN moveis m ON m.tipo_id = t.id GROUP BY t.id`).all().sort(porNome);

  const listarCidades = () => db.prepare(`
    SELECT c.id, c.nome, COUNT(p.id) AS qtd FROM cidades c LEFT JOIN pedidos p ON p.cidade_id = c.id GROUP BY c.id`).all().sort(porNome);

  function criarSimples(tabela, oQue) {
    return (valor) => {
      const r = db.prepare(`INSERT INTO ${tabela} (nome) VALUES (?)`).run(nome(valor, oQue));
      aoMudar();
      return { id: Number(r.lastInsertRowid) };
    };
  }

  function renomearSimples(tabela, oQue) {
    return (id, valor) => {
      const r = db.prepare(`UPDATE ${tabela} SET nome = ? WHERE id = ?`).run(nome(valor, oQue), Number(id));
      if (r.changes !== 1) throw new ErroHttp(404, 'Cadastro não encontrado.');
      aoMudar();
      return { ok: true };
    };
  }

  function excluirTipo(id) {
    if (db.prepare('SELECT 1 FROM moveis WHERE tipo_id = ?').get(Number(id))) {
      throw new ErroHttp(409, 'Esse tipo está sendo usado por algum móvel.');
    }
    db.prepare('DELETE FROM tipos WHERE id = ?').run(Number(id));
    aoMudar();
    return { ok: true };
  }

  function excluirCidade(id) {
    if (db.prepare('SELECT 1 FROM pedidos WHERE cidade_id = ?').get(Number(id))) {
      throw new ErroHttp(409, 'Essa cidade já aparece em algum pedido.');
    }
    db.prepare('DELETE FROM cidades WHERE id = ?').run(Number(id));
    aoMudar();
    return { ok: true };
  }

  // ---- Usuários ----

  function pin(valor) {
    const p = texto(valor);
    if (!/^\d{4,6}$/.test(p)) throw new ErroHttp(400, 'O PIN deve ter de 4 a 6 números.');
    return p;
  }

  function papel(valor) {
    if (!PAPEIS.includes(valor)) throw new ErroHttp(400, 'Função inválida.');
    return valor;
  }

  const listarUsuarios = () => db.prepare(`
    SELECT id, nome, papel, ativo FROM usuarios
    ORDER BY ativo DESC, CASE papel WHEN 'vendedor' THEN 1 WHEN 'caixa' THEN 2 ELSE 3 END, nome`).all();

  function criarUsuario(dados) {
    const r = db.prepare('INSERT INTO usuarios (nome, pin, papel) VALUES (?, ?, ?)')
      .run(nome(dados.nome, 'da pessoa'), hashPin(pin(dados.pin)), papel(dados.papel));
    aoMudar();
    return { id: Number(r.lastInsertRowid) };
  }

  function atualizarUsuario(id, dados) {
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(id));
    if (!u) throw new ErroHttp(404, 'Usuário não encontrado.');
    const novo = {
      nome: dados.nome !== undefined ? nome(dados.nome, 'da pessoa') : u.nome,
      pin: dados.pin !== undefined ? hashPin(pin(dados.pin)) : u.pin,
      papel: dados.papel !== undefined ? papel(dados.papel) : u.papel,
      ativo: dados.ativo !== undefined ? (dados.ativo ? 1 : 0) : u.ativo,
    };
    if (u.papel === 'admin' && u.ativo && (novo.papel !== 'admin' || !novo.ativo)) {
      const outros = db.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE papel = 'admin' AND ativo = 1 AND id <> ?`).get(u.id).n;
      if (!outros) throw new ErroHttp(409, 'Precisa existir pelo menos um administrador ativo.');
    }
    db.prepare('UPDATE usuarios SET nome = ?, pin = ?, papel = ?, ativo = ? WHERE id = ?')
      .run(novo.nome, novo.pin, novo.papel, novo.ativo, u.id);
    if (!novo.ativo || dados.pin !== undefined) db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(u.id);
    aoMudar();
    return { ok: true };
  }

  // ---- Configurações ----

  function salvarConfig(dados) {
    for (const chave of CHAVES_CONFIG) {
      if (dados[chave] === undefined) continue;
      const [maximo, rotulo] = LIMITES_CONFIG[chave];
      const valor = textoCurto(dados[chave], maximo, rotulo);
      if (chave === 'nome_evento' && !valor) throw new ErroHttp(400, 'Informe o nome do evento.');
      if (chave === 'reserva_minutos') {
        const n = Number(valor);
        if (!Number.isInteger(n) || n < 1 || n > 240) throw new ErroHttp(400, 'Tempo de reserva deve ser de 1 a 240 minutos.');
      }
      db.prepare('UPDATE config SET valor = ? WHERE chave = ?').run(valor, chave);
    }
    aoMudar();
    return lerConfig(db);
  }

  return {
    listarMoveis, gerarEtiquetas, atualizarMovel, cadastrarLote,
    conferir, desconferir, marcarNaoAchado, terminarConferencia, recomecarConferencia,
    listarTipos, criarTipo: criarSimples('tipos', 'do tipo'), renomearTipo: renomearSimples('tipos', 'do tipo'), excluirTipo,
    listarCidades, criarCidade: criarSimples('cidades', 'da cidade'), renomearCidade: renomearSimples('cidades', 'da cidade'), excluirCidade,
    listarUsuarios, criarUsuario, atualizarUsuario,
    salvarConfig,
  };
}
