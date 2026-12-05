import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { carimbo } from './backup.js';
import { ErroHttp, texto } from './util.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// O que a central precisa para ligar em outro computador, além dos dados.
const SISTEMA = [
  'public', 'src', 'node_modules', 'server.js', 'package.json', 'package-lock.json',
  'iniciar.bat', 'treinamento.bat', 'README.md',
];

// Fica na pasta de dados da central antiga depois que outra assumiu. Enquanto existir, ela não liga:
// duas centrais ligadas venderiam o mesmo móvel duas vezes.
export const ARQUIVO_MUDOU = 'MUDOU-DE-COMPUTADOR.txt';

const COMO_LIGAR = `COMO LIGAR A CENTRAL NESTE COMPUTADOR

1. Copie esta pasta inteira para o computador (por exemplo, em Documentos).
   Não ligue a central direto do pendrive.
2. Na pasta copiada, dê dois cliques em iniciar.bat. Não precisa instalar nada nem ter internet.
   Se o Windows perguntar do firewall, marque "Redes privadas" e permita.
3. Entre com os mesmos nomes e PINs de antes. Todas as vendas já estão aqui.

O que conferir depois de ligar:

- Celulares e caixas: o endereço da central pode ter mudado. O novo aparece na janela preta.
  Imprima de novo os QR codes em Configurações > Acesso dos celulares.
- Impressora de cupom: ligue no USB deste computador e instale no Windows (veja o README.md).
- Pendrive de backup: confira a letra dele (E:, F:...) em Configurações.

Use só UMA central. Com as duas ligadas, as vendas se separam e o mesmo móvel pode ser vendido duas vezes.
`;

const dentro = (pai, filho) => {
  const r = path.relative(pai, filho);
  return !r.startsWith('..') && !path.isAbsolute(r);
};

// Copia a central inteira (programa, Node.js e dados) para uma pasta que liga em outro computador.
export function criarClone(db, pastaDados, backup) {
  let copiando = false;
  let mudou = false;

  // Tudo o que está na pasta de dados menos o banco aberto, que vai no fim.
  async function copiarArquivosDeDados(destino) {
    for (const item of await fsp.readdir(pastaDados, { recursive: true, withFileTypes: true })) {
      const origem = path.join(item.parentPath, item.name);
      const relativo = path.relative(pastaDados, origem);
      if (!item.isFile() || relativo.startsWith('bazar.db')) continue;
      const copia = path.join(destino, relativo);
      await fsp.mkdir(path.dirname(copia), { recursive: true });
      try {
        await fsp.copyFile(origem, copia);
      } catch (e) {
        // O backup automático pode apagar um backup antigo no meio da cópia.
        if (e.code !== 'ENOENT' || fs.existsSync(origem)) throw e;
      }
    }
  }

  // Síncrono de propósito: nenhuma venda entra entre a cópia do banco e o desligamento.
  function copiarBanco(destino, desligar) {
    const fotos = path.join(pastaDados, 'comprovantes');
    // Fotos que chegaram enquanto o resto era copiado.
    if (fs.existsSync(fotos)) fs.cpSync(fotos, path.join(destino, 'comprovantes'), { recursive: true, force: false });

    const arquivo = path.join(destino, 'bazar.db');
    fs.copyFileSync(backup.fazer().arquivo, arquivo);
    const fd = fs.openSync(arquivo, 'r+');
    fs.fsyncSync(fd);
    fs.closeSync(fd);

    const copia = new DatabaseSync(arquivo, { readOnly: true });
    let contagem;
    try {
      if (copia.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('a cópia do banco saiu com defeito');
      contagem = copia.prepare(`SELECT (SELECT COUNT(*) FROM pedidos WHERE status = 'pago') AS vendas,
                                       (SELECT COUNT(*) FROM moveis) AS moveis`).get();
    } finally {
      copia.close();
    }
    if (desligar) {
      fs.writeFileSync(path.join(pastaDados, ARQUIVO_MUDOU),
        `Em ${new Date().toLocaleString('pt-BR')} esta central foi copiada para outro computador, que ficou no lugar dela.\r\n`
        + 'Para voltar a usar esta, apague este arquivo. As vendas feitas na outra central não estão aqui.\r\n');
      mudou = true;
    }
    return contagem;
  }

  async function fazer({ pasta, desligar = false }) {
    let onde = texto(pasta);
    if (/^[a-z]:$/i.test(onde)) onde += path.sep;
    if (!path.isAbsolute(onde)) throw new ErroHttp(400, 'Informe a pasta ou a letra do pendrive. Ex: E:\\');
    if (dentro(raiz, onde) || dentro(pastaDados, onde)) throw new ErroHttp(400, 'Escolha uma pasta fora da pasta da central.');
    if (copiando || mudou) throw new ErroHttp(409, 'A cópia da central já está sendo feita.');

    copiando = true;
    const destino = path.join(onde, `central-bazar_${carimbo()}`);
    try {
      await fsp.mkdir(destino, { recursive: true });
      for (const nome of SISTEMA) await fsp.cp(path.join(raiz, nome), path.join(destino, nome), { recursive: true });
      // Com o node.exe ao lado do iniciar.bat, o outro computador não precisa ter o Node.js instalado.
      if (process.platform === 'win32') await fsp.copyFile(process.execPath, path.join(destino, 'node.exe'));
      await fsp.writeFile(path.join(destino, 'COMO LIGAR.txt'), COMO_LIGAR.replaceAll('\n', '\r\n'));
      const dados = path.join(destino, 'data');
      await fsp.mkdir(dados);
      await copiarArquivosDeDados(dados);
      return { pasta: destino, ...copiarBanco(dados, desligar), desligada: desligar };
    } catch (e) {
      // Uma cópia pela metade poderia ser levada por engano.
      await fsp.rm(destino, { recursive: true, force: true }).catch(() => {});
      const motivo = { ENOSPC: 'não há espaço livre.', ENOENT: 'a pasta ou o pendrive não foi encontrado.' }[e.code] ?? e.message;
      throw new ErroHttp(400, `Não consegui copiar a central para ${onde}: ${motivo}`);
    } finally {
      copiando = false;
    }
  }

  return { fazer, mudou: () => mudou };
}
