@echo off
chcp 65001 >nul
set "CNC_DIR=%~dp0"
echo Останавливаю сервер CNC Plus WPA...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$me = $PID; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -and $_.CommandLine -like ('*' + $env:CNC_DIR + '*') -and $_.CommandLine -notlike '*stop.bat*' -and $_.CommandLine -notlike '*Uninstall*' -and ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo Готово. Сервер остановлен.
