@echo off
chcp 65001 >nul
title TREINAMENTO - Central de treino do Bazar
rem Janela amarela: esta e a central de TREINO (dados de mentira, pasta "treinamento", porta 3100).
rem Ela nunca abre o banco do bazar (data\bazar.db) e pode ficar ligada junto com a central de verdade.
color E0
cd /d "%~dp0"
rem Central copiada de outro computador traz o node.exe nesta pasta (veja src\clone.js).
set "PATH=%~dp0;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo O Node.js nao esta instalado neste computador.
  echo Instale a versao LTS de https://nodejs.org e tente de novo.
  pause
  exit /b 1
)
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)"
if errorlevel 1 (
  echo Este sistema precisa do Node.js 22.13 ou mais novo.
  echo Instale a versao LTS de https://nodejs.org e tente de novo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instalando dependencias pela primeira vez...
  call npm install --omit=dev
)

rem Mesmo cuidado do iniciar.bat: clicar na janela nao pode congelar a central (modo "Selecionar").
start "" /b powershell -NoProfile -Command "try { $k = Add-Type -Name Janela -Namespace Bazar -PassThru -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern System.IntPtr GetStdHandle(int n); [DllImport(\"kernel32.dll\")] public static extern bool GetConsoleMode(System.IntPtr h, out uint m); [DllImport(\"kernel32.dll\")] public static extern bool SetConsoleMode(System.IntPtr h, uint m);'; $h = $k::GetStdHandle(-10); $pai = (Get-CimInstance Win32_Process -Filter \"ProcessId=$PID\").ParentProcessId; while (Get-Process -Id $pai -ErrorAction SilentlyContinue) { $m = 0; if ($k::GetConsoleMode($h, [ref]$m) -and ($m -band 0x40)) { [void]$k::SetConsoleMode($h, ($m -band -bnot 0x40) -bor 0x80) }; Start-Sleep -Seconds 2 } } catch {}" >nul 2>nul

set ABRIR=--abrir-navegador

:ligar
node --disable-warning=ExperimentalWarning server.js --treinamento %ABRIR%
set CODIGO=%ERRORLEVEL%
set ABRIR=
if "%CODIGO%"=="0" goto fim
if "%CODIGO%"=="2" goto fim
if "%CODIGO%"=="-1073741510" goto fim
echo.
echo A central de treino parou por um erro inesperado (codigo %CODIGO%). Ligando de novo em 3 segundos...
echo O erro ficou anotado em treinamento\erros.log.
ping -n 4 127.0.0.1 >nul
goto ligar

:fim
pause
