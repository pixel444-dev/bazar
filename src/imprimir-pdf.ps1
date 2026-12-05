# Imprime um PDF numa impressora comum do Windows (folha A4), sem abrir janela e sem programa extra:
# o proprio Windows desenha as paginas. Usado para romaneio, fichas, etiquetas e relatorios.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File imprimir-pdf.ps1 -Impressora "EPSON L3250 Series" -Arquivo folha.pdf
# -Saida grava num arquivo em vez do papel (so para testar com a "Microsoft Print to PDF").
# Em caso de problema, sai com codigo 1 e escreve uma frase para a pessoa no stderr.
param(
  [Parameter(Mandatory = $true)][string]$Impressora,
  [Parameter(Mandatory = $true)][string]$Arquivo,
  [string]$Titulo = 'Folha do bazar',
  [string]$Saida = ''
)
$ErrorActionPreference = 'Stop'

try {
  Add-Type -AssemblyName System.Drawing
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  [void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
  [void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]

  # O PowerShell nao espera sozinho as operacoes do Windows Runtime.
  $metodos = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
  $comResultado = $metodos | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  $semResultado = $metodos | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
  function Esperar($operacao, $tipo) {
    $tarefa = if ($tipo) { $comResultado.MakeGenericMethod($tipo).Invoke($null, @($operacao)) } else { $semResultado.Invoke($null, @($operacao)) }
    $tarefa.Wait()
    if ($tipo) { $tarefa.Result }
  }

  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrinterSettings.PrinterName = $Impressora
  if (-not $doc.PrinterSettings.IsValid) { throw "A impressora '$Impressora' nao existe no Windows da central. Escolha outra em Configuracoes." }
  if ($Saida) { $doc.PrinterSettings.PrintToFile = $true; $doc.PrinterSettings.PrintFileName = $Saida }

  $arquivoPdf = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Arquivo)) ([Windows.Storage.StorageFile])
  $pdf = Esperar ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($arquivoPdf)) ([Windows.Data.Pdf.PdfDocument])

  $a4 = $doc.PrinterSettings.PaperSizes | Where-Object { $_.Kind -eq 'A4' } | Select-Object -First 1
  if ($a4) { $doc.DefaultPageSettings.PaperSize = $a4 }
  $doc.DefaultPageSettings.Landscape = $false
  $doc.DocumentName = $Titulo
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController # sem a janelinha "Imprimindo..."

  $script:pagina = 0
  $script:erro = $null
  $doc.add_PrintPage({
    param($origem, $e)
    try {
      $p = $pdf.GetPage($script:pagina)
      $fluxo = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      $opcoes = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $opcoes.DestinationWidth = [uint32][Math]::Round($p.Size.Width / 96 * 300) # 300 pontos por polegada
      Esperar ($p.RenderToStreamAsync($fluxo, $opcoes)) $null
      $imagem = [System.Drawing.Image]::FromStream([System.IO.WindowsRuntimeStreamExtensions]::AsStream($fluxo))
      # Tamanho real (as etiquetas e fichas tem medida certa), descontando a margem que a impressora nao alcanca.
      $x = -$e.PageSettings.HardMarginX
      $y = -$e.PageSettings.HardMarginY
      $e.Graphics.DrawImage($imagem, [single]$x, [single]$y, [single]($p.Size.Width / 96 * 100), [single]($p.Size.Height / 96 * 100))
      $imagem.Dispose(); $fluxo.Dispose(); $p.Dispose()
      $script:pagina++
      $e.HasMorePages = $script:pagina -lt $pdf.PageCount
    } catch {
      $script:erro = $_.Exception
      $e.Cancel = $true
    }
  })
  $doc.Print()
  if ($script:erro) { throw $script:erro }

  # O Windows aceita o trabalho mesmo com a impressora desligada: ele fica parado na fila.
  $estado = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $Impressora }
  if ($estado.WorkOffline) {
    throw 'A impressora parece desligada ou sem cabo. A folha ficou na fila e sai sozinha quando ela voltar: nao precisa mandar de novo.'
  }
} catch {
  $e = $_.Exception
  while ($e.InnerException) { $e = $e.InnerException }
  [Console]::Error.WriteLine($e.Message)
  exit 1
}
