# Подключить этот компьютер к уже работающему серверу цеха (свой сервер не запускается).
$link = (Read-Host 'Вставьте ссылку для нового устройства (http://192.168.x.x:8080/#key=...)').Trim()
if ($link -notmatch '^(https?://[^/#\s]+)/?(#key=[\w-]+)?$') { Write-Host 'Неверный формат ссылки.' -ForegroundColor Red; return }
$base = $Matches[1]
try { $ping = Invoke-RestMethod "$base/api/ping" -TimeoutSec 5 } catch { $ping = $null }
if ($ping.server -ne 'cnc-plus-wpa') {
  Write-Host "Сервер $base не отвечает. Проверьте, что телефон включён и оба устройства в одной Wi-Fi сети." -ForegroundColor Red; return
}
# отключаем собственный сервер на этом компьютере (его данные не удаляются)
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'CNC Plus WPA (сервер).lnk') -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server[\\/]server\.js' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'CNC Plus WPA - Цех.url'
Set-Content -LiteralPath $shortcut -Value '[InternetShortcut]', "URL=$link" -Encoding ASCII
Write-Host 'Готово. Открывайте ярлык «CNC Plus WPA - Цех» на рабочем столе.' -ForegroundColor Green
Start-Process $link
