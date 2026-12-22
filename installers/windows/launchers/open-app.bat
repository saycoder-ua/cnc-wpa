@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
if exist "%HERE%runtime\node\node.exe" ( set "NODE=%HERE%runtime\node\node.exe" ) else ( set "NODE=node" )

"%NODE%" "%HERE%server\tools\info.js" --ping
if not errorlevel 1 goto open

rem Сервер не запущен - запускаем в фоне и ждём до 20 секунд.
wscript "%HERE%start-hidden.vbs"
set /a tries=0
:wait
ping -n 2 127.0.0.1 >nul
"%NODE%" "%HERE%server\tools\info.js" --ping
if not errorlevel 1 goto open
set /a tries+=1
if %tries% lss 20 goto wait
echo.
echo Сервер не запустился. Подробности - в файле data\server.log
echo Если проблема останется, отправьте этот файл разработчику.
pause
exit /b 1

:open
"%NODE%" "%HERE%server\tools\info.js" --port > "%TEMP%\cnc-port.txt"
set /p PORT=<"%TEMP%\cnc-port.txt"
start "" "http://localhost:%PORT%/"
exit /b 0
