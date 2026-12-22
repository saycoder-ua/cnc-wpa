@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
if not exist "%HERE%data" mkdir "%HERE%data"
if exist "%HERE%runtime\node\node.exe" ( set "NODE=%HERE%runtime\node\node.exe" ) else ( set "NODE=node" )

rem Уже работает? Тогда второй раз не запускаем.
"%NODE%" "%HERE%server\tools\info.js" --ping
if not errorlevel 1 exit /b 0

:loop
echo [%date% %time%] запуск сервера>> "%HERE%data\server.log"
"%NODE%" "%HERE%server\server.js" >> "%HERE%data\server.log" 2>&1
echo [%date% %time%] сервер остановился>> "%HERE%data\server.log"
rem Если порт занял другой экземпляр сервера - выходим, а не крутимся в цикле.
"%NODE%" "%HERE%server\tools\info.js" --ping
if not errorlevel 1 exit /b 0
echo [%date% %time%] перезапуск через 5 секунд>> "%HERE%data\server.log"
ping -n 6 127.0.0.1 >nul
goto loop
