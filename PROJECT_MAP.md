# Карта проекта CNC Plus WPA

```mermaid
flowchart TD
  UI[index.html + css] --> JS[js/*.js]
  SW[sw.js, manifest] --> UI
  JS <-->|/api, x-key| S[server/server.js]
  S --> EN[lib/engine.js: те же js/*.js в vm]
  S --> ST[lib/store.js → data/db.json]
  S --> CF[lib/config.js → data/config.json]
  EN --> TG[Telegram]
  EN --> GS[google/Code.gs]
  L[android/launcher.sh] --> C[android/cnc.sh] --> S
```

## Модули фронтенда (в порядке загрузки)
| Файл | Отвечает за |
|---|---|
| state.js | общее состояние и хранение |
| auth.js | роли, PIN |
| machines.js | станки, таймеры серий |
| tabel.js | смены, табель, зарплата |
| defects.js | брак |
| telegram.js | бот, уведомления, команды |
| ui.js | интерфейс |
| events.js | журнал действий |
| stock.js | пруток, заготовки, автопауза |
| reports.js | отчёты, CSV |
| floor.js | экран «Цех» |
| sync.js | синхронизация с сервером |
| app.js | инициализация |

## Сервер и запуск
| Путь | Назначение |
|---|---|
| server/server.js | HTTP, API, статика, фоновые задачи |
| server/lib/ | config, store, telegram, engine |
| server/tools/info.js | адрес, ключ, ping для скриптов |
| server/test/run.js | автотест (`npm test`) |
| android/ | cnc.sh, launcher.sh, install.sh |
| installers/ | установщики Android и Windows |

## Где менять
- Правила смен и ЗП: `js/tabel.js`
- Расход материала: `js/stock.js`
- Новый API: `handleApi` в `server/server.js`
- Новый js-файл: добавить в `index.html`, `sw.js` (ASSETS, версия CACHE) и проверить список в `lib/engine.js`

## Риски
- PIN хранятся открыто, HTTP без шифрования: только локальная сеть или VPN.
- Нет ограничения попыток подбора ключа.
- CORS `*`; ключ можно передать в URL (`?key=`) — он остаётся в истории браузера.
- Синхронизация состояния целиком: при конфликте правки второго устройства теряются.
