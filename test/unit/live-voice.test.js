const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const init = require('../../ai/live/schema');
const { buildSession, validate } = require('../../ai/live/config');

test('legacy voice migration is atomic and never re-enables a disabled voice feature', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE messages (id INTEGER PRIMARY KEY, ai_notice_type TEXT, is_deleted INTEGER);
      CREATE TABLE ai_bots(id INTEGER PRIMARY KEY,kind TEXT,provider TEXT,enabled INTEGER,
        allow_text INTEGER,available_in_all_chats INTEGER,response_model TEXT,behavior_rules TEXT);
      CREATE TABLE ai_voice_bot_settings(bot_id INTEGER PRIMARY KEY,config TEXT,credentials TEXT);
      INSERT INTO ai_bots VALUES(1,'voice','openai',0,0,1,'',''),(2,'voice','openai',1,0,1,'saved','');
      INSERT INTO ai_voice_bot_settings VALUES(1,'{"backend":"text","instructions":"Be precise"}','encrypted');
    `);
    assert.throws(() => init(db), /Missing voice settings/);
    assert.equal(db.prepare('SELECT kind FROM ai_bots WHERE id=1').pluck().get(), 'voice');
    db.exec("INSERT INTO ai_voice_bot_settings VALUES(2,'{}','')");
    init(db);
    const bot = db.prepare('SELECT * FROM ai_bots WHERE id=1').get();
    assert.equal(bot.kind, 'universal');
    assert.equal(bot.enabled, 0);
    assert.equal(bot.allow_text, 1);
    assert.equal(bot.available_in_all_chats, 0);
    assert.equal(bot.behavior_rules, 'Be precise');
    assert.equal(bot.response_model, 'text');
    assert.equal(db.prepare('SELECT credentials FROM ai_voice_bot_settings WHERE bot_id=1').pluck().get(), 'encrypted');
    db.exec('UPDATE ai_voice_bot_settings SET enabled=0 WHERE bot_id=2');
    init(db);
    assert.deepEqual(db.prepare('SELECT enabled FROM ai_voice_bot_settings ORDER BY bot_id').pluck().all(), [1, 0]);
  } finally {
    db.close();
  }
});

test('both voice models get the common profile and cannot request disabled tools', () => {
  const config = validate({ tools: ['react', 'image_generation', 'read_chat'], toolChoice: 'react' });
  const session = buildSession(config, {
    userId: 1, profile: 'Shared rules', canUseTool: n => n === 'read_chat',
  });
  assert.match(session.instructions, /Shared rules/);
  const responses = session.delegation.responses;
  assert.match(responses.instructions, /Shared rules/);
  assert.deepEqual(responses.tools.map(t => t.name), ['read_chat']);
  assert.equal(responses.tool_choice, 'auto');
});

test('recent voice context only uses visible cards in the same chat and keeps the latest words', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`
      CREATE TABLE users(id INTEGER PRIMARY KEY, display_name TEXT);
      CREATE TABLE messages(id INTEGER PRIMARY KEY, chat_id INTEGER, ai_notice_type TEXT, is_deleted INTEGER);
      CREATE TABLE ai_voice_sessions(id TEXT PRIMARY KEY, bot_name TEXT, user_id INTEGER, message_id INTEGER, chat_id INTEGER);
      CREATE TABLE ai_voice_transcripts(session_id TEXT, seq INTEGER, speaker TEXT, start_ms INTEGER, end_ms INTEGER, fragment TEXT);
      CREATE TABLE user_hidden_messages(user_id INTEGER, message_id INTEGER);
      INSERT INTO users VALUES(1,'Caller'),(2,'Reader');
      INSERT INTO messages VALUES(11,7,'live_voice',0),(12,7,'live_voice',1),(13,8,'live_voice',0),(14,7,'live_voice',0);
      INSERT INTO ai_voice_sessions SELECT 's'||id,'Bot',1,id,chat_id FROM messages;
      INSERT INTO ai_voice_transcripts SELECT id,1,'user',0,1,'old detail' FROM ai_voice_sessions;
      INSERT INTO user_hidden_messages VALUES(2,14);
    `);
    const insert = db.prepare("INSERT INTO ai_voice_transcripts VALUES('s11',?,'bot',?,?,?)");
    for (let n = 2; n < 250; n++) insert.run(n, n, n+1, 'long fragment ');
    insert.run(250, 250, 251, 'latest detail');
    const history = require('../../ai/live/history').voiceHistory(db);
    const cards = () => db.prepare("SELECT id,ai_notice_type,'label' AS text FROM messages ORDER BY id").all();
    const [long, deleted, otherChat, hidden] = history(cards(), 7, 2);
    assert.ok(long.text.startsWith('[…] Bot: '));
    assert.ok(long.text.endsWith('latest detail'));
    assert.ok(long.text.length < 1600);
    assert.ok(!long.text.includes('old detail'));
    assert.deepEqual([deleted.text, otherChat.text, hidden.text], ['label', 'label', 'label']);
    assert.equal(history(cards(), 7, 1)[3].text, 'Caller: old detail');
    assert.equal(db.prepare('SELECT count(*) FROM ai_voice_transcripts').pluck().get(), 253);
  } finally {
    db.close();
  }
});
