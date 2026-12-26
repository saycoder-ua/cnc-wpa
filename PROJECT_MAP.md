# CNC-WPA — карта проекта (v2.4.0)

> Актуализировано: 2026-12-26. Основание: исходный архив `cnc-plus-wpa-2.4.0-github.zip`, APK-прототип `CNC-Plus-2.4.0-proto.apk` и проверка текущей ветки GitHub `main`. Это карта структуры и потоков, а не утверждение о завершённом релизе.

## 1. Назначение и архитектурные границы

CNC-WPA — PWA + Node.js-сервер + Android-клиент/встроенный сервер для управления CNC-цехом. Бизнес-логика `js/*.js` общая для браузера и серверного VM-движка. Сервер — координатор синхронизации, фоновых задач и Telegram-интеграции. Внешние интеграции: Telegram Bot API и Google Apps Script.

```mermaid
flowchart TD
  subgraph Clients["Клиенты"]
    PWA["Браузер / PWA\nindex.html + css + js"]
    APK["Android APK\nWebView + Node runtime"]
  end
  subgraph Backend["Node.js server"]
    HTTP["server/server.js\nHTTP API + auth + static"]
    VM["server/lib/engine.js\nVM: общая бизнес-логика js/*"]
    STORE["server/lib/store.js\nrecords + state"]
    CONFIG["server/lib/config.js\ndata/config.json"]
    SESS["server/lib/sessions.js\nclient sessions"]
  end
  DB[("data/db.json")]
  TG["Telegram Bot API"]
  GS["Google Apps Script / Sheets"]
  PWA <-->|"/api/*, x-key"| HTTP
  APK --> PWA
  APK --> HTTP
  HTTP --> VM
  HTTP --> STORE --> DB
  HTTP --> CONFIG
  HTTP --> SESS
  VM --> TG
  VM --> GS
```

## 2. Дерево репозитория

| Путь | Ответственность |
|---|---|
| `index.html` | HTML shell, экраны, подключение модулей и локализации |
| `css/style.css` | адаптивный интерфейс, компоненты и состояния |
| `js/state.js` | модель состояния и клиентское хранилище |
| `js/auth.js` | вход, роли и права интерфейса |
| `js/machines.js` | станки, серии, таймеры и операции |
| `js/tabel.js` | сотрудники, сменные графики, табель и расчёт выплат |
| `js/events.js`, `js/defects.js` | журнал событий и брак |
| `js/stock.js` | пруток/заготовки, расход и автопауза |
| `js/reports.js`, `js/floor.js` | отчёты, KPI и сводка цеха |
| `js/i18n.js`, `js/uk.js` | RU/UK локализация |
| `js/telegram.js`, `js/tgbot.js` | Telegram-клиент, команды и ролевые сценарии |
| `js/merge.js` | слияние конкурентных изменений по сущностям |
| `js/sync-queue.js`, `js/sync-retry.js`, `js/sync.js` | офлайн-очередь, повторы и обмен с сервером |
| `js/register.js`, `js/andon.js` | регистрация/заявки, SOS и Andon-сигналы |
| `js/app.js`, `js/ui.js` | инициализация и UI orchestration |
| `sw.js`, `manifest.webmanifest` | PWA, precache и обновление кэша |
| `server/server.js` | HTTP API, авторизация запросов, статические файлы, фоновые задачи |
| `server/lib/config.js` | конфигурация и секреты сервера |
| `server/lib/store.js` | персистентность JSON-хранилища |
| `server/lib/engine.js` | запуск общих JS-модулей в Node VM |
| `server/lib/access.js`, `sessions.js` | серверные роли, редактирование и сессии |
| `server/lib/telegram.js` | транспорт Telegram Bot API |
| `server/test/*.js` | интеграционные тесты, merge, доступ, сессии |
| `test/*.js`, `test/browser/` | i18n, sync queue/retry и browser harness |
| `android-app/` | Android manifest, Java services, Node bridge, APK build |
| `android/` | Termux server scripts |
| `installers/windows/`, `installers/android/` | пользовательские установщики |
| `google/Code.gs` | приём CSV/сводных данных в Google Sheets |
| `docs/` | аудит, синхронизация, модернизация и история объединения |
| `PROJECT_MAP.md` | эта карта проекта |

## 3. Основные потоки данных

1. **Операция на станке:** UI → `js/machines.js` → состояние/событие → локальное хранилище → очередь синхронизации.
2. **Офлайн-синхронизация:** `sync-queue.js` сохраняет операции в IndexedDB (schema v4, store `syncQueue`) с fallback-снимком; `sync-retry.js` выполняет retry/backoff; `sync.js` отправляет на сервер.
3. **Слияние:** сервер проверяет права и версии; `js/merge.js` разрешает независимые изменения по разным сущностям, не позволяя одной записи затереть независимые изменения другой.
4. **Фоновые задачи:** серверный VM запускает общие бизнес-модули и инициирует таймеры, сменные отчёты, Telegram и Google Sheets.
5. **Android:** APK содержит Web assets, Node runtime/native bridge и серверный payload; `android-app/build.sh` формирует и подписывает APK.

## 4. Команды разработки и проверки

- Требование: Node.js >=18; корневой `npm test` — основной набор тестов.
- CI: `.github/workflows/test.yml` запускает `npm test` и `node --check` для JS.
- Android build: `sh android-app/build.sh`; нужны Android SDK platform/build-tools, Java toolchain, native libraries и release keystore/password. Секреты подписи не хранить в Git.
- После изменения клиентского JS: проверить подключение в `index.html`, список `ASSETS` и версию cache в `sw.js`, а также список модулей серверного VM в `server/lib/engine.js`.

## 5. Подтверждённое состояние входных артефактов

- Исходный архив маркирован как 2.4.0; корневой `package.json` — 2.4.0; Android manifest — versionCode 240 / versionName 2.4.0.
- `server/package.json` всё ещё сообщает 2.2.0 — метаданные сервера расходятся с версией продукта.
- APK-прототип содержит classes.dex и native libraries для arm64-v8a; его содержимое включает отдельные Web assets и встроенный Node/server payload.
- В APK `index.html` отличается от исходного ожидаемо: build script добавляет Android shim. Остальные сравниваемые Web assets совпали.
- Локальный `npm test` завершился с exit code 0; проверка `node --check` прошла для 40 JS-файлов.
- APK не был установлен и проверен на физическом устройстве в рамках этого аудита.

## 6. Технический долг и приоритеты

| Приоритет | Проблема / улучшение | Предлагаемое решение |
|---|---|---|
| P0 | GitHub `main` не соответствует архиву 2.4.0: README и package.json на GitHub маркируют 1.0.6 | Сверить историю и сделать контролируемый импорт 2.4.0 отдельным релизным PR; не перезаписывать main вслепую |
| P0 | В корневом package 2.4.0, серверный package 2.2.0 | Свести версионирование к единому источнику и проверить /api/ping |
| P0 | Релизный Android APK требует воспроизводимой сборки и ключа подписи | CI debug build; release signing через GitHub Secrets/локальный keystore; проверить install/upgrade на Android |
| P1 | PIN в проектной документации обозначены как открыто хранимые; это слабая защита | Хэширование с миграцией, rate-limit входа, сброс/отзыв сессий |
| P1 | API допускает ключ в query string как fallback | Перевести клиентов на заголовок, затем удалить query-key; исключить секреты из URL/логов |
| P1 | JSON-файл — единая точка записи и восстановления | Проверка целостности, атомарная запись, ротационные бэкапы и тест восстановления; затем миграция SQLite с rollback |
| P1 | Сетевой транспорт локально может работать по HTTP | HTTPS/VPN-first, явные allowlist origins, безопасные cookie/session параметры |
| P1 | Сложная синхронизация и конфликтное обновление | Интеграционные browser tests на 2+ клиентах, idempotency keys, наблюдаемость очереди |
| P2 | RU/UK перевод не подтверждён как полный для всех экранов/сообщений | Автоматический аудит строк и визуальные тесты ключевых сценариев |
| P2 | Недостаточно E2E-проверок Android и PWA | Playwright smoke для PWA + Android device test checklist |
| P2 | Отчётность производства может быть расширена | OEE, MTBF/MTTR, план/факт, причины простоев и обслуживание с определёнными формулами |

## 7. Правила изменения проекта

- Сначала читать `AGENTS.md` (если появится), README и эту карту.
- Не менять схему данных без миграции, обратной совместимости и теста восстановления.
- Не добавлять JS-модуль без подключения в HTML, service worker и server VM.
- Не публиковать секреты, пользовательские данные, keystore или файлы `data/`.
- Для каждого дефекта фиксировать ID, severity, воспроизведение, root cause, patch и тестовый статус.
- Разделять статусы: FIXED (патч внесён), VERIFIED (проверка прошла), UNVERIFIED (проверка не выполнена).
