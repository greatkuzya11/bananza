const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { DEFAULT_AI_SETTINGS, getAiSettings, saveAiSettings, deleteQwenKey, sanitizeSettings } = require('../ai/settings');

const VOICE_CONTEXT_LIMITS = [
  ['voice_context_full_chars', 8000, 1000, 32000],
  ['voice_context_summary_chars', 3000, 500, 8000],
  ['voice_context_tail_chars', 1500, 0, 8000],
  ['voice_context_budget_chars', 16000, 8000, 64000],
  ['voice_context_budget_tokens', 6000, 2000, 16000],
];

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE ai_bot_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT
    );
  `);
  return db;
}

test('shared voice context defaults apply to empty and legacy global settings', (t) => {
  const db = createDb();
  t.after(() => db.close());

  for (const [field, fallback] of VOICE_CONTEXT_LIMITS) {
    assert.equal(DEFAULT_AI_SETTINGS[field], fallback);
    assert.equal(getAiSettings(db)[field], fallback);
    assert.equal(sanitizeSettings({})[field], fallback);
  }

  db.prepare('INSERT INTO ai_bot_settings(key, value) VALUES(?, ?)')
    .run('global', JSON.stringify({ grok_enabled: true, default_summary_model: 'custom-summary' }));
  const legacy = getAiSettings(db);
  for (const [field, fallback] of VOICE_CONTEXT_LIMITS) assert.equal(legacy[field], fallback);
  assert.equal(legacy.grok_enabled, true);
  assert.equal(legacy.default_summary_model, 'custom-summary');
});

for (const [field, fallback, min, max] of VOICE_CONTEXT_LIMITS) {
  test(`shared voice context ${field} sanitizes boundaries and persists readback`, (t) => {
    const db = createDb();
    t.after(() => db.close());

    const cases = [
      [min - 1, min],
      [min, min],
      [max, max],
      [max + 1, max],
      [String(fallback + 0.6), fallback + 1],
      ['not-a-number', fallback],
      [Infinity, fallback],
    ];
    for (const [input, expected] of cases) {
      const saved = saveAiSettings(db, { [field]: input }, 'test-secret');
      assert.equal(saved[field], expected, `save ${field} from ${input}`);
      assert.equal(getAiSettings(db)[field], expected, `read ${field} from ${input}`);
      assert.equal(sanitizeSettings({ [field]: input })[field], expected, `sanitize ${field} from ${input}`);
      const stored = JSON.parse(db.prepare('SELECT value FROM ai_bot_settings WHERE key=?').get('global').value);
      assert.equal(stored[field], expected, `stored ${field} from ${input}`);
      assert.equal(Object.hasOwn(saved, 'openai_key_encrypted'), false);
    }
  });
}

test('partial saves preserve shared voice settings across providers and retain a zero tail', (t) => {
  const db = createDb();
  t.after(() => db.close());
  const voice = {
    voice_context_full_chars: 12000,
    voice_context_summary_chars: 2000,
    voice_context_tail_chars: 0,
    voice_context_budget_chars: 24000,
    voice_context_budget_tokens: 7500,
  };
  saveAiSettings(db, { ...voice, enabled: true, default_summary_model: 'custom-summary' }, 'test-secret');
  const saved = saveAiSettings(db, { qwen_enabled: true, voice_context_summary_chars: 2500 }, 'test-secret');
  const expected = { ...voice, voice_context_summary_chars: 2500 };
  for (const [field] of VOICE_CONTEXT_LIMITS) assert.equal(saved[field], expected[field]);

  // Missing/nullish fields in another provider's settings payload must not reset shared limits.
  saveAiSettings(db, { grok_enabled: true, voice_context_full_chars: null, voice_context_tail_chars: undefined }, 'test-secret');
  const reread = getAiSettings(db);
  for (const [field] of VOICE_CONTEXT_LIMITS) assert.equal(reread[field], expected[field]);
  assert.equal(reread.enabled, true);
  assert.equal(reread.qwen_enabled, true);
  assert.equal(reread.grok_enabled, true);
  assert.equal(reread.default_summary_model, 'custom-summary');

  // The existing global settings JSON can be restored without separate runtime files.
  const restored = createDb();
  t.after(() => restored.close());
  const payload = db.prepare('SELECT value FROM ai_bot_settings WHERE key=?').get('global').value;
  restored.prepare('INSERT INTO ai_bot_settings(key, value) VALUES(?, ?)').run('global', payload);
  for (const [field] of VOICE_CONTEXT_LIMITS) assert.equal(getAiSettings(restored)[field], expected[field]);
});

test('shared voice context normalizes limits read from existing settings JSON', (t) => {
  const db = createDb();
  t.after(() => db.close());
  const raw = Object.fromEntries(VOICE_CONTEXT_LIMITS.map(([field, , , max]) => [field, max + 1]));
  db.prepare('INSERT INTO ai_bot_settings(key, value) VALUES(?, ?)').run('global', JSON.stringify(raw));
  const read = getAiSettings(db);
  for (const [field, , , max] of VOICE_CONTEXT_LIMITS) assert.equal(read[field], max);
});

test('getAiSettings derives provider interactive flags from enabled providers when fields are absent', (t) => {
  const db = createDb();
  t.after(() => db.close());

  db.prepare(`
    INSERT INTO ai_bot_settings(key, value, updated_at)
    VALUES(?, ?, datetime('now'))
  `).run('global', JSON.stringify({
    enabled: true,
    grok_enabled: false,
    deepseek_enabled: true,
    qwen_enabled: true,
    yandex_enabled: true,
  }));

  const settings = getAiSettings(db);

  assert.equal(settings.openai_interactive_enabled, true);
  assert.equal(settings.grok_interactive_enabled, false);
  assert.equal(settings.deepseek_interactive_enabled, true);
  assert.equal(settings.qwen_interactive_enabled, true);
  assert.equal(settings.yandex_interactive_enabled, true);
  assert.equal(settings.deepseek_request_timeout_ms, 600000);
  assert.equal(settings.qwen_request_timeout_ms, 600000);
});

test('saveAiSettings persists explicit provider interactive flags', (t) => {
  const db = createDb();
  t.after(() => db.close());

  const saved = saveAiSettings(db, {
    enabled: true,
    openai_interactive_enabled: false,
    grok_enabled: true,
    grok_interactive_enabled: true,
    deepseek_enabled: true,
    deepseek_interactive_enabled: false,
    deepseek_request_timeout_ms: 900000,
    qwen_enabled: true,
    qwen_interactive_enabled: false,
    qwen_request_timeout_ms: 900000,
    qwen_api_key: 'local-qwen',
    yandex_enabled: true,
    yandex_interactive_enabled: true,
  }, 'test-secret');

  assert.equal(saved.openai_interactive_enabled, false);
  assert.equal(saved.grok_interactive_enabled, true);
  assert.equal(saved.deepseek_interactive_enabled, false);
  assert.equal(saved.deepseek_request_timeout_ms, 900000);
  assert.equal(saved.qwen_interactive_enabled, false);
  assert.equal(saved.qwen_request_timeout_ms, 900000);
  assert.equal(saved.has_qwen_key, true);
  assert.equal(saved.masked_qwen_key, 'loc...qwen');
  assert.equal(saved.yandex_interactive_enabled, true);

  const reread = getAiSettings(db);
  assert.equal(reread.openai_interactive_enabled, false);
  assert.equal(reread.grok_interactive_enabled, true);
  assert.equal(reread.deepseek_interactive_enabled, false);
  assert.equal(reread.deepseek_request_timeout_ms, 900000);
  assert.equal(reread.qwen_interactive_enabled, false);
  assert.equal(reread.qwen_request_timeout_ms, 900000);
  assert.equal(reread.yandex_interactive_enabled, true);
});

test('saveAiSettings clamps DeepSeek request timeout between 30 and 1800 seconds', (t) => {
  const db = createDb();
  t.after(() => db.close());

  const tooLow = saveAiSettings(db, {
    deepseek_request_timeout_ms: 1000,
  }, 'test-secret');
  assert.equal(tooLow.deepseek_request_timeout_ms, 30000);

  const tooHigh = saveAiSettings(db, {
    deepseek_request_timeout_ms: 3600000,
  }, 'test-secret');
  assert.equal(tooHigh.deepseek_request_timeout_ms, 1800000);
});

test('saveAiSettings clamps Qwen timeout and deleteQwenKey clears the stored secret', (t) => {
  const db = createDb();
  t.after(() => db.close());

  const tooLow = saveAiSettings(db, {
    qwen_request_timeout_ms: 1000,
    qwen_api_key: 'local-qwen',
  }, 'test-secret');
  assert.equal(tooLow.qwen_request_timeout_ms, 30000);
  assert.equal(tooLow.has_qwen_key, true);

  const tooHigh = saveAiSettings(db, {
    qwen_request_timeout_ms: 3600000,
  }, 'test-secret');
  assert.equal(tooHigh.qwen_request_timeout_ms, 1800000);

  const deleted = deleteQwenKey(db);
  assert.equal(deleted.has_qwen_key, false);
  assert.equal(deleted.masked_qwen_key, '');
});

test('local image settings persist independently of text Qwen and normalize limits', (t) => {
  const db = createDb();
  t.after(() => db.close());
  saveAiSettings(db, { qwen_enabled: true, qwen_base_url: 'http://127.0.0.1:8000/v1' }, 'test-secret');
  saveAiSettings(db, {
    local_image_enabled: true,
    local_image_base_url: 'http://127.0.0.1:1234/',
    local_image_default_size: '768x1024',
    local_image_timeout_ms: 900000,
  }, 'test-secret');
  const saved = getAiSettings(db);
  assert.equal(saved.local_image_enabled, true);
  assert.equal(saved.local_image_base_url, 'http://127.0.0.1:1234');
  assert.equal(saved.local_image_default_size, '768x1024');
  assert.equal(saved.local_image_timeout_ms, 900000);
  assert.equal(saved.qwen_enabled, true);
  assert.equal(saved.qwen_base_url, 'http://127.0.0.1:8000/v1');
  const normalized = saveAiSettings(db, { local_image_timeout_ms: 1, local_image_default_size: '99999x99999' }, 'test-secret');
  assert.equal(normalized.local_image_timeout_ms, 30000);
  assert.equal(normalized.local_image_default_size, '1024x1024');
});
