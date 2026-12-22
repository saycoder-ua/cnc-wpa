# Диагностика: собирает сведения о системе и сервере в файл на рабочем столе (для службы поддержки).
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path ([Environment]::GetFolderPath('Desktop')) 'CNC-диагностика.txt'
$node = Join-Path $here 'runtime\node\node.exe'
if (-not (Test-Path $node)) { $node = 'node' }
$info = Join-Path $here 'server\tools\info.js'

$l = New-Object System.Collections.Generic.List[string]
$l.Add('CNC Plus WPA - диагностика ' + (Get-Date))
$l.Add('Windows: ' + [Environment]::OSVersion.VersionString)
$l.Add('Папка программы: ' + $here)
try { $l.Add('Node.js: ' + (& $node -v)) } catch { $l.Add('Node.js: НЕ НАЙДЕН') }
try { & $node $info --ping; $l.Add('Сервер отвечает: ' + ($LASTEXITCODE -eq 0)) } catch { $l.Add('Сервер отвечает: нет (ошибка запуска Node.js)') }
try { $l.Add('Порт: ' + (& $node $info --port)) } catch { }
$l.Add('--- Правило брандмауэра:')
foreach ($x in (netsh advfirewall firewall show rule name="CNC Plus WPA" 2>&1)) { $l.Add([string]$x) }
$l.Add('--- Последние строки журнала сервера (data\server.log):')
$log = Join-Path $here 'data\server.log'
if (Test-Path $log) { foreach ($x in (Get-Content $log -Tail 30)) { $l.Add([string]$x) } } else { $l.Add('(журнала нет - сервер ещё не запускался)') }
# ключ доступа и данные намеренно НЕ включаются в отчёт
$l | Set-Content -Path $out -Encoding UTF8
Write-Host ''
Write-Host ('Готово. Файл сохранён на рабочем столе: ' + $out) -ForegroundColor Green
Write-Host 'Отправьте его разработчику (ключ доступа и данные в нём не содержатся).'
Read-Host 'Нажмите Enter, чтобы закрыть окно' | Out-Null
