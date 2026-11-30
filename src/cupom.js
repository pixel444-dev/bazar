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
// Reinicia, sai do modo chinês e escolhe a tabela 16 (Windows-1252): na MTP-II é a que imprime
// os acentos certos (testado em 30/11/2026: PROMOÇÃO, ação, é, õ).
const INICIO = [ESC, 0x40, FS, 0x2e, ESC, 0x74, 16];
const ESQUERDA = [ESC, 0x61, 0];
const CENTRO = [ESC, 0x61, 1];
const NEGRITO = [ESC, 0x45, 1];
const SEM_NEGRITO = [ESC, 0x45, 0];
const DUPLO = [GS, 0x21, 0x11];
const ALTO = [GS, 0x21, 0x01];
const NORMAL = [GS, 0x21, 0x00];
const FIM = [ESC, 0x64, 4, GS, 0x56, 0x42, 0]; // avança o papel para destacar (e corta, se tiver guilhotina)
const ROTULO_FORMA = { dinheiro: 'Dinheiro', pix: 'Pix', cartao: 'Cartão', entrega: 'Pagamento na entrega' };

// Deixa só o que a tabela Windows-1252 da impressora tem (cada letra vira um byte, o mesmo do
// Latin-1): as letras acentuadas do português ficam; aspas curvas, emojis e afins viram o
// equivalente simples ou "?".
export function paraImpressora(t) {
  const fora = /[^\n\x20-\x7e\u00a1-\u00ff]/gu; // o que não existe na tabela da impressora
  return String(t ?? '')
    .normalize('NFC')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(fora, (ch) => ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(fora, '?'));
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

const dataHora = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

class Cupom {
  partes = [];
  bytes(...b) { this.partes.push(Buffer.from(b.flat())); return this; }
  texto(t) { this.partes.push(Buffer.from(paraImpressora(t), 'latin1')); return this; }
  linhas(ls) { for (const l of ls) this.texto(l + '\n'); return this; }
  paragrafo(t, largura = COLUNAS) { return this.linhas(quebrar(t, largura)); }
  tracejado() { return this.texto('-'.repeat(COLUNAS) + '\n'); }
  buffer() { return Buffer.concat(this.partes); }
}

export function montarCupom(p, config = {}) {
  const c = new Cupom().bytes(INICIO, CENTRO, NEGRITO, ALTO);
  c.paragrafo(config.nome_evento || 'Bazar').bytes(NORMAL, SEM_NEGRITO);
  c.texto('Comprovante de compra\n');
  c.bytes(DUPLO, NEGRITO).texto(`#${p.id}\n`).bytes(NORMAL, SEM_NEGRITO);
  c.texto(`${dataHora(p.pago_em ?? p.finalizado_em)}${p.status !== 'pago' ? ' - NÃO PAGO' : ''}\n`);
  c.bytes(ESQUERDA).tracejado();

  for (const i of p.itens) {
    c.linhas(linhaValor(`${codigoFmt(i.codigo)} ${i.tipo_nome}${i.descricao ? ` ${i.descricao}` : ''}`, reais(i.preco_centavos)));
  }
  c.tracejado();
  c.bytes(NEGRITO, ALTO).linhas(linhaValor('TOTAL', reais(p.total_centavos))).bytes(NORMAL, SEM_NEGRITO);
  for (const x of p.pagamentos) c.linhas(linhaValor(ROTULO_FORMA[x.forma] ?? x.forma, reais(x.valor_centavos)));
  if (p.troco_centavos) {
    const dinheiro = p.pagamentos.filter((x) => x.forma === 'dinheiro').reduce((s, x) => s + x.valor_centavos, 0);
    c.linhas(linhaValor('Recebido em dinheiro', reais(dinheiro + p.troco_centavos)));
    c.linhas(linhaValor('Troco', reais(p.troco_centavos)));
  }

  const naEntrega = p.pagamentos.filter((x) => x.forma === 'entrega').reduce((s, x) => s + x.valor_centavos, 0);
  if (naEntrega) {
    c.tracejado().bytes(CENTRO, NEGRITO).texto('A PAGAR NA ENTREGA\n');
    c.bytes(DUPLO).texto(`${reais(naEntrega)}\n`).bytes(NORMAL, SEM_NEGRITO);
    c.paragrafo('Pague esse valor ao entregador quando receber o móvel.').bytes(ESQUERDA);
  }

  c.tracejado().bytes(NEGRITO).texto('Entrega para:\n').bytes(SEM_NEGRITO);
  c.paragrafo(p.cliente_nome);
  c.paragrafo(telefone(p.telefone));
  c.paragrafo(`${p.rua}, ${p.numero}${p.complemento ? ` - ${p.complemento}` : ''}`);
  c.paragrafo(`${p.bairro} - ${p.cidade_nome}`);
  c.tracejado();
  c.paragrafo(`Vendedor: ${p.vendedor_nome}${p.caixa_nome ? ` - Caixa: ${p.caixa_nome}` : ''}`);
  c.bytes(CENTRO).texto('\n').paragrafo('Guarde este comprovante.').paragrafo('Vamos entrar em contato para combinar a entrega.');
  if (config.telefone_loja) {
    c.texto('\n').paragrafo('Dúvidas? Fale com a gente:');
    c.bytes(NEGRITO, ALTO).paragrafo(config.telefone_loja).bytes(NORMAL, SEM_NEGRITO);
  }
  return c.bytes(FIM).buffer();
}

export function montarTeste(config = {}) {
  const c = new Cupom().bytes(INICIO, CENTRO, NEGRITO, ALTO);
  c.paragrafo(config.nome_evento || 'Bazar').bytes(NORMAL, SEM_NEGRITO);
  c.texto('Teste da impressora de cupom\n').texto(`${dataHora(Date.now())}\n`).bytes(ESQUERDA).tracejado();
  c.texto('12345678901234567890123456789012\n');
  c.linhas(linhaValor('Os números acima devem caber numa linha só', reais(12345)));
  c.tracejado().bytes(CENTRO).texto('Acentos: ação, é, ç, õ, ü\n').texto('Impressora pronta!\n');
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
