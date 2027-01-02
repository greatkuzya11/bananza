# AGENTS.md for Telegram integrations

## Purpose
- This subtree owns independent Telegram long-polling integrations for audio transcription and text-to-image generation.
- Read the repository root `AGENTS.md` before this file.

## Boundaries
- Telegram updates never create BananZa chats, users, messages, or upload records. Job image bytes are cleared after terminal delivery; optional conversation memory retains its own bounded image copies.
- Bot tokens are encrypted at rest and must never be returned or logged.
- Incoming audio is temporary runtime data and must be removed after each job.
- Every saved Telegram bot owns its encrypted token, allowlist, capability switches, provider selections, update cursor, runtime state, and per-user queue limits.
- Telegram update IDs and chat/message IDs are only unique inside a bot; all deduplication keys and jobs must include `telegram_bot_id`.
- Optional conversation memory lives in `telegram_conversation_messages`, including image bytes. It is scoped by bot/chat/user, defaults to 50 messages (user and assistant), and uses the existing image queue with `operation_kind=conversation`. Answers are persisted before delivery. Clearing/disabling memory increments `memory_revision` so in-flight jobs cannot recreate cleared memory. SQLite backup includes these bytes; no additional runtime directory is needed.
- Polling, webhook conflicts, authentication errors, queues, workers, token changes, and deletion guards are isolated by bot ID.
- Transcription transport is reused from `voice/providers.js`; Telegram owns only its independent provider profile and delivery flow.
- DeepSeek ASR uses the shared encrypted AI key at request time. Never store it in a bot or job profile. The provider is `deepseek`, its fixed model ID is `deepseek-asr`, and the only optional Telegram fallback is OpenAI.

## Runtime contract
- Each bot's polling offset and accepted work are persisted before Telegram updates are acknowledged.
- Transcript delivery resumes from `transcript_text` and the acknowledged part count in `profile_json.delivered_parts`. Preserve the original topic and `profile_json.context_warning` when resuming. Never pass an incomplete transcription to a context or image bot.
- Private chats and explicitly allowed numeric Telegram user IDs may enqueue transcription or image-generation work. When `group_transcription_enabled` is on, groups/supergroups may also enqueue incoming audio from allowed users. Group traffic is transcription-only, without image handoff; other group messages, bots and anonymous/chat senders are silently skipped. Persist `telegram_message_thread_id` on transcription jobs so delivery/recovery stays in the original topic. Channels remain unsupported.
- Long polling is the only supported v1 transport. Existing webhooks may only be removed by the explicit claim action.
- Keep Telegram API errors sanitized: URLs may contain the bot token.

## Verify
- Cover settings encryption, polling deduplication, media validation, download limits, text chunking, restart recovery, and token-safe errors.
- Verify legacy singleton settings migrate exactly once into the first saved bot.
- Verify backup/restore keeps all bot rows and the `.secret` required to decrypt every token.
