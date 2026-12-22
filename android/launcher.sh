#!/usr/bin/env bash
# Лаунчер CNC Plus WPA для Termux.   bash android/launcher.sh [open|menu|install]
#   open    — поднять сервер (если не запущен) и открыть приложение (по умолчанию)
#   menu    — меню управления
#   install — создать кнопки для виджета Termux:Widget
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
ROOT="$(dirname "$(dirname "$SELF")")"
# из общей памяти телефона работаем с установленной копией, чтобы не было двух серверов и двух баз
HOME_COPY="${CNC_HOME:-$HOME/cnc-plus-wpa}/android/launcher.sh"
case "$SELF" in /storage/*|/sdcard/*) [ -f "$HOME_COPY" ] && exec bash "$HOME_COPY" "$@" ;; esac
CNC="$ROOT/android/cnc.sh"
INFO="$ROOT/server/tools/info.js"

toast() { echo "$1"; command -v termux-toast >/dev/null && timeout 3 termux-toast "$1" 2>/dev/null; return 0; }

open_app() {
  if ! node "$INFO" --ping; then
    toast "CNC: запускаю сервер…"
    bash "$CNC" start || { toast "CNC: ошибка запуска"; return 1; }
    for _ in $(seq 15); do node "$INFO" --ping && break; sleep 1; done
  fi
  node "$INFO" --ping || { toast "CNC: сервер не отвечает, см. журнал"; return 1; }
  local url="http://localhost:$(node "$INFO" --port)/"
  if command -v termux-open-url >/dev/null; then termux-open-url "$url"; else echo "Откройте: $url"; fi
}

install_shortcuts() {
  local dir="$HOME/.shortcuts" sh="${PREFIX:-/data/data/com.termux/files/usr}/bin/bash"
  mkdir -p "$dir/tasks"; chmod 700 "$dir" "$dir/tasks"
  # tasks/ — запуск в один тап без окна терминала
  printf '#!%s\nbash "%s" open\n' "$sh" "$SELF" > "$dir/tasks/CNC"
  printf '#!%s\nbash "%s" menu\n' "$sh" "$SELF" > "$dir/CNC-Меню"
  chmod 700 "$dir/tasks/CNC" "$dir/CNC-Меню"
  echo "Готово: кнопки «CNC» и «CNC-Меню» в виджете Termux:Widget."
}

menu() {
  while true; do
    printf '\n=== CNC Plus WPA ===\n1) Открыть приложение\n2) Статус\n3) Адрес и ключ\n4) Перезапустить\n5) Остановить\n6) Журнал (последние строки)\n0) Выход\n> '
    read -r n || break
    case "$n" in
      1) open_app ;;
      2) bash "$CNC" status ;;
      3) bash "$CNC" key ;;
      4) bash "$CNC" restart ;;
      5) bash "$CNC" stop ;;
      6) tail -n 30 "${CNC_DATA:-$ROOT/data}/server.log" ;;
      0) break ;;
    esac
  done
}

case "${1:-open}" in
  open) open_app ;;
  menu) menu ;;
  install) install_shortcuts ;;
  *) echo "Использование: $0 open|menu|install"; exit 1 ;;
esac
