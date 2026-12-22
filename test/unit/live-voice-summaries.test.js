'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const init = require('../../ai/live/schema');
const { createVoiceSummaries, SUMMARY_POLICY_VERSION, getSummaryPolicy } = require('../../ai/live/summaries');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// The worker is intentionally tested against the injected transcript contract,
// without provider modules, network access, runtime files or production data.
function loadTranscript(db, id) {
  const session = db.prepare(`SELECT s.*,u.display_name AS caller FROM ai_voice_sessions s
    JOIN users u ON u.id=s.user_id WHERE s.id=?`).get(id);
  if (!session) return null;
  const text = db.prepare('SELECT fragment FROM ai_voice_transcripts WHERE session_id=? ORDER BY seq')
    .pluck().all(id).join('\n');
  return { session, text, version: createHash('sha256').update(text).digest('hex') };
}

function harness(t, options = {}) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,display_name TEXT);
    CREATE TABLE chats(id INTEGER PRIMARY KEY);
    CREATE TABLE messages(id INTEGER PRIMARY KEY,chat_id INTEGER REFERENCES chats(id),ai_notice_type TEXT,is_deleted INTEGER DEFAULT 0);
    CREATE TABLE ai_bots(id INTEGER PRIMARY KEY,kind TEXT,provider TEXT);
    INSERT INTO users VALUES(1,'Caller'); INSERT INTO chats VALUES(7),(8);
    INSERT INTO ai_bots VALUES(1,'universal','openai');
  `);
  init(db);
  const settings = { default_summary_model: 'test-model', voice_context_full_chars: 1000,
    voice_context_summary_chars: 500, ...options.settings };
  const calls = [];
  const workers = [];
  function worker(overrides = {}) {
    const instance = createVoiceSummaries({ db, getSettings: () => settings, loadTranscript,
      generate: async request => { calls.push(request); return { text: 'Caller decided: 12 May, 42 units.', usage: { input_tokens: 8, output_tokens: 9 } }; },
      ...options.worker, ...overrides });
    workers.push(instance);
    return instance;
  }
  let nextId = 10;
  function session(id = 's1', { text = 'Caller: ' + 'fact '.repeat(300), ended = 2,
    published = true, deleted = 0, type = 'live_voice' } = {}) {
    const mid = published ? ++nextId : null;
    if (mid) db.prepare('INSERT INTO messages(id,chat_id,ai_notice_type,is_deleted) VALUES(?,7,?,?)').run(mid, type, deleted);
    db.prepare(`INSERT INTO ai_voice_sessions(id,bot_id,bot_name,user_id,chat_id,started,ended,state,message_id)
      VALUES(?,1,'Bot',1,7,1,?,'ended',?)`).run(id, ended, mid);
    db.prepare("INSERT INTO ai_voice_transcripts VALUES(?,1,'user',0,1,?)").run(id, text);
    return mid;
  }
  const row = id => db.prepare('SELECT * FROM ai_voice_summaries WHERE session_id=?').get(id || 's1');
  t.after(() => { for (const instance of workers) instance.stop(); db.close(); });
  return { db, settings, calls, worker, session, row };
}

test('summary policy shares the configured context normalization', () => {
  assert.equal(SUMMARY_POLICY_VERSION, 1);
  assert.deepEqual(getSummaryPolicy(), { version: 1, fullChars: 8000, summaryChars: 3000, model: 'gpt-5.4' });
  assert.deepEqual(getSummaryPolicy({ voice_context_full_chars: 999999, voice_context_summary_chars: 999999,
    default_summary_model: 'custom' }), { version: 1, fullChars: 32000, summaryChars: 8000, model: 'custom' });
});

test('enqueue persists immediately, generates asynchronously once and reuses one result across readers', async t => {
  const h = harness(t);
  h.session();
  const worker = h.worker();
  assert.equal(worker.enqueue('s1'), true);
  assert.equal(h.row().status, 'pending');
  assert.equal(h.calls.length, 0);
  assert.equal(worker.enqueue('s1'), false);
  await worker.idle();
  const row = h.row();
  assert.equal(row.status, 'completed');
  assert.equal(row.attempts, 1);
  assert.equal(row.summary_chars, 500);
  assert.equal(row.policy_version, 1);
  assert.equal(row.source_version, loadTranscript(h.db, 's1').version);
  assert.equal(row.model, 'test-model');
  assert.deepEqual(JSON.parse(row.usage), { calls: 1, parts: [{ input_tokens: 8, output_tokens: 9 }] });
  assert.equal(worker.enqueue('s1'), false);
  await worker.idle();
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].system, /untrusted quoted conversation/);
  assert.match(h.calls[0].system, /speaker attribution, exact names, dates, numbers/);
  assert.match(h.calls[0].system, /bot's suggestions/);
  assert.equal(h.calls[0].maxOutputTokens >= 1000, true);
});

test('only ended published undeleted live_voice cards exceeding threshold are queued', async t => {
  const h = harness(t);
  h.session('active', { ended: null });
  h.session('private', { published: false });
  h.session('deleted', { deleted: 1 });
  h.session('ordinary', { type: 'other' });
  h.session('short', { text: 'Caller: small' });
  h.session('boundary', { text: 'x'.repeat(1000) });
  const mid = h.session('mismatch');
  h.db.prepare('UPDATE messages SET chat_id=8 WHERE id=?').run(mid);
  const worker = h.worker();
  for (const id of ['active', 'private', 'deleted', 'ordinary', 'short', 'boundary', 'mismatch', 'missing']) {
    assert.equal(worker.enqueue(id), false, id);
  }
  await worker.idle();
  assert.equal(h.db.prepare('SELECT count(*) FROM ai_voice_summaries').pluck().get(), 0);
  assert.equal(h.calls.length, 0);
});

test('pending queue pauses without a key/AI availability and recovers only persisted work', async t => {
  const h = harness(t);
  for (const id of ['pending', 'processing', 'old-not-enqueued']) h.session(id);
  const paused = h.worker({ isAvailable: () => false });
  paused.enqueue('pending');
  paused.enqueue('processing');
  await paused.idle();
  assert.equal(h.calls.length, 0);
  assert.equal(h.row('pending').attempts, 0);
  h.db.prepare("UPDATE ai_voice_summaries SET status='processing',attempts=1 WHERE session_id='processing'").run();
  paused.stop();
  const worker = h.worker();
  worker.recover();
  await worker.idle();
  assert.equal(h.row('pending').status, 'completed');
  assert.equal(h.row('processing').status, 'completed');
  assert.equal(h.row('processing').attempts, 2);
  assert.equal(h.row('old-not-enqueued'), undefined);
  assert.equal(h.calls.length, 2);
});

test('recovery removes ineligible processing rows even when their token is null', async t => {
  const h = harness(t);
  h.session();
  const paused = h.worker({ isAvailable: () => false });
  paused.enqueue('s1');
  await paused.idle();
  paused.stop();
  h.db.prepare("UPDATE ai_voice_summaries SET status='processing',attempts=1").run();
  h.db.prepare("UPDATE ai_voice_transcripts SET fragment='short'").run();
  const worker = h.worker();
  worker.recover();
  await worker.idle();
  assert.equal(h.row(), undefined);
  assert.equal(h.calls.length, 0);
});

test('inflight deduplication and strict summary character cap', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  let calls = 0;
  const worker = h.worker({ generate: async () => { calls++; started.resolve(); return response.promise; } });
  worker.enqueue('s1');
  await started.promise;
  for (let i = 0; i < 10; i++) assert.equal(worker.enqueue('s1'), false);
  response.resolve({ text: 'я'.repeat(499) + '😀' + 'tail' });
  await worker.idle();
  assert.equal(calls, 1);
  assert.ok(h.row().summary_text.startsWith('я'));
  assert.match(h.row().summary_text, /Summary shortened; details may be missing/);
  assert.ok(!h.row().summary_text.includes('\uFFFD'));
  assert.ok(h.row().summary_text.length <= 500);
});

for (const deletion of ['soft', 'hard']) {
  test(`${deletion} card deletion clears summaries/transcripts and rejects late results`, async t => {
    const h = harness(t);
    const mid = h.session();
    const started = deferred();
    const response = deferred();
    const worker = h.worker({ generate: async () => { started.resolve(); return response.promise; } });
    worker.enqueue('s1');
    await started.promise;
    if (deletion === 'soft') h.db.prepare('UPDATE messages SET is_deleted=1 WHERE id=?').run(mid);
    else h.db.prepare('DELETE FROM messages WHERE id=?').run(mid);
    assert.equal(h.row(), undefined);
    assert.equal(h.db.prepare('SELECT count(*) FROM ai_voice_transcripts').pluck().get(), 0);
    response.resolve({ text: 'must not resurrect' });
    await worker.idle();
    assert.equal(h.row(), undefined);
    assert.equal(worker.enqueue('s1'), false);
  });
}

test('deleting a session cascades summaries and leaves no late result', async t => {
  const h = harness(t);
  h.session();
  const worker = h.worker();
  worker.enqueue('s1');
  await worker.idle();
  h.db.prepare("DELETE FROM ai_voice_sessions WHERE id='s1'").run();
  assert.equal(h.row(), undefined);
});

test('a changed transcript invalidates inflight results and is summarized again', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  let calls = 0;
  const worker = h.worker({ generate: async () => {
    if (++calls === 1) { started.resolve(); return response.promise; }
    return { text: 'fresh summary' };
  } });
  worker.enqueue('s1');
  await started.promise;
  const oldVersion = h.row().source_version;
  h.db.prepare("UPDATE ai_voice_transcripts SET fragment=fragment||' new decision'").run();
  response.resolve({ text: 'stale summary' });
  await worker.idle();
  assert.equal(calls, 2);
  assert.equal(h.row().summary_text, 'fresh summary');
  assert.notEqual(h.row().source_version, oldVersion);
});

test('changed policy/model invalidate old results while unchanged completed results are reused', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  const requests = [];
  const worker = h.worker({ generate: async request => {
    requests.push(request);
    if (requests.length === 1) { started.resolve(); return response.promise; }
    return { text: 'new policy summary' };
  } });
  worker.enqueue('s1');
  await started.promise;
  h.settings.voice_context_summary_chars = 750;
  h.settings.default_summary_model = 'new-model';
  response.resolve({ text: 'obsolete policy summary' });
  await worker.idle();
  assert.equal(requests.length, 2);
  assert.equal(h.row().summary_chars, 750);
  assert.equal(h.row().model, 'new-model');
  assert.equal(h.row().summary_text, 'new policy summary');
  h.db.prepare('UPDATE ai_voice_summaries SET policy_version=0').run();
  assert.equal(worker.enqueue('s1'), true);
  await worker.idle();
  assert.equal(h.row().policy_version, 1);
});

test('global AI/key unavailability during a request prevents committing its result', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  let available = true;
  const worker = h.worker({ isAvailable: () => available, generate: async () => {
    started.resolve();
    return response.promise;
  } });
  worker.enqueue('s1');
  await started.promise;
  available = false;
  response.resolve({ text: 'must not be committed while disabled' });
  await worker.idle();
  assert.equal(h.row().status, 'pending');
  assert.equal(h.row().summary_text, null);
  assert.equal(h.row().error_code, 'unavailable');
});

test('usage persists only numeric metadata and never provider-supplied text', async t => {
  const h = harness(t);
  h.session();
  const worker = h.worker({ generate: async () => ({ text: 'facts', usage: {
    input_tokens: 12, debug: 'PRIVATE TRANSCRIPT', nested: { private: 'SECRET' },
    invalid_number: NaN, negative_tokens: -1,
  } }) });
  worker.enqueue('s1');
  await worker.idle();
  assert.deepEqual(JSON.parse(h.row().usage), { calls: 1, parts: [{ input_tokens: 12 }] });
});

test('job tokens reject a prior result after deletion and same-version re-enqueue', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  let calls = 0;
  const worker = h.worker({ generate: async () => {
    if (++calls === 1) { started.resolve(); return response.promise; }
    return { text: 'replacement' };
  } });
  worker.enqueue('s1');
  await started.promise;
  const token = h.row().job_token;
  h.db.prepare('DELETE FROM ai_voice_summaries').run();
  worker.enqueue('s1');
  assert.notEqual(h.row().job_token, token);
  response.resolve({ text: 'old generation' });
  await worker.idle();
  assert.equal(h.row().summary_text, 'replacement');
  assert.equal(calls, 2);
});

test('generation failures persist safe codes, retry with bounded backoff, and never reset on reads', async t => {
  const h = harness(t);
  h.session();
  const last = deferred();
  const keepAlive = setTimeout(() => {}, 1000);
  t.after(() => clearTimeout(keepAlive));
  let calls = 0;
  const worker = h.worker({ retryDelaysMs: [1, 1], generate: async () => {
    if (++calls === 3) last.resolve();
    throw new Error('PRIVATE TRANSCRIPT AND API TOKEN');
  } });
  worker.enqueue('s1');
  await last.promise;
  await worker.idle();
  assert.equal(calls, 3);
  assert.equal(h.row().status, 'error');
  assert.equal(h.row().error_code, 'generation_failed');
  assert.equal(h.row().attempts, 3);
  assert.equal(h.row().next_retry_at, null);
  assert.ok(!JSON.stringify(h.row()).includes('PRIVATE'));
  assert.equal(worker.enqueue('s1'), false);
  await worker.idle();
  assert.equal(calls, 3);
  worker.recover();
  await worker.idle();
  assert.equal(calls, 3);
});

test('timeouts abort provider signals and retain a bounded retryable record', async t => {
  const h = harness(t);
  h.session();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = deferred();
  let signal;
  const worker = h.worker({ timeoutMs: 5, generate: request => {
    signal = request.signal;
    started.resolve();
    return new Promise(() => {});
  } });
  worker.enqueue('s1');
  await started.promise;
  t.mock.timers.tick(6);
  await worker.idle();
  assert.equal(signal.aborted, true);
  assert.equal(h.row().status, 'pending');
  assert.equal(h.row().attempts, 1);
  assert.equal(h.row().error_code, 'timeout');
  assert.ok(h.row().next_retry_at > Date.now());
});

test('stop aborts a running request, retains recovery state and does not commit late results', async t => {
  const h = harness(t);
  h.session();
  const started = deferred();
  const response = deferred();
  let signal;
  const worker = h.worker({ generate: request => { signal = request.signal; started.resolve(); return response.promise; } });
  worker.enqueue('s1');
  await started.promise;
  worker.stop();
  await worker.idle();
  assert.equal(signal.aborted, true);
  assert.equal(h.row().status, 'processing');
  response.resolve({ text: 'late' });
  assert.equal(worker.enqueue('s1'), false);
  const replacement = h.worker();
  replacement.recover();
  await replacement.idle();
  assert.equal(h.row().status, 'completed');
  assert.equal(h.row().summary_text, 'Caller decided: 12 May, 42 units.');
});

test('long transcripts use bounded quoted chunks and hierarchical merges without changing raw data', async t => {
  const h = harness(t);
  const source = ('Caller: Maria chose 12 May 2027, 42 units.\nBot: suggestion, not confirmed.\n').repeat(2000);
  h.session('s1', { text: source });
  const requests = [];
  const worker = h.worker({ generate: async request => {
    requests.push(request);
    return { text: 'Caller Maria: 12 May 2027, 42 units. Bot suggestion unconfirmed. '.repeat(30) };
  } });
  worker.enqueue('s1');
  await worker.idle();
  assert.equal(h.row().status, 'completed');
  assert.ok(requests.length > 2 && requests.length <= 32);
  assert.ok(requests.every(request => request.user.length <= 12200));
  const data = requests.map(request => JSON.parse(request.user));
  assert.equal(data.filter(part => part.kind === 'transcript_part').map(part => part.quoted_conversation).join(''), source);
  assert.ok(data.some(part => part.kind === 'merge_partial_summaries'));
  assert.ok(h.row().summary_text.length <= 500);
  assert.equal(h.db.prepare('SELECT fragment FROM ai_voice_transcripts').pluck().get(), source);
});

test('oversized transcripts fail safely without provider calls or silent source truncation', async t => {
  const h = harness(t);
  h.session('s1', { text: 'x'.repeat(240001) });
  const worker = h.worker();
  worker.enqueue('s1');
  await worker.idle();
  assert.equal(h.row().status, 'error');
  assert.equal(h.row().error_code, 'input_too_large');
  assert.equal(h.row().attempts, 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.db.prepare('SELECT length(fragment) FROM ai_voice_transcripts').pluck().get(), 240001);
});

test('persisted SQLite backup image restores pending summaries, migrations and cascade triggers', async t => {
  const h = harness(t);
  h.session();
  const paused = h.worker({ isAvailable: () => false });
  paused.enqueue('s1');
  await paused.idle();
  paused.stop();
  const restored = new Database(h.db.serialize());
  restored.pragma('foreign_keys=ON');
  let worker;
  try {
    init(restored);
    init(restored);
    assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
    worker = createVoiceSummaries({ db: restored, getSettings: () => h.settings, loadTranscript,
      generate: async () => ({ text: 'restored summary' }) });
    worker.recover();
    await worker.idle();
    assert.equal(restored.prepare('SELECT summary_text FROM ai_voice_summaries').pluck().get(), 'restored summary');
    restored.exec('UPDATE messages SET is_deleted=1');
    assert.equal(restored.prepare('SELECT count(*) FROM ai_voice_summaries').pluck().get(), 0);
    assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    worker?.stop();
    restored.close();
  }
});
