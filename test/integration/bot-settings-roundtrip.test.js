const test = require('node:test');
const assert = require('node:assert/strict');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario } = require('../support/scenario');

test('bot editors return the saved values on update and reload', async (t) => {
  const sandbox = await createSandbox({ name: 'bot-settings-roundtrip' });
  t.after(() => sandbox.stop());
  const { admin } = await createBasicChatScenario(sandbox.baseUrl);
  const profile = { style: '', tone: '', behavior_rules: 'Первая строка\nВторая', speech_patterns: 'Привет!' };
  const response = { response_model: 'test-response', temperature: 0, max_tokens: 1200 };
  const text = { ...profile, ...response, summary_model: 'test-summary', visible_to_users: true };
  const image = {
    image_resolution: '1536x1024', image_model: 'gpt-image-2', image_quality: 'high',
    image_background: 'opaque', image_output_format: 'webp',
  };
  const grok = { image_model: 'grok-imagine-image', image_resolution: '2k', image_aspect_ratio: '16:9' };
  const permissions = { allow_image_generate: false, allow_image_edit: false };
  const shot = { ...response, chatshot_context_limit: 37, available_in_all_chats: true };
  const cases = [
    ['ai', text], ['deepseek-ai', text], ['qwen-ai', text], ['yandex-ai', text], ['grok-ai', text],
    ['openai-image', { ...image, ...permissions, visible_to_users: true }],
    ['openai-universal', { ...text, ...image, ...permissions, allow_text: true,
      allow_document: false, document_default_format: 'txt' }],
    ['grok-ai', { ...profile, ...grok, kind: 'image', image_risk_filter_enabled: false, allow_image_generate: false }],
    ['grok-universal', { ...text, ...grok, ...permissions, image_risk_filter_enabled: false }],
    ['openai-chatshot', { ...shot, ...image }], ['grok-chatshot', { ...shot, ...grok }],
    ['local-image', { image_seed: 0, visible_to_users: true }],
    ...['openai', 'grok', 'deepseek', 'qwen', 'yandex'].map(provider => [
      provider + '-convert', { ...response, transform_prompt: 'Сократи текст', available_in_all_chats: true },
    ]),
  ];
  for (const [index, [route, fields]] of cases.entries()) {
    await t.test(route + (fields.kind ? ' ' + fields.kind : ''), async () => {
      const url = '/api/admin/' + route + '-bots';
      const { bot } = (await admin.request(url, {
        method: 'POST', json: {
          name: 'Original ' + index, kind: fields.kind, mention: 'original_' + index,
          ...('style' in fields ? { style: 'Original style', tone: 'Original tone' } : {}),
        },
      })).data;
      const json = { name: 'Изменённый ' + index, enabled: true, ...fields };
      const result = (await admin.request(url + '/' + bot.id, { method: 'PUT', json })).data;
      const list = fields.kind === 'image' ? 'imageBots' : 'bots';
      const lookup = state => state[list].find(row => row.id === bot.id);
      const reloaded = lookup((await admin.request(url)).data);
      for (const row of [result.bot, lookup(result.state), reloaded]) {
        assert.deepEqual(Object.fromEntries(Object.keys(json).map(key => [key, row[key]])), json);
      }
    });
  }
});
