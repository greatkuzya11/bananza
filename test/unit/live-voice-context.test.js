'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const init = require('../../ai/live/schema');
const { voiceHistory, originalExcerpts } = require('../../ai/live/history');
const { loadTranscript } = require('../../ai/live/transcript');
const { countTokens, fitText, voiceContextSettings } = require('../../ai/live/contextBudget');

function fixture(t, settings = {}) {
  settings = { voice_context_budget_tokens: 16000, ...settings };
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT);
    CREATE TABLE chats(id INTEGER PRIMARY KEY);
    CREATE TABLE chat_members(chat_id INTEGER,user_id INTEGER,PRIMARY KEY(chat_id,user_id));
    CREATE TABLE messages(id INTEGER PRIMARY KEY,chat_id INTEGER,text TEXT,ai_notice_type TEXT,is_deleted INTEGER DEFAULT 0);
    CREATE TABLE ai_bots(id INTEGER PRIMARY KEY,kind TEXT,provider TEXT);
    CREATE TABLE user_hidden_messages(user_id INTEGER,message_id INTEGER,PRIMARY KEY(user_id,message_id));
    INSERT INTO users VALUES(1,'Caller'),(2,'Reader'),(3,'Outsider');
    INSERT INTO chats VALUES(7),(8);
    INSERT INTO chat_members VALUES(7,1),(7,2),(8,1);
    INSERT INTO ai_bots VALUES(1,'universal','openai');`);
  init(db);
  const queued = [];
  const history = voiceHistory(db, { getSettings: () => settings, enqueueSummary: id => queued.push(id) });
  let next = 10;
  function add(text, { chat = 7, ended = 2, pieces, deleted = 0 } = {}) {
    const id = ++next;
    db.prepare("INSERT INTO messages VALUES(?,?,?,'live_voice',?)").run(id, chat, 'Voice label ' + id, deleted);
    db.prepare(`INSERT INTO ai_voice_sessions(id,bot_id,bot_name,user_id,chat_id,started,ended,state,message_id)
      VALUES(?,1,'Bot',1,?,1,?,'complete',?)`).run('s' + id, chat, ended, id);
    const insert = db.prepare('INSERT INTO ai_voice_transcripts VALUES(?,?,?,?,?,?)');
    for (const [index, fragment] of (pieces || [text]).entries()) insert.run('s' + id, index + 1, 'user', index, index + 1, fragment);
    return id;
  }
  const rows = () => db.prepare('SELECT id,ai_notice_type,text FROM messages ORDER BY id').all();
  function summary(id, text = 'Caller decided: 12 May; 42 units.', overrides = {}) {
    const source = loadTranscript(db, 's' + id);
    const policy = voiceContextSettings(settings);
    const row = { source_version: source.version, policy_version: 1, summary_chars: policy.summaryChars,
      model: settings.default_summary_model || 'gpt-5.4', ...overrides };
    db.prepare(`INSERT OR REPLACE INTO ai_voice_summaries(session_id,status,summary_text,source_version,policy_version,model,summary_chars,updated_at)
      VALUES(?,'completed',?,?,?,?,?,1)`).run('s' + id, text, row.source_version, row.policy_version, row.model, row.summary_chars);
  }
  t.after(() => db.close());
  return { db, history, add, rows, queued, summary, settings };
}

for (const length of [7999, 8000, 8001]) {
  test(`formatted transcript boundary ${length} characters is not silently truncated`, t => {
    const h = fixture(t);
    const text = 'EARLY_FACT ' + 'x'.repeat(length - 8 - 11 - 10) + ' LAST_FACT';
    const id = h.add(text);
    assert.equal(loadTranscript(h.db, 's' + id).text.length, length);
    const [row] = h.history(h.rows(), 7, 2);
    assert.ok(row.text.includes(text));
    assert.equal(h.queued.length, length > 8000 ? 1 : 0);
    const context = h.history.buildContext(h.rows(), 7, 2);
    assert.ok(context.includes('EARLY_FACT'));
    assert.ok(context.includes('LAST_FACT'));
    assert.ok(context.includes(text));
    assert.ok(context.length < 16000);
  });
}

test('all deltas survive, including early facts beyond the old 200-fragment and 1600-character caps', t => {
  const h = fixture(t);
  const pieces = ['Early detail 127', ...Array.from({ length: 300 }, () => ' filler '), 'Latest detail 991'];
  const id = h.add('', { pieces });
  const context = h.history.buildContext(h.rows(), 7, 2);
  assert.ok(context.includes('Early detail 127'));
  assert.ok(context.includes('Latest detail 991'));
  assert.ok(context.includes(pieces.join('')));
  assert.equal(h.db.prepare('SELECT count(*) FROM ai_voice_transcripts WHERE session_id=?').pluck().get('s' + id), 302);
});

test('long conversations use fresh shared summary and configured original tail', t => {
  const h = fixture(t);
  const id = h.add('EARLY_RAW ' + 'x'.repeat(10000) + ' LATEST_RAW');
  h.summary(id, 'Caller committed: 12 May; 42 units. Bot only suggested 99.');
  const context = h.history.buildContext(h.rows(), 7, 2);
  assert.match(context, /Caller committed: 12 May; 42 units/);
  assert.match(context, /Bot only suggested 99/);
  assert.match(context, /LATEST_RAW/);
  assert.ok(!context.includes('EARLY_RAW'));
  assert.match(context, /not a complete transcript/);
  assert.equal(h.queued.length, 0);
  assert.equal(h.db.prepare('SELECT fragment FROM ai_voice_transcripts').pluck().get().length > 10000, true);
});

test('zero tail really disables the original-tail addition', t => {
  const h = fixture(t, { voice_context_tail_chars: 0 });
  const id = h.add('x'.repeat(10000) + ' PRIVATE_TAIL');
  h.summary(id);
  const context = h.history.buildContext(h.rows(), 7, 2);
  assert.ok(!context.includes('PRIVATE_TAIL'));
  assert.ok(!context.includes('Latest original words'));
});

test('pending/failed summaries fall back to full text when it fits, explicitly partial otherwise', t => {
  const h = fixture(t);
  h.add('EARLY ' + 'x'.repeat(9000) + ' LATEST');
  let context = h.history.buildContext(h.rows(), 7, 2);
  assert.match(context, /full transcript; summary unavailable or pending/);
  assert.ok(context.includes('EARLY'));
  assert.ok(context.includes('LATEST'));
  h.add('TOO_LONG_START ' + 'x'.repeat(50000) + ' TOO_LONG_END');
  context = h.history.buildContext(h.rows(), 7, 2, { maxChars: 8000 });
  assert.match(context, /partial original transcript/);
  assert.ok(context.length <= 8000);
  assert.ok(context.includes('TOO_LONG_END'));
});

test('a changed source, model or summary policy is never consumed as current', t => {
  const h = fixture(t, { default_summary_model: 'configured' });
  const id = h.add('x'.repeat(9000));
  for (const overrides of [{ source_version: 'old' }, { policy_version: 0 }, { summary_chars: 500 }, { model: 'old-model' }]) {
    h.summary(id, 'STALE_SUMMARY', overrides);
    const context = h.history.buildContext(h.rows(), 7, 2);
    assert.ok(!context.includes('STALE_SUMMARY'));
  }
  assert.ok(h.queued.length >= 4);
});

test('membership, hidden cards, deletion and chat boundaries apply to full text, summaries and original search', t => {
  const h = fixture(t);
  const visible = h.add('visible uniqueplanet');
  const hidden = h.add('hidden uniqueplanet');
  const other = h.add('other uniqueplanet', { chat: 8 });
  const deleted = h.add('deleted uniqueplanet', { deleted: 1 });
  const active = h.add('active uniqueplanet', { ended: null });
  h.db.prepare('INSERT INTO user_hidden_messages VALUES(2,?)').run(hidden);
  const rows = h.history(h.rows(), 7, 2);
  assert.ok(rows.find(row => row.id === visible).voice_context);
  for (const id of [hidden, other, deleted, active]) assert.equal(rows.find(row => row.id === id).voice_context, undefined);
  assert.deepEqual(h.history.search(7, 2, 'uniqueplanet').map(row => row.id), [visible]);
  assert.deepEqual(h.history.search(7, 3, 'uniqueplanet'), []);
  assert.equal(h.history.buildContext(h.rows(), 7, 3, { replyToId: visible, query: 'uniqueplanet' }), '');
  h.db.prepare('DELETE FROM chat_members WHERE chat_id=7 AND user_id=2').run();
  assert.equal(h.history.buildContext(h.rows(), 7, 2, { replyToId: visible, query: 'uniqueplanet' }), '');
});

test('search matches words split across deltas and quotes details missing from a summary', t => {
  const h = fixture(t);
  const id = h.add('', { pieces: ['Улица Сир', 'еневая, дом 4276. ', 'filler '.repeat(2000), 'конец'] });
  h.summary(id, 'Caller and bot discussed delivery.');
  const matches = h.history.search(7, 2, 'Какой адрес на Сиреневой?');
  assert.deepEqual(matches.map(row => row.id), [id]);
  assert.ok(matches[0].text.includes('Сиреневая, дом 4276'));
  const context = h.history.buildContext([], 7, 2, { query: 'Напомни адрес на Сиреневой' });
  assert.ok(context.includes('Сиреневая, дом 4276'));
  assert.ok(context.includes('Original excerpts'));
});

test('reply to an older card prioritizes it even outside the recent message window', t => {
  const h = fixture(t);
  const old = h.add('REPLY_FACT ' + 'a'.repeat(6000));
  h.add('NEW_FACT ' + 'b'.repeat(6000));
  const context = h.history.buildContext(h.rows().slice(-1), 7, 2, { replyToId: old, maxChars: 8500 });
  assert.ok(context.includes('REPLY_FACT'));
  assert.ok(context.indexOf('REPLY_FACT') < context.indexOf('NEW_FACT') || !context.includes('NEW_FACT'));
});

test('combined voice cards obey both character and token budgets without mutating originals', t => {
  const h = fixture(t);
  for (let n = 0; n < 5; n += 1) h.add(`fact ${n} ` + 'я🙂'.repeat(2500));
  const context = h.history.buildContext(h.rows(), 7, 2, { maxChars: 8000, maxTokens: 2000 });
  assert.ok(context.length <= 8000);
  assert.ok(countTokens(context) <= 2000);
  assert.ok(context.includes('fact 4'));
  assert.equal(h.db.prepare('SELECT text FROM messages ORDER BY id LIMIT 1').pluck().get(), 'Voice label 11');
});

test('original excerpts retain exact quotation and explicitly signal partial ranges', () => {
  const text = 'prefix '.repeat(200) + 'Exact ID 7459, sum 125 €.' + ' suffix'.repeat(200);
  const excerpt = originalExcerpts(text, 'ID 7459');
  assert.ok(excerpt.includes('Exact ID 7459, sum 125 €.'));
  assert.match(excerpt, /Original characters \d+-\d+ of \d+/);
  assert.ok(excerpt.length <= 2200);
});

test('live DESC input and text ASC input choose the same newest conversations', t => {
  const h = fixture(t);
  h.add('OLD_PRIORITY ' + 'a'.repeat(6000));
  h.add('NEW_PRIORITY ' + 'b'.repeat(6000));
  const asc = h.history.buildContext(h.rows(), 7, 2, { maxChars: 8500 });
  const desc = h.history.buildContext(h.rows().reverse(), 7, 2, { maxChars: 8500 });
  assert.equal(asc, desc);
  assert.ok(asc.includes('NEW_PRIORITY'));
});

test('original search uses canonical per-speaker turns across interleaved deltas', t => {
  const h = fixture(t);
  const id = h.add('', { pieces: ['pine', 'okay', 'apple order 4276'] });
  h.db.prepare("UPDATE ai_voice_transcripts SET speaker='bot' WHERE session_id=? AND seq=2").run('s' + id);
  const matches = h.history.search(7, 2, 'pineapple');
  assert.deepEqual(matches.map(row => row.id), [id]);
  assert.ok(matches[0].text.includes('pineapple order 4276'));
  assert.ok(!matches[0].text.includes('pineokayapple'));
});

test('distinctive matching terms outrank newer common-word distractors', t => {
  const h = fixture(t);
  const old = h.add('project Orion actual exact address 4276');
  for (let n = 0; n < 6; n += 1) h.add('project unrelated ' + n);
  const matches = h.history.search(7, 2, 'project Orion');
  assert.equal(matches[0].id, old);
  const context = h.history.buildContext(h.rows().slice(-1), 7, 2, { query: 'project Orion' });
  assert.ok(context.includes('actual exact address 4276'));
});

test('excerpt scoring does not let a common first query word starve a unique detail', () => {
  const text = ('project ' + 'a'.repeat(800) + '\n').repeat(10) + 'project Orion invoice 4276';
  const excerpt = originalExcerpts(text, 'project Orion invoice 4276');
  assert.ok(excerpt.includes('project Orion invoice 4276'));
});

test('unknown provider/model uses conservative bytes rather than another model tokenizer', () => {
  const { counterForModel } = require('../../ai/live/contextBudget');
  const text = 'Привет 🙂';
  for (const [provider, model] of [['qwen', 'custom'], ['deepseek', 'deepseek-chat'], ['openai', 'unknown']]) {
    assert.equal(counterForModel(provider, model)(text), Buffer.byteLength(text, 'utf8'));
  }
});

test('UTF-16 truncation never emits half a surrogate or exceeds token bounds', () => {
  for (const tail of [false, true]) {
    const result = fitText('🙂'.repeat(5000), 100, 40, { tail });
    assert.ok(result.length <= 100);
    assert.ok(countTokens(result) <= 40);
    assert.ok(!/[\uD800-\uDBFF]$/.test(result));
    assert.ok(!/^[\uDC00-\uDFFF]/.test(result));
  }
});
