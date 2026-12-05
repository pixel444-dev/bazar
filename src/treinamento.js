// Ambiente de treinamento: uma central separada (outra pasta e outra porta) com equipe, clientes
// e estoque de mentira, para a equipe praticar à vontade sem tocar no banco do dia do bazar.
import fs from 'node:fs';
import path from 'node:path';
import { transacao, popular } from './db.js';
import { hashPin } from './seguranca.js';

export const PORTA_TREINAMENTO = 3100;
export const NOME_EVENTO_TREINO = 'TREINAMENTO · Bazar de Móveis';
export const IMPRESSORA_TREINO = 'MTP-II';

// PINs fáceis de lembrar: todo mundo pode entrar com qualquer nome durante o treino.
export const EQUIPE_TREINO = [
  { nome: 'Ana', papel: 'vendedor', pin: '1111' },
  { nome: 'Bruno', papel: 'vendedor', pin: '1111' },
  { nome: 'Carla', papel: 'vendedor', pin: '1111' },
  { nome: 'Diego', papel: 'vendedor', pin: '1111' },
  { nome: 'Elisa', papel: 'vendedor', pin: '1111' },
  { nome: 'Caixa 1', papel: 'caixa', pin: '2222' },
  { nome: 'Caixa 2', papel: 'caixa', pin: '2222' },
];

const CIDADES = ['Vila Esperança', 'Santa Clara do Sul', 'Monte Verde', 'Lagoa Bonita'];

// [tipo, quantidade, preço mínimo e máximo em reais, descrições possíveis]
const ESTOQUE = [
  ['Sofá', 10, 250, 900, ['3 lugares cinza', '2 lugares bege', 'retrátil marrom', 'de canto azul', 'couro preto']],
  ['Cama', 8, 150, 450, ['casal madeira', 'solteiro branca', 'casal com cabeceira', 'solteiro tubular']],
  ['Cama box', 6, 300, 800, ['casal', 'queen', 'solteiro', 'casal com baú']],
  ['Colchão', 8, 120, 500, ['casal D33', 'solteiro D28', 'queen molas', 'casal espuma']],
  ['Guarda-roupa', 9, 200, 750, ['6 portas branco', '3 portas mogno', 'casal com espelho', 'solteiro 2 portas']],
  ['Mesa de jantar', 7, 180, 650, ['4 cadeiras', '6 lugares vidro', 'redonda madeira', 'retangular branca']],
  ['Cadeira', 12, 25, 90, ['madeira', 'estofada bege', 'plástico branca', 'ferro preta']],
  ['Rack', 7, 90, 350, ['com painel', 'branco 1,8 m', 'freijó', 'baixo preto']],
  ['Estante', 5, 100, 300, ['5 prateleiras', 'livreiro', 'de ferro']],
  ['Cômoda', 6, 120, 380, ['4 gavetas branca', '5 gavetas tabaco', 'infantil']],
  ['Criado-mudo', 8, 40, 140, ['branco', 'madeira escura', 'com gaveta', 'par']],
  ['Escrivaninha', 5, 90, 280, ['com gavetas', 'em L', 'pequena branca']],
  ['Armário de cozinha', 6, 150, 600, ['aéreo 3 portas', 'completo', 'balcão de pia', 'paneleiro']],
  ['Poltrona', 5, 120, 420, ['amamentação', 'reclinável', 'decorativa floral']],
  ['Mesa de centro', 5, 60, 220, ['vidro', 'madeira', 'redonda']],
  ['Beliche', 3, 280, 520, ['madeira', 'branca com gaveta']],
  ['Berço', 3, 150, 400, ['branco', 'americano', 'com colchão']],
  ['Sapateira', 4, 50, 160, ['18 pares', 'porta espelhada']],
  ['Espelho', 3, 40, 180, ['de chão', 'redondo', 'com moldura']],
];
const SEM_CADASTRO = 20; // etiquetas coladas mas sem tipo e preço, para treinar o cadastro rápido

const NOMES = ['Maria', 'José', 'Ana Paula', 'João', 'Francisca', 'Antônio', 'Luciana', 'Carlos', 'Patrícia',
  'Paulo', 'Juliana', 'Pedro', 'Fernanda', 'Lucas', 'Aline', 'Marcos', 'Sandra', 'Rafael', 'Tatiane', 'Rodrigo'];
const SOBRENOMES = ['da Silva', 'dos Santos', 'Oliveira', 'Souza', 'Pereira', 'Lima', 'Ferreira', 'Costa',
  'Rodrigues', 'Almeida', 'Nascimento', 'Carvalho', 'Gomes', 'Ribeiro', 'Martins'];
const RUAS = ['Rua das Flores', 'Rua do Sol', 'Avenida Brasil', 'Rua da Paz', 'Rua das Palmeiras', 'Rua Sete',
  'Travessa da Alegria', 'Rua do Campo', 'Avenida Central', 'Rua das Acácias'];
const BAIRROS = ['Centro', 'Jardim Primavera', 'Vila Nova', 'São José', 'Boa Vista', 'Parque das Árvores'];

// Gerador fixo: todo "Recomeçar treinamento" monta exatamente o mesmo cenário.
function sorteador(semente) {
  let s = semente >>> 0;
  const aleatorio = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const entre = (min, max) => min + Math.floor(aleatorio() * (max - min + 1));
  const um = (lista) => lista[Math.floor(aleatorio() * lista.length)];
  const embaralhar = (lista) => {
    for (let i = lista.length - 1; i > 0; i--) {
      const j = Math.floor(aleatorio() * (i + 1));
      [lista[i], lista[j]] = [lista[j], lista[i]];
    }
    return lista;
  };
  return { aleatorio, entre, um, embaralhar };
}

// Vendas de exemplo: [vendedor, quantos móveis, como pagou]. 'aguardando' fica na fila do caixa;
// 'expirado' é para treinar o "Reativar"; 'cancelado' aparece na lista de cancelados.
const VENDAS = [
  ['Ana', 2, [['pix']]],
  ['Bruno', 1, [['dinheiro', 'troco']]],
  ['Carla', 3, [['cartao']]],
  ['Ana', 1, [['entrega']]],
  ['Diego', 2, [['pix', 0.5], ['entrega']]],
  ['Elisa', 1, [['dinheiro']]],
  ['Bruno', 2, [['cartao', 0.6], ['dinheiro', 'troco']]],
  ['Carla', 1, [['depois']]],
  ['Ana', 3, [['cartao']]],
  ['Diego', 1, [['dinheiro', 'troco']]],
  ['Elisa', 2, [['pix', 0.3], ['depois']]],
  ['Bruno', 1, [['entrega']]],
  ['Carla', 2, 'aguardando'],
  ['Elisa', 1, 'aguardando'],
  ['Diego', 2, 'aguardando'],
  ['Ana', 1, 'expirado'],
  ['Bruno', 1, 'cancelado'],
];

function montarPagamentos(formas, total, s) {
  const pagamentos = [];
  let restante = total;
  let troco = 0;
  formas.forEach(([forma, extra], i) => {
    const ultimo = i === formas.length - 1;
    // Parte do total arredondada para reais inteiros, o resto vai na última forma.
    const valor = ultimo ? restante : Math.round((total * extra) / 100) * 100;
    restante -= valor;
    pagamentos.push({ forma, valor_centavos: valor });
    if (extra === 'troco') {
      const entregue = Math.ceil(valor / 5000) * 5000 + (s.aleatorio() < 0.5 ? 5000 : 0);
      troco = entregue - valor;
    }
  });
  return { pagamentos, troco_centavos: troco };
}

export function popularTreinamento(db, vendas) {
  const s = sorteador(20261130);
  const agora = Date.now();

  transacao(db, () => {
    const config = db.prepare('UPDATE config SET valor = ? WHERE chave = ?');
    config.run(NOME_EVENTO_TREINO, 'nome_evento');
    config.run('(11) 9 0000-0000', 'telefone_loja');
    // O treino imprime na mesma térmica da central (o cupom sai marcado "TREINO - SEM VALOR"),
    // porque o PC do caixa não tem impressora própria.
    config.run(IMPRESSORA_TREINO, 'impressora_cupom');
    config.run('', 'backup_pasta');

    const usuario = db.prepare('INSERT INTO usuarios (nome, pin, papel) VALUES (?, ?, ?)');
    for (const u of EQUIPE_TREINO) usuario.run(u.nome, hashPin(u.pin), u.papel);

    const cidade = db.prepare('INSERT OR IGNORE INTO cidades (nome) VALUES (?)');
    for (const nome of CIDADES) cidade.run(nome);

    const tipoId = (nome) => {
      db.prepare('INSERT OR IGNORE INTO tipos (nome) VALUES (?)').run(nome);
      return db.prepare('SELECT id FROM tipos WHERE nome = ?').get(nome).id;
    };
    const lista = [];
    for (const [tipo, qtd, min, max, descricoes] of ESTOQUE) {
      const id = tipoId(tipo);
      for (let i = 0; i < qtd; i++) lista.push([id, s.um(descricoes), s.entre(min / 10, max / 10) * 1000]);
    }
    // Embaralha para os números das etiquetas não ficarem agrupados por tipo, como no galpão.
    s.embaralhar(lista);
    const movel = db.prepare(`INSERT INTO moveis (codigo, tipo_id, descricao, preco_centavos, status, atualizado_em)
                              VALUES (?, ?, ?, ?, ?, ?)`);
    lista.forEach(([id, descricao, preco], i) => movel.run(i + 1, id, descricao, preco, 'disponivel', agora));
    for (let n = 1; n <= SEM_CADASTRO; n++) movel.run(lista.length + n, null, '', null, 'sem_cadastro', agora);
  });

  // As vendas de exemplo passam pelo mesmo caminho das vendas de verdade.
  const pessoa = (nome) => db.prepare('SELECT id, papel FROM usuarios WHERE nome = ?').get(nome);
  const caixas = [pessoa('Caixa 1'), pessoa('Caixa 2')];
  const admin = db.prepare("SELECT id, papel FROM usuarios WHERE papel = 'admin' LIMIT 1").get();
  const cidades = db.prepare('SELECT id FROM cidades').all().map((c) => c.id);
  const livres = db.prepare("SELECT codigo FROM moveis WHERE status = 'disponivel' ORDER BY codigo").all().map((m) => m.codigo);
  const sorteados = s.embaralhar(livres);
  let telefone = 1;
  const pagos = [];

  VENDAS.forEach(([nome, qtd, como], n) => {
    const vendedor = pessoa(nome);
    for (let i = 0; i < qtd; i++) vendas.reservar(vendedor, sorteados.pop());
    const p = vendas.finalizar(vendedor, {
      cliente_nome: `${s.um(NOMES)} ${s.um(SOBRENOMES)}`,
      telefone: `119${String(telefone++).padStart(8, '0')}`,
      cidade_id: s.um(cidades),
      bairro: s.um(BAIRROS),
      rua: s.um(RUAS),
      numero: String(s.entre(10, 1500)),
      complemento: s.aleatorio() < 0.25 ? `casa ${s.entre(1, 4)}` : '',
      observacao: s.aleatorio() < 0.2 ? 'Ligar antes de entregar' : '',
    });
    if (como === 'aguardando') return;
    if (como === 'expirado') {
      db.prepare('UPDATE pedidos SET expira_em = ? WHERE id = ?').run(Date.now() - 1, p.id);
      vendas.expirarVencidos();
      return;
    }
    if (como === 'cancelado') {
      vendas.cancelar(vendedor, p.id);
      return;
    }
    vendas.pagar(caixas[n % 2], p.id, montarPagamentos(como, p.total_centavos, s));
    pagos.push(p.id);
  });

  // Algumas já entregues, para o romaneio e a aba Entregas terem dos dois tipos.
  for (const id of pagos.slice(0, 3)) vendas.marcarEntrega(admin, id, true);

  // Os pedidos na fila do caixa ficam esperando o dia todo, em vez de expirar em 20 minutos
  // e sumir antes de alguém treinar com eles.
  db.prepare("UPDATE pedidos SET expira_em = ? WHERE status = 'aguardando'").run(Date.now() + 12 * 3600_000);
}

// Apaga tudo do banco de treino e monta o cenário de exemplo de novo.
export function recomecarTreinamento(db, vendas, pastaDados) {
  transacao(db, () => {
    db.exec(`DELETE FROM historico; DELETE FROM carrada_itens; DELETE FROM carradas; DELETE FROM sangrias; DELETE FROM comprovantes; DELETE FROM pagamentos; DELETE FROM itens;
             DELETE FROM moveis; DELETE FROM sessoes; DELETE FROM pedidos; DELETE FROM usuarios;
             DELETE FROM cidades; DELETE FROM tipos; DELETE FROM config;`);
    db.exec('PRAGMA user_version = 0');
    popular(db);
  });
  const fotos = path.join(pastaDados, 'comprovantes');
  for (const arquivo of fs.existsSync(fotos) ? fs.readdirSync(fotos) : []) {
    fs.rmSync(path.join(fotos, arquivo), { force: true });
  }
  popularTreinamento(db, vendas);
}

export const precisaPopular = (db) => !db.prepare('SELECT 1 FROM moveis LIMIT 1').get();
