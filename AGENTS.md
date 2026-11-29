# AGENTS.md for BananZa

## Purpose
- Этот файл задает базовый контракт для AI-агентов в репозитории `bananza`.
- Сначала читай этот файл, затем ближайший локальный `AGENTS.md` в нужной подпапке.
- Локальные файлы описывают только delta своего поддерева и не повторяют весь root-контекст.

## What lives here
- Стек: Node.js, Express, `ws`, `better-sqlite3`, фронтенд без сборщика, статика из `public/`.
- Основной entrypoint сервера: `server.js`. Это композиционный файл, где собираются auth, uploads, chats, messages, polls, AI, voice, push, weather, forwarding и video notes.
- База и schema/migrations: `db.js`. БД локальная SQLite `bananza.db`, режим WAL включен.
- Realtime слой: `websocket.js`. Здесь подключение по JWT, presence и fan-out событий по чатам.
- Root feature-модули без отдельной папки:
  - `polls.js` — poll metadata, votes, close logic.
  - `messageActions.js` — создание poll message, реакции, pin/unpin и связанный orchestration.
  - `push.js` — web push, VAPID и routing уведомлений.
  - `weather.js` — Open-Meteo search/current weather.
  - `forwarding.js` и `messageCopy.js` — копирование/пересылка сообщений и вложений.
  - `linkPreview.js` — извлечение URL и fetch preview metadata.
  - `soundSettings.js` — пользовательские sound settings.
  - `sessions.js` — отзываемые сессии входа (`user_sessions`, JWT с `sid`), проверка токенов для HTTP/WS/документов, HttpOnly cookie `bz_sid`.
  - `chatRoles.js` — роли в группах (`chat_members.role`: owner/admin/member), разрешения участников (`chats.members_can_*`) и единая проверка `can(chat, user, action)`.
  - `fileAccess.js` — права на `/uploads` (участники чата, автор, админ, гости документа); режим `UPLOADS_ACCESS_MODE=off|audit|enforce`.
- Фронтенд без build step:
  - UI shell в `public/index.html`.
  - Статика подключается `<script src=...>` в явном порядке.
  - Основная логика клиента живет в `public/js/app.js`.

## Where to look for bugs
- Проблема в API или permission flow: начинай с `server.js`, затем спускайся в конкретный feature-модуль.
- Проблема в данных, миграции или несоответствии payload: смотри `db.js` и SQL в вызывающем модуле.
- Проблема в realtime, typing, online, read events: смотри `websocket.js` и обработчики WS в `public/js/app.js`.
- Проблема во вложениях или preview: смотри `server.js`, `forwarding.js`, `messageCopy.js`, `linkPreview.js`.
- Проблема только на клиенте: смотри `public/index.html`, `public/js/app.js`, потом ближайшие feature-скрипты.

## How to add features
- Любой новый видимый UI-текст добавляй сразу на двух языках (`ru` и `en`) через `public/js/i18n.js`: кнопки, заголовки, подсказки, placeholders, aria/title, toast/status, alert/confirm/prompt, контекстные меню и push-тексты. Не добавляй hardcoded visible strings без i18n-ключа.
- Для серверной фичи сначала реши, это:
  - расширение существующего модуля;
  - новый top-level feature-модуль;
  - новая подпапка со своей локальной подсистемой.
- Если появляется новая крупная папка с собственными invariants, добавь рядом локальный `AGENTS.md`.
- Новые маршруты обычно регистрируются в `server.js`, даже если реальная логика вынесена в service/feature module.
- Если фича хранит новое состояние, сначала обнови schema в `db.js` или подпапочном `schema.js`, затем обнови hydration/broadcast/client rendering.
- Во фронтенде не вводи bundler-only решения: проект ожидает plain static JS, globals и script load order.

## Backup / Restore contract
- Любая новая фича, которая добавляет runtime-состояние, должна быть явно учтена в backup/export/restore. Это касается SQLite-таблиц, файлов в `uploads/` или других runtime-папках, серверных секретов, зашифрованных ключей, локальных настроек, очередей, медиа, индексов, кэшей, моделей и внешних helper-конфигов.
- Если данные фичи лежат в SQLite, они автоматически попадут в `bananza.db`, но агент все равно обязан проверить restore-сценарий: миграции должны проходить после восстановления, recovery-admin не должен ломать данные, а backup-БД должна открываться и проходить `PRAGMA integrity_check`.
- Если фича хранит файлы вне SQLite, агент обязан решить одно из двух: включить эти файлы в архив или явно добавить их в `backup-manifest.json` как excluded/manual external dependency. Нельзя молча добавлять новую runtime-папку, которую backup игнорирует.
- Если фича хранит секреты или encrypted settings, агент обязан проверить связку с `.secret`: backup должен включать нужный секретный материал или manifest должен объяснять, что его надо хранить отдельно. Зашифрованные ключи после restore должны расшифровываться.
- `.env` по умолчанию не архивируется. Если новая фича зависит от env-переменных, добавь их в `.env.example` и явно упомяни в manifest/документации, что это ручная external runtime config.
- Restore не должен заменять открытую SQLite-БД на горячую. Для runtime DB/files используй существующий pending-restore flow: staged workspace, rollback, `restore-pending/`, применение на старте до `require('./db')`.
- При добавлении persisted-фичи обнови тесты backup/restore: archive contents/exclusions, manifest, preview/apply, rollback/pending restore, валидность SQLite и наличие/расшифровку секретов без вывода самих значений.

## Gotchas
- Не создавай `AGENTS.md` в runtime/vendor директориях: `.git/`, `node_modules/`, `uploads/`, `voice/models/`, `voice/test-assets/` и аналогичных.
- В проекте много stateful связей между сервером и клиентом; изменения message payload часто требуют синхронных правок в server hydration, WS dispatch и UI rendering.
- `server.js` большой и является реальной точкой композиции. Не предполагай, что маршрут уже “где-то отдельно”, пока не проверишь этот файл.
- `public/js/app.js` очень большой и держит существенную часть клиентского состояния. Локальная правка в UI может задевать scroll restore, cache, WS recovery и composer state.
- AI, voice и video notes уже имеют собственные подпапки и локальные правила. Для работы в них читай дочерние `AGENTS.md`.

## Verify
- Базовые команды:
  - `npm start`
  - `npm run dev`
  - `npm test`
- Перед завершением задачи проверь:
  - не затронуты ли SQL/schema assumptions;
  - не сломан ли script/style load order в `public/index.html`;
  - если менялся payload сообщения, сервер и клиент используют одну и ту же форму данных;
  - если добавлялось новое persisted/runtime-состояние, обновлены `backup.js`, `backup-manifest.json`/restore-preview поведение и backup/restore тесты;
  - если добавлена новая подсистема, у нее есть понятная точка входа и при необходимости локальный `AGENTS.md`.
