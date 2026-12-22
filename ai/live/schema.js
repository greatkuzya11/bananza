'use strict';

module.exports = function initLive(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_voice_bot_settings (
      bot_id INTEGER PRIMARY KEY REFERENCES ai_bots(id) ON DELETE CASCADE,
      config TEXT NOT NULL, credentials TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ai_voice_chats (
      bot_id INTEGER REFERENCES ai_voice_bot_settings(bot_id) ON DELETE CASCADE,
      chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
      PRIMARY KEY(bot_id,chat_id)
    );
    CREATE TABLE IF NOT EXISTS ai_voice_sessions (
      id TEXT PRIMARY KEY, bot_id INTEGER, bot_name TEXT, user_id INTEGER NOT NULL,
      chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE, started INTEGER NOT NULL,
      ended INTEGER, state TEXT NOT NULL, usage TEXT, cost REAL,
      message_id INTEGER UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
      sources TEXT, duration INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_live_daily ON ai_voice_sessions(user_id,started);
    CREATE TABLE IF NOT EXISTS ai_voice_transcripts (
      session_id TEXT REFERENCES ai_voice_sessions(id) ON DELETE CASCADE,
      seq INTEGER, speaker TEXT, start_ms INTEGER, end_ms INTEGER, fragment TEXT,
      PRIMARY KEY(session_id,seq)
    );
    CREATE TABLE IF NOT EXISTS ai_voice_summaries (
      session_id TEXT PRIMARY KEY REFERENCES ai_voice_sessions(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('pending','processing','completed','error')),
      summary_text TEXT, source_version TEXT NOT NULL, policy_version INTEGER NOT NULL DEFAULT 1,
      model TEXT, summary_chars INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at INTEGER, updated_at INTEGER NOT NULL, usage TEXT, error_code TEXT,
      job_token TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_live_summary_queue ON ai_voice_summaries(status,next_retry_at);
    CREATE TRIGGER IF NOT EXISTS live_delete_summary_card BEFORE DELETE ON messages
    WHEN OLD.ai_notice_type='live_voice'
    BEGIN
      DELETE FROM ai_voice_summaries WHERE session_id=(SELECT id FROM ai_voice_sessions WHERE message_id=OLD.id);
    END;
    CREATE TRIGGER IF NOT EXISTS live_delete_summary_text AFTER UPDATE OF is_deleted ON messages
    WHEN NEW.is_deleted=1 AND OLD.ai_notice_type='live_voice'
    BEGIN
      DELETE FROM ai_voice_summaries WHERE session_id=(SELECT id FROM ai_voice_sessions WHERE message_id=OLD.id);
    END;
    CREATE TABLE IF NOT EXISTS ai_voice_tool_calls (
      session_id TEXT REFERENCES ai_voice_sessions(id) ON DELETE CASCADE,
      ref TEXT, name TEXT, status TEXT, PRIMARY KEY(session_id,ref)
    );
    CREATE TRIGGER IF NOT EXISTS live_delete_card BEFORE DELETE ON messages
    WHEN OLD.ai_notice_type='live_voice'
    BEGIN
      DELETE FROM ai_voice_transcripts WHERE session_id=(SELECT id FROM ai_voice_sessions WHERE message_id=OLD.id);
      UPDATE ai_voice_sessions SET sources=NULL WHERE message_id=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS live_delete_text AFTER UPDATE OF is_deleted ON messages
    WHEN NEW.is_deleted=1 AND OLD.ai_notice_type='live_voice'
    BEGIN
      DELETE FROM ai_voice_transcripts WHERE session_id=(SELECT id FROM ai_voice_sessions WHERE message_id=OLD.id);
      UPDATE ai_voice_sessions SET sources=NULL WHERE message_id=OLD.id;
    END;
  `);
  // Convert in place. Historical cards, sessions and encrypted tool credentials keep their IDs.
  db.transaction(() => {
    if (!db.pragma('table_info(ai_voice_bot_settings)').some((column) => column.name === 'enabled')) {
      db.exec('ALTER TABLE ai_voice_bot_settings ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0');
    }
    const legacy = db.prepare(`SELECT b.id, v.config FROM ai_bots b
      LEFT JOIN ai_voice_bot_settings v ON v.bot_id=b.id
      WHERE b.provider='openai' AND b.kind='voice'`).all();
    for (const { id, config } of legacy) {
      if (!config) throw new Error('Missing voice settings for bot ' + id);
      const { instructions = '', backend } = JSON.parse(config);
      db.prepare(`UPDATE ai_bots SET kind='universal', allow_text=1, available_in_all_chats=0,
        response_model=coalesce(nullif(response_model,''),?),
        behavior_rules=CASE WHEN coalesce(behavior_rules,'')='' THEN ? ELSE behavior_rules END
        WHERE id=?`).run(backend || '', instructions.slice(0, 8000), id);
      db.prepare('UPDATE ai_voice_bot_settings SET enabled=1 WHERE bot_id=?').run(id);
    }
  })();
};
