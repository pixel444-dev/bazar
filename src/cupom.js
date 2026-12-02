// Cupom do cliente na térmica de 58 mm (ex.: MTP-II, bobina 57x40), em comandos ESC/POS.
// A central manda os bytes direto para a impressora do Windows, sem janela de impressão.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroHttp, codigoFmt, reais } from './util.js';

export const COLUNAS = 32; // fonte normal numa térmica de 58 mm (48 mm úteis, 384 pontos)

const ESC = 0x1b;
const GS = 0x1d;
const FS = 0x1c;
// Reinicia e sai do modo chinês (nele, letras acentuadas viram ideogramas e comem a letra seguinte).
const INICIO = [ESC, 0x40, FS, 0x2e];
const ESQUERDA = [ESC, 0x61, 0];
const CENTRO = [ESC, 0x61, 1];
const NEGRITO = [ESC, 0x45, 1];
const SEM_NEGRITO = [ESC, 0x45, 0];
const ALTO = [GS, 0x21, 0x01];
// Letra com o dobro da largura e da altura: 16 colunas por linha.
const GRANDE = [GS, 0x21, 0x11];
const NORMAL = [GS, 0x21, 0x00];
// Para gastar menos papel: linhas mais juntas (26 pontos; a letra tem 24, o padrão é ~32).
const LINHAS_JUNTAS = [ESC, 0x33, 26];
// Volta ao espaçamento padrão e avança o papel o mesmo tanto de sempre para a última linha passar
// da serrilha (e corta, se tiver guilhotina). Menos que isso, o fim do cupom fica preso na impressora.
const FIM = [ESC, 0x32, ESC, 0x64, 4, GS, 0x56, 0x42, 0];
const ROTULO_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', entrega: 'Na entrega', depois: 'Pagar depois' };

// Só letras sem acento (ASCII). A MTP-II não tem todos os acentos: no teste de 30/11/2026 o "ó"
// de "Móveis" sumiu junto com as letras seguintes. Sem acento sai legível sempre; aspas curvas e
// travessões viram os simples, e o que não tiver equivalente vira "?".
export function paraImpressora(t) {
  return String(t ?? '')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00ba\u00b0]/g, 'o')
    .replace(/\u00aa/g, 'a')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\n\x20-\x7e]/gu, '?');
}

// Quebra o texto em linhas de até `largura`, sem cortar palavras que cabem numa linha.
export function quebrar(t, largura = COLUNAS) {
  const linhas = [];
  let atual = '';
  for (let palavra of paraImpressora(t).split(/\s+/).filter(Boolean)) {
    while (palavra.length > largura) {
      if (atual) { linhas.push(atual); atual = ''; }
      linhas.push(palavra.slice(0, largura));
      palavra = palavra.slice(largura);
    }
    if (!atual) atual = palavra;
    else if (atual.length + 1 + palavra.length <= largura) atual += ' ' + palavra;
    else { linhas.push(atual); atual = palavra; }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

// Texto à esquerda e valor à direita na mesma linha; se não couber, o texto quebra e o valor
// fica na última linha.
export function linhaValor(esq, dir, largura = COLUNAS) {
  const d = paraImpressora(dir);
  const linhas = quebrar(esq, largura);
  if (!linhas.length) linhas.push('');
  const ultima = linhas.at(-1);
  if (ultima.length + 1 + d.length <= largura) linhas[linhas.length - 1] = ultima.padEnd(largura - d.length) + d;
  else linhas.push(d.padStart(largura));
  return linhas;
}

function telefone(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

const dataHora = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '');

class Cupom {
  partes = [];
  bytes(...b) { this.partes.push(Buffer.from(b.flat())); return this; }
  texto(t) { this.partes.push(Buffer.from(paraImpressora(t), 'ascii')); return this; }
  linhas(ls) { for (const l of ls) this.texto(l + '\n'); return this; }
  paragrafo(t, largura = COLUNAS) { return this.linhas(quebrar(t, largura)); }
  tracejado() { return this.texto('-'.repeat(COLUNAS) + '\n'); }
  buffer() { return Buffer.concat(this.partes); }
}

// Feito para gastar pouco papel: letra normal (destaques só em negrito), linhas juntas, dois
// tracejados e cada informação numa linha só sempre que couber. A exceção é o número do pedido,
// em letra grande, porque é por ele que a equipe acha a venda na hora da entrega.
export function montarCupom(p, config = {}) {
  const c = new Cupom().bytes(INICIO, LINHAS_JUNTAS, CENTRO, NEGRITO);
  c.paragrafo(config.nome_evento || 'Bazar');
  if (config.treinamento) c.texto('*** TREINO - SEM VALOR ***\n');
  c.bytes(GRANDE).paragrafo(`Pedido #${p.id}`, COLUNAS / 2).bytes(NORMAL);
  if (p.status !== 'pago') c.texto('NÃO PAGO\n');
  c.bytes(SEM_NEGRITO).paragrafo(dataHora(p.pago_em ?? p.finalizado_em));
  c.bytes(ESQUERDA).tracejado();

  for (const i of p.itens) {
    c.linhas(linhaValor(`${codigoFmt(i.codigo)} ${i.tipo_nome}${i.descricao ? ` ${i.descricao}` : ''}`, reais(i.preco_centavos)));
  }
  // Com uma forma só, ela vai na linha do total; o que fica para a entrega ou para depois tem linha própria em destaque.
  const pagos = p.pagamentos.filter((x) => x.forma !== 'entrega' && x.forma !== 'depois');
  const somaForma = (forma) => p.pagamentos.filter((x) => x.forma === forma).reduce((s, x) => s + x.valor_centavos, 0);
  const naEntrega = somaForma('entrega');
  const depois = somaForma('depois');
  const formaUnica = p.pagamentos.length === 1 ? ` (${ROTULO_FORMA[p.pagamentos[0].forma] ?? p.pagamentos[0].forma})` : '';
  c.bytes(NEGRITO).linhas(linhaValor(`TOTAL${formaUnica}`, reais(p.total_centavos))).bytes(SEM_NEGRITO);
  if (!formaUnica) for (const x of pagos) c.linhas(linhaValor(ROTULO_FORMA[x.forma] ?? x.forma, reais(x.valor_centavos)));
  if (p.troco_centavos) {
    const dinheiro = pagos.filter((x) => x.forma === 'dinheiro').reduce((s, x) => s + x.valor_centavos, 0);
    c.linhas(linhaValor(`Troco (de ${reais(dinheiro + p.troco_centavos)})`, reais(p.troco_centavos)));
  }
  if (naEntrega) c.bytes(NEGRITO).linhas(linhaValor('PAGAR AO ENTREGADOR', reais(naEntrega))).bytes(SEM_NEGRITO);
  if (depois) {
    c.bytes(NEGRITO).linhas(linhaValor('FALTA PAGAR', reais(depois))).bytes(SEM_NEGRITO);
    c.paragrafo('Movel separado no seu nome. Falta pagar no caixa do bazar.');
  }

  c.tracejado();
  c.paragrafo(p.cliente_nome);
  c.paragrafo(telefone(p.telefone));
  c.paragrafo(`${p.rua}, ${p.numero}${p.complemento ? ` - ${p.complemento}` : ''}, ${p.bairro} - ${p.cidade_nome}`);
  c.paragrafo(`Vend.: ${p.vendedor_nome}${p.caixa_nome ? ` - Caixa: ${p.caixa_nome}` : ''}`);
  c.paragrafo('Ligamos para combinar a entrega.');
  if (config.telefone_loja) c.bytes(NEGRITO).paragrafo(`Dúvidas: ${config.telefone_loja}`).bytes(SEM_NEGRITO);
  return c.bytes(FIM).buffer();
}

// Comprovante de sangria: vai junto com o dinheiro retirado, assinado por quem entregou e por quem recebeu.
export function montarSangria(s, config = {}) {
  const c = new Cupom().bytes(INICIO, LINHAS_JUNTAS, CENTRO, NEGRITO);
  c.paragrafo(config.nome_evento || 'Bazar');
  if (config.treinamento) c.texto('*** TREINO - SEM VALOR ***\n');
  c.bytes(GRANDE).paragrafo('SANGRIA', COLUNAS / 2).bytes(NORMAL);
  if (s.cancelada_em) c.texto('*** CANCELADA ***\n');
  c.bytes(SEM_NEGRITO).paragrafo(`No ${s.id} - ${dataHora(s.criado_em)}`);
  c.bytes(ESQUERDA).tracejado();
  c.linhas(linhaValor('Caixa', s.caixa_nome));
  c.bytes(NEGRITO).linhas(linhaValor('VALOR RETIRADO', reais(s.valor_centavos))).bytes(SEM_NEGRITO);
  if (s.observacao) c.paragrafo(`Obs.: ${s.observacao}`);
  c.paragrafo(`Feita por: ${s.feita_por_nome}`);
  c.tracejado();
  // Espaço para assinar à mão acima de cada linha.
  c.bytes(ESC, 0x32).texto('\n\n\n').texto('_'.repeat(COLUNAS) + '\n').bytes(CENTRO).paragrafo(`Caixa (${s.caixa_nome})`);
  c.bytes(ESQUERDA).texto('\n\n\n').texto('_'.repeat(COLUNAS) + '\n').bytes(CENTRO).texto('Recebido por\n');
  return c.bytes(FIM).buffer();
}

export function montarTeste(config = {}) {
  const c = new Cupom().bytes(INICIO, CENTRO, NEGRITO, ALTO);
  c.paragrafo(config.nome_evento || 'Bazar').bytes(NORMAL, SEM_NEGRITO);
  if (config.treinamento) c.texto('*** TREINO - SEM VALOR ***\n');
  c.texto('Teste da impressora de cupom\n').texto(`${dataHora(Date.now())}\n`).bytes(ESQUERDA).tracejado();
  c.texto('12345678901234567890123456789012\n');
  c.linhas(linhaValor('Os números acima devem caber numa linha só', reais(12345)));
  c.tracejado().bytes(CENTRO).texto('Impressora pronta!\n');
  return c.bytes(FIM).buffer();
}

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'imprimir-raw.ps1');

// Um cupom de cada vez: dois caixas confirmando juntos não embaralham o papel.
let fila = Promise.resolve();

export function imprimir(impressora, dados) {
  if (process.platform !== 'win32') return Promise.reject(new ErroHttp(503, 'A impressão direta na térmica só funciona com a central no Windows.'));
  const vez = fila.then(() => enviar(impressora, dados));
  fila = vez.catch(() => {});
  return vez;
}

function enviar(impressora, dados) {
  const arquivo = path.join(os.tmpdir(), `bazar-cupom-${process.pid}-${Date.now()}.bin`);
  fs.writeFileSync(arquivo, dados);
  return new Promise((resolve, reject) => {
    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Impressora', impressora, '-Arquivo', arquivo],
      { windowsHide: true, timeout: 30_000 },
      (erro, _saida, stderr) => {
        fs.rm(arquivo, { force: true }, () => {});
        if (!erro) return resolve();
        const motivo = String(stderr).trim().split(/\r?\n/)[0]
          || (erro.killed ? 'A impressora demorou demais para responder.' : erro.message);
        reject(new ErroHttp(503, `O cupom não imprimiu: ${motivo}`));
      });
  });
}
