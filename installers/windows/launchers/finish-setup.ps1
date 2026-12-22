# Завершение установки: запуск сервера, доступ в брандмауэре, ярлыки, автозапуск.
param([string]$InstallDir = '')
$ErrorActionPreference = 'Stop'
if (-not $InstallDir) { $InstallDir = Split-Path -Parent $MyInvocation.MyCommand.Path }

function Say([string]$t, [string]$c) { if ($c) { Write-Host $t -ForegroundColor $c } else { Write-Host $t } }
function Get-NodeExe { $p = Join-Path $InstallDir 'runtime\node\node.exe'; if (Test-Path $p) { return $p }; return 'node' }
$node = Get-NodeExe
$info = Join-Path $InstallDir 'server\tools\info.js'

function New-Shortcut([string]$Path, [string]$Target, [string]$Arguments, [string]$Desc) {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($Path)
  $lnk.TargetPath = $Target
  if ($Arguments) { $lnk.Arguments = $Arguments }
  $lnk.WorkingDirectory = $InstallDir
  $icon = Join-Path $InstallDir 'icons\app.ico'
  if (Test-Path $icon) { $lnk.IconLocation = $icon }
  $lnk.Description = $Desc
  $lnk.WindowStyle = 7
  $lnk.Save()
}

# --- запуск сервера (в фоне, без окна) ---
Say '4/5  Запускаю сервер...'
$vbs = Join-Path $InstallDir 'start-hidden.vbs'
Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbs + '"')
$alive = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  & $node $info --ping
  if ($LASTEXITCODE -eq 0) { $alive = $true; break }
}
if (-not $alive) {
  $log = Join-Path $InstallDir 'data\server.log'
  $tail = ''
  if (Test-Path $log) { $tail = (Get-Content $log -Tail 8) -join "`n" }
  throw ("Сервер не запустился за 30 секунд.`n" + $tail)
}
$port = 8080
$p = (& $node $info --port)
if ("$p" -match '^\d+$') { $port = [int]$p }
Say '     Сервер работает.' 'DarkGray'

# --- брандмауэр: чтобы телефоны и планшеты в этой Wi-Fi сети могли подключиться ---
Say '5/5  Открываю доступ для телефонов и планшетов в вашей сети...'
try {
  $fw = Join-Path $InstallDir 'firewall.ps1'
  $argsLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $fw + '" -Port ' + $port
  Start-Process -FilePath 'powershell.exe' -ArgumentList $argsLine -Verb RunAs -Wait
  Say '     Доступ разрешён (только для устройств вашей локальной сети).' 'DarkGray'
} catch {
  Say '     Доступ для других устройств НЕ открыт (вы отказали в правах администратора).' 'Yellow'
  Say '     На этом компьютере всё работает. Чтобы подключить телефоны - запустите "open-firewall.bat" из папки программы.' 'Yellow'
}

# --- ярлыки и автозапуск ---
$desktop  = [Environment]::GetFolderPath('Desktop')
$programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'CNC Plus WPA'
$startup  = [Environment]::GetFolderPath('Startup')
New-Item -ItemType Directory -Force -Path $programs | Out-Null
New-Shortcut (Join-Path $desktop 'CNC Plus WPA.lnk') (Join-Path $InstallDir 'open-app.bat') '' 'Открыть CNC Plus WPA'
New-Shortcut (Join-Path $programs 'CNC Plus WPA.lnk') (Join-Path $InstallDir 'open-app.bat') '' 'Открыть CNC Plus WPA'
New-Shortcut (Join-Path $programs 'Адреса и ключ доступа.lnk') (Join-Path $InstallDir 'show-key.bat') '' 'Показать адреса и ключ доступа'
New-Shortcut (Join-Path $programs 'Остановить сервер.lnk') (Join-Path $InstallDir 'stop.bat') '' 'Остановить сервер'
New-Shortcut (Join-Path $programs 'Диагностика (для поддержки).lnk') (Join-Path $InstallDir 'Diagnostic.bat') '' 'Собрать сведения для поддержки'
New-Shortcut (Join-Path $programs 'Удалить CNC Plus WPA.lnk') (Join-Path $InstallDir 'Uninstall.bat') '' 'Удалить программу'
New-Shortcut (Join-Path $startup 'CNC Plus WPA (сервер).lnk') 'wscript.exe' ('"' + $vbs + '"') 'Запуск сервера при входе в Windows'
Say '     Ярлык на рабочем столе создан, сервер будет запускаться вместе с Windows.' 'DarkGray'

# --- открыть приложение и показать адреса ---
Start-Process ("http://localhost:" + $port + "/")
Say ''
Say '=== Готово! Приложение открыто в браузере. ===' 'Green'
& $node $info
Say 'Что дальше:' 'Cyan'
Say '  1. На телефоне/планшете в той же Wi-Fi сети откройте адрес из строки "Адрес для телефонов и планшетов".'
Say '  2. Там: Настройки -> Сервер -> введите ключ доступа -> Подключиться.'
Say '  3. Адреса и ключ можно посмотреть позже: Пуск -> CNC Plus WPA -> "Адреса и ключ доступа".'
Say '  4. Вход по умолчанию: Администратор, PIN 0000 - сразу смените его (Табель -> Доступ).'
