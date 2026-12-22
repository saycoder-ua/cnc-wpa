@echo off
chcp 65001 >nul
if exist "%LOCALAPPDATA%\CNC-Plus-WPA\Uninstall.bat" (
  call "%LOCALAPPDATA%\CNC-Plus-WPA\Uninstall.bat"
) else (
  echo CNC Plus WPA не найдена в папке по умолчанию. Используйте ярлык "Удалить CNC Plus WPA" в меню Пуск.
  pause
)
