@echo off
chcp 65001 >nul
title Установка CNC Plus WPA
cd /d "%~dp0"
echo.
echo   Устанавливаю CNC Plus WPA. Это займёт 1-3 минуты.
echo   Если Windows спросит разрешение - нажмите "Да".
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1"
exit /b %errorlevel%
