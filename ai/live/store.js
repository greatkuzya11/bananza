'use strict';
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { encryptText, decryptText } = require('../../voice/crypto');
const { validate, check } = require('./config');

module.exports = function store(services) {
  const { db, secret, createBackingUser, hiddenMessages, personalBlocks, getGlobalSettings, getApiKey } =
    services;
  const botSql = `SELECT b.id,b.user_id,b.name,b.enabled,b.available_in_all_chats AS global,
    u.avatar_color AS color,u.avatar_url AS avatar,v.config,v.credentials
    FROM ai_voice_bot_settings v JOIN ai_bots b ON b.id=v.bot_id JOIN users u ON u.id=b.user_id
    WHERE b.provider='openai' AND b.kind='voice'`;
  const bots = db.prepare(botSql + ' ORDER BY b.id');
  const mapping = db.prepare('SELECT chat_id FROM ai_voice_chats WHERE bot_id=?').pluck();
  const byId = db.prepare(botSql + ' AND b.id=?');
  const accessible = db.prepare(`SELECT 1 FROM ai_bots b JOIN ai_voice_bot_settings v ON v.bot_id=b.id
    WHERE b.id=? AND b.enabled=1 AND b.kind='voice' AND
    (b.available_in_all_chats=1 OR EXISTS(SELECT 1 FROM ai_voice_chats WHERE bot_id=b.id AND chat_id=?))`);
  function list() {
    return bots.all().map((row) => ({ ...row, config: JSON.parse(row.config), chats: mapping.all(row.id) }));
  }
  function publicBot({ id, name, avatar, color, config }) {
    return {
      id,
      name,
      color,
      avatar,
      description: config.description,
      context: config.context,
      minutes: config.minutes,
    };
  }
  function safeBot({ credentials, ...bot }) {
    return { ...bot, hasCredentials: !!credentials };
  }
  function get(id) {
    const bot = byId.get(Number(id));
    check(bot, 'unavailable', 404);
    return { ...bot, config: JSON.parse(bot.config), chats: mapping.all(bot.id) };
  }
  function keys(bot) {
    return bot?.credentials ? JSON.parse(decryptText(bot.credentials, secret)) : {};
  }
  const save = db.transaction((data, id) => {
    const current = id === undefined ? null : get(id);
    const c = validate(data.config);
    const name = String(data.name || '').trim();
    check(name && name.length <= 50 && /^#[a-f0-9]{6}$/i.test(data.color));
    const selected = [...new Set(data.chats || [])];
    check(
      selected.every(
        (chat) =>
          Number.isSafeInteger(chat) &&
          db.prepare('SELECT id FROM chats WHERE id=? AND NOT is_document').get(chat)
      )
    );
    const credentials = Object.create(null);
    const old = keys(current);
    for (const t of c.extraTools.filter((x) => x.type === 'mcp')) {
      const token = data.tokens?.[t.server_label];
      if (typeof token === 'string' && token) {
        check(token.length < 10000 && !/[\r\n]/.test(token));
        credentials[t.server_label] = { url: t.server_url, token };
      } else if (token === undefined && old[t.server_label]?.url === t.server_url)
        credentials[t.server_label] = old[t.server_label];
    }
    const encrypted = Object.keys(credentials).length ? encryptText(JSON.stringify(credentials), secret) : '';
    const values = [name, +!!data.enabled, +!!data.global, c.backend];
    let uid = current?.user_id;
    if (current) {
      db.prepare(
        "UPDATE ai_bots SET name=?, enabled=?, available_in_all_chats=?, response_model=?, updated_at=datetime('now') WHERE id=?"
      ).run(...values, id);
    } else {
      const mention = 'live_' + randomUUID().replaceAll('-', '').slice(0, 16);
      uid = createBackingUser({ name, mention, kind: 'voice' });
      id = Number(
        db
          .prepare(
            `INSERT INTO ai_bots(name,enabled,available_in_all_chats,response_model,user_id,mention,kind,provider,allow_text)
        VALUES(?,?,?,?,?,?,'voice','openai',0)`
          )
          .run(...values, uid, mention).lastInsertRowid
      );
    }
    db.prepare('UPDATE users SET display_name=?,avatar_color=? WHERE id=?').run(name, data.color, uid);
    db.prepare(
      `INSERT INTO ai_voice_bot_settings VALUES(?,?,?) ON CONFLICT(bot_id)
      DO UPDATE SET config=excluded.config,credentials=excluded.credentials`
    ).run(id, JSON.stringify(c), encrypted);
    db.prepare('DELETE FROM ai_voice_chats WHERE bot_id=?').run(id);
    const link = db.prepare('INSERT INTO ai_voice_chats VALUES(?,?)');
    for (const chat of selected) link.run(id, chat);
    return safeBot(get(id));
  });
  function member(chat, uid) {
    return (
      !!db
        .prepare(
          `SELECT 1 FROM chats c JOIN chat_members m ON m.chat_id=c.id JOIN users u ON u.id=m.user_id
      WHERE c.id=? AND u.id=? AND NOT u.is_blocked AND NOT c.is_document`
        )
        .get(chat, uid) && !personalBlocks.privateChatUnavailable(chat, uid)
    );
  }
  function usable(bot, chat, uid) {
    return (
      bot.enabled &&
      (bot.global || bot.chats.includes(chat)) &&
      member(chat, uid) &&
      getGlobalSettings().enabled &&
      !!getApiKey()
    );
  }
  function allowed(s) {
    const actor = db
      .prepare('SELECT id,display_name,is_admin FROM users WHERE id=? AND NOT is_blocked')
      .get(s.userId);
    const settings = getGlobalSettings();
    if (
      !actor ||
      !settings.enabled ||
      !settings.openai_key_encrypted ||
      (s.keyVersion && settings.openai_key_encrypted !== s.keyVersion)
    )
      return false;
    if (
      s.sid &&
      !db
        .prepare(
          "SELECT 1 FROM user_sessions WHERE id=? AND user_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>datetime('now'))"
        )
        .get(s.sid, s.userId)
    )
      return false;
    if (s.test) return !!actor.is_admin;
    return !!accessible.get(s.bot.id, s.chat) && member(s.chat, s.userId);
  }
  // Context should not invoke message hydration, previews or poll side effects per row.
  db.function('live_casefold', { deterministic: true }, (text) => String(text ?? '').toLowerCase());
  const recent =
    db.prepare(`SELECT m.id,u.display_name AS sender,substr(coalesce(nullif(m.text,''),vm.transcription_text,''),1,4000) AS text,
      m.created_at AS sent,f.original_name AS attachment,
      (SELECT json_group_array(text) FROM (SELECT text FROM poll_options WHERE message_id=m.id ORDER BY position)) AS options,
      (SELECT json_group_array(original_name) FROM (SELECT af.original_name FROM message_attachments a JOIN files af ON af.id=a.file_id
       WHERE a.message_id=m.id ORDER BY a.position)) AS files
      FROM messages m JOIN users u ON u.id=m.user_id LEFT JOIN files f ON m.file_id=f.id
      LEFT JOIN voice_messages vm ON vm.message_id=m.id
      WHERE m.chat_id=? AND m.is_deleted=0 AND NOT EXISTS (
        SELECT 1 FROM user_hidden_messages WHERE user_id=? AND message_id=m.id)
      AND (?='' OR instr(live_casefold(coalesce(nullif(m.text,''),vm.transcription_text)),?)>0)
      ORDER BY m.id DESC LIMIT ?`);
  function history(s, limit, query = '') {
    if (!limit || s.test) return [];
    return recent.all(s.chat, s.userId, query, query.toLowerCase(), Math.min(128, limit)).map((row) => {
      for (const field of ['options', 'files']) {
        if (row[field] === '[]') delete row[field];
        else row[field] = JSON.parse(row[field]);
      }
      if (!row.attachment || row.files) delete row.attachment;
      return row;
    });
  }
  const insertPiece = db.prepare('INSERT OR IGNORE INTO ai_voice_transcripts VALUES(?,?,?,?,?,?)');
  const flush = db.transaction((s) => {
    for (const fragment of s.queue) insertPiece.run(s.id, ...fragment);
  });
  function drain(s) {
    if (!s.queue.length) return;
    flush(s);
    s.queue.length = 0;
  }
  function transcript(mid, uid) {
    const row = db
      .prepare(
        `SELECT s.* FROM ai_voice_sessions s JOIN messages m ON m.id=s.message_id
      WHERE m.id=? AND NOT m.is_deleted AND m.chat_id=s.chat_id AND ${hiddenMessages.visible('m', uid)}`
      )
      .get(mid);
    check(row && member(row.chat_id, uid), 'unavailable', 404);
    const pieces = db
      .prepare(
        'SELECT speaker,start_ms,end_ms,fragment FROM ai_voice_transcripts WHERE session_id=? ORDER BY start_ms,seq'
      )
      .all(row.id);
    const turns = [],
      last = {};
    for (const p of pieces) {
      if (!last[p.speaker] || p.start_ms - last[p.speaker].end > 1300) {
        last[p.speaker] = { speaker: p.speaker, start: p.start_ms, text: '' };
        turns.push(last[p.speaker]);
      }
      last[p.speaker].text += p.fragment;
      last[p.speaker].end = p.end_ms;
    }
    return {
      turns,
      bot: row.bot_name,
      caller: db.prepare('SELECT display_name FROM users WHERE id=?').pluck().get(row.user_id),
      sources: JSON.parse(row.sources || '[]'),
      state: row.state,
      duration: row.duration,
    };
  }
  const complete = db.transaction((s, state, artifacts) => {
    const now = Date.now(),
      duration = Math.max(0, Math.round((s.recoveredMs ?? now - s.started) / 1000));
    const { minutePrice, standbyPrice, inputPrice, outputPrice } = s.bot.config;
    const u = s.usage;
    const standby = Math.min(duration, u.standby_seconds ?? Math.round((s.standbyMs || 0) / 1000));
    u.standby_seconds = standby;
    const cost =
      (Math.max(0, (u.seconds ?? duration) - standby) * minutePrice) / 60 +
      (standby * standbyPrice) / 60 +
      ((u.input_tokens || 0) * inputPrice + (u.output_tokens || 0) * outputPrice) / 1e6;
    const done = db
      .prepare(
        `UPDATE ai_voice_sessions SET ended=?,state=?,duration=?,usage=?,cost=?,sources=? WHERE id=? AND ended IS NULL`
      )
      .run(now, state, duration, JSON.stringify(u), cost, JSON.stringify([...s.sources]), s.id);
    if (!done.changes) return;
    db.prepare(
      "UPDATE ai_voice_tool_calls SET status='cancelled' WHERE session_id=? AND status='pending'"
    ).run(s.id);
    if (s.test) return;
    if (!allowed(s) || state === 'denied') {
      db.prepare('DELETE FROM ai_voice_transcripts WHERE session_id=?').run(s.id);
      db.prepare('UPDATE ai_voice_sessions SET sources=NULL WHERE id=?').run(s.id);
      return;
    }
    if (!s.seq && !artifacts.length) return;
    const files = artifacts.map((file) =>
      Number(
        db
          .prepare(
            'INSERT INTO files(original_name,stored_name,mime_type,size,type,uploaded_by) VALUES(?,?,?,?,?,?)'
          )
          .run(file.name, file.stored, file.mime, file.bytes, file.type, s.bot.user_id).lastInsertRowid
      )
    );
    const caller = db.prepare('SELECT display_name FROM users WHERE id=?').pluck().get(s.userId);
    const label =
      '🎙 ' +
      caller +
      ' · ' +
      s.bot.name +
      ' · ' +
      Math.floor(duration / 60) +
      ':' +
      String(duration % 60).padStart(2, '0');
    const mid = Number(
      db
        .prepare(
          `INSERT INTO messages(chat_id,user_id,text,ai_generated,ai_bot_id,ai_notice_type,file_id)
      VALUES(?,?,?,1,?,'live_voice',?)`
        )
        .run(s.chat, s.bot.user_id, label, s.bot.id, files[0] || null).lastInsertRowid
    );
    services.attachments().save(mid, files);
    db.prepare('UPDATE ai_voice_sessions SET message_id=? WHERE id=?').run(mid, s.id);
    return mid;
  });
  async function finish(s, state) {
    drain(s);
    const saved = [];
    let mid;
    try {
      if (!s.test && allowed(s))
        for (const file of s.artifacts.slice(0, 10)) {
          const ext = path.extname(file.name).toLowerCase();
          const image = ['.webp', '.jpg', '.png', '.jpeg'].includes(ext);
          const stored =
            'live-' +
            randomUUID() +
            (/^\.(png|webp|jpe?g|pdf|txt|csv|json|md|zip|xlsx|docx|pptx)$/.test(ext) ? ext : '.bin');
          try {
            await fs.promises.writeFile(path.join(services.uploadsDir, stored), file.buffer, { flag: 'wx' });
            saved.push({
              stored,
              name: file.name,
              bytes: file.buffer.length,
              type: image ? 'image' : 'document',
              mime: image ? 'image/' + (ext === '.jpg' ? 'jpeg' : ext.slice(1)) : 'application/octet-stream',
            });
          } catch {
            state = 'interrupted';
          }
        }
      mid = complete(s, state, saved);
    } finally {
      if (!mid)
        await Promise.allSettled(
          saved.map((f) => fs.promises.unlink(path.join(services.uploadsDir, f.stored)))
        );
    }
    if (mid) services.publish(services.hydrateMessageById(mid));
    return mid;
  }
  return {
    list,
    get,
    safeBot,
    publicBot,
    keys,
    save,
    member,
    usable,
    allowed,
    history,
    drain,
    transcript,
    finish,
  };
};
