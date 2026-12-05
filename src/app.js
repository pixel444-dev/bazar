import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { abrirBanco, lerConfig, buscarMovel } from './db.js';
import { criarVendas } from './vendas.js';
import { criarCatalogo } from './catalogo.js';
import * as relatorios from './relatorios.js';
import { criarBackup } from './backup.js';
import { criarClone } from './clone.js';
import { criarChamados } from './chamados.js';
import { criarSangrias } from './sangrias.js';
import { criarCarradas } from './carradas.js';
import * as cupom from './cupom.js';
import { imprimirFolha, listarImpressoras } from './folha.js';
import { enderecosLocais, textoWifi } from './rede.js';
import { popularTreinamento, recomecarTreinamento, precisaPopular } from './treinamento.js';
import { conferePin, novoToken } from './seguranca.js';
import { ErroHttp, codigoFmt, traduzirErroBanco } from './util.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const EXTENSAO_IMAGEM = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const DURACAO_SESSAO_MS = 14 * 24 * 3600 * 1000;
const LIMITE_CORPO = 12 * 1024 * 1024;
const SEM_RESPOSTA = Symbol('sem-resposta');

const TODOS = ['vendedor', 'caixa', 'admin'];
const CAIXA = ['caixa', 'admin'];
const ADMIN = ['admin'];

// `treinamento`: central de treino, com dados de mentira, separada da central do bazar.
// `aoMudarDeComputador`: desliga esta central depois que a cópia dela assumiu em outro computador.
export function criarApp({ pastaDados, pastaPublica, timers = true, treinamento = false, aoMudarDeComputador = () => {} }) {
  const pastaComprovantes = path.join(pastaDados, 'comprovantes');
  fs.mkdirSync(pastaComprovantes, { recursive: true });
  const db = abrirBanco(path.join(pastaDados, 'bazar.db'));
  // O navegador guarda o login por endereço, sem olhar a porta: com nomes diferentes, entrar no
  // treino pelo celular não desloga a pessoa da central de verdade (e vice-versa).
  const COOKIE = treinamento ? 'sid_treino' : 'sid';

  // ---- Avisos em tempo real (Server-Sent Events) ----
  const ouvintes = new Map(); // conexão → id de quem está com a tela aberta
  let avisoPendente = null;
  let mudouDesdeBackup = false;
  function avisarTodos(linha) {
    for (const res of ouvintes.keys()) {
      if (res.writableEnded || res.destroyed) ouvintes.delete(res);
      else res.write(linha);
    }
  }
  function aoMudar() {
    mudouDesdeBackup = true;
    if (avisoPendente) return;
    avisoPendente = setTimeout(() => {
      avisoPendente = null;
      avisarTodos('data: mudou\n\n');
    }, 150);
  }

  const vendas = criarVendas(db, aoMudar);
  // Chamado não mexe no banco: só avisa as telas (evento próprio, que não recarrega tudo).
  const chamados = criarChamados(db, () => avisarTodos('event: chamado\ndata: 1\n\n'));
  const estaConectado = (usuarioId) => [...ouvintes.values()].includes(usuarioId);
  const catalogo = criarCatalogo(db, aoMudar);
  const sangrias = criarSangrias(db, aoMudar);
  const carradas = criarCarradas(db, vendas, aoMudar);
  // O treino nunca copia para o pendrive: o bazar_ULTIMO.db de lá é o backup do banco de verdade.
  const backup = criarBackup(db, pastaDados, () => (treinamento ? '' : lerConfig(db).backup_pasta));
  const clone = criarClone(db, pastaDados, backup);
  if (treinamento && precisaPopular(db)) popularTreinamento(db, vendas);
  // O cupom e o teste da térmica saem marcados para ninguém confundir com uma venda de verdade.
  const configCupom = () => ({ ...lerConfig(db), treinamento });

  // ---- Rotas ----
  const rotas = [];
  function rota(metodo, padrao, papeis, fn) {
    const re = new RegExp('^' + padrao.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$');
    rotas.push({ metodo, re, papeis, fn });
  }

  // Sessão
  rota('GET', '/api/login/usuarios', null, () => ({
    nome_evento: lerConfig(db).nome_evento,
    treinamento,
    usuarios: db.prepare(`SELECT id, nome, papel FROM usuarios WHERE ativo = 1
                          ORDER BY CASE papel WHEN 'vendedor' THEN 1 WHEN 'caixa' THEN 2 ELSE 3 END, nome`).all(),
  }));

  // A cada 5 PINs errados do mesmo aparelho, espera 30 s. Sem isso dá para testar os 10 mil
  // PINs de 4 dígitos em minutos, e cada tentativa ocupa a central (o scrypt é lento de propósito).
  const errosDeLogin = new Map();
  // A conferência do PIN é assíncrona (não para a central). Os logins de um mesmo aparelho vão
  // para uma fila, um por vez: senão 30 tentativas mandadas juntas passariam todas pela trava
  // antes de a primeira terminar e o bloqueio não valeria.
  const filaDeLogin = new Map();
  rota('POST', '/api/login', null, (args) => {
    const ip = args.req.socket.remoteAddress ?? '';
    const tentativa = (filaDeLogin.get(ip) ?? Promise.resolve()).then(() => entrar(ip, args));
    const elo = tentativa.catch(() => {});
    filaDeLogin.set(ip, elo);
    elo.then(() => { if (filaDeLogin.get(ip) === elo) filaDeLogin.delete(ip); });
    return tentativa;
  });
  async function entrar(ip, { corpo, res }) {
    const erros = errosDeLogin.get(ip);
    const espera = Math.ceil(((erros?.bloqueadoAte ?? 0) - Date.now()) / 1000);
    if (espera > 0) throw new ErroHttp(429, `Muitos PINs errados. Espere ${espera} segundos e tente de novo.`);
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(Number(corpo.usuario_id));
    if (!u || !(await conferePin(corpo.pin, u.pin))) {
      const n = (erros?.n ?? 0) + 1;
      errosDeLogin.set(ip, { n, bloqueadoAte: n % 5 === 0 ? Date.now() + 30_000 : 0 });
      throw new ErroHttp(400, 'PIN incorreto.');
    }
    errosDeLogin.delete(ip);
    const token = novoToken();
    db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(token, u.id, Date.now());
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${DURACAO_SESSAO_MS / 1000}`);
    return { id: u.id, nome: u.nome, papel: u.papel };
  }

  rota('POST', '/api/logout', TODOS, ({ req, res }) => {
    db.prepare('DELETE FROM sessoes WHERE token = ?').run(lerCookies(req)[COOKIE] ?? '');
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });

  rota('GET', '/api/eu', TODOS, ({ usuario }) => usuario);

  rota('GET', '/api/config', TODOS, () => {
    const c = lerConfig(db);
    return {
      nome_evento: c.nome_evento,
      telefone_loja: c.telefone_loja ?? '',
      reserva_minutos: Number(c.reserva_minutos),
      tipos: catalogo.listarTipos(),
      cidades: catalogo.listarCidades(),
      // Com impressora configurada, o comprovante sai direto na térmica ligada na central.
      cupom_na_central: Boolean(c.impressora_cupom),
      // E as folhas A4 saem na impressora comum da central, de qualquer computador.
      folha_na_central: Boolean(c.impressora_folha),
      treinamento,
      servidor_agora: Date.now(),
    };
  });

  rota('GET', '/api/eventos', TODOS, ({ res, usuario }) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    ouvintes.set(res, usuario.id);
    res.on('close', () => ouvintes.delete(res));
    res.on('error', () => ouvintes.delete(res));
    return SEM_RESPOSTA;
  });

  // Móveis e estoque (consulta, todos os papéis)
  rota('GET', '/api/moveis', TODOS, ({ query }) => {
    vendas.expirarVencidos();
    return catalogo.listarMoveis(query);
  });
  rota('GET', '/api/moveis/:codigo', TODOS, ({ params }) => {
    vendas.expirarVencidos();
    const m = buscarMovel(db, Number(params.codigo));
    if (!m) throw new ErroHttp(404, `Não existe móvel com o número ${codigoFmt(params.codigo)}.`);
    return m;
  });
  rota('GET', '/api/estoque', TODOS, () => {
    vendas.expirarVencidos();
    return relatorios.estoquePorTipo(db);
  });

  // Venda em andamento do vendedor logado
  rota('GET', '/api/rascunho', TODOS, ({ usuario }) => vendas.rascunho(usuario.id));
  rota('POST', '/api/rascunho/itens', TODOS, ({ usuario, corpo }) => vendas.reservar(usuario, corpo.codigo));
  rota('POST', '/api/rascunho/finalizar', TODOS, ({ usuario, corpo }) => vendas.finalizar(usuario, corpo));
  rota('POST', '/api/rascunho/descartar', TODOS, ({ usuario }) => vendas.descartar(usuario));
  rota('GET', '/api/meus-pedidos', TODOS, ({ usuario }) => vendas.listarPedidos({ vendedor_id: usuario.id, limite: 100 }));
  rota('GET', '/api/ranking', TODOS, () => relatorios.ranking(db));

  // Pedidos
  rota('GET', '/api/pedidos', CAIXA, ({ query }) => vendas.listarPedidos(query));
  rota('GET', '/api/pedidos/:id', TODOS, ({ usuario, params }) => {
    vendas.expirarVencidos();
    const p = vendas.exigirPedido(params.id);
    vendas.podeVer(usuario, p);
    // A tela do caixa só mostra o que a central ligada sabe fazer.
    p.pode_reabrir = p.status === 'pago' && usuario.papel === 'admin' && !p.itens.some((i) => i.entregue_em);
    p.pode_adicionar = p.status === 'aguardando' && CAIXA.includes(usuario.papel);
    return p;
  });
  rota('PUT', '/api/pedidos/:id/cliente', TODOS, ({ usuario, params, corpo }) => vendas.atualizarCliente(usuario, params.id, corpo));
  rota('POST', '/api/pedidos/:id/itens', CAIXA, ({ usuario, params, corpo }) => vendas.adicionarItem(usuario, params.id, corpo.codigo));
  rota('DELETE', '/api/pedidos/:id/itens/:codigo', TODOS, ({ usuario, params }) => vendas.removerItem(usuario, params.id, params.codigo));
  rota('PUT', '/api/pedidos/:id/itens/:codigo/preco', CAIXA,
    ({ usuario, params, corpo }) => vendas.alterarPreco(usuario, params.id, params.codigo, corpo.preco_centavos));
  rota('POST', '/api/pedidos/:id/cancelar', TODOS, ({ usuario, params }) => vendas.cancelar(usuario, params.id));
  rota('POST', '/api/pedidos/:id/reativar', CAIXA, ({ usuario, params }) => vendas.reativar(usuario, params.id));
  rota('POST', '/api/pedidos/:id/reabrir', ADMIN, ({ usuario, params }) => vendas.reabrir(usuario, params.id));
  rota('POST', '/api/pedidos/:id/pagar', CAIXA, ({ usuario, params, corpo }) => vendas.pagar(usuario, params.id, corpo));
  rota('POST', '/api/pedidos/:id/receber-depois', CAIXA, ({ usuario, params, corpo }) => vendas.receberDepois(usuario, params.id, corpo));
  rota('POST', '/api/pedidos/:id/imprimir', CAIXA, async ({ params }) => {
    const config = configCupom();
    if (!config.impressora_cupom) throw new ErroHttp(400, 'Nenhuma impressora de cupom configurada. Veja em Configurações.');
    await cupom.imprimir(config.impressora_cupom, cupom.montarCupom(vendas.exigirPedido(params.id), config));
  });
  rota('POST', '/api/pedidos/:id/entrega', ADMIN, ({ usuario, params, corpo }) => vendas.marcarEntrega(usuario, params.id, Boolean(corpo.entregue),
    // A aba Entregas do admin manda um móvel só (`movel`); a tela Entregas manda a lista (`moveis`).
    corpo.moveis ?? (corpo.movel == null ? undefined : [Number(corpo.movel)])));

  rota('POST', '/api/pedidos/:id/comprovantes', CAIXA, ({ usuario, params, corpo }) => {
    const p = vendas.exigirPedido(params.id);
    const ext = EXTENSAO_IMAGEM[corpo.tipo];
    if (!corpo.buffer?.length || !ext) throw new ErroHttp(400, 'Envie uma foto (JPG, PNG ou WEBP).');
    const arquivo = `pedido-${p.id}-${Date.now()}${ext}`;
    fs.writeFileSync(path.join(pastaComprovantes, arquivo), corpo.buffer);
    return vendas.adicionarComprovante(usuario, p.id, arquivo);
  });
  rota('GET', '/api/comprovantes/:id', CAIXA, ({ params, res }) => {
    const c = db.prepare('SELECT arquivo FROM comprovantes WHERE id = ?').get(Number(params.id));
    if (!c) throw new ErroHttp(404, 'Comprovante não encontrado.');
    const tipo = Object.entries(EXTENSAO_IMAGEM).find(([, ext]) => c.arquivo.endsWith(ext))?.[0] ?? 'application/octet-stream';
    // Lê antes de mandar o cabeçalho: com o cabeçalho já enviado, um erro deixaria o navegador esperando para sempre.
    let foto;
    try {
      foto = fs.readFileSync(path.join(pastaComprovantes, path.basename(c.arquivo)));
    } catch {
      throw new ErroHttp(404, 'A foto desse comprovante não está mais na pasta de comprovantes.');
    }
    res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'private, max-age=86400' });
    res.end(foto);
    return SEM_RESPOSTA;
  });

  // Caixa chamando vendedor. `conectado`: o vendedor está com o sistema aberto na tela agora
  // (celular bloqueado ou navegador em segundo plano fecha a conexão; o aviso aparece quando ele abrir).
  rota('GET', '/api/vendedores', CAIXA, () => db.prepare(`SELECT id, nome FROM usuarios
      WHERE ativo = 1 AND papel = 'vendedor' ORDER BY nome`).all().map((v) => ({ ...v, conectado: estaConectado(v.id) })));
  rota('GET', '/api/chamados', TODOS, ({ usuario }) => chamados.listar(usuario)
    .map((c) => ({ ...c, conectado: estaConectado(c.vendedor_id) })));
  rota('POST', '/api/chamados', CAIXA, ({ usuario, corpo }) => {
    const c = chamados.chamar(usuario, corpo);
    return { ...c, conectado: estaConectado(c.vendedor_id) };
  });
  rota('POST', '/api/chamados/:id/responder', TODOS, ({ usuario, params }) => chamados.responder(usuario, params.id));
  rota('POST', '/api/chamados/:id/cancelar', CAIXA, ({ usuario, params }) => chamados.cancelar(usuario, params.id));

  // Sangria: dinheiro que sai da gaveta durante o dia
  rota('GET', '/api/sangrias', CAIXA, ({ query }) => sangrias.listar({ dia: query.dia }));
  rota('POST', '/api/sangrias', CAIXA, ({ usuario, corpo }) => sangrias.criar(usuario, corpo));
  rota('POST', '/api/sangrias/:id/cancelar', ADMIN, ({ usuario, params }) => sangrias.cancelar(usuario, params.id));
  rota('GET', '/api/sangrias/:id', CAIXA, ({ params }) => sangrias.exigir(params.id));
  rota('POST', '/api/sangrias/:id/imprimir', CAIXA, async ({ params }) => {
    const config = configCupom();
    if (!config.impressora_cupom) throw new ErroHttp(400, 'Nenhuma impressora de cupom configurada. Veja em Configurações.');
    await cupom.imprimir(config.impressora_cupom, cupom.montarSangria(sangrias.exigir(params.id), config));
  });

  // Carradas: o que saiu no caminhão, com qual entregador, e a conferência na volta
  rota('GET', '/api/carradas', ADMIN, () => carradas.listar());
  rota('POST', '/api/carradas', ADMIN, ({ usuario, corpo }) => carradas.criar(usuario, corpo));
  rota('GET', '/api/carradas/:id', ADMIN, ({ params }) => carradas.comPedidos(params.id));
  rota('PUT', '/api/carradas/:id', ADMIN, ({ usuario, params, corpo }) => carradas.alterar(usuario, params.id, corpo));
  rota('POST', '/api/carradas/:id/chegada', ADMIN, ({ usuario, params, corpo }) => carradas.chegada(usuario, params.id, corpo));
  rota('POST', '/api/carradas/:id/desfazer', ADMIN, ({ usuario, params }) => carradas.desfazer(usuario, params.id));
  // Folha A4 (romaneio, ficha, etiquetas, relatório): a tela manda a página pronta e a central imprime.
  rota('POST', '/api/imprimir-folha', CAIXA, async ({ corpo }) => {
    const { impressora_folha: impressora } = lerConfig(db);
    if (!impressora) throw new ErroHttp(400, 'Nenhuma impressora de folha A4 configurada. Veja em Configurações.');
    if (!corpo.html) throw new ErroHttp(400, 'A folha chegou vazia.');
    await imprimirFolha(impressora, corpo.html, corpo.titulo);
  });

  // Relatórios
  rota('GET', '/api/relatorios/resumo', CAIXA, ({ query }) => {
    vendas.expirarVencidos();
    return { ...relatorios.resumo(db, { dia: query.dia }), movimentos: relatorios.movimentosGaveta(db, { dia: query.dia }) };
  });
  rota('GET', '/api/relatorios/romaneio', ADMIN, ({ query }) => relatorios.romaneio(db, vendas, { pendentes: query.pendentes !== '0' }));
  rota('GET', '/api/relatorios/final', ADMIN, () => {
    vendas.expirarVencidos();
    return relatorios.relatorioFinal(db, vendas);
  });
  rota('GET', '/api/relatorios/vendas.csv', ADMIN, ({ res }) => {
    const nome = `vendas-bazar-${new Date().toISOString().slice(0, 10)}.csv`;
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${nome}"` });
    res.end(relatorios.vendasCsv(db));
    return SEM_RESPOSTA;
  });

  // Administração: móveis e etiquetas
  rota('POST', '/api/admin/etiquetas', ADMIN, ({ corpo }) => catalogo.gerarEtiquetas(corpo.quantidade));
  rota('POST', '/api/admin/moveis/lote', ADMIN, ({ corpo }) => catalogo.cadastrarLote(corpo));
  rota('PUT', '/api/admin/moveis/:codigo', ADMIN, ({ params, corpo }) => catalogo.atualizarMovel(params.codigo, corpo));

  // Administração: conferência do galpão pelo celular
  rota('POST', '/api/admin/conferencia/moveis/:codigo', ADMIN, ({ params }) => catalogo.conferir(params.codigo));
  rota('DELETE', '/api/admin/conferencia/moveis/:codigo', ADMIN, ({ params }) => catalogo.desconferir(params.codigo));
  rota('POST', '/api/admin/conferencia/moveis/:codigo/nao-achado', ADMIN, ({ params }) => catalogo.marcarNaoAchado(params.codigo));
  rota('POST', '/api/admin/conferencia/terminar', ADMIN, () => catalogo.terminarConferencia());
  rota('POST', '/api/admin/conferencia/recomecar', ADMIN, () => catalogo.recomecarConferencia());

  // Administração: cadastros
  rota('POST', '/api/admin/tipos', ADMIN, ({ corpo }) => catalogo.criarTipo(corpo.nome));
  rota('PUT', '/api/admin/tipos/:id', ADMIN, ({ params, corpo }) => catalogo.renomearTipo(params.id, corpo.nome));
  rota('DELETE', '/api/admin/tipos/:id', ADMIN, ({ params }) => catalogo.excluirTipo(params.id));
  rota('POST', '/api/admin/cidades', ADMIN, ({ corpo }) => catalogo.criarCidade(corpo.nome));
  rota('PUT', '/api/admin/cidades/:id', ADMIN, ({ params, corpo }) => catalogo.renomearCidade(params.id, corpo.nome));
  rota('DELETE', '/api/admin/cidades/:id', ADMIN, ({ params }) => catalogo.excluirCidade(params.id));
  rota('GET', '/api/admin/usuarios', ADMIN, () => catalogo.listarUsuarios());
  rota('POST', '/api/admin/usuarios', ADMIN, ({ corpo }) => catalogo.criarUsuario(corpo));
  rota('PUT', '/api/admin/usuarios/:id', ADMIN, ({ params, corpo }) => catalogo.atualizarUsuario(params.id, corpo));
  rota('GET', '/api/admin/config', ADMIN, () => lerConfig(db));
  rota('PUT', '/api/admin/config', ADMIN, ({ corpo }) => catalogo.salvarConfig(corpo));
  rota('POST', '/api/admin/impressora/teste', ADMIN, async ({ corpo }) => {
    const config = configCupom();
    const impressora = String(corpo.impressora ?? '').trim() || config.impressora_cupom;
    if (!impressora) throw new ErroHttp(400, 'Informe o nome da impressora de cupom.');
    await cupom.imprimir(impressora, cupom.montarTeste(config));
  });

  rota('GET', '/api/admin/impressoras', ADMIN, () => listarImpressoras());

  // Só existe na central de treino: volta tudo ao cenário de exemplo (desloga todo mundo).
  rota('POST', '/api/admin/treinamento/recomecar', ADMIN, () => {
    if (!treinamento) throw new ErroHttp(403, 'Isso só existe na central de treinamento.');
    recomecarTreinamento(db, vendas, pastaDados);
    aoMudar();
  });

  // Administração: backup e acesso
  rota('GET', '/api/admin/backup', ADMIN, () => backup.ultimo());
  rota('POST', '/api/admin/backup', ADMIN, () => {
    mudouDesdeBackup = false;
    return backup.fazer();
  });
  rota('POST', '/api/admin/clone', ADMIN, async ({ corpo, res }) => {
    if (treinamento) throw new ErroHttp(403, 'A central de treinamento não pode ser levada para outro computador.');
    const copia = await clone.fazer({ pasta: corpo.pasta, desligar: Boolean(corpo.desligar) });
    // Espera a resposta chegar na tela de quem pediu (ou a conexão dele cair).
    if (copia.desligada) {
      if (res.destroyed) aoMudarDeComputador();
      else res.on('close', aoMudarDeComputador);
    }
    return copia;
  });
  rota('GET', '/api/admin/acesso', ADMIN, async () => {
    const c = lerConfig(db);
    const porta = servidor.address()?.port;
    const enderecos = await Promise.all(enderecosLocais(porta).map(async (url) => ({
      url,
      qr: await QRCode.toString(url, { type: 'svg', margin: 1 }),
    })));
    const wifi = c.wifi_nome
      ? { nome: c.wifi_nome, senha: c.wifi_senha, qr: await QRCode.toString(textoWifi(c.wifi_nome, c.wifi_senha), { type: 'svg', margin: 1 }) }
      : null;
    return { nome_evento: c.nome_evento, enderecos, wifi };
  });

  // ---- Infraestrutura HTTP ----
  function lerCookies(req) {
    return Object.fromEntries((req.headers.cookie ?? '').split(';').map((p) => p.trim().split('=')).filter(([k]) => k));
  }

  function usuarioDaSessao(req) {
    const token = lerCookies(req)[COOKIE];
    if (!token) return null;
    return db.prepare(`SELECT u.id, u.nome, u.papel FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
                       WHERE s.token = ? AND u.ativo = 1 AND s.criado_em > ?`).get(token, Date.now() - DURACAO_SESSAO_MS) ?? null;
  }

  function lerCorpo(req) {
    return new Promise((resolve, reject) => {
      const partes = [];
      let tamanho = 0;
      let grandeDemais = false;
      req.on('data', (parte) => {
        if (grandeDemais) return;
        tamanho += parte.length;
        if (tamanho > LIMITE_CORPO) {
          // Continua recebendo (e descartando) para o celular conseguir ler a resposta 413;
          // derrubar a conexão aparecia para ele como "Sem conexão com a central".
          grandeDemais = true;
          partes.length = 0;
          reject(new ErroHttp(413, 'Arquivo grande demais.'));
          return;
        }
        partes.push(parte);
      });
      req.on('end', () => {
        if (grandeDemais) return;
        const buffer = Buffer.concat(partes);
        const tipo = (req.headers['content-type'] ?? '').split(';')[0].trim();
        if (tipo === 'application/json') {
          try {
            const dados = buffer.length ? JSON.parse(buffer.toString('utf8')) : {};
            // As rotas leem corpo.x direto: null, número ou lista viram objeto vazio.
            resolve(dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {});
          } catch {
            reject(new ErroHttp(400, 'JSON inválido.'));
          }
        } else if (tipo.startsWith('image/')) {
          resolve({ buffer, tipo });
        } else {
          resolve({});
        }
      });
      req.on('error', reject);
    });
  }

  function enviarJson(res, status, dados) {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(dados));
  }

  function servirEstatico(caminho, res) {
    if (caminho === '/') caminho = '/index.html';
    let decodificado;
    try {
      decodificado = decodeURIComponent(caminho);
    } catch {
      throw new ErroHttp(400, 'Endereço inválido.');
    }
    const arquivo = path.normalize(path.join(pastaPublica, decodificado));
    if (!arquivo.startsWith(pastaPublica + path.sep) || arquivo.includes('\0')) throw new ErroHttp(404, 'Não encontrado.');
    fs.readFile(arquivo, (erro, dados) => {
      if (erro) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Página não encontrada.');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(arquivo)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(dados);
    });
  }

  async function tratar(req, res) {
    try {
      const url = new URL(req.url, 'http://bazar.local');
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new ErroHttp(405, 'Método não permitido.');
        return servirEstatico(url.pathname, res);
      }
      const r = rotas.find((x) => x.metodo === req.method && x.re.test(url.pathname));
      if (!r) throw new ErroHttp(404, 'Rota não encontrada.');
      let usuario = null;
      if (r.papeis) {
        usuario = usuarioDaSessao(req);
        if (!usuario) throw new ErroHttp(401, 'Faça login novamente.');
        if (!r.papeis.includes(usuario.papel)) throw new ErroHttp(403, 'Você não tem permissão para isso.');
      }
      const corpo = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await lerCorpo(req) : {};
      // Os dados já foram para o outro computador: uma venda aceita aqui agora se perderia.
      if (clone.mudou() && req.method !== 'GET') throw new ErroHttp(503, 'A central mudou para outro computador.');
      const resultado = await r.fn({
        req, res, usuario, corpo,
        params: url.pathname.match(r.re).groups ?? {},
        query: Object.fromEntries(url.searchParams),
      });
      if (resultado === SEM_RESPOSTA) return;
      enviarJson(res, 200, resultado === undefined ? { ok: true } : resultado);
    } catch (e) {
      // O celular perdeu o Wi-Fi no meio do envio (ex.: foto do Pix): não há a quem responder,
      // e o erro técnico na janela preta só assustava quem estivesse olhando.
      if (e?.code === 'ECONNRESET') return;
      const erro = e instanceof ErroHttp ? e : traduzirErroBanco(e);
      if (erro) return enviarJson(res, erro.status, { erro: erro.message });
      console.error(e);
      enviarJson(res, 500, { erro: `Erro interno: ${e.message}` });
    }
  }

  const servidor = http.createServer((req, res) => {
    // Última proteção: um erro dentro do próprio tratamento de erro não pode derrubar a central.
    tratar(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  // ---- Rotinas periódicas ----
  // Um erro dentro de um setInterval derruba o processo inteiro; aqui ele só é registrado
  // e a rotina tenta de novo na próxima volta.
  function semCair(nome, fn) {
    return () => {
      try {
        fn();
      } catch (e) {
        console.error(`[${nome}] falhou: ${e.message}`);
      }
    };
  }
  const intervalos = [];
  let ultimoErroBackup = '';
  function fazerBackupSeMudou() {
    if (!mudouDesdeBackup) return;
    mudouDesdeBackup = false;
    let erro;
    try {
      erro = backup.fazer().erro_extra ?? '';
    } catch (e) {
      erro = `falhou: ${e.message}`;
    }
    // Pendrive fora fica falhando a cada 3 min: avisa só quando o problema muda.
    // (O painel do admin mostra o erro do último backup.)
    if (erro && erro !== ultimoErroBackup) console.warn(`[backup] ${erro}`);
    ultimoErroBackup = erro;
  }
  if (timers) {
    intervalos.push(setInterval(semCair('reservas', () => vendas.expirarVencidos()), 15_000));
    intervalos.push(setInterval(semCair('avisos', () => avisarTodos(': ping\n\n')), 20_000));
    intervalos.push(setInterval(semCair('backup', fazerBackupSeMudou), 3 * 60_000));
  }

  async function fechar({ comBackup = false } = {}) {
    intervalos.forEach(clearInterval);
    clearTimeout(avisoPendente);
    if (comBackup) {
      mudouDesdeBackup = true;
      fazerBackupSeMudou();
    }
    for (const res of ouvintes.keys()) res.end();
    servidor.closeAllConnections?.();
    await new Promise((resolve) => servidor.close(() => resolve()));
    db.close();
  }

  return { servidor, db, vendas, catalogo, backup, fechar };
}
