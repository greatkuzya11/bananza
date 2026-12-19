'use strict';
const multer = require('multer');
const { defaults, voices, actions, hosted, validate, buildSession, check } = require('./config');
const provider = require('./provider');

module.exports = function register(services) {
  const { app, db, auth, adminOnly, upLimiter, msgLimiter, getApiKey, getGlobalSettings } = services;
  const store = require('./store')(services);
  const sessions = require('./sessions')(services, store);
  const admin = '/api/admin/openai-voice-bots';
  const base = '/api/voice-sessions/:id';
  const api = () => (services.provider || provider)(getApiKey());
  const route = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (error) {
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
    bots: store.list().map(store.safeBot),
    voices,
    defaults,
    tools: [...hosted, ...Object.keys(actions)],
    chats: db
      .prepare(
        `SELECT c.id,c.name,c.type,group_concat(u.display_name,', ') AS participants
      FROM chats c LEFT JOIN chat_members m ON c.id=m.chat_id AND c.type='private'
      LEFT JOIN users u ON u.id=m.user_id WHERE NOT c.is_document GROUP BY c.id ORDER BY c.name`
      )
      .all(),
    available: !!(getGlobalSettings().enabled && getApiKey()),
    stats: stats(),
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
  adminRoute('post', '', (req) => store.save(req.body));
  adminRoute('put', '/:id', (req) => {
    check(/^[1-9]\d*$/.test(req.params.id));
    const bot = store.save(req.body, Number(req.params.id));
    sessions.invalidate(bot.id, true);
    services.notifyUserUpdated?.(bot.user_id);
    return bot;
  });
  adminRoute('delete', '/:id', (req) => {
    const bot = store.get(req.params.id);
    sessions.invalidate(bot.id);
    db.prepare("DELETE FROM ai_bots WHERE id=? AND kind='voice'").run(bot.id);
    return { ok: true };
  });
  adminRoute(
    'post',
    '/:id/avatar',
    upLimiter,
    (req, res, next) => {
      try {
        req.voiceBot = store.get(req.params.id);
        next();
      } catch {
        res.status(404).json({ code: 'unavailable' });
      }
    },
    file(services.avatarUpload.single('avatar')),
    (req) => {
      check(req.file);
      const bot = req.voiceBot;
      db.prepare('UPDATE users SET avatar_url=? WHERE id=?').run(
        '/uploads/avatars/' + req.file.filename,
        bot.user_id
      );
      services.removeAvatarFile(bot.avatar);
      services.notifyUserUpdated?.(bot.user_id);
      return store.safeBot(store.get(bot.id));
    }
  );
  adminRoute('post', '/configuration', (req) => {
    const session = buildSession(validate(req.body), { userId: req.user.id });
    delete session.safety_identifier;
    return session;
  });
  adminRoute('post', '/test', msgLimiter, (req) => {
    const current = req.body.botId ? store.get(req.body.botId) : { id: 0, name: 'Live', credentials: '' };
    return sessions.start(req, { ...current, config: validate(req.body.config) }, null, true);
  });
  adminRoute('post', '/sessions/:id/close', (req) => sessions.close(req, true));
  app.get(
    '/api/chats/:chatId/voice-bots',
    auth,
    route((req) => {
      const chat = Number(req.params.chatId);
      check(store.member(chat, req.user.id), 'denied', 403);
      if (!getGlobalSettings().enabled || !getApiKey()) return [];
      return store
        .list()
        .filter((b) => b.enabled && (b.global || b.chats.includes(chat)))
        .map(store.publicBot);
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
