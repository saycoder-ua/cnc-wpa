#!/usr/bin/env bash
# Установка сервера CNC Plus WPA на Android в Termux.
#   Запуск (один раз):   bash android/install.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
set -e

if command -v pkg >/dev/null 2>&1; then
  echo "→ Обновляю пакеты Termux и ставлю Node.js…"
  pkg update -y && pkg upgrade -y
  pkg install -y nodejs-lts git
else
  echo "→ Termux не обнаружен — пропускаю установку пакетов (нужен Node.js 18 или новее)."
fi
node -v

chmod +x "$HERE/android/cnc.sh" 2>/dev/null || true   # на /storage права не меняются

# Автозапуск при включении телефона (нужно приложение Termux:Boot — запустить его один раз)
BOOT="$HOME/.termux/boot"
mkdir -p "$BOOT"
cat > "$BOOT/cnc-plus-wpa.sh" <<BOOTEOF
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
bash "$HERE/android/cnc.sh" start
BOOTEOF
chmod +x "$BOOT/cnc-plus-wpa.sh"
echo "→ Автозапуск настроен: $BOOT/cnc-plus-wpa.sh"

bash "$HERE/android/launcher.sh" install
bash "$HERE/android/cnc.sh" start
cat <<'TXT'

Готово. Что дальше:
  1. Откройте адрес из строки «Адрес для телефонов…» в браузере телефона/планшета и установите приложение на главный экран.
  2. «Настройки → Сервер»: введите ключ доступа (он напечатан выше; повторно:  android/cnc.sh key).
  3. «Настройки → Подключение бота»: токен бота и Chat ID — они сохранятся только на сервере.
  4. Чтобы Android не «убивал» сервер: Настройки → Приложения → Termux → Батарея → «Без ограничений»,
     и оставьте телефон на зарядке.
Команды:  android/cnc.sh start | stop | restart | status | logs | key | update
TXT
