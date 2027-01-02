const test = require('node:test');
const assert = require('node:assert/strict');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario, waitFor } = require('../support/scenario');
const { wav } = require('../support/pcmWav');

function recording() {
  const form = new FormData();
  form.append('file', new Blob([wav()], { type: 'audio/wav' }), 'voice.wav');
  form.append('sampleRate', '16000');
  form.append('durationMs', '1000');
  return form;
}

test('DeepSeek voice settings, dictation, automatic and manual WS results, context and stored transcripts', async t => {
  const sandbox = await createSandbox({ name: 'asr' });
  t.after(() => sandbox.stop());
  const { admin, bob, groupChat } = await createBasicChatScenario(sandbox.baseUrl);
  const put = async (path, json) => (await admin.request('/api/admin/' + path, { method: 'PUT', json })).data;
  const configure = patch => put('voice-settings', patch);
  const dictate = async () => (await bob.request('/api/voice/dictation', { method: 'POST', formData: recording() })).data;
  const transcribe = async id => (await admin.request('/api/messages/' + id + '/transcribe', { method: 'POST' })).data;

  await put('deepseek-ai-bots/settings', { deepseek_api_key: 'shared-asr-fixture', deepseek_enabled: false });
  const result = await configure({ voice_notes_enabled: true, active_provider: 'deepseek', deepseek_api_key: 'ignored' });
  assert.equal(result.settings.has_deepseek_key, true);
  assert.doesNotMatch(JSON.stringify(result), /shared-asr-fixture|ignored|deepseek_key_(encrypted|masked)/);
  const features = (await bob.request('/api/features')).data;
  assert.equal(features.voice_notes_enabled, true);
  assert.equal(features.has_deepseek_key, undefined);
  const testModel = async () => (await admin.request('/api/admin/voice-settings/test-model', {
    method: 'POST', json: { active_provider: 'deepseek', fallback_to_openai: true, openai_api_key: 'draft' },
  })).data;
  assert.equal((await testModel()).result.model, 'deepseek-asr');
  assert.equal((await dictate()).text, 'DeepSeek test transcript');
  await put('ai-bots/settings', { enabled: true, openai_api_key: 'context-fixture' });
  const { data: { bot } } = await admin.request('/api/admin/openai-convert-bots', { method: 'POST', json: {
    name: 'ASR cleanup', enabled: true, available_in_all_chats: true, response_model: 'gpt-4o-mini',
    transform_prompt: 'Clean up this transcript.', temperature: 0.3, max_tokens: 1000,
  } });
  const socket = await bob.openWebSocket();
  t.after(() => socket.close());
  const events = [];
  socket.on('message', raw => {
    const event = JSON.parse(raw);
    if (event.type === 'message_transcription') events.push(event);
  });
  const chat = '/api/chats/' + groupChat.id;
  const ids = [];
  for (const auto of [false, true]) {
    await configure({ auto_transcribe_on_send: auto, context_bot_enabled: auto, context_bot_id: bot.id });
    const text = auto ? 'Mock OpenAI response' : 'DeepSeek test transcript';
    assert.equal((await dictate()).text, text);
    const { data: { id } } = await bob.request(chat + '/voice-message', { method: 'POST', formData: recording() });
    ids.push(id);
    if (!auto) assert.equal((await transcribe(id)).status, 'pending');
    await waitFor(() => {
      const completed = events.find(e => e.messageId === id && e.status === 'completed');
      assert.ok(completed);
      assert.equal(completed.text, text);
      assert.equal(completed.model, 'deepseek-asr');
      assert.equal(completed.provider, 'deepseek');
    });
    const history = (await bob.request(chat + '/messages', { searchParams: { meta: 1 } })).data;
    const saved = history.messages.find(m => m.id === id);
    assert.equal(saved.transcription_text, text);
    assert.equal(saved.transcription_provider, 'deepseek');
  }
  await admin.request('/api/admin/deepseek-ai-bots/key', { method: 'DELETE' });
  const failed = await testModel();
  assert.equal(failed.ok, false);
  assert.equal(failed.settings.has_deepseek_key, false);
  assert.match(failed.error, /DeepSeek API key/);
  assert.equal((await transcribe(ids[0])).text, 'DeepSeek test transcript');
  assert.equal((await transcribe(ids[1])).text, 'Mock OpenAI response');
  await configure({ fallback_to_openai: true, fallback_model: 'gpt-4o-transcribe',
    openai_api_key: 'voice-fixture', context_bot_enabled: false });
  assert.equal((await dictate()).provider, 'openai');
  await put('deepseek-ai-bots/settings', { deepseek_api_key: 'replacement-fixture' });
  assert.equal((await dictate()).provider, 'deepseek');
});
