#!/usr/bin/env bash
# Управление сервером CNC Plus WPA (Termux / Linux).   Использование:  ./cnc.sh start|stop|restart|status|logs|key|update
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="${CNC_DATA:-$ROOT/data}"
PIDFILE="$DATA/server.pid"
LOG="$DATA/server.log"

# после перезагрузки телефона старый PID может достаться чужому процессу — проверяем, что это наш сторож
is_running() {
  [ -f "$PIDFILE" ] || return 1
  local pid; pid="$(cat "$PIDFILE")"
  kill -0 "$pid" 2>/dev/null || return 1
  [ ! -r "/proc/$pid/cmdline" ] || grep -qa 'server/server.js' "/proc/$pid/cmdline"
}

case "${1:-status}" in
  start)
    if is_running; then echo "Уже запущен (PID $(cat "$PIDFILE"))."; exit 0; fi
    command -v node >/dev/null || { echo "Не найден Node.js. В Termux: pkg install nodejs-lts"; exit 1; }
    mkdir -p "$DATA"
    # не даём Android усыпить процесс (в Termux команда есть; на обычном Linux пропускаем)
    command -v termux-wake-lock >/dev/null && termux-wake-lock
    # сторож: если сервер упадёт — перезапустится через 5 секунд
    nohup bash -c 'while true; do node "'"$ROOT"'/server/server.js"; echo "[$(date "+%F %T")] сервер остановился, перезапуск через 5 с"; sleep 5; done' >>"$LOG" 2>&1 &
    echo $! > "$PIDFILE"
    sleep 2
    echo "Сервер запущен (PID $(cat "$PIDFILE"))."; bash "$0" key ;;
  stop)
    if is_running; then
      PID="$(cat "$PIDFILE")"; pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null; rm -f "$PIDFILE"
      command -v termux-wake-unlock >/dev/null && termux-wake-unlock
      echo "Сервер остановлен."
    else echo "Сервер не запущен."; fi ;;
  restart) bash "$0" stop; sleep 1; bash "$0" start ;;
  status)
    if is_running; then echo "Работает (PID $(cat "$PIDFILE"))."; else echo "Не запущен."; fi
    [ -f "$LOG" ] && { echo "--- последние строки журнала ---"; tail -n 8 "$LOG"; } ;;
  logs) tail -n 50 -f "$LOG" ;;
  key)
    [ -f "$DATA/config.json" ] || { echo "Конфиг ещё не создан — запустите сервер: ./cnc.sh start"; exit 1; }
    node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const ips = Object.values(require("os").networkInterfaces()).flat().filter(i => i && i.family === "IPv4" && !i.internal).map(i => i.address);
      console.log("Адрес для телефонов и планшетов в этой Wi-Fi сети:");
      (ips.length ? ips : ["localhost"]).forEach(ip => console.log("   http://" + ip + ":" + c.port));
      console.log("Ключ доступа (вводится один раз: Настройки → Сервер):  " + c.key);
      ips.forEach(ip => console.log("Ссылка для нового устройства (открыть в браузере):  http://" + ip + ":" + c.port + "/#key=" + c.key));' "$DATA/config.json" ;;
  update)
    git -C "$ROOT" pull --ff-only && bash "$0" restart ;;
  *) echo "Использование: $0 start|stop|restart|status|logs|key|update"; exit 1 ;;
esac
