@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
if exist "%HERE%runtime\node\node.exe" ( set "NODE=%HERE%runtime\node\node.exe" ) else ( set "NODE=node" )
echo.
echo   CNC Plus WPA - адреса и ключ доступа
"%NODE%" "%HERE%server\tools\info.js"
pause
