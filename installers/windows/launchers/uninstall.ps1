# Удаление CNC Plus WPA. Данные (журнал, табель, настройки) по умолчанию сохраняются.
param([switch]$Silent)      # -Silent: без вопросов; файлы программы удаляет сам деинсталлятор (Inno Setup)
$ErrorActionPreference = 'Continue'
$InstallDir = Split-Path -Parent $MyInvocation.MyCommand.Path

function Say([string]$t, [string]$c) { if ($c) { Write-Host $t -ForegroundColor $c } else { Write-Host $t } }
function Test-Yes([string]$a) { return ($a -match '^(д|да|y|yes)$') }

$deleteData = $false
if (-not $Silent) {
  Say '=== Удаление CNC Plus WPA ===' 'Cyan'
  if (-not (Test-Yes (Read-Host 'Удалить программу с этого компьютера? (Д/Н)'))) { Say 'Отменено.'; exit 0 }
  $deleteData = Test-Yes (Read-Host 'Удалить также ВСЕ ДАННЫЕ (журнал, табель, настройки, ключ доступа)? (Д/Н, по умолчанию - нет)')
}

Say 'Останавливаю сервер...'
$stop = Join-Path $InstallDir 'stop.bat'
if (Test-Path $stop) { & $stop | Out-Null }

Say 'Удаляю ярлыки и автозапуск...'
$desktop  = [Environment]::GetFolderPath('Desktop')
$programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'CNC Plus WPA'
$startup  = [Environment]::GetFolderPath('Startup')
Remove-Item -LiteralPath (Join-Path $desktop 'CNC Plus WPA.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $programs -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $startup 'CNC Plus WPA (сервер).lnk') -Force -ErrorAction SilentlyContinue

Say 'Закрываю доступ в брандмауэре (может появиться запрос прав администратора)...'
try { Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile -Command "netsh advfirewall firewall delete rule name=\"CNC Plus WPA\""' -Verb RunAs -Wait } catch { }

if (-not $Silent) {
  # Папку нельзя удалить, пока в ней выполняется этот скрипт - поручаем это отдельному процессу.
  $cleanup = Join-Path $env:TEMP 'cnc-plus-wpa-cleanup.ps1'
  $safeDir = $InstallDir.Replace("'", "''")
  $keep = if ($deleteData) { '' } else { 'data' }
  $body = @"
Start-Sleep -Seconds 3
`$dir = '$safeDir'
`$keep = '$keep'
Get-ChildItem -LiteralPath `$dir -Force -ErrorAction SilentlyContinue | Where-Object { -not (`$keep -ne '' -and `$_.Name -eq `$keep) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Get-ChildItem -LiteralPath `$dir -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath `$dir -Force -ErrorAction SilentlyContinue }
"@
  Set-Content -Path $cleanup -Value $body -Encoding UTF8
  Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $cleanup + '"') -WindowStyle Hidden
  if ($deleteData) { Say 'Программа и все данные будут удалены через несколько секунд.' 'Green' }
  else { Say 'Программа удалена. Данные сохранены в папке data (можно удалить вручную):' 'Green'; Say ('  ' + (Join-Path $InstallDir 'data')) }
  Read-Host 'Нажмите Enter, чтобы закрыть окно' | Out-Null
}
