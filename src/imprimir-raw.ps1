# Manda um arquivo de bytes direto para uma impressora do Windows, sem passar pelo driver
# (tipo RAW). Usado para a térmica de cupom, que recebe comandos ESC/POS.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File imprimir-raw.ps1 -Impressora "MTP-II" -Arquivo cupom.bin
# Em caso de problema, sai com código 1 e escreve uma frase para o caixa no stderr.
param(
  [Parameter(Mandatory = $true)][string]$Impressora,
  [Parameter(Mandatory = $true)][string]$Arquivo
)
$ErrorActionPreference = 'Stop'

try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ImpressoraRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOC_INFO_1 {
    public string pDocName;
    public string pOutputFile;
    public string pDataType;
  }

  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string nome, out IntPtr h, IntPtr padrao);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr h, int nivel, [In] DOC_INFO_1 doc);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool WritePrinter(IntPtr h, byte[] dados, int tamanho, out int escritos);

  public static void Enviar(string impressora, byte[] dados) {
    IntPtr h;
    if (!OpenPrinter(impressora, out h, IntPtr.Zero))
      throw new Exception("A impressora '" + impressora + "' nao existe no Windows. Confira o nome em Configuracoes.");
    try {
      DOC_INFO_1 doc = new DOC_INFO_1();
      doc.pDocName = "Cupom do bazar";
      doc.pDataType = "RAW";
      if (StartDocPrinter(h, 1, doc) == 0)
        throw new Exception("O Windows recusou o trabalho de impressao (erro " + Marshal.GetLastWin32Error() + ").");
      try {
        StartPagePrinter(h);
        int escritos;
        if (!WritePrinter(h, dados, dados.Length, out escritos) || escritos != dados.Length)
          throw new Exception("Falha ao enviar o cupom para a impressora (erro " + Marshal.GetLastWin32Error() + ").");
        EndPagePrinter(h);
      } finally {
        EndDocPrinter(h);
      }
    } finally {
      ClosePrinter(h);
    }
  }
}
'@

  [ImpressoraRaw]::Enviar($Impressora, [IO.File]::ReadAllBytes($Arquivo))

  # O Windows aceita o trabalho mesmo com a impressora desligada: ele só fica parado na fila.
  # Espera um pouco para ver se ela pegou e, se não, avisa o caixa.
  for ($i = 0; $i -lt 16; $i++) {
    if (-not (Get-PrintJob -PrinterName $Impressora -ErrorAction SilentlyContinue)) { exit 0 }
    Start-Sleep -Milliseconds 250
  }
  throw 'O cupom ficou parado na fila do Windows. Confira se a impressora esta ligada, com papel e com o cabo USB conectado: ele sai sozinho quando ela voltar.'
} catch {
  $e = $_.Exception
  while ($e.InnerException) { $e = $e.InnerException }
  [Console]::Error.WriteLine($e.Message)
  exit 1
}
