'use strict';

module.exports = function initLive(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_voice_bot_settings (
      bot_id INTEGER PRIMARY KEY REFERENCES ai_bots(id) ON DELETE CASCADE,
      config TEXT NOT NULL, credentials TEXT NOT NULL DEFAULT ''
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
};
