// Impressão em folha A4 (romaneio, fichas, etiquetas, relatórios) na impressora comum ligada na central.
// A tela manda a página já montada; o Edge do Windows, sem abrir janela, faz o PDF e o Windows imprime.
// Assim qualquer computador do bazar imprime sem ter a impressora instalada.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ErroHttp } from './util.js';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'imprimir-pdf.ps1');
const PROGRAMAS = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean);
const NAVEGADORES = PROGRAMAS.flatMap((p) => [
  path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(p, 'Google', 'Chrome', 'Application', 'chrome.exe'),
]);

// A página vem de outro computador: aqui ela só pode ter texto, estilo e desenho embutido.
// Nada de script, de buscar arquivos da central ou de pular para outro endereço.
const REGRA = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;
export function paginaSegura(html) {
  const corpo = String(html ?? '').replace(/<!doctype[^>]*>/gi, '').replace(/http-equiv/gi, 'data-tirado');
  return `<!doctype html><meta charset="utf-8">${REGRA}${corpo}`;
}

function rodar(programa, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(programa, args, { windowsHide: true, timeout }, (erro, saida, stderr) => {
      if (!erro) return resolve(saida);
      erro.motivo = erro.killed ? 'demorou demais para responder.' : String(stderr).trim().split(/\r?\n/)[0] || erro.message;
      reject(erro);
    });
  });
}

const POWERSHELL = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

export async function listarImpressoras() {
  if (process.platform !== 'win32') return [];
  const saida = await rodar('powershell.exe', [...POWERSHELL, '-Command',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Printer | ForEach-Object { $_.Name }'], 20_000);
  return saida.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

// O Edge às vezes se reabre em outro processo e "termina" antes de o PDF ficar pronto.
async function esperarPdf(pdf) {
  for (let i = 0; i < 80; i++) {
    try {
      if (fs.readFileSync(pdf).subarray(-32).includes('%%EOF')) return;
    } catch { /* ainda não existe ou ainda está sendo gravado */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('não consegui montar a folha.');
}

const ESPERA_MAXIMA = 60_000;
let fila = Promise.resolve(); // uma folha por vez, para dois computadores não misturarem páginas
export function imprimirFolha(impressora, html, titulo, saida) {
  if (process.platform !== 'win32') return Promise.reject(new ErroHttp(503, 'A impressão pela central só funciona com a central no Windows.'));
  const vez = fila.then(() => enviar(impressora, html, titulo, saida));
  fila = vez.catch((e) => console.warn(`[impressora] ${e.message}`));
  // Muitas folhas (uns 2 s cada) passam do tempo que a tela espera: responde antes e segue imprimindo,
  // senão a pessoa acha que falhou e manda tudo de novo.
  return Promise.race([vez, new Promise((r) => { setTimeout(r, ESPERA_MAXIMA).unref(); })]);
}

async function enviar(impressora, html, titulo, saida) {
  const navegador = NAVEGADORES.find((n) => fs.existsSync(n));
  if (!navegador) throw new ErroHttp(503, 'Não achei o Edge nem o Chrome na central para montar a folha.');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'bazar-folha-'));
  try {
    const pagina = path.join(pasta, 'folha.html');
    const pdf = path.join(pasta, 'folha.pdf');
    fs.writeFileSync(pagina, paginaSegura(html));
    await rodar(navegador, ['--headless', '--edge-skip-compat-layer-relaunch', '--disable-gpu', '--no-first-run', '--disable-extensions',
      `--user-data-dir=${path.join(pasta, 'perfil')}`, '--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(pagina).href], 40_000);
    await esperarPdf(pdf);
    await rodar('powershell.exe', [...POWERSHELL, '-File', SCRIPT, '-Impressora', impressora, '-Arquivo', pdf,
      '-Titulo', String(titulo || 'Folha do bazar').slice(0, 80).replace(/^-+/, ''), ...(saida ? ['-Saida', saida] : [])], 10 * 60_000);
  } catch (e) {
    throw new ErroHttp(503, `Impressora da central: ${e.motivo ?? e.message}`);
  } finally {
    // O Edge pode segurar o perfil por um instante depois de fechar.
    fs.rm(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }, () => {});
  }
}
