#!/usr/bin/env bash
# CNC Plus WPA — установка и запуск сервера на Android (в приложении Termux) одной командой.
#
#   bash ~/cnc-plus-wpa/installers/android/install.sh
#
# Что делает: ставит Node.js, копирует программу в домашнюю папку Termux (данные прежней установки не трогает),
# настраивает автозапуск при включении телефона, запускает сервер, показывает адрес и ключ и открывает приложение.
# Повторный запуск = обновление.
set -e

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"
TARGET="${CNC_HOME:-$HOME/cnc-plus-wpa}"

say()  { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
ok()   { printf '   \033[0;32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[1;33m!\033[0m %s\n' "$*"; }

say "=== Установка CNC Plus WPA ==="

# 1. Node.js
say "1/5  Ставлю Node.js (нужен интернет, ~1–2 минуты)..."
if command -v pkg >/dev/null 2>&1; then
  pkg update -y >/dev/null 2>&1 || warn "Не удалось обновить список пакетов — продолжаю."
  pkg install -y nodejs-lts >/dev/null 2>&1 || pkg install -y nodejs >/dev/null 2>&1 || { echo "Не удалось установить Node.js. Проверьте интернет и повторите."; exit 1; }
else
  warn "Это не Termux — пропускаю установку пакетов (нужен Node.js 18 или новее)."
fi
command -v node >/dev/null 2>&1 || { echo "Node.js не найден."; exit 1; }
ok "Node.js $(node -v)"

# 2. Копирование (если запущено не из целевой папки); данные прежней установки сохраняются
say "2/5  Копирую программу в $TARGET ..."
if [ "$SRC" != "$TARGET" ]; then
  mkdir -p "$TARGET"
  # останавливаем и прежнюю установку, и копию, запущенную из папки-источника (она занимает порт)
  for d in "$SRC" "$TARGET"; do [ -f "$d/android/cnc.sh" ] && bash "$d/android/cnc.sh" stop >/dev/null 2>&1 || true; done
  tar --exclude='./data' --exclude='./.git' --exclude='./node_modules' --exclude='*.log' --exclude='*.pid' -cf - -C "$SRC" . | tar -xf - -C "$TARGET"
  ok "Файлы скопированы (папка data сохранена)"
else
  ok "Установка из рабочей папки"
fi
chmod +x "$TARGET"/android/*.sh "$TARGET"/installers/android/*.sh 2>/dev/null || true

# 3. Автозапуск при включении телефона (приложение Termux:Boot) и ярлыки для виджета Termux:Widget
say "3/5  Настраиваю автозапуск..."
BOOT="$HOME/.termux/boot"; mkdir -p "$BOOT"
cat > "$BOOT/cnc-plus-wpa.sh" <<BOOTEOF
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
bash "$TARGET/android/cnc.sh" start
BOOTEOF
chmod +x "$BOOT/cnc-plus-wpa.sh"
bash "$TARGET/android/launcher.sh" install
ok "Сервер будет запускаться при включении телефона (если установлен Termux:Boot)"

# 4. Запуск
say "4/5  Запускаю сервер..."
# /tmp в Termux недоступен — журнал установки кладём в папку программы
mkdir -p "$TARGET/data"; START_LOG="$TARGET/data/install-start.log"
bash "$TARGET/android/cnc.sh" start >"$START_LOG" 2>&1 || { cat "$START_LOG"; exit 1; }
PORT="$(node "$TARGET/server/tools/info.js" --port 2>/dev/null || echo 8080)"
for i in 1 2 3 4 5 6 7 8 9 10; do
  node "$TARGET/server/tools/info.js" --ping && break
  sleep 1
done
node "$TARGET/server/tools/info.js" --ping && ok "Сервер работает (порт $PORT)" || { warn "Сервер не ответил. Посмотрите журнал:  $TARGET/android/cnc.sh logs"; exit 1; }

# 5. Что дальше
say "5/5  Открываю приложение..."
command -v termux-open-url >/dev/null 2>&1 && termux-open-url "http://localhost:$PORT/" >/dev/null 2>&1 || true
command -v am >/dev/null 2>&1 && am start -a android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS >/dev/null 2>&1 || true

node "$TARGET/server/tools/info.js"
cat <<TXT
Готово! Что сделать дальше:
  1. В списке, который открылся, найдите «Termux» и выберите «Не ограничивать» (иначе Android может усыпить сервер).
     Если список не открылся: Настройки → Приложения → Termux → Батарея → «Без ограничений».
  2. Оставьте телефон на зарядке.
  3. На телефонах и планшетах в этой же Wi-Fi сети откройте адрес из строки «Адрес для телефонов и планшетов»,
     затем «Настройки → Сервер → ввести ключ → Подключиться».
  4. На самом этом телефоне приложение: http://localhost:$PORT  (в Chrome: ⋮ → «Установить приложение»).
Управление: $TARGET/android/cnc.sh start | stop | restart | status | logs | key | update
Если установлено приложение Termux:Widget — на главный экран можно вынести кнопки «CNC» и «CNC-Меню».
TXT
