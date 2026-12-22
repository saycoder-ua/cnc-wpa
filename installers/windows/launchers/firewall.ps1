# Разрешает входящие подключения к серверу только из локальной сети (нужны права администратора).
param([int]$Port = 0)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if ($Port -le 0) {
  $node = Join-Path $here 'runtime\node\node.exe'
  if (-not (Test-Path $node)) { $node = 'node' }
  $p = (& $node (Join-Path $here 'server\tools\info.js') --port)
  if ("$p" -match '^\d+$') { $Port = [int]$p } else { $Port = 8080 }
}
netsh advfirewall firewall delete rule name="CNC Plus WPA" | Out-Null
netsh advfirewall firewall add rule name="CNC Plus WPA" dir=in action=allow protocol=TCP localport=$Port profile=any remoteip=localsubnet | Out-Null
Write-Host "Готово: порт $Port открыт для устройств вашей локальной сети."
