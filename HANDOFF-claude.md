# Передача контекста: аудит BananZa (из чата Claude, 2026-11-27)

Пользователь берёт проект на поддержку. Ниже — заключение первичного аудита и план первых задач.
Аудит делался без запуска команд (только чтение файлов): **тесты ещё не прогонялись, `git status` не смотрелся** — начни с этого.

## Первые шаги в Claude Code
1. `git status`, `git log --oneline -20` — понять состояние ветки.
2. `npm install` (если нужно) и `npm test` — зафиксировать, зелёные ли тесты сейчас.
3. Взяться за пункты 1–3 из «Плана» ниже, каждый отдельным коммитом/PR, с тестами.
4. Соблюдать правила из `AGENTS.md` (i18n ru/en для любого видимого текста, backup/restore контракт, plain JS без bundler во фронте).

## Кратко о проекте
- Self-hosted мессенджер: Node + Express + `ws` + `better-sqlite3` (WAL), фронт — plain JS без сборщика (кроме бандла редактора документов через esbuild).
- Фичи: чаты/папки/опросы/реакции/пересылка, звонки (LiveKit), голосовые + STT (Vosk, whisper.cpp), видеокружки, совместные документы (Yjs + ProseMirror), AI-боты (OpenAI, Grok, DeepSeek, Qwen, Yandex, локальный) с режимом «инициативы», web push, карты, погода, backup/restore, Android-обёртка (`android-local/`, в .gitignore).
- Тесты: ~90 файлов `node:test` (unit / integration через sandbox-сервер / dom на jsdom) + ~25 Playwright E2E (`test/e2e/*.pw.js`).
- Деплой: `.github/workflows/deploy.yml` — push в `main` → tar → scp → `rsync --delete` в `/var/www/bananza` → `npm install --omit=dev` → `systemctl restart bananza`.

## Сильные стороны
- Хорошие `AGENTS.md` (корень + локальные в подсистемах).
- Серьёзный тестовый набор.
- Продуманный backup/restore (manifest, pending-restore на старте, rollback, integrity_check).
- Фронт уже модульный (`public/js/app/*`: boot, composition, feature-registry, lazy feature-loader).
- helmet, express-rate-limit, bcrypt, `path.basename` при раздаче uploads, `trust proxy` = 1.

## Риски (по убыванию)
1. **Деплой без тестов** — `deploy.yml` выкатывает любой push в `main` без `npm test`.
2. **`rsync --delete` может удалять runtime-данные** — в exclude нет `.env`, `logs/`, `restore-pending/` (см. `PENDING_RESTORE_DIRNAME` в `backup.js`). Проверить, где на сервере лежит `.env`.
3. **SSRF в `linkPreview.js`** — `fetchPreview` ходит на любой URL из сообщения, `redirect: 'follow'`, нет фильтра приватных/loopback/link-local адресов. Вызывается в `server.js` (~строки 1211, 3360, 3447).
4. **Открытая регистрация, первый пользователь = админ** (`/api/auth/register`, ~строка 1645). Нет флага, чтобы закрыть регистрацию / сделать только по инвайтам.
5. **CSP выключен** (`helmet({ contentSecurityPolicy: false })`), JWT на 30 дней + бессрочные API-токены, отзыв только через блокировку. Любой XSS (кастомный markdown `public/js/app/markdown.js`, `messages/render.js`) = угон аккаунта.
6. **Монолиты**: `ai/index.js` ~517 КБ, `server.js` ~190 КБ / 4700 строк / ~120 маршрутов, `public/js/app/shell/ui-runtime.js` ~157 КБ, `public/js/calls/CallFeature.js` ~173 КБ, `public/css/style.css` ~349 КБ.
7. **Миграции без версий** — в `db.js` ~91 `CREATE/ALTER` с проверками через `PRAGMA table_info`, без `user_version`.
8. **Мусор в рабочей папке**: 6 копий `bananza.db.before-document-image-repair-*`, ~1900 файлов в `test/.runtime/` (sandbox не чистится), `logs/bananza.log` ~10 МБ, `.codex-server-*.err` (старая ошибка `FOREIGN KEY constraint failed` в `videoNotes/storage.js:33` — проверить, исправлена ли). Корневые `.codex-*`, `.vosk-*`, `.voice-*` логи не в `.gitignore` — проверить, не коммитятся ли.
9. Корневой `AGENTS.md` устарел: пишет, что основная клиентская логика в `public/js/app.js`, а там 298 байт — логика в `public/js/app/*`.

## План
1. `deploy.yml`: добавить `npm ci && npm test` до сборки бандла; дописать `.env`, `logs`, `restore-pending` в exclude rsync (+ обновить `.github/workflows/AGENTS.md`).
2. SSRF: в `linkPreview.js` резолвить хост и блокировать loopback/private/link-local/CGNAT/IPv6-ULA, обрабатывать редиректы вручную с проверкой каждого хопа, лимит размера ответа. Тесты в `test/unit`.
3. Флаг регистрации через env (например `BANANZA_REGISTRATION=open|invite|closed`), добавить в `.env.example`, i18n-тексты ru/en, тест в integration.
4. Уборка: очистка `test/.runtime` в sandbox teardown, `.gitignore` для корневых логов, удаление старых копий БД (с подтверждения пользователя).
5. Обновить корневой `AGENTS.md` под реальную структуру фронта.
6. Постепенно: выносить маршруты из `server.js` в модули (admin, uploads, chats), дробить `ai/index.js`; рассмотреть CSP и версионирование миграций.
