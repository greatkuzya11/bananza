'use strict';
const multer = require('multer');
const { defaults, voices, actions, hosted, validate, buildSession, check } = require('./config');
const provider = require('./provider');
const { getDeepSeekKey } = require('../settings');
const { getVoiceSettings } = require('../../voice/settings');
const { transcribeWithDeepSeek } = require('../../voice/providers');

module.exports = function register(services) {
  const { app, db, auth, adminOnly, upLimiter, msgLimiter, getApiKey, getGlobalSettings } = services;
  const store = require('./store')(services);
  const sessions = require('./sessions')(services, store);
  const admin = '/api/admin/openai-voice-bots';
  const base = '/api/voice-sessions/:id';
  const api = () => (services.provider || provider)(getApiKey());
  const dictationKey = () => getDeepSeekKey(db, services.secret);
  const route = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (error) {
      if (error.name === 'DeepSeekAsrError') {
        return res.status(400).json({ code: 'deepseek_asr', error: error.message });
      }
      const code =
        error.liveCode ||
        (['TimeoutError', 'AbortError'].includes(error.name) || error.cause?.code ? 'network' : 'invalid');
      res.status(error.status || 400).json({ error: code, code, param: error.param });
    }
  };
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024, files: 2, fields: 8 },
  });
  const file = (middleware) => (req, res, next) =>
    middleware(req, res, (err) => (err ? res.status(400).json({ code: 'too_large' }) : next()));
  const adminRoute = (method, suffix, ...args) =>
    app[method](admin + suffix, auth, adminOnly, ...args.slice(0, -1), route(args.at(-1)));
  function stats() {
    return db
      .prepare(
        `SELECT s.id,s.bot_name,s.bot_id,s.user_id,u.display_name,s.started,s.ended,s.state,s.duration,s.usage,s.cost,
      (SELECT count(*) FROM ai_voice_tool_calls t WHERE t.session_id=s.id) AS calls
      FROM ai_voice_sessions s LEFT JOIN users u ON u.id=s.user_id ORDER BY started DESC LIMIT 100`
      )
      .all();
  }
  adminRoute('get', '', () => ({
    voices,
    defaults,
    tools: [...hosted, ...Object.keys(actions)],
    available: !!(getGlobalSettings().enabled && getApiKey()),
    has_deepseek_key: Boolean(dictationKey()),
  }));
  adminRoute('get', '/stats', stats);
  adminRoute('get', '/models', async () => {
    const r = await api().request('/models');
    return r.data
      .map((x) => x.id)
      .filter(
        (id) =>
          /^(gpt-[456]|o[134]|ft:gpt-)/.test(id) &&
          !/realtime|audio|transcribe|tts|image|embedding|search-preview/.test(id)
      )
      .sort();
  });
  adminRoute('get', '/voices', () => voices);
  adminRoute(
    'post',
    '/voices',
    upLimiter,
    file(
      upload.fields([
        { name: 'recording', maxCount: 1 },
        { name: 'sample', maxCount: 1 },
      ])
    ),
    async (req) => {
      const { name, prompt, language } = req.body;
      check(name && name.length <= 100);
      const client = api();
      if (prompt) return client.request('/audio/voices', { type: 'prompt', name, prompt, model: 'auto' });
      const recording = req.files.recording?.[0],
        sample = req.files.sample?.[0];
      check(recording && sample && language);
      const form = new FormData();
      form.set('language', language);
      form.set('name', name);
      form.set(
        'recording',
        new Blob([recording.buffer], { type: recording.mimetype }),
        recording.originalname
      );
      const consent = await client.request('/audio/voice_consents', form);
      const voice = new FormData();
      voice.set('name', name);
      voice.set('consent', consent.id);
      voice.set('audio_sample', new Blob([sample.buffer], { type: sample.mimetype }), sample.originalname);
      return client.request('/audio/voices', voice);
    }
  );
  adminRoute('post', '/dictate', upLimiter, file(upload.single('audio')), async (req) => {
    check(req.file);
    const selected = req.body.provider ?? 'openai';
    check(selected === 'openai' || selected === 'deepseek');
    if (selected === 'deepseek') {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      req.res.once('close', cancel);
      try {
        const { text } = await transcribeWithDeepSeek({
          buffer: req.file.buffer,
          getDeepSeekKey: dictationKey,
          settings: { transcription_timeout_ms: getVoiceSettings(db).transcription_timeout_ms },
          signal: controller.signal,
        });
        return { text };
      } finally {
        req.res.off('close', cancel);
      }
    }
    check(req.file.size);
    const form = new FormData();
    form.set('model', 'gpt-4o-mini-transcribe');
    form.set('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);
    return api().request('/audio/transcriptions', form);
  });
  adminRoute('post', '/generate-prompts', msgLimiter, async (req) => {
    const { overall, backend } = validate(req.body);
    check(overall);
    const result = await api().respond({
      model: backend,
      input: overall,
      instructions:
        'Write two complementary prompts in the requested language for a GPT-Live voice agent. voicePrompt: concise speaking style, interruptions, and when to delegate to the backend. instructions: detailed Responses backend rules and tools. Do not promise unavailable actions.',
      text: {
        format: {
          type: 'json_schema',
          name: 'live_prompts',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: { voicePrompt: { type: 'string' }, instructions: { type: 'string' } },
            required: ['voicePrompt', 'instructions'],
          },
        },
      },
    });
    return JSON.parse(result.text);
  });
  // Test unsaved shared fields without writing them or accepting IDs or secrets from the draft.
  function draftProfile(draft) {
    if (!draft) return {};
    const fields = {};
    for (const [key, limit] of Object.entries({ name: 50, style: 1000, tone: 1000, behavior_rules: 8000, speech_patterns: 4000 })) {
      if (typeof draft[key] === 'string') fields[key] = draft[key].trim().slice(0, limit);
    }
    fields.allow_document = draft.allow_document === true;
    fields.allow_image_generate = draft.allow_image_generate === true;
    return fields;
  }
  adminRoute('post', '/configuration', (req) => {
    const draft = draftProfile(req.body.draft);
    const session = buildSession(validate(req.body), {
      userId: req.user.id,
      profile: req.body.draft ? services.voiceProfile(draft) : '',
      canUseTool: (name) => !req.body.draft || store.canUseTool(draft, name),
    });
    delete session.safety_identifier;
    return session;
  });
  adminRoute('post', '/test', msgLimiter, (req) => {
    const current = { id: 0, name: 'Live', credentials: '' };
    if (req.body.botId) {
      const row = db.prepare(`SELECT b.id,b.name,b.style,b.tone,b.behavior_rules,b.speech_patterns,b.allow_image_generate,b.allow_document,v.credentials
        FROM ai_bots b LEFT JOIN ai_voice_bot_settings v ON v.bot_id=b.id
        WHERE b.id=? AND b.provider='openai' AND b.kind IN ('text','universal')`).get(req.body.botId);
      check(row, 'unavailable', 404);
      Object.assign(current, row);
    }
    return sessions.start(req, { ...current, ...draftProfile(req.body.draft), config: validate(req.body.config) }, null, true);
  });
  adminRoute('post', '/sessions/:id/close', (req) => sessions.close(req, true));
  app.get(
    '/api/chats/:chatId/voice-bots',
    auth,
    route((req) => {
      const chat = Number(req.params.chatId);
      check(store.member(chat, req.user.id), 'denied', 403);
      return store.list(chat, req.user.id);
    })
  );
  app.post(
    '/api/chats/:chatId/voice-sessions',
    auth,
    msgLimiter,
    route((req) => {
      check(req.body.publishTranscript === true, 'denied', 403);
      const chat = Number(req.params.chatId),
        bot = store.get(req.body.botId);
      check(store.usable(bot, chat, req.user.id), 'denied', 403);
      return sessions.start(req, bot, chat);
    })
  );
  app.get(
    base,
    auth,
    route((req) => sessions.status(req))
  );
  app.post(
    base + '/close',
    auth,
    route((req) => sessions.close(req))
  );
  app.post(
    base + '/approvals',
    auth,
    msgLimiter,
    route((req) => sessions.decide(req))
  );
  app.get(
    '/api/messages/:id/voice-transcript',
    auth,
    route((req) => store.transcript(Number(req.params.id), req.user.id))
  );
  return sessions;
};
