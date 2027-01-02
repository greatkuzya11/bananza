const test = require('node:test');
const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const { initTelegramTranscriptionSchema } = require('../../telegramTranscription/schema');
const {
  DEFAULT_SETTINGS,
  normalizeAllowedUserIds,
  createBot,
  updateBot,
  listBots,
  readBot,
  getBotToken,
  sanitizeBot,
  buildProviderSettings,
  providerReadiness,
} = require('../../telegramTranscription/settings');
const { extractTelegramAudio, extractTelegramImage, splitUnicodeText } = require('../../telegramTranscription/helpers');
const { createTelegramClient } = require('../../telegramTranscription/client');
const { createTelegramTranscriptionFeature, safeErrorMessage } = require('../../telegramTranscription');
const { saveAiSettings, deleteDeepSeekKey } = require('../../ai/settings');
const { setVoiceSettings } = require('../../voice/settings');
const { isFfmpegAvailable } = require('../../voice/ffmpeg');
const { TEST_AUDIO_PATH } = require('../../voice');
const { wav } = require('../support/pcmWav');

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE ai_bot_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  initTelegramTranscriptionSchema(db);
  return db;
}

function fakeApp() {
  const routes = new Map();
  return {
    routes,
    get(route, ...handlers) { routes.set(`GET ${route}`, handlers.at(-1)); },
    put(route, ...handlers) { routes.set(`PUT ${route}`, handlers.at(-1)); },
    post(route, ...handlers) { routes.set(`POST ${route}`, handlers.at(-1)); },
    delete(route, ...handlers) { routes.set(`DELETE ${route}`, handlers.at(-1)); },
  };
}

function setSettings(db, incoming, secret) {
  return createBot(db, {
    ...incoming,
    name: incoming.name || 'Test Telegram bot',
    transcription_enabled: incoming.enabled ?? incoming.transcription_enabled ?? false,
  }, secret);
}

async function startTestPoller(t, getUpdates) {
  const db = createDb();
  const bot = setSettings(db, { enabled: true, bot_token: '123456:test' }, 'secret');
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, secret: 'secret',
    fetchImpl: async (url, { signal }) => {
      if (url.endsWith('/getWebhookInfo')) return Response.json({ ok: true, result: {} });
      return getUpdates(signal);
    },
  });
  t.after(() => {
    feature.stop();
    db.close();
  });
  await feature.start(bot.id);
  return { feature, bot };
}

test('Telegram polling isolates repeated requests and releases expired retry timers', { timeout: 5000 }, async (t) => {
  const signals = [];
  const { feature } = await startTestPoller(t, (signal) => {
    signals.push(signal);
    if (signals.length <= 2) {
      return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 0.001 } });
    }
    if (signals.length <= 202) return Response.json({ ok: true, result: [] });
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  while (signals.length < 203) await sleep(5, undefined, { signal: t.signal });
  assert.equal(new Set(signals).size, signals.length);
  for (const signal of signals.slice(0, -1)) {
    assert.equal(getEventListeners(signal, 'abort').length, 0);
  }
  const active = signals.at(-1);
  assert.equal(active.aborted, false);
  feature.stop();
  assert.equal(active.aborted, true);
  assert.equal(getEventListeners(active, 'abort').length, 0);
});

test('Telegram stop cancels the pending retry after a failed poll', { timeout: 5000 }, async (t) => {
  let pending;
  const { feature, bot } = await startTestPoller(t, (signal) => {
    pending = signal;
    return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 60 } });
  });
  while (feature.getRuntimeState(bot.id).state !== 'backoff') await sleep(5, undefined, { signal: t.signal });
  assert.equal(getEventListeners(pending, 'abort').length, 1);
  feature.stop();
  await sleep(0);
  assert.equal(pending.aborted, true);
  assert.equal(getEventListeners(pending, 'abort').length, 0);
  assert.equal(feature.getRuntimeState(bot.id).state, 'stopped');
});

test('Telegram DeepSeek readiness and draft tests use the shared AI key without saving or testing fallback', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({ app, db, secret: 'secret' });
  feature.stop();
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    calls.push({ url, rotated: init.headers.Authorization === 'Bearer rotated-test-value' });
    if (calls.length > 1) return new Response('private response body', { status: 402 });
    return Response.json({ text: 'Model tested', request_id: 'test', duration_ms: 6037 });
  });
  const admin = () => app.routes.get('GET /api/admin/telegram-bots')({}, { json: data => data });
  const run = () => app.routes.get('POST /api/admin/telegram-bots/test-transcription')({
    body: { active_provider: 'deepseek', deepseek_api_key: 'ignored', fallback_to_openai: true },
  }, {
    status(code) { this.code = code; return this; },
    json(data) { return { ...data, status: this.code || 200 }; },
  });
  assert.equal(admin().providerReadiness.deepseek, false);
  assert.match((await run()).error, /AI settings/);
  saveAiSettings(db, { deepseek_api_key: 'shared-test-value' }, 'secret');
  assert.equal(admin().providerReadiness.deepseek, true);
  assert.doesNotMatch(JSON.stringify(admin()), /shared-test-value|deepseek_key/);
  const result = await run();
  assert.equal(result.status, 200);
  assert.equal(result.provider, 'deepseek');
  assert.equal(result.model, 'deepseek-asr');
  saveAiSettings(db, { deepseek_api_key: 'rotated-test-value' }, 'secret');
  setVoiceSettings(db, { openai_api_key: 'test-openai' }, 'secret');
  const failed = await run();
  assert.match(failed.error, /balance/i);
  assert.doesNotMatch(failed.error, /private response body|test-value/);
  deleteDeepSeekKey(db);
  assert.equal(admin().providerReadiness.deepseek, false);
  assert.equal((await run()).status, 400);
  assert.deepEqual(calls, [
    { url: 'https://api.deepseek.com/v1/tools/asr', rotated: false },
    { url: 'https://api.deepseek.com/v1/tools/asr', rotated: true },
  ]);
  assert.deepEqual(listBots(db), []);
});

function telegramAudioHarness(t, audio = fs.readFileSync(TEST_AUDIO_PATH)) {
  const db = createDb();
  t.after(() => db.close());
  const requests = [];
  const converted = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, secret: 'secret',
    getAiBotFeature: () => ({
      listTelegramImageBots: () => [{ id: 8, name: 'Image bot', provider: 'openai' }],
      transformTextWithContextBot: async ({ text }) => {
        converted.push(text);
        return { text: 'Edited ' + text };
      },
    }),
    fetchImpl: async (url, init) => {
      if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: 'audio.wav' } });
      if (url.endsWith('/audio.wav')) return new Response(audio);
      requests.push(JSON.parse(init.body));
      return Response.json({ ok: true, result: { message_id: 500 + requests.length } });
    },
  });
  feature.stop();
  const enqueue = async (botId, id, type, group = false) => {
    await feature.handleUpdate({
      update_id: id,
      message: {
        message_id: id,
        from: { id: 777, language_code: 'en' },
        chat: group ? { id: -10, type: 'supergroup' } : { id: 777, type: 'private' },
        message_thread_id: group ? 80 : undefined,
        [type]: { file_id: 'file', mime_type: 'audio/wav', file_name: 'test.wav', file_size: audio.length },
      },
    }, {}, botId);
    return db.prepare('SELECT * FROM telegram_transcription_jobs WHERE telegram_bot_id=? AND update_id=?').get(botId, id);
  };
  const saved = job => db.prepare('SELECT * FROM telegram_transcription_jobs WHERE id=?').get(job.id);
  const bot = settings => setSettings(db, {
    bot_token: '123456:test', enabled: true, allowed_user_ids: ['777'], group_transcription_enabled: true,
    active_provider: 'deepseek', ...settings,
  }, 'secret');
  saveAiSettings(db, { deepseek_api_key: 'shared-test-value' }, 'secret');
  return { db, requests, converted, feature, enqueue, saved, bot };
}

test('Telegram workers isolate provider snapshots, topics, credential rotation and fallback per bot', async (t) => {
  const { db, requests, feature, enqueue, saved, bot } = telegramAudioHarness(t);
  const deepseek = bot({ name: 'Shared', fallback_to_openai: true });
  const grok = bot({ name: 'Grok', active_provider: 'grok' });
  setVoiceSettings(db, {
    active_provider: 'whisper', fallback_to_openai: true, fallback_model: 'speech-to-text',
    openai_api_key: 'test-openai', grok_api_key: 'test-grok',
  }, 'secret');
  const first = await enqueue(deepseek.id, 1, 'voice', true);
  const second = await enqueue(grok.id, 1, 'audio');
  const third = await enqueue(deepseek.id, 2, 'document', true);
  assert.equal(first.transcription_model, 'deepseek-asr');
  assert.equal(second.transcription_model, 'speech-to-text');
  assert.doesNotMatch(first.profile_json, /test-value|api_key|key_encrypted|bot_token/);
  updateBot(db, deepseek.id, { active_provider: 'vosk', fallback_to_openai: false }, 'secret');
  saveAiSettings(db, { deepseek_api_key: 'rotated-test-value' }, 'secret');
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    const host = new URL(url).hostname;
    calls.push(host);
    if (host === 'api.deepseek.com' && init.headers.Authorization !== 'Bearer rotated-test-value') {
      return new Response(null, { status: 401 });
    }
    return Response.json({ text: host, duration_ms: 6037, request_id: 'test' });
  });
  await feature.processJob(first);
  await feature.processJob(second);
  deleteDeepSeekKey(db);
  await feature.processJob(third);
  assert.deepEqual(calls, ['api.deepseek.com', 'api.x.ai', 'api.openai.com']);
  assert.deepEqual([first, second, third].map(job => saved(job).transcription_provider), ['deepseek', 'grok', 'openai']);
  assert.equal(saved(third).transcription_model, deepseek.openai_model);
  assert.equal(saved(third).transcript_text, 'api.openai.com');
  assert.equal(requests.filter(req => req.message_thread_id === 80 && req.chat_id === '-10').length, 2);
});

test('Telegram sends only a complete five-minute transcript to context and image bots, or retries the original in OpenAI', async (t) => {
  if (!isFfmpegAvailable()) return t.skip('FFmpeg required to split audio');
  const pcm = wav(300 * 8000, 8000);
  const { db, requests, converted, feature, enqueue, saved, bot } = telegramAudioHarness(t, pcm);
  const first = bot({
    image_generation_enabled: true, generate_image_from_transcription: true, image_bot_id: 8,
    context_bot_enabled: true, context_bot_id: 42,
  });
  setVoiceSettings(db, { openai_api_key: 'test-openai', fallback_to_openai: true }, 'secret');
  let part = 0;
  let fail = true;
  let retriedBytes = 0;
  t.mock.method(global, 'fetch', async (url, init) => {
    if (url.startsWith('https://api.openai.com/')) {
      retriedBytes = init.body.get('file').size;
      return Response.json({ text: 'Full retry' });
    }
    part += 1;
    if (fail && part === 2) return new Response('sensitive raw data', { status: 503 });
    return Response.json({ text: 'Part' + part, duration_ms: 10000, request_id: 'test' });
  });
  const interrupted = await enqueue(first.id, 1, 'document');
  await assert.rejects(feature.processJob(interrupted), { name: 'DeepSeekAsrError', code: 'busy' });
  assert.equal(saved(interrupted).transcript_text, null);
  assert.equal(retriedBytes, 0);
  assert.deepEqual(converted, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_image_generation_jobs').get().n, 0);
  assert.doesNotMatch(JSON.stringify(requests), /Part1|sensitive/);
  part = 0;
  fail = false;
  const complete = await enqueue(first.id, 2, 'audio');
  await feature.processJob(complete);
  assert.ok(part >= 3);
  const transcript = Array.from({ length: part }, (_, i) => 'Part' + (i + 1)).join(' ');
  assert.deepEqual(converted, [transcript]);
  assert.equal(saved(complete).transcript_text, 'Edited ' + transcript);
  assert.equal(db.prepare('SELECT prompt_text FROM telegram_image_generation_jobs').get().prompt_text, 'Edited ' + transcript);
  part = 0;
  fail = true;
  const fallback = await enqueue(bot({ fallback_to_openai: true }).id, 1, 'voice');
  await feature.processJob(fallback);
  assert.equal(retriedBytes, pcm.length);
  assert.equal(saved(fallback).transcript_text, 'Full retry');
  assert.equal(saved(fallback).transcription_provider, 'openai');
});

test('Telegram groups automatically queue only authorized audio when the option is enabled', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = createBot(db, {
    name: 'Group transcriber', transcription_enabled: true, allowed_user_ids: ['777'],
    image_generation_enabled: true, generate_image_from_transcription: true, memory_enabled: true,
    universal_enabled: true, ignore_unsupported_messages: false,
  }, 'secret');
  const feature = createTelegramTranscriptionFeature({ app: fakeApp(), db, secret: 'secret', getAiBotFeature: () => null });
  feature.stop();
  const replies = [];
  const client = { sendMessage: async (...args) => { replies.push(args); return { message_id: 900 }; } };
  let updateId = 0;
  const send = async (content, chat = { id: -123, type: 'group' }) => {
    const update = { update_id: ++updateId, message: {
      message_id: 10, chat, from: { id: 777, language_code: 'en' }, ...content,
    } };
    await feature.handleUpdate(update, client, bot.id);
    return update;
  };
  const voice = { voice: { file_id: 'group-voice', file_size: 100, duration: 6 } };
  await send(voice);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_transcription_jobs').get().n, 0);
  assert.deepEqual(replies, []);
  updateBot(db, bot.id, { group_transcription_enabled: true }, 'secret');
  const first = await send(voice);
  await feature.handleUpdate(first, client, bot.id);
  await send({ ...voice, message_thread_id: 45 }, { id: -100456, type: 'supergroup' });
  await send({ audio: { file_id: 'group-audio', mime_type: 'audio/mpeg', file_size: 100 }, message_id: 11 });
  const jobs = db.prepare('SELECT * FROM telegram_transcription_jobs ORDER BY id').all();
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map(job => job.telegram_chat_id), ['-123', '-100456', '-123']);
  assert.equal(jobs[1].telegram_message_thread_id, 45);
  assert.equal(jobs[0].telegram_message_thread_id, null);
  assert.ok(jobs.every(job => JSON.parse(job.profile_json).generate_image_from_transcription === false));
  for (const content of [
    { text: 'hello' }, { text: '/help' }, { text: '@group_bot', reply_to_message: voice },
    { photo: [{ file_id: 'photo' }] }, { sticker: { file_id: 'sticker' } },
    { ...voice, from: { id: 888 } }, { ...voice, from: { id: 777, is_bot: true } },
    { ...voice, sender_chat: { id: -123 } },
  ]) await send(content);
  assert.deepEqual(replies, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_image_generation_jobs').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_transcription_jobs').get().n, 3);
  await send({ ...voice, message_id: 12 });
  assert.match(replies.pop()[1], /queue is busy/i);
  await send({ voice: { file_id: 'big', file_size: 30 * 1024 * 1024 }, message_thread_id: 45 }, { id: -100456, type: 'supergroup' });
  const rejected = replies.pop();
  assert.match(rejected[1], /too large/i);
  assert.equal(rejected[3].messageThreadId, 45);
  updateBot(db, bot.id, { transcription_enabled: false }, 'secret');
  await send(voice);
  assert.deepEqual(replies, []);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(bot.id).next_update_id, updateId + 1);
});

test('Telegram transcript recovery delivers every chunk in the original group topic', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = createBot(db, { name: 'Group bot', bot_token: '123456:test', transcription_enabled: true,
    group_transcription_enabled: true, allowed_user_ids: ['777'] }, 'secret');
  const transcript = 'Transcribed audio. '.repeat(300).trim();
  db.prepare(`INSERT INTO telegram_transcription_jobs(
    telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
    telegram_message_thread_id, file_id, status, transcript_text
  ) VALUES(?, 1, '-100123', '777', 10, 45, 'voice', 'delivering', ?)`).run(bot.id, transcript);
  const requests = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, secret: 'secret', getAiBotFeature: () => null,
    fetchImpl: async (url, options) => {
      const method = String(url).split('/').at(-1);
      assert.ok(['sendMessage', 'editMessageText'].includes(method));
      requests.push({ method, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 900 } }));
    },
  });
  feature.stop();
  const queued = db.prepare('SELECT * FROM telegram_transcription_jobs').get();
  assert.equal(queued.status, 'queued');
  await feature.processJob(queued);
  for (const { body } of requests.filter(request => request.method === 'sendMessage')) {
    assert.equal(body.chat_id, '-100123');
    assert.equal(body.message_thread_id, 45);
    assert.equal(body.reply_parameters.message_id, 10);
  }
  const output = requests.filter(request => request.method === 'editMessageText' || request.body.text.startsWith('Transcribed'));
  assert.equal(output.map(request => request.body.text).join(' '), transcript);
  assert.equal(db.prepare('SELECT status FROM telegram_transcription_jobs').get().status, 'completed');
});

test('Telegram restart skips acknowledged DeepSeek transcript chunks and never downloads the source again', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = setSettings(db, { bot_token: '123456:test', enabled: true, active_provider: 'deepseek' }, 'secret');
  const transcript = 'A'.repeat(4000) + 'B'.repeat(4000) + 'End';
  db.prepare(`INSERT INTO telegram_transcription_jobs(
    telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id, telegram_message_thread_id,
    file_id, status, status_message_id, transcript_text, transcription_provider, transcription_model, profile_json
  ) VALUES(?, 1, '-100123', '777', 10, 45, 'voice', 'delivering', 77, ?, 'deepseek', 'deepseek-asr', ?)`)
    .run(bot.id, transcript, JSON.stringify({ active_provider: 'deepseek' }));
  const delivered = [];
  let interrupted = false;
  const restart = () => {
    const feature = createTelegramTranscriptionFeature({
      app: fakeApp(), db, secret: 'secret',
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.ok(url.endsWith('/editMessageText') || url.endsWith('/sendMessage'));
        if (url.endsWith('/sendMessage')) assert.equal(body.message_thread_id, 45);
        if (body.text === 'End' && !interrupted) {
          interrupted = true;
          return Response.json({ ok: false, error_code: 400, description: 'Simulated exit' }, { status: 400 });
        }
        delivered.push(body.text);
        return Response.json({ ok: true, result: { message_id: 77 } });
      },
    });
    feature.stop();
    const job = db.prepare('SELECT * FROM telegram_transcription_jobs').get();
    assert.equal(job.status, 'queued');
    db.prepare("UPDATE telegram_transcription_jobs SET status='processing' WHERE id=?").run(job.id);
    return feature.processJob(job);
  };
  await assert.rejects(restart(), /Simulated exit/);
  const { profile_json } = db.prepare('SELECT profile_json FROM telegram_transcription_jobs').get();
  assert.equal(JSON.parse(profile_json).delivered_parts, 2);
  await restart();
  assert.deepEqual(delivered, splitUnicodeText(transcript, 4000));
  assert.equal(db.prepare('SELECT status FROM telegram_transcription_jobs').get().status, 'completed');
});

test('Telegram sends a safe localized error when the shared DeepSeek key is removed before processing', { timeout: 5000 }, async (t) => {
  const db = createDb();
  const bot = setSettings(db, { bot_token: '123456:test', enabled: false, active_provider: 'deepseek' }, 'secret');
  db.prepare(`INSERT INTO telegram_transcription_jobs(
    telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id, file_id, profile_json, language_code
  ) VALUES(?, 1, '777', '777', 10, 'voice', ?, 'ru')`).run(bot.id, JSON.stringify({ active_provider: 'deepseek' }));
  const replies = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, secret: 'secret',
    fetchImpl: async (url, init) => {
      if (url.endsWith('/getFile')) return Response.json({ ok: true, result: { file_path: 'audio.wav' } });
      if (url.endsWith('/audio.wav')) return new Response(fs.readFileSync(TEST_AUDIO_PATH));
      replies.push(JSON.parse(init.body).text);
      return Response.json({ ok: true, result: { message_id: 88 } });
    },
  });
  t.after(() => { feature.stop(); db.close(); });
  const log = t.mock.method(console, 'warn', () => {});
  feature.pumpWorker(bot.id);
  while (log.mock.callCount() === 0) await sleep(5, undefined, { signal: t.signal });
  assert.match(replies.at(-1), /ключа DeepSeek/);
  const failed = db.prepare('SELECT status, error, transcript_text FROM telegram_transcription_jobs').get();
  assert.equal(failed.status, 'error');
  assert.equal(failed.transcript_text, null);
  assert.match(failed.error, /DeepSeek API key/);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /123456:test|audio.wav/);
});

test('Telegram group settings and topic columns migrate idempotently with private-only defaults', (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = createBot(db, { name: 'Existing' }, 'secret');
  db.exec('ALTER TABLE telegram_bots DROP COLUMN group_transcription_enabled');
  db.exec('ALTER TABLE telegram_transcription_jobs DROP COLUMN telegram_message_thread_id');
  initTelegramTranscriptionSchema(db);
  assert.equal(readBot(db, bot.id).group_transcription_enabled, false);
  assert.equal(updateBot(db, bot.id, { group_transcription_enabled: 'true' }, 'secret').group_transcription_enabled, true);
  initTelegramTranscriptionSchema(db);
  assert.equal(readBot(db, bot.id).group_transcription_enabled, true);
  assert.equal(updateBot(db, bot.id, { group_transcription_enabled: 'false' }, 'secret').group_transcription_enabled, false);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
});

test('Telegram quiet mode ignores unrelated messages but keeps audio, commands, and useful errors', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = createBot(db, {
    name: 'Audio only', transcription_enabled: true,
    allowed_user_ids: ['777'], ignore_unsupported_messages: true,
  }, 'secret');
  const feature = createTelegramTranscriptionFeature({ app: fakeApp(), db, secret: 'secret', getAiBotFeature: () => null });
  feature.stop();
  const sent = [];
  const client = { sendMessage: async (_id, text) => { sent.push(text); return { message_id: 99 }; } };
  let updateId = 0;
  const send = (content, userId = 777) => {
    updateId += 1;
    return feature.handleUpdate({ update_id: updateId, message: {
      message_id: updateId, chat: { id: userId, type: 'private' }, from: { id: userId, language_code: 'en' }, ...content,
    } }, client, bot.id);
  };
  for (const content of [
    { text: 'hello' },
    { photo: [{ file_id: 'photo' }], caption: 'edit this' },
    { text: 'edit this', reply_to_message: { photo: [{ file_id: 'photo' }] } },
    { sticker: { file_id: 'sticker' } },
    { video: { file_id: 'video' } },
    { document: { file_id: 'pdf', file_name: 'file.pdf', mime_type: 'application/pdf' } },
    { text: '/unknown' },
  ]) await send(content);
  assert.deepEqual(sent, []);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(bot.id).next_update_id, updateId + 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_image_generation_jobs').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_transcription_jobs').get().n, 0);

  await send({ voice: { file_id: 'voice', file_size: 100 } });
  await send({ audio: { file_id: 'audio', mime_type: 'audio/mpeg', file_size: 100 } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_transcription_jobs').get().n, 2);
  await send({ voice: { file_id: 'too-large', file_size: 30 * 1024 * 1024 } });
  assert.match(sent.pop(), /too large/i);
  await send({ voice: { file_id: 'unauthorized', file_size: 100 } }, 888);
  assert.match(sent.pop(), /not allowed/i);
  await send({ text: '/start' });
  assert.match(sent.pop(), /Telegram ID: 777/);
  await send({ text: '/help' });
  assert.match(sent.pop(), /voice message/i);

  updateBot(db, bot.id, { ignore_unsupported_messages: false }, 'secret');
  await send({ text: 'hello' });
  assert.match(sent.pop(), /Image generation is currently disabled/);
  await send({ sticker: { file_id: 'sticker' } });
  assert.match(sent.pop(), /supported audio file/);
});

test('Telegram quiet mode follows each bot capability including conversation memory', async (t) => {
  const db = createDb();
  t.after(() => db.close());
  const universal = { id: 92, name: 'Universal', provider: 'openai', enabled: true,
    provider_enabled: true, allow_image_generate: true, allow_image_edit: true };
  const bot = createBot(db, {
    name: 'Images', ignore_unsupported_messages: true, image_generation_enabled: true,
    image_bot_id: 91, universal_bot_id: 92, allowed_user_ids: ['777'],
  }, 'secret');
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, secret: 'secret', getAiBotFeature: () => ({
      listTelegramImageBots: () => [{ id: 91, name: 'Painter', allow_image_generate: true }],
      listTelegramUniversalBots: () => [universal], getTelegramUniversalBotSnapshot: () => universal,
    }),
  });
  feature.stop();
  const sent = [];
  let updateId = 0;
  const send = (content) => feature.handleUpdate({ update_id: ++updateId, message: {
    message_id: updateId, chat: { id: 777, type: 'private' }, from: { id: 777, language_code: 'en' }, ...content,
  } }, { sendMessage: async (_id, text) => { sent.push(text); return { message_id: 99 }; } }, bot.id);
  await send({ voice: { file_id: 'voice' } });
  await send({ photo: [{ file_id: 'photo' }], caption: 'edit' });
  assert.deepEqual(sent, []);
  await send({ text: 'Draw a cat' });
  assert.equal(db.prepare('SELECT operation_kind FROM telegram_image_generation_jobs').get().operation_kind, 'image_generate');
  db.prepare('DELETE FROM telegram_image_generation_jobs').run();
  updateBot(db, bot.id, { image_generation_enabled: false, universal_enabled: true }, 'secret');
  await send({ text: 'no text capability yet' });
  assert.deepEqual(sent, []);
  await send({ photo: [{ file_id: 'photo' }] });
  assert.match(sent.pop(), /instruction/);
  await send({ photo: [{ file_id: 'photo' }], caption: 'make it blue' });
  assert.equal(db.prepare('SELECT operation_kind FROM telegram_image_generation_jobs').get().operation_kind, 'universal_edit');
  db.prepare('DELETE FROM telegram_image_generation_jobs').run();
  updateBot(db, bot.id, { memory_enabled: true }, 'secret');
  await send({ text: 'Remember my name' });
  assert.equal(db.prepare('SELECT operation_kind FROM telegram_image_generation_jobs').get().operation_kind, 'conversation');
});

test('Telegram quiet setting migrates existing bots with legacy behavior and normalizes persisted values', (t) => {
  const db = createDb();
  t.after(() => db.close());
  const bot = createBot(db, { name: 'Existing bot' }, 'secret');
  db.exec('ALTER TABLE telegram_bots DROP COLUMN ignore_unsupported_messages');
  initTelegramTranscriptionSchema(db);
  assert.equal(readBot(db, bot.id).ignore_unsupported_messages, false);
  assert.equal(updateBot(db, bot.id, { ignore_unsupported_messages: 'true' }, 'secret').ignore_unsupported_messages, true);
  initTelegramTranscriptionSchema(db);
  assert.equal(readBot(db, bot.id).ignore_unsupported_messages, true);
  assert.equal(updateBot(db, bot.id, { ignore_unsupported_messages: 'false' }, 'secret').ignore_unsupported_messages, false);
});

test('Telegram settings encrypt token, normalize allowlist, and keep provider profile independent', () => {
  const db = createDb();
  const saved = setSettings(db, {
    enabled: true,
    bot_token: '123456:telegram-secret',
    allowed_user_ids: '900\n100, 900;bad',
    active_provider: 'openai',
    openai_model: 'gpt-4o-transcribe',
    openai_language: 'en',
    context_bot_enabled: true,
    context_bot_id: '42',
    image_generation_enabled: true,
    image_bot_id: '77',
    universal_enabled: true,
    universal_bot_id: '88',
    max_file_size_bytes: 100 * 1024 * 1024,
  }, 'server-secret');

  assert.deepEqual(saved.allowed_user_ids, ['100', '900']);
  assert.equal(getBotToken(db, 'server-secret'), '123456:telegram-secret');
  assert.equal(sanitizeBot(saved).has_bot_token, true);
  assert.equal(Object.hasOwn(sanitizeBot(saved), 'bot_token_encrypted'), false);
  assert.equal(saved.max_file_size_bytes, 20 * 1024 * 1024);
  assert.equal(saved.image_generation_enabled, true);
  assert.equal(saved.image_bot_id, 77);
  assert.equal(saved.universal_enabled, true);
  assert.equal(saved.universal_bot_id, 88);
  assert.equal(saved.generate_image_from_transcription, false);

  const chained = setSettings(db, {
    enabled: true,
    image_generation_enabled: true,
    generate_image_from_transcription: true,
  }, 'server-secret');
  assert.equal(chained.generate_image_from_transcription, true);
  const disabledPrerequisite = setSettings(db, {
    enabled: true,
    image_generation_enabled: false,
    generate_image_from_transcription: true,
  }, 'server-secret');
  assert.equal(disabledPrerequisite.generate_image_from_transcription, false);

  const provider = buildProviderSettings(saved, {
    active_provider: 'whisper',
    openai_model: 'voice-model',
    fallback_model: 'ggml-base.bin',
    openai_language: 'ru',
    openai_key_encrypted: 'shared',
    whisper_helper_url: 'http://127.0.0.1:2701',
  });
  assert.equal(provider.active_provider, 'openai');
  assert.equal(provider.openai_model, 'gpt-4o-transcribe');
  assert.equal(provider.fallback_model, '');
  assert.equal(provider.openai_language, 'en');
  assert.equal(provider.openai_key_encrypted, 'shared');
  const unavailableLocal = providerReadiness(saved, {
    whisper_helper_url: 'http://127.0.0.1:2701',
    vosk_helper_url: 'http://127.0.0.1:2700',
  }, { hasFfmpeg: false, hasOpenAIKey: true, hasGrokKey: false });
  assert.equal(unavailableLocal.whisper, false);
  assert.equal(unavailableLocal.vosk, false);
  assert.equal(unavailableLocal.ffmpeg, false);
  assert.equal(unavailableLocal.openai, true);
  db.close();
});

test('Telegram allowlist and media helpers accept intended audio only', () => {
  assert.deepEqual(normalizeAllowedUserIds(['2', 1, '2', '-1', 'hello']), ['1', '2']);
  const voice = extractTelegramAudio({ message_id: 7, voice: { file_id: 'voice-id', file_size: 123, duration: 4 } });
  assert.equal(voice.extension, '.ogg');
  assert.equal(voice.mime_type, 'audio/ogg');

  const audioDocument = extractTelegramAudio({
    message_id: 8,
    document: { file_id: 'doc-id', file_name: 'recording.M4A', mime_type: 'application/octet-stream' },
  });
  assert.equal(audioDocument.extension, '.m4a');
  assert.equal(extractTelegramAudio({ document: { file_id: 'pdf', file_name: 'x.pdf', mime_type: 'application/pdf' } }), null);
  assert.equal(extractTelegramAudio({ video_note: { file_id: 'video' } }), null);

  const largestPhoto = extractTelegramImage({
    photo: [
      { file_id: 'small-photo', file_unique_id: 'small', file_size: 50, width: 100, height: 100 },
      { file_id: 'large-photo', file_unique_id: 'large', file_size: 500, width: 1000, height: 1000 },
    ],
  });
  assert.equal(largestPhoto.file_id, 'large-photo');
  assert.equal(largestPhoto.mime_type, 'image/jpeg');
  assert.equal(largestPhoto.file_size, 500);

  const webpDocument = extractTelegramImage({
    document: {
      file_id: 'webp-doc', file_unique_id: 'webp', file_name: 'source.WEBP',
      mime_type: 'application/octet-stream', file_size: 700,
    },
  });
  assert.equal(webpDocument.mime_type, 'image/webp');
  assert.equal(webpDocument.file_name, 'source.WEBP');
  assert.equal(extractTelegramImage({
    document: { file_id: 'pdf', file_name: 'source.pdf', mime_type: 'application/pdf' },
  }), null);
});

test('Telegram text splitter preserves Unicode and stays within limits', () => {
  const source = `${'Привет 👋 '.repeat(700)}\n${'second '.repeat(700)}`.trim();
  const chunks = splitUnicodeText(source, 4000);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => Array.from(chunk).length <= 4000));
  assert.equal(chunks.join(' ').replace(/\s+/g, ' ').trim(), source.replace(/\s+/g, ' ').trim());
  assert.ok(chunks.every((chunk) => !chunk.includes('\uFFFD')));
});

test('Telegram client enforces actual streamed download size', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-client-test-'));
  const destination = path.join(tempDir, 'audio.ogg');
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const token = 'secret-token';
  const client = createTelegramClient(token, {
    fetchImpl: async (url) => {
      assert.ok(String(url).includes(token));
      return new Response(new Uint8Array(12), { status: 200 });
    },
  });

  await assert.rejects(() => client.downloadFile('voice/file.ogg', destination, 10), /configured limit/);
  assert.equal(fs.existsSync(destination), false);
  assert.doesNotMatch(safeErrorMessage(new Error(`failed https://api.telegram.org/bot${token}/getMe`)), new RegExp(token));
});

test('Telegram client uploads generated images with multipart form data', async () => {
  const requests = [];
  const client = createTelegramClient('secret-token', {
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 15 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  await client.sendPhoto('777', Buffer.from('image-bytes'), {
    fileName: 'result.png',
    mimeType: 'image/png',
    replyToMessageId: 9,
    caption: 'Transcript text',
  });
  assert.match(requests[0].url, /\/sendPhoto$/);
  assert.ok(requests[0].options.body instanceof FormData);
  assert.equal(requests[0].options.body.get('chat_id'), '777');
  assert.deepEqual(JSON.parse(requests[0].options.body.get('reply_parameters')), { message_id: 9 });
  assert.equal(requests[0].options.body.get('photo').name, 'result.png');
  assert.equal(requests[0].options.body.get('caption'), 'Transcript text');
});

test('Telegram update is persisted with cursor before worker execution and duplicate is ignored', async () => {
  const db = createDb();
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    enabled: true,
    allowed_user_ids: ['777'],
    active_provider: 'whisper',
  }, 'server-secret');
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({
    app,
    db,
    auth: (_req, _res, next) => next(),
    adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    getAiBotFeature: () => null,
  });
  feature.stop();

  const sent = [];
  const client = {
    async sendMessage(chatId, text, replyTo) {
      sent.push({ chatId, text, replyTo });
      return { message_id: 99 };
    },
  };
  const update = {
    update_id: 55,
    message: {
      message_id: 9,
      chat: { id: 777, type: 'private' },
      from: { id: 777, username: 'voice_user', first_name: 'Voice', last_name: 'User', language_code: 'ru' },
      voice: { file_id: 'voice-file', file_unique_id: 'unique', file_size: 1024, duration: 2 },
    },
  };
  await feature.handleUpdate(update, client);
  await feature.handleUpdate(update, client);

  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM telegram_transcription_jobs').get().count, 1);
  const job = db.prepare('SELECT * FROM telegram_transcription_jobs').get();
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(job.telegram_bot_id).next_update_id, 56);
  assert.equal(job.status, 'queued');
  assert.equal(job.telegram_user_id, '777');
  assert.equal(job.telegram_user_username, 'voice_user');
  assert.equal(job.telegram_user_display_name, 'Voice User');
  assert.equal(sent.length, 0);
  db.close();
});

test('Telegram text prompt is persisted once for the selected image bot before worker execution', async () => {
  const db = createDb();
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    image_generation_enabled: true,
    image_bot_id: 91,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({
    app,
    db,
    auth: (_req, _res, next) => next(),
    adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    getAiBotFeature: () => ({
      listTelegramImageBots: () => [{
        id: 91,
        name: 'Painter',
        provider: 'openai',
        image_model: 'gpt-image-2',
        enabled: true,
        provider_enabled: true,
        allow_image_generate: true,
      }],
    }),
  });
  feature.stop();
  const update = {
    update_id: 90,
    message: {
      message_id: 12,
      text: 'Нарисуй банан на синем фоне',
      chat: { id: 777, type: 'private' },
      from: { id: 777, username: 'prompt_user', first_name: 'Prompt', last_name: 'User', language_code: 'ru' },
    },
  };
  const client = { async sendMessage() { return { message_id: 13 }; } };
  await feature.handleUpdate(update, client);
  await feature.handleUpdate(update, client);

  const rows = db.prepare('SELECT * FROM telegram_image_generation_jobs').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].prompt_text, 'Нарисуй банан на синем фоне');
  assert.equal(rows[0].telegram_user_username, 'prompt_user');
  assert.equal(rows[0].telegram_user_display_name, 'Prompt User');
  assert.equal(rows[0].image_bot_id, 91);
  assert.equal(JSON.parse(rows[0].image_bot_profile_json).image_model, 'gpt-image-2');
  assert.equal(rows[0].status, 'queued');
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(rows[0].telegram_bot_id).next_update_id, 91);
  db.close();
});

test('Telegram classic image bot owns plain text while universal accepts caption and reply edits', async () => {
  const db = createDb();
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    image_generation_enabled: true,
    image_bot_id: 91,
    universal_enabled: true,
    universal_bot_id: 92,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const universalBot = {
    id: 92,
    name: 'Universal Painter',
    provider: 'openai',
    image_model: 'gpt-image-2',
    enabled: true,
    provider_enabled: true,
    allow_image_generate: true,
    allow_image_edit: true,
  };
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db,
    auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    getAiBotFeature: () => ({
      listTelegramImageBots: () => [{ id: 91, name: 'Classic Painter', allow_image_generate: true }],
      listTelegramUniversalBots: () => [universalBot],
      getTelegramUniversalBotSnapshot: () => ({ ...universalBot, snapshot_marker: 'accepted-now' }),
    }),
  });
  feature.stop();
  const client = { async sendMessage() { return { message_id: 500 }; } };
  const baseMessage = {
    chat: { id: 777, type: 'private' },
    from: { id: 777, username: 'universal_user', language_code: 'en' },
  };

  await feature.handleUpdate({
    update_id: 501,
    message: { ...baseMessage, message_id: 51, text: 'generate a banana city' },
  }, client);
  await feature.handleUpdate({
    update_id: 502,
    message: {
      ...baseMessage,
      message_id: 52,
      caption: 'make the background blue',
      photo: [
        { file_id: 'small', file_unique_id: 'small-u', file_size: 100, width: 100, height: 100 },
        { file_id: 'large', file_unique_id: 'large-u', file_size: 1000, width: 1000, height: 1000 },
      ],
    },
  }, client);
  await feature.handleUpdate({
    update_id: 503,
    message: {
      ...baseMessage,
      message_id: 53,
      text: 'add sunglasses',
      reply_to_message: {
        message_id: 49,
        document: {
          file_id: 'reply-png', file_unique_id: 'reply-u', file_name: 'previous.png',
          mime_type: 'image/png', file_size: 2000,
        },
      },
    },
  }, client);

  const jobs = db.prepare('SELECT * FROM telegram_image_generation_jobs ORDER BY update_id').all();
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].operation_kind, 'image_generate');
  assert.equal(jobs[0].image_bot_id, 91);
  assert.equal(jobs[0].source_file_id, null);
  assert.equal(jobs[1].operation_kind, 'universal_edit');
  assert.equal(JSON.parse(jobs[1].image_bot_profile_json).snapshot_marker, 'accepted-now');
  assert.equal(jobs[1].prompt_text, 'make the background blue');
  assert.equal(jobs[1].source_file_id, 'large');
  assert.equal(jobs[1].source_file_unique_id, 'large-u');
  assert.equal(jobs[1].source_mime_type, 'image/jpeg');
  assert.equal(jobs[2].operation_kind, 'universal_edit');
  assert.equal(jobs[2].prompt_text, 'add sunglasses');
  assert.equal(jobs[2].source_file_id, 'reply-png');
  assert.equal(jobs[2].source_file_name, 'previous.png');
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state LIMIT 1').get().next_update_id, 504);
  db.close();
});

test('Telegram universal edit rejects missing instructions, oversized sources, and Grok WEBP', async () => {
  const db = createDb();
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    universal_enabled: true,
    universal_bot_id: 93,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const grokBot = {
    id: 93, name: 'Grok Editor', provider: 'grok', image_model: 'grok-imagine-image',
    enabled: true, provider_enabled: true, allow_image_generate: true, allow_image_edit: true,
  };
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db,
    auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    getAiBotFeature: () => ({ listTelegramUniversalBots: () => [grokBot] }),
  });
  feature.stop();
  const sent = [];
  const client = {
    async sendMessage(_chatId, text) { sent.push(text); return { message_id: 700 }; },
  };
  const base = {
    chat: { id: 777, type: 'private' }, from: { id: 777, language_code: 'en' },
  };
  await feature.handleUpdate({
    update_id: 700,
    message: { ...base, message_id: 70, text: 'generate without classic bot' },
  }, client);
  await feature.handleUpdate({
    update_id: 701,
    message: { ...base, message_id: 71, photo: [{ file_id: 'no-instruction', file_size: 100 }] },
  }, client);
  await feature.handleUpdate({
    update_id: 702,
    message: {
      ...base, message_id: 72, caption: 'edit it',
      document: { file_id: 'large-png', file_name: 'large.png', mime_type: 'image/png', file_size: 20 * 1024 * 1024 + 1 },
    },
  }, client);
  await feature.handleUpdate({
    update_id: 703,
    message: {
      ...base, message_id: 73, caption: 'edit it',
      document: { file_id: 'webp', file_name: 'source.webp', mime_type: 'image/webp', file_size: 100 },
    },
  }, client);

  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM telegram_image_generation_jobs').get().count, 0);
  assert.match(sent[0], /generation is currently disabled/i);
  assert.match(sent[1], /instruction/i);
  assert.match(sent[2], /20 MB/i);
  assert.match(sent[3], /does not support/i);
  db.close();
});

test('Telegram universal edit downloads the queued source and invokes AI from its snapshot', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-universal-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    bot_token: '123456:universal-worker-token',
    universal_enabled: true,
    universal_bot_id: 92,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const universalBot = {
    id: 92, name: 'Universal Painter', provider: 'openai', image_model: 'gpt-image-2',
    enabled: true, provider_enabled: true, allow_image_generate: true, allow_image_edit: true,
  };
  const sourceBytes = Buffer.from('queued-source-image');
  let universalArgs = null;
  const telegramCalls = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db,
    auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret', uploadsDir,
    getAiBotFeature: () => ({
      listTelegramUniversalBots: () => [universalBot],
      getTelegramUniversalBotSnapshot: () => ({ ...universalBot, snapshot_marker: 'stable' }),
      async runTelegramUniversalImage(args) {
        universalArgs = args;
        return {
          buffer: Buffer.from('edited-image'), mimeType: 'image/png', filename: 'edited.png',
          provider: 'openai', model: 'gpt-image-2',
        };
      },
    }),
    fetchImpl: async (url, options) => {
      const requestUrl = String(url);
      telegramCalls.push({ url: requestUrl, options });
      if (/\/getFile$/.test(requestUrl)) {
        return new Response(JSON.stringify({ ok: true, result: { file_path: 'photos/source.jpg' } }), { status: 200 });
      }
      if (/\/file\/bot/.test(requestUrl)) return new Response(sourceBytes, { status: 200 });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 600 } }), { status: 200 });
    },
  });
  feature.stop();
  await feature.handleUpdate({
    update_id: 601,
    message: {
      message_id: 61,
      caption: 'turn it into a poster',
      chat: { id: 777, type: 'private' },
      from: { id: 777, language_code: 'en' },
      photo: [{ file_id: 'source-file', file_unique_id: 'source-unique', file_size: sourceBytes.length }],
    },
  }, { async sendMessage() { return { message_id: 62 }; } });

  const queued = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=601').get();
  await feature.processImageJob(queued);

  const completed = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=601').get();
  assert.equal(completed.status, 'completed');
  assert.equal(completed.operation_kind, 'universal_edit');
  assert.equal(universalArgs.botId, 92);
  assert.equal(universalArgs.prompt, 'turn it into a poster');
  assert.equal(universalArgs.botSnapshot.snapshot_marker, 'stable');
  assert.equal(universalArgs.sourceImage.mimeType, 'image/jpeg');
  assert.deepEqual(universalArgs.sourceImage.buffer, sourceBytes);
  assert.equal(fs.existsSync(path.join(uploadsDir, completed.stored_image_path)), true);
  assert.ok(telegramCalls.some((call) => /\/getFile$/.test(call.url)));
  assert.ok(telegramCalls.some((call) => /\/file\/bot/.test(call.url)));
  assert.ok(telegramCalls.some((call) => /\/sendPhoto$/.test(call.url)));
  db.close();
});

test('Telegram image worker stores the completed image, sends photo, and clears only transient payloads', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-history-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    bot_token: '123456:image-worker-token',
    image_generation_enabled: true,
    image_bot_id: 91,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const telegramCalls = [];
  let generationCalls = 0;
  let generationArgs = null;
  const imageBot = {
    id: 91,
    name: 'Painter',
    provider: 'openai',
    image_model: 'gpt-image-2',
    enabled: true,
    provider_enabled: true,
    allow_image_generate: true,
  };
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(),
    db,
    auth: (_req, _res, next) => next(),
    adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    uploadsDir,
    getAiBotFeature: () => ({
      listTelegramImageBots: () => [imageBot],
      async generateTelegramImage(args) {
        generationCalls += 1;
        generationArgs = args;
        return {
          buffer: Buffer.from('generated-png'),
          mimeType: 'image/png',
          filename: 'generated.png',
          provider: 'openai',
          model: 'gpt-image-2',
        };
      },
    }),
    fetchImpl: async (url, options) => {
      telegramCalls.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 200 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  feature.stop();
  await feature.handleUpdate({
    update_id: 101,
    message: {
      message_id: 22,
      text: 'banana poster',
      chat: { id: 777, type: 'private' },
      from: { id: 777, language_code: 'en' },
    },
  }, { async sendMessage() { return { message_id: 23 }; } });

  const queued = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=101').get();
  await feature.processImageJob(queued);

  const completed = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=101').get();
  assert.equal(generationCalls, 1);
  assert.equal(generationArgs.botSnapshot.image_model, 'gpt-image-2');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.prompt_text, 'banana poster');
  assert.equal(completed.image_data, null);
  assert.match(completed.stored_image_path, new RegExp(`^telegram/${completed.telegram_bot_id}/[a-f0-9-]+\\.png$`));
  assert.equal(fs.existsSync(path.join(uploadsDir, completed.stored_image_path)), true);
  assert.equal(completed.generation_provider, 'openai');
  assert.equal(completed.generation_model, 'gpt-image-2');
  assert.ok(telegramCalls.some((call) => /\/sendMessage$/.test(call.url)));
  assert.ok(telegramCalls.some((call) => /\/sendPhoto$/.test(call.url)));
  assert.ok(telegramCalls.some((call) => /\/deleteMessage$/.test(call.url)));
  db.close();
});

test('Telegram transcription hands off to image generation and sends transcript as photo caption', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-history-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  const bot = setSettings(db, {
    ...DEFAULT_SETTINGS,
    bot_token: '123456:combined-worker-token',
    enabled: true,
    image_generation_enabled: true,
    generate_image_from_transcription: true,
    image_bot_id: 91,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const imageBot = { id: 91, name: 'Painter', provider: 'openai', image_model: 'gpt-image-2' };
  const transcript = 'A banana in a blue room '.repeat(70).trim();
  db.prepare(`
    INSERT INTO telegram_transcription_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      file_id, profile_json, status, transcript_text, transcription_provider, transcription_model
    ) VALUES(?, 303, '777', '777', 44, 'audio-file', ?, 'queued', ?, 'openai', 'gpt-4o-mini-transcribe')
  `).run(bot.id, JSON.stringify({
    generate_image_from_transcription: true,
    image_bot_id: imageBot.id,
    image_bot_name: imageBot.name,
    image_bot_profile: imageBot,
  }), transcript);
  const telegramCalls = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db,
    auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    uploadsDir,
    getAiBotFeature: () => ({
      async generateTelegramImage(args) {
        assert.equal(args.prompt, transcript);
        assert.equal(args.botSnapshot.image_model, 'gpt-image-2');
        assert.equal(args.allowLongPrompt, true);
        return { buffer: Buffer.from('combined-image'), mimeType: 'image/png', filename: 'combined.png' };
      },
    }),
    fetchImpl: async (url, options) => {
      telegramCalls.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 304 } }), { status: 200 });
    },
  });
  feature.stop();

  await feature.processJob(db.prepare('SELECT * FROM telegram_transcription_jobs').get());
  const imageJob = db.prepare('SELECT * FROM telegram_image_generation_jobs').get();
  assert.equal(imageJob.source_transcription_job_id, 1);
  assert.equal(imageJob.prompt_text, transcript);
  assert.equal(db.prepare('SELECT status FROM telegram_transcription_jobs WHERE id=1').get().status, 'completed');

  await feature.processImageJob(imageJob);
  const photo = telegramCalls.find((call) => /\/sendPhoto$/.test(call.url));
  assert.ok(photo);
  assert.ok(Array.from(photo.options.body.get('caption')).length <= 1024);
  const sentText = telegramCalls.filter((call) => /\/sendMessage$/.test(call.url))
    .map((call) => JSON.parse(call.options.body).text);
  const deliveredTranscript = [photo.options.body.get('caption'), ...sentText.slice(1)].join(' ')
    .replace(/\s+/g, ' ').trim();
  assert.equal(deliveredTranscript, transcript.replace(/\s+/g, ' ').trim());
  const completed = db.prepare('SELECT * FROM telegram_image_generation_jobs').get();
  assert.equal(completed.status, 'completed');
  assert.equal(completed.prompt_text, transcript);
  assert.equal(completed.image_data, null);
  assert.equal(db.prepare('SELECT transcript_text FROM telegram_transcription_jobs WHERE id=1').get().transcript_text, transcript);
  assert.equal(fs.existsSync(path.join(uploadsDir, completed.stored_image_path)), true);
  db.close();
});

test('Telegram image failure returns the linked transcript and image error', async () => {
  const db = createDb();
  const bot = setSettings(db, { bot_token: '123456:combined-failure-token' }, 'server-secret');
  db.prepare(`
    INSERT INTO telegram_transcription_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id, file_id, status
    ) VALUES(?, 401, '777', '777', 45, 'audio-file', 'completed')
  `).run(bot.id);
  db.prepare(`
    INSERT INTO telegram_image_generation_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      prompt_text, image_bot_id, source_transcription_job_id, status
    ) VALUES(?, 401, '777', '777', 45, 'Recovered transcript', 91, 1, 'processing')
  `).run(bot.id);
  const telegramCalls = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db,
    auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    fetchImpl: async (url, options) => {
      telegramCalls.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 402 } }), { status: 200 });
    },
  });
  feature.stop();
  await feature.failImageJob(db.prepare('SELECT * FROM telegram_image_generation_jobs').get(), new Error('provider unavailable'));

  const messages = telegramCalls.filter((call) => /\/sendMessage$/.test(call.url))
    .map((call) => JSON.parse(call.options.body).text);
  assert.deepEqual(messages, ['Recovered transcript', 'Could not create or send the image. Try again.']);
  assert.equal(db.prepare('SELECT prompt_text FROM telegram_image_generation_jobs').get().prompt_text, 'Recovered transcript');
  db.close();
});

test('Telegram image delivery resumes from stored image without regenerating and falls back to document', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-history-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  setSettings(db, {
    ...DEFAULT_SETTINGS,
    bot_token: '123456:restart-token',
    image_generation_enabled: true,
    image_bot_id: 91,
    allowed_user_ids: ['777'],
  }, 'server-secret');
  const botId = db.prepare('SELECT id FROM telegram_bots LIMIT 1').get().id;
  const storedImagePath = path.posix.join('telegram', String(botId), 'persisted.webp');
  const storedImageFile = path.join(uploadsDir, ...storedImagePath.split('/'));
  fs.mkdirSync(path.dirname(storedImageFile), { recursive: true });
  fs.writeFileSync(storedImageFile, 'persisted-image');
  db.prepare(`
    INSERT INTO telegram_image_generation_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      language_code, prompt_text, image_bot_id, image_bot_name, status,
      status_message_id, image_mime_type, image_file_name, stored_image_path
    ) VALUES((SELECT id FROM telegram_bots LIMIT 1), 202, '777', '777', 33, 'en', 'persisted prompt', 91, 'Painter',
      'delivering', 34, 'image/webp', 'persisted.webp', ?)
  `).run(storedImagePath);
  let generationCalls = 0;
  const telegramCalls = [];
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(),
    db,
    auth: (_req, _res, next) => next(),
    adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
    uploadsDir,
    getAiBotFeature: () => ({
      listTelegramImageBots: () => [],
      async generateTelegramImage() { generationCalls += 1; },
    }),
    fetchImpl: async (url, options) => {
      telegramCalls.push({ url: String(url), options });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 203 } }), { status: 200 });
    },
  });
  feature.stop();

  const recovered = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=202').get();
  assert.equal(recovered.status, 'queued');
  await feature.processImageJob(recovered);

  const completed = db.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=202').get();
  assert.equal(generationCalls, 0);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.prompt_text, 'persisted prompt');
  assert.equal(completed.image_data, null);
  assert.equal(completed.stored_image_path, storedImagePath);
  assert.equal(fs.existsSync(storedImageFile), true);
  assert.ok(telegramCalls.some((call) => /\/sendDocument$/.test(call.url)));
  assert.ok(telegramCalls.every((call) => !/\/sendPhoto$/.test(call.url)));
  db.close();
});

test('Telegram /start returns numeric ID before allowlist authorization', async () => {
  const db = createDb();
  setSettings(db, { name: 'Start bot' }, 'server-secret');
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({
    app,
    db,
    auth: (_req, _res, next) => next(),
    adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret',
  });
  feature.stop();
  const sent = [];
  await feature.handleUpdate({
    update_id: 80,
    message: {
      message_id: 3,
      text: '/start',
      chat: { id: 555, type: 'private' },
      from: { id: 555, language_code: 'en' },
    },
  }, {
    async sendMessage(chatId, text, replyTo) {
      sent.push({ chatId, text, replyTo });
      return { message_id: 4 };
    },
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /555/);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state LIMIT 1').get().next_update_id, 81);
  db.close();
});

test('legacy singleton settings, cursor, and jobs migrate once into the first Telegram bot', () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
    CREATE TABLE telegram_transcription_state(
      id INTEGER PRIMARY KEY, next_update_id INTEGER, last_poll_at TEXT, last_update_at TEXT,
      last_error TEXT, updated_at TEXT
    );
    INSERT INTO telegram_transcription_state VALUES(1, 73, NULL, NULL, NULL, datetime('now'));
    CREATE TABLE telegram_image_generation_jobs(
      id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER NOT NULL UNIQUE,
      telegram_chat_id TEXT NOT NULL, telegram_user_id TEXT NOT NULL, telegram_message_id INTEGER NOT NULL,
      language_code TEXT, prompt_text TEXT, image_bot_id INTEGER NOT NULL, image_bot_name TEXT,
      status TEXT NOT NULL, status_message_id INTEGER, image_data BLOB, image_mime_type TEXT,
      image_file_name TEXT, generation_provider TEXT, generation_model TEXT, error TEXT,
      created_at TEXT, updated_at TEXT, completed_at TEXT,
      UNIQUE(telegram_chat_id, telegram_message_id)
    );
    INSERT INTO telegram_image_generation_jobs(
      update_id, telegram_chat_id, telegram_user_id, telegram_message_id, prompt_text,
      image_bot_id, status, created_at, updated_at
    ) VALUES(72, '777', '777', 4, 'legacy banana', 9, 'queued', datetime('now'), datetime('now'));
  `);
  db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(
    'telegram_transcription_settings',
    JSON.stringify({
      bot_name: 'Legacy Telegram', bot_username: 'legacy_bot', bot_id: '991',
      bot_token_encrypted: 'legacy-ciphertext', bot_token_masked: '123...oken',
      allowed_user_ids: ['777'], enabled: true, image_generation_enabled: true, image_bot_id: 9,
    })
  );

  initTelegramTranscriptionSchema(db);
  initTelegramTranscriptionSchema(db);

  const bots = listBots(db);
  assert.equal(bots.length, 1);
  assert.equal(bots[0].name, 'Legacy Telegram');
  assert.equal(bots[0].telegram_bot_username, 'legacy_bot');
  assert.equal(bots[0].transcription_enabled, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM app_settings WHERE key=?').get('telegram_transcription_settings').count, 0);
  const job = db.prepare('SELECT * FROM telegram_image_generation_jobs').get();
  assert.equal(job.telegram_bot_id, bots[0].id);
  assert.equal(job.telegram_user_username, '');
  assert.equal(job.telegram_user_display_name, '');
  assert.equal(job.stored_image_path, null);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(bots[0].id).next_update_id, 73);
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  db.close();
});

test('two Telegram bots accept the same update and message IDs with isolated cursors and allowlists', async () => {
  const db = createDb();
  const first = setSettings(db, { name: 'First', enabled: true, allowed_user_ids: ['777'] }, 'server-secret');
  const second = setSettings(db, { name: 'Second', enabled: true, allowed_user_ids: ['888'] }, 'server-secret');
  const feature = createTelegramTranscriptionFeature({
    app: fakeApp(), db, auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret', getAiBotFeature: () => null,
  });
  feature.stop();
  const updateFor = (userId) => ({
    update_id: 11,
    message: {
      message_id: 5,
      chat: { id: 500, type: 'private' },
      from: { id: userId, language_code: 'en' },
      voice: { file_id: `voice-${userId}`, file_size: 100, duration: 1 },
    },
  });
  const client = { async sendMessage() { return { message_id: 6 }; } };
  await feature.handleUpdate(updateFor(777), client, first.id);
  await feature.handleUpdate(updateFor(888), client, second.id);

  const jobs = db.prepare('SELECT telegram_bot_id, update_id FROM telegram_transcription_jobs ORDER BY telegram_bot_id').all();
  assert.deepEqual(jobs, [
    { telegram_bot_id: first.id, update_id: 11 },
    { telegram_bot_id: second.id, update_id: 11 },
  ]);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(first.id).next_update_id, 12);
  assert.equal(db.prepare('SELECT next_update_id FROM telegram_bot_state WHERE telegram_bot_id=?').get(second.id).next_update_id, 12);
  db.close();
});

test('Telegram bot admin API sanitizes tokens and guards deletion per owning bot only', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-bot-delete-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  db.pragma('foreign_keys = ON');
  const first = setSettings(db, {
    name: 'Busy bot', bot_token: '111111:first-secret', enabled: false,
  }, 'server-secret');
  const second = setSettings(db, {
    name: 'Idle bot', bot_token: '222222:second-secret', enabled: false,
  }, 'server-secret');
  db.prepare(`
    INSERT INTO telegram_transcription_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id, file_id
    ) VALUES(?, 1, '1', '1', 1, 'voice')
  `).run(first.id);
  const storedImagePath = path.posix.join('telegram', String(second.id), 'delete-me.png');
  const storedImageFile = path.join(uploadsDir, ...storedImagePath.split('/'));
  fs.mkdirSync(path.dirname(storedImageFile), { recursive: true });
  fs.writeFileSync(storedImageFile, 'image');
  db.prepare(`
    INSERT INTO telegram_image_generation_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      prompt_text, image_bot_id, status, stored_image_path
    ) VALUES(?, 8, '8', '8', 8, 'delete history', 9, 'completed', ?)
  `).run(second.id, storedImagePath);
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({
    app, db, auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret', uploadsDir, getAiBotFeature: () => null,
  });
  feature.stop();
  function response() {
    return {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
  }

  const getResponse = response();
  app.routes.get('GET /api/admin/telegram-bots')({}, getResponse);
  assert.equal(getResponse.body.bots.length, 2);
  assert.equal(getResponse.body.bots[0].has_bot_token, true);
  assert.equal(Object.hasOwn(getResponse.body.bots[0], 'bot_token_encrypted'), false);
  assert.doesNotMatch(JSON.stringify(getResponse.body), /first-secret|second-secret/);

  const deleteRoute = app.routes.get('DELETE /api/admin/telegram-bots/:id(\\d+)');
  const idleDelete = response();
  await deleteRoute({ params: { id: String(second.id) } }, idleDelete);
  assert.equal(idleDelete.statusCode, 200);
  assert.equal(readBot(db, second.id), null);
  assert.equal(fs.existsSync(storedImageFile), false);

  const busyDelete = response();
  await deleteRoute({ params: { id: String(first.id) } }, busyDelete);
  assert.equal(busyDelete.statusCode, 409);
  assert.ok(readBot(db, first.id));
  db.close();
});

test('Telegram bot history groups combined jobs, filters users, and clears only terminal jobs and files', async (t) => {
  const db = createDb();
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-telegram-history-api-'));
  t.after(() => fs.rmSync(uploadsDir, { recursive: true, force: true }));
  const bot = setSettings(db, { name: 'History bot', enabled: false }, 'server-secret');
  const imagePath = path.join(uploadsDir, 'telegram', String(bot.id), 'history.png');
  fs.mkdirSync(path.dirname(imagePath), { recursive: true });
  fs.writeFileSync(imagePath, 'history-image');
  db.prepare(`
    INSERT INTO telegram_transcription_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      telegram_user_username, telegram_user_display_name, file_id, status, transcript_text
    ) VALUES(?, 701, '1', '100', 1, 'alice', 'Alice Example', 'voice', 'completed', 'combined transcript')
  `).run(bot.id);
  db.prepare(`
    INSERT INTO telegram_image_generation_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      telegram_user_username, telegram_user_display_name, prompt_text, image_bot_id,
      source_transcription_job_id, status, stored_image_path, image_mime_type
    ) VALUES(?, 702, '1', '100', 1, 'alice', 'Alice Example', 'combined prompt', 9, 1,
      'completed', ?, 'image/png')
  `).run(bot.id, path.posix.join('telegram', String(bot.id), 'history.png'));
  db.prepare(`
    INSERT INTO telegram_image_generation_jobs(
      telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
      telegram_user_username, telegram_user_display_name, prompt_text, image_bot_id, status
    ) VALUES(?, 703, '2', '200', 2, 'bob', 'Bob Example', 'active prompt', 9, 'processing')
  `).run(bot.id);
  const app = fakeApp();
  const feature = createTelegramTranscriptionFeature({
    app, db, uploadsDir, auth: (_req, _res, next) => next(), adminOnly: (_req, _res, next) => next(),
    secret: 'server-secret', getAiBotFeature: () => null,
  });
  feature.stop();
  const response = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const historyRoute = app.routes.get('GET /api/admin/telegram-bots/:id(\\d+)/history');
  const history = response();
  historyRoute({ params: { id: String(bot.id) }, query: { user_id: '100', limit: '1', page: '1' } }, history);
  assert.equal(history.statusCode, 200);
  assert.equal(history.body.total, 1);
  assert.equal(history.body.items[0].kind, 'combined');
  assert.equal(history.body.items[0].transcript_text, 'combined transcript');
  assert.equal(history.body.items[0].prompt_text, 'combined prompt');
  assert.equal(history.body.items[0].has_image, true);
  assert.equal(Object.hasOwn(history.body.items[0], 'stored_image_path'), false);
  assert.deepEqual(history.body.users, [{
    telegram_user_id: '100', telegram_user_username: 'alice', telegram_user_display_name: 'Alice Example', count: 1,
  }, {
    telegram_user_id: '200', telegram_user_username: 'bob', telegram_user_display_name: 'Bob Example', count: 1,
  }]);

  const clearRoute = app.routes.get('DELETE /api/admin/telegram-bots/:id(\\d+)/history');
  const cleared = response();
  await clearRoute({ params: { id: String(bot.id) } }, cleared);
  assert.deepEqual(cleared.body.cleared, { images: 1, transcriptions: 1, files: 1 });
  assert.equal(fs.existsSync(imagePath), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM telegram_image_generation_jobs WHERE status IN (\'queued\', \'processing\')').get().count, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM telegram_transcription_jobs').get().count, 0);
  db.close();
});
