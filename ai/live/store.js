'use strict';
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { decryptText } = require('../../voice/crypto');
const { check } = require('./config');
const { voiceHistory, transcriptTurns } = require('./history');

module.exports = function store(services) {
  const { db, secret, hiddenMessages, personalBlocks, getGlobalSettings, getApiKey } = services;
  const enrichHistory = services.voiceHistory || voiceHistory(db, {
    getSettings: getGlobalSettings, enqueueSummary: services.enqueueVoiceSummary,
  });
  const botSql = `SELECT b.id,b.user_id,b.name,b.enabled,b.style,b.tone,b.behavior_rules,b.speech_patterns,
    b.allow_document,b.allow_image_generate,u.avatar_color AS color,u.avatar_url AS avatar,v.config,v.credentials
    FROM ai_voice_bot_settings v JOIN ai_bots b ON b.id=v.bot_id JOIN users u ON u.id=b.user_id
    WHERE b.provider='openai' AND b.kind IN ('text','universal') AND v.enabled=1 AND NOT u.is_blocked`;
  const byId = db.prepare(botSql + ' AND b.id=?');
  const accessSql = `FROM ai_bots b
    JOIN ai_voice_bot_settings v ON v.bot_id=b.id AND v.enabled=1
    JOIN users u ON u.id=b.user_id AND NOT u.is_blocked
    JOIN ai_chat_bots a ON a.bot_id=b.id AND a.enabled=1
    JOIN chats c ON c.id=a.chat_id AND NOT c.is_document
    JOIN chat_members m ON m.chat_id=c.id AND m.user_id=b.user_id
    WHERE b.enabled=1 AND b.provider='openai' AND b.kind IN ('text','universal') AND c.id=?`;
  const available = db.prepare(`SELECT b.id,b.user_id,c.type,b.name,u.avatar_color AS color,u.avatar_url AS avatar,
    json_extract(v.config,'$.description') AS description, json_extract(v.config,'$.context') AS context,
    json_extract(v.config,'$.minutes') AS minutes ${accessSql} ORDER BY b.id`);
  const accessible = db.prepare('SELECT b.user_id,c.type ' + accessSql + ' AND b.id=?');
  function connected(row, chat, uid) {
    return !!row && (row.type === 'group' || row.type === 'general' ||
      services.isDirectHumanBotPrivateChat(chat, uid, row.user_id));
  }
  function list(chat, uid) {
    if (!getGlobalSettings().enabled || !getApiKey()) return [];
    return available.all(chat).filter(row => connected(row, chat, uid))
      .map(({ type, ...profile }) => profile);
  }
  function find(id) {
    const row = byId.get(Number(id));
    return row && { ...row, config: JSON.parse(row.config) };
  }
  function get(id) {
    const bot = find(id);
    check(bot, 'unavailable', 404);
    return bot;
  }
  function keys(bot) {
    return bot?.credentials ? JSON.parse(decryptText(bot.credentials, secret)) : {};
  }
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
      connected(accessible.get(chat, bot.id), chat, uid) &&
      member(chat, uid) &&
      getGlobalSettings().enabled &&
      !!getApiKey()
    );
  }
  function canUseTool(bot, name) {
    if (['create_poll', 'vote_poll', 'react', 'pin', 'unpin'].includes(name))
      return !!getGlobalSettings().openai_interactive_enabled;
    if (name === 'document') return !!bot.allow_document;
    if (name === 'image_generation') return !!bot.allow_image_generate;
    return true;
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
    return connected(accessible.get(s.chat, s.bot.id), s.chat, s.userId) && member(s.chat, s.userId);
  }
  // Context should not invoke message hydration, previews or poll side effects per row.
  db.function('live_casefold', { deterministic: true }, (text) => String(text ?? '').toLowerCase());
  const recent =
    db.prepare(`SELECT m.id,m.ai_notice_type,u.display_name AS sender,substr(coalesce(nullif(m.text,''),vm.transcription_text,''),1,4000) AS text,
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
    const rows = recent.all(s.chat, s.userId, query, query.toLowerCase(), Math.min(128, limit)).map((row) => {
      for (const field of ['options', 'files']) {
        if (row[field] === '[]') delete row[field];
        else row[field] = JSON.parse(row[field]);
      }
      if (!row.attachment || row.files) delete row.attachment;
      return row;
    });
    const labels = new Map(rows.map(row => [row.id, row.text]));
    const voiceContext = enrichHistory.buildContext(rows, s.chat, s.userId, { query });
    for (const row of rows) {
      if (row.ai_notice_type === 'live_voice') row.text = labels.get(row.id);
      delete row.voice_context;
    }
    return voiceContext ? [{ sender: 'Voice conversations', text: voiceContext }, ...rows] : rows;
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
    return {
      turns: transcriptTurns(pieces),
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
    if (mid) {
      services.publish(services.hydrateMessageById(mid));
      services.enqueueVoiceSummary?.(s.id);
    }
    return mid;
  }
  return {
    list,
    get,
    find,
    keys,
    member,
    usable,
    allowed,
    canUseTool,
    history,
    drain,
    transcript,
    finish,
  };
};
