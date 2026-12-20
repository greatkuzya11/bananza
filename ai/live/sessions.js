'use strict';
const { randomUUID } = require('node:crypto');
const { buildSession, check } = require('./config');
const createTools = require('./tools');
const provider = require('./provider');

module.exports = function sessions(services, store) {
  const { db, getApiKey } = services;
  const tools = createTools(services, store);
  const active = new Map();
  const day = 86400000;
  function resume(s) {
    if (s.pausedAt) s.standbyMs += Date.now() - s.pausedAt;
    s.pausedAt = 0;
  }
  function finalize(s, state) {
    if (s.done) return s.finished;
    s.done = true;
    resume(s);
    clearTimeout(s.closeTimer);
    clearInterval(s.timer);
    for (const id of s.pending.keys()) tools.decide(s, id, false);
    s.socket?.close();
    (async () => {
      await Promise.race([
        Promise.allSettled([...s.jobs]),
        new Promise((resolve) => setTimeout(resolve, 3000).unref()),
      ]);
      s.sealed = true;
      if (state === 'complete' && (s.jobs.size || s.problem === 'artifact')) state = 'interrupted';
      const messageId = await store.finish(s, state);
      return { state, messageId };
    })()
      .catch(() => {
        db.prepare(
          "UPDATE ai_voice_sessions SET state='interrupted',ended=? WHERE id=? AND ended IS NULL"
        ).run(Date.now(), s.id);
        return { state: 'interrupted' };
      })
      .then((result) => {
        active.delete(s.id);
        s.resolve(result);
      });
    return s.finished;
  }
  function stop(s, reason = 'complete') {
    if (s.done || s.closing) return s.finished;
    s.closing = reason;
    for (const id of s.pending.keys()) tools.decide(s, id, false);
    s.send({ type: 'session.close' });
    if (s.done) return s.finished;
    s.closeTimer = setTimeout(() => finalize(s, reason === 'denied' ? reason : 'interrupted'), 4500);
    return s.finished;
  }
  function handle(s, e) {
    if (s.done) return;
    if (e.event_id) {
      if (s.seen.has(e.event_id)) return;
      s.seen.add(e.event_id);
      if (s.seen.size > 6000) s.seen.delete(s.seen.values().next().value);
    }
    if (s.test && !/audio|transcript|delta/.test(e.type)) {
      s.events.push({ time: Math.round((Date.now() - s.started) / 1000), type: e.event?.type || e.type });
      if (s.events.length > 80) s.events.shift();
    }
    switch (e.type) {
      case 'session.input_transcript.delta':
      case 'session.output_transcript.delta':
        if (!s.test && e.delta) {
          s.queue.push([
            ++s.seq,
            e.type.includes('input_') ? 'user' : 'bot',
            e.start_ms || 0,
            e.end_ms || 0,
            String(e.delta),
          ]);
          if (s.queue.length >= 50) store.drain(s);
        }
        break;
      case 'response.event':
        tools.backend(s, e);
        break;
      case 'session.paused':
        s.pausedAt ||= Date.now();
        break;
      case 'session.resumed':
        resume(s);
        break;
      case 'session.usage.updated':
        Object.assign(s.usage, e.usage);
        break;
      case 'session.closed':
        Object.assign(s.usage, e.usage);
        finalize(s, s.closing || 'complete');
        break;
      case 'error':
        s.problem = 'provider';
        if (e.error?.code === 'responses_validation_failed') stop(s, 'interrupted');
        break;
    }
  }
  function attach(s, id) {
    return new Promise((resolve, reject) => {
      const socket = (s.socket = s.api.connect(id));
      let connected = false;
      socket.on('open', () => {
        connected = true;
        if (s.closing || s.done) {
          s.send({ type: 'session.close' });
          reject(new Error('closed'));
        } else resolve();
      });
      socket.on('message', (data) => {
        try {
          handle(s, JSON.parse(data.toString()));
        } catch {
          stop(s, 'interrupted');
        }
      });
      socket.on('error', () => {
        if (!connected) reject(new Error('sideband'));
      });
      socket.on('close', () => {
        if (!connected) reject(new Error('sideband'));
        if (!s.done) finalize(s, s.closing === 'denied' ? 'denied' : 'interrupted');
      });
    });
  }
  async function start(req, bot, chat, test = false) {
    const { sdp, preview } = req.body;
    check(typeof sdp === 'string' && sdp.startsWith('v=0') && sdp.length < 120000);
    const userId = req.user.id,
      c = bot.config,
      started = Date.now();
    const used = db
      .prepare(
        `SELECT coalesce(sum(duration),0) AS seconds FROM ai_voice_sessions WHERE user_id=? AND bot_id=? AND started>=?`
      )
      .get(userId, bot.id, Math.floor(started / day) * day).seconds;
    const duration = Math.min(
      c.minutes * 60,
      c.daily ? c.daily * 60 - used : Infinity,
      test && preview ? 12 : Infinity
    );
    check(duration > 0, 'limit', 429);
    check(![...active.values()].some((s) => s.userId === userId), 'busy', 409);
    check(
      !c.concurrent || [...active.values()].filter((s) => s.bot.id === bot.id).length < c.concurrent,
      'busy',
      409
    );
    const s = {
      id: randomUUID(),
      bot,
      chat,
      userId,
      started,
      standbyMs: 0,
      pausedAt: c.standby && !preview ? started : 0,
      sid: req.authSessionId || null,
      test,
      keyVersion: services.getGlobalSettings().openai_key_encrypted,
      api: (services.provider || provider)(getApiKey()),
      last: started,
      usage: {},
      queue: [],
      seq: 0,
      bytes: 0,
      artifacts: [],
      events: [],
      pending: new Map(),
      groups: new Map(),
      busy: new Set(),
      seen: new Set(),
      sources: new Set(),
      highlights: [],
      jobs: new Set(),
      calls: new Set(),
      files: new Set(),
    };
    s.finished = new Promise((resolve) => {
      s.resolve = resolve;
    });
    s.send = (event) => {
      if (s.socket?.readyState === 1) s.socket.send(JSON.stringify(event));
    };
    check(store.allowed(s), 'denied', 403);
    const session = buildSession(c, {
      userId,
      test,
      preview: test && preview,
      history: store.history(s, c.context),
      profile: services.voiceProfile(bot),
      canUseTool: (name) => store.canUseTool(bot, name),
      credentials: store.keys(bot),
    });
    active.set(s.id, s);
    try {
      db.prepare(
        `INSERT INTO ai_voice_sessions(id,bot_id,bot_name,user_id,chat_id,started,state) VALUES(?,?,?,?,?,?,'starting')`
      ).run(s.id, bot.id, bot.name, userId, chat, started);
      const result = await s.api.request('/live/sessions', { session, transport: { type: 'webrtc', sdp } });
      check(result.session?.id && result.transport?.sdp, 'provider', 502);
      await attach(s, result.session.id);
      check(!s.done && !s.closing && store.allowed(s), 'denied', 403);
      db.prepare("UPDATE ai_voice_sessions SET state='active' WHERE id=?").run(s.id);
      s.last = Date.now();
      s.timer = setInterval(() => {
        try {
          if (s.done || s.closing) return;
          store.drain(s);
          if (!store.allowed(s)) stop(s, 'denied');
          else if (Date.now() > started + duration * 1000) stop(s);
          else if (Date.now() - s.last > 25000) stop(s, 'interrupted');
        } catch {
          stop(s, 'interrupted');
        }
      }, 2000);
      s.timer.unref();
      return { id: s.id, sdp: result.transport.sdp, seconds: duration };
    } catch (error) {
      if (s.socket?.readyState === 1) stop(s, 'interrupted');
      else await finalize(s, 'interrupted');
      throw error;
    }
  }
  function owner(req, admin = false) {
    const s = active.get(req.params.id);
    if (!s) return;
    check(
      (admin && req.user.is_admin) || (req.user.id === s.userId && s.sid === (req.authSessionId || null)),
      'denied',
      403
    );
    return s;
  }
  function status(req) {
    const s = owner(req);
    if (!s) return { closed: true };
    if (!store.allowed(s)) {
      stop(s, 'denied');
      return { closed: true };
    }
    s.last = Date.now();
    const after = Number(req.query.after);
    return {
      closed: !!(s.done || s.closing),
      highlights: s.highlights.slice(Number.isSafeInteger(after) && after > 0 ? after : 0),
      busy: s.busy.size > 0 || s.jobs.size > 0,
      problem: s.problem,
      events: s.test ? s.events : undefined,
      activity: s.activity,
      approvals: [...s.pending.values()].map((item) => item.view),
    };
  }
  function decide(req) {
    const s = owner(req);
    check(s && store.allowed(s) && !s.closing, 'denied', 403);
    check(tools.decide(s, req.body.id, req.body.approved, req.body.output), 'unavailable', 409);
    return { ok: true };
  }
  function close(req, admin = false) {
    const s = owner(req, admin);
    return s ? stop(s) : { closed: true };
  }
  function invalidate(botId, updated = false) {
    for (const s of active.values())
      if (s.bot.id === botId) stop(s, updated && store.allowed(s) ? 'complete' : 'denied');
  }
  function recover() {
    const rows = db.prepare('SELECT * FROM ai_voice_sessions WHERE ended IS NULL').all();
    for (const r of rows) {
      const row = db
        .prepare('SELECT count(*) AS seq,max(end_ms) AS ms FROM ai_voice_transcripts WHERE session_id=?')
        .get(r.id);
      const bot = store.find(r.bot_id);
      if (!r.chat_id || !bot || !row.seq) {
        db.prepare("UPDATE ai_voice_sessions SET ended=?,state='interrupted' WHERE id=?").run(
          r.started,
          r.id
        );
        continue;
      }
      const s = {
        id: r.id,
        started: r.started,
        bot,
        chat: r.chat_id,
        userId: r.user_id,
        queue: [],
        artifacts: [],
        seq: row.seq,
        usage: {},
        sources: new Set(),
        recoveredMs: row.ms,
      };
      store.finish(s, 'interrupted').catch(() => {});
    }
  }
  recover();
  return { start, status, decide, close, invalidate };
};
