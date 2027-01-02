const test = require('node:test');
const assert = require('node:assert/strict');
const { createSandbox } = require('../support/runtimeSandbox');
const { createSession, waitForSocketMessage } = require('../support/api');
const { createBasicChatScenario, waitFor } = require('../support/scenario');
const { validate, buildSession } = require('../../ai/live/config');
const base = '/api/admin/openai-voice-bots';

test('editor dictation defaults to OpenAI and sends WebM and MP4 to DeepSeek in memory using the current shared key', async (t) => {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const ffmpeg = require('../../voice/ffmpeg').checkFfmpeg();
  if (!ffmpeg.available) return t.skip('Requires FFmpeg for the WebM and MP4 fixtures');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bananza-dictation-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const sandbox = await createSandbox({ name: 'live-dictation', env: { TMPDIR: tempDir, TEMP: tempDir, TMP: tempDir } });
  t.after(() => sandbox.stop());
  const admin = createSession(sandbox.baseUrl);
  const user = createSession(sandbox.baseUrl);
  await admin.register();
  await user.register();
  const uploads = path.join(sandbox.appDir, 'uploads');
  const initialUploads = fs.readdirSync(uploads, { recursive: true });
  const initialTemp = fs.readdirSync(tempDir, { recursive: true });
  const fixtures = {};
  for (const format of ['webm', 'mp4']) {
    const encoding = format === 'webm' ? ['-c:a', 'libopus'] : ['-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov'];
    const audio = spawnSync(ffmpeg.command, [
      '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=1', ...encoding, '-f', format, 'pipe:1',
    ], { windowsHide: true });
    assert.equal(audio.status, 0, audio.stderr.toString());
    fixtures[format] = audio.stdout;
  }
  const dictate = async (client, provider, format, expectedStatus = 200) => {
    const formData = new FormData();
    formData.set('audio', new Blob([fixtures[format]], { type: 'audio/' + format }), 'dictation.' + format);
    if (provider) formData.set('provider', provider);
    return (await client.request(base + '/dictate', { method: 'POST', formData, expectedStatus })).data;
  };
  await dictate(user, 'deepseek', 'webm', 403);
  assert.equal((await dictate(admin, 'unknown', 'webm', 400)).code, 'invalid');
  assert.equal((await admin.request(base)).data.has_deepseek_key, false);
  await admin.request('/api/admin/deepseek-ai-bots/settings', {
    method: 'PUT', json: { deepseek_api_key: 'dictation-test-key' },
  });
  const metadata = (await admin.request(base)).data;
  assert.equal(metadata.has_deepseek_key, true);
  assert.ok(!JSON.stringify(metadata).includes('dictation-test-key'));
  for (const format of ['webm', 'mp4']) {
    assert.deepEqual(await dictate(admin, 'deepseek', format), { text: 'DeepSeek test transcript' });
  }
  fixtures.wav = Buffer.alloc(0);
  assert.match((await dictate(admin, 'deepseek', 'wav', 400)).error, /no speech/);
  await admin.request('/api/admin/ai-bots/settings', {
    method: 'PUT', json: { enabled: true, openai_api_key: 'live-openai-fixture' },
  });
  assert.equal((await dictate(admin, undefined, 'webm')).text, 'Mock OpenAI transcript');
  assert.equal((await dictate(admin, 'openai', 'mp4')).text, 'Mock OpenAI transcript');
  await admin.request('/api/admin/deepseek-ai-bots/key', { method: 'DELETE' });
  assert.equal((await admin.request(base)).data.has_deepseek_key, false);
  const failure = await dictate(admin, 'deepseek', 'webm', 400);
  assert.equal(failure.code, 'deepseek_asr');
  assert.match(failure.error, /DeepSeek API key/);
  assert.deepEqual(fs.readdirSync(uploads, { recursive: true }), initialUploads);
  assert.deepEqual(fs.readdirSync(tempDir, { recursive: true }), initialTemp);
});

test('live configuration only permits safe WebRTC and Responses settings', () => {
  const config = validate({
    standby: true,
    extraTools: [
      { type: 'mcp', server_label: 'docs', server_url: 'https://example.com/mcp', require_approval: 'never' },
    ],
  });
  const session = buildSession(config, { userId: 1, history: [{ text: 'hello' }] });
  assert.equal(session.wake_policy.type, 'speech');
  assert.equal(session.delegation.responses.tools.at(-1).require_approval, 'always');
  assert.deepEqual(session.client.data_channel.allowed_client_events, []);
  for (const tool of [
    { type: 'shell', environment: { type: 'local' } },
    { type: 'computer' },
    { type: 'apply_patch' },
    { type: 'local_shell' },
    { type: 'mcp', authorization: 'test' },
  ]) {
    assert.throws(() => validate({ extraTools: [tool] }));
  }
  assert.throws(() => validate({ idle: 2 }));
  assert.throws(() => validate({ advanced: { store: true } }));
});

test('enabling voice without a tokenizer preserves limits and reports storage errors safely', async () => {
  const sandbox = await createSandbox({ name: 'voice-save', env: { BANANZA_TEST_NO_TOKENIZER: '1' } });
  try {
    const admin = createSession(sandbox.baseUrl);
    await admin.register();
    const url = '/api/admin/openai-universal-bots';
    const { bot } = (await admin.request(url, {
      method: 'POST', json: { name: 'Universal', mention: 'universal' },
    })).data;
    const { defaults } = (await admin.request(base)).data;
    const save = (config, expectedStatus = 200) => admin.request(url + '/' + bot.id, {
      method: 'PUT', json: { voice: { enabled: true, config, tokens: {} } }, expectedStatus,
    });
    const saved = await save(defaults);
    assert.equal(saved.data.bot.voice.enabled, true);
    const bad = await save({ ...defaults, opening: 'я'.repeat(251) }, 400);
    assert.equal(bad.data.code, 'prompt_limit');
    await admin.request(base + '/configuration', { method: 'POST', json: defaults });

    const db = require('better-sqlite3')(require('node:path').join(sandbox.appDir, 'bananza.db'));
    try {
      db.exec(`CREATE TRIGGER reject_voice BEFORE UPDATE ON ai_voice_bot_settings
        BEGIN SELECT RAISE(ABORT, 'private database detail'); END;`);
    } finally {
      db.close();
    }
    const failed = await save({ ...defaults, voice: 'coral' }, 500);
    assert.deepEqual(failed.data, { error: 'botSaveFailed', code: 'botSaveFailed' });
    const reloaded = (await admin.request(url)).data.bots.find(item => item.id === bot.id);
    assert.deepEqual(reloaded.voice, saved.data.bot.voice);
  } finally {
    await sandbox.stop();
  }
});

test('one private Live session with public transcript, approvals and no duplicate messages', async () => {
  const sandbox = await createSandbox({ name: 'live-voice', env: { BANANZA_TEST_VOICE_HISTORY: '1' } });
  try {
    const { admin, bob, carol, groupChat, privateChat } = await createBasicChatScenario(sandbox.baseUrl);
    const chat = '/api/chats/' + groupChat.id;
    await bob.request(base, { expectedStatus: 403 });
    await admin.request('/api/admin/ai-bots/settings', {
      method: 'PUT',
      json: { enabled: true, openai_api_key: 'sk-live-fixture' },
    });
    const post = (user, url, json, expectedStatus = 200) =>
      user.request(url, { method: 'POST', json, expectedStatus }).then((x) => x.data);
    const bots = '/api/admin/ai-bots';
    const { bot } = await post(admin, bots, {
      name: 'Luna', mention: 'luna', enabled: true,
      voice: { enabled: true, config: { tools: ['send_message'], voicePrompt: 'secret prompt' } },
    });
    assert.equal(bot.voice.enabled, true);
    assert.deepEqual((await bob.request(chat + '/voice-bots')).data, []);
    await post(bob, chat + '/voice-sessions', { botId: bot.id, sdp: 'v=0', publishTranscript: true }, 403);
    await admin.request(bots + '/chat-settings', {
      method: 'PUT', json: { botId: bot.id, chatId: groupChat.id, enabled: true },
    });
    await admin.request(bots + '/' + bot.id, {
      method: 'PUT', json: { name: 'Bad', voice: { enabled: true, config: { minutes: -1 } } }, expectedStatus: 400,
    });
    assert.equal((await admin.request(bots)).data.bots.find(b => b.id === bot.id).name, 'Luna');
    const prompts = await post(admin, base + '/generate-prompts', { overall: 'Test' });
    assert.equal(prompts.voicePrompt, 'Voice');
    assert.equal((await admin.request('/api/chats/' + privateChat.id + '/voice-bots')).data.length, 0);
    const available = (await bob.request(chat + '/voice-bots')).data;
    assert.equal(available.length, 1);
    assert.ok(!JSON.stringify(available).includes('secret prompt'));
    assert.ok(!(await bob.request('/api/users')).data.some((x) => x.id === bot.user_id));
    await post(bob, chat + '/messages', { text: 'read me' });
    await post(admin, '/api/chats/' + privateChat.id + '/messages', { text: 'not visible' });
    const offer = { sdp: 'v=0-context', botId: bot.id, publishTranscript: true };
    await post(bob, chat + '/voice-sessions', { ...offer, publishTranscript: false }, 403);
    await carol.request('/api/chats/' + privateChat.id + '/voice-bots', { expectedStatus: 403 });
    const session = await post(bob, chat + '/voice-sessions', offer);
    assert.equal(session.sdp, 'mock-answer');
    const url = '/api/voice-sessions/' + session.id;
    await post(bob, chat + '/voice-sessions', offer, 409);
    await carol.request(url, { expectedStatus: 403 });
    const { approvals, highlights } = (await bob.request(url)).data;
    assert.deepEqual(highlights, [
      { url: 'https://example.com/doc', title: 'Product details' },
      { text: 'Price 125 €' },
    ]);
    assert.deepEqual((await bob.request(url + '?after=1')).data.highlights, highlights.slice(1));
    assert.deepEqual((await bob.request(url + '?after=2')).data.highlights, []);
    assert.equal(approvals.length, 1);
    const answer = { id: approvals[0].id, approved: true };
    await post(carol, url + '/approvals', answer, 403);
    await post(bob, url + '/approvals', answer);
    await post(bob, url + '/approvals', answer, 409);
    await waitFor(async () => {
      assert.deepEqual((await bob.request(url + '?after=2')).data.highlights, [
        { url: 'https://example.com/store', title: 'Store' },
      ]);
    });
    const socket = await carol.openWebSocket();
    const [event, result] = await Promise.all([
      waitForSocketMessage(socket, e => e.type === 'message' && e.message?.ai_notice_type === 'live_voice'),
      post(bob, url + '/close', {}),
    ]).finally(() => socket.close());
    assert.equal(result.state, 'complete');
    await post(bob, url + '/close', {});
    const rows = (await carol.request(chat + '/messages')).data.messages;
    assert.equal(rows.filter((x) => x.ai_notice_type === 'live_voice').length, 1);
    const meta = rows.find(x => x.id === result.messageId).live_voice_meta;
    assert.deepEqual(Object.keys(meta).sort(), ['caller', 'duration', 'waveform']);
    assert.equal(meta.caller, bob.user.display_name);
    assert.equal(meta.waveform.length, 48);
    assert.deepEqual(event.message.live_voice_meta, meta);
    assert.ok(rows.every(x => x.ai_notice_type === 'live_voice' || !x.live_voice_meta));
    assert.equal(rows.filter((x) => x.text === 'Approved message').length, 1);
    const transcript = (await carol.request('/api/messages/' + result.messageId + '/voice-transcript')).data;
    assert.equal(meta.duration, transcript.duration);
    assert.deepEqual(
      transcript.turns.map((r) => r.text),
      ['Hello world', 'Hi', 'Done']
    );
    assert.deepEqual(transcript.sources, ['https://example.com/doc']);
    assert.ok(rows.find((x) => x.id === result.messageId).file_id);
    const stats = (await admin.request(base + '/stats')).data;
    assert.equal(JSON.parse(stats[0].usage).seconds, 9);
    const demo = await post(admin, base + '/test', { botId: bot.id, sdp: 'v=0', config: bot.voice.config });
    await post(admin, '/api/voice-sessions/' + demo.id + '/close', {});
    assert.equal((await carol.request(chat + '/messages')).data.messages.length, rows.length);
    const followup = await post(carol, chat + '/messages', { text: '@luna repeat the last detail' });
    await waitFor(async () => {
      const messages = (await carol.request(chat + '/messages')).data.messages;
      assert.equal(messages.find(m => m.reply_to_id === followup.id)?.text, 'Mock voice context received');
      return true;
    });
    const retry = await post(carol, chat + '/voice-sessions', { ...offer, sdp: 'v=0-repeat' });
    await post(carol, '/api/voice-sessions/' + retry.id + '/close', {});
    const beforeDisable = (await carol.request(chat + '/messages')).data.messages;
    assert.deepEqual(beforeDisable.find(m => m.id === result.messageId).live_voice_meta, meta);
    assert.equal(beforeDisable.filter(m => m.live_voice_meta?.waveform.length === 48).length, 2);
    await post(bob, chat + '/messages/hide', {
      messageIds: beforeDisable.filter(m => m.ai_notice_type === 'live_voice').map(m => m.id),
    });
    assert.ok(!(await bob.request(chat + '/messages')).data.messages.some(m => m.live_voice_meta));
    const interrupted = await post(bob, chat + '/voice-sessions', { ...offer, sdp: 'v=0-hidden' });
    const disabled = await admin.request(bots + '/' + bot.id, {
      method: 'PUT', json: { ...bot, voice: { enabled: false } },
    });
    const interruptedUrl = '/api/voice-sessions/' + interrupted.id;
    assert.equal((await bob.request(interruptedUrl)).data.closed, true);
    await post(bob, interruptedUrl + '/close', {});
    await post(bob, chat + '/voice-sessions', offer, 404);
    assert.equal((await carol.request(chat + '/messages')).data.messages.length, beforeDisable.length);
    const updated = (await admin.request(bots)).data.bots.find(b => b.id === bot.id);
    assert.equal(updated.enabled, true);
    assert.equal(updated.voice.enabled, false);
    assert.equal(updated.voice.config.voicePrompt, 'secret prompt');
    assert.deepEqual(disabled.data.bot.voice, updated.voice);
    assert.equal((await bob.request(chat + '/voice-bots')).data.length, 0);
    assert.ok(
      (await carol.request('/api/messages/' + result.messageId + '/voice-transcript')).data.turns.length
    );
    await admin.request(bots + '/' + bot.id, { method: 'PUT', json: { voice: { enabled: true } } });
    const restore = (await admin.request(bots + '/' + bot.id + '/export')).data.bot;
    assert.equal(restore.voice.config.voicePrompt, 'secret prompt');
    assert.equal(restore.voice.enabled, true);
    assert.ok(!('tokens' in restore.voice) && !('credentials' in restore.voice));
    const withdrawn = await post(carol, chat + '/voice-sessions', offer);
    await admin.request(bots + '/chat-settings', {
      method: 'PUT', json: { botId: bot.id, chatId: groupChat.id, enabled: false },
    });
    const removedUrl = '/api/voice-sessions/' + withdrawn.id;
    assert.equal((await carol.request(removedUrl)).data.closed, true);
    await post(carol, removedUrl + '/close', {});
    assert.equal((await carol.request(chat + '/messages')).data.messages.filter(m => m.ai_notice_type === 'live_voice').length, 2);
    assert.deepEqual((await carol.request(chat + '/voice-bots')).data, []);
    assert.ok((await carol.request('/api/messages/' + result.messageId + '/voice-transcript')).data.turns.length);
    await admin.request('/api/messages/' + result.messageId, { method: 'DELETE' });
    assert.ok(!(await carol.request(chat + '/messages')).data.messages.find(m => m.id === result.messageId)?.live_voice_meta);
    await carol.request('/api/messages/' + result.messageId + '/voice-transcript', { expectedStatus: 404 });
  } finally {
    await sandbox.stop();
  }
});

test('universal bot keeps one profile in a direct voice chat and excludes other chats', async () => {
  const sandbox = await createSandbox({ name: 'live-direct' });
  try {
    const { admin } = await createBasicChatScenario(sandbox.baseUrl);
    const bots = '/api/admin/openai-universal-bots';
    await admin.request('/api/admin/ai-bots/settings', {
      method: 'PUT', json: { enabled: true, openai_api_key: 'sk-live-fixture' },
    });
    const { bot } = (await admin.request(bots, { method: 'POST', json: {
      name: 'Direct', mention: 'directlive', enabled: true, allow_text: true,
      voice: { enabled: true, config: { voice: 'coral', tools: ['read_chat'] } },
    }})).data;
    const direct = async () => '/api/chats/' + (await admin.request('/api/chats/private', {
      method: 'POST', json: { targetUserId: bot.user_id },
    })).data.id;
    const first = await direct();
    const available = (await admin.request(first + '/voice-bots')).data;
    assert.deepEqual(available.map(b => b.id), [bot.id]);
    assert.equal(available[0].user_id, bot.user_id);
    async function call(chat, sdp) {
      const session = (await admin.request(chat + '/voice-sessions', {
        method: 'POST', json: { botId: bot.id, publishTranscript: true, sdp },
      })).data;
      return (await admin.request('/api/voice-sessions/' + session.id + '/close', { method: 'POST', json: {} })).data;
    }
    const card = await call(first, 'v=0-hidden');
    assert.ok(card.messageId);
    await call(first, 'v=0-repeat');
    const second = await direct();
    assert.notEqual(first, second);
    await call(second, 'v=0-hidden');
    const renamed = await admin.request(bots + '/' + bot.id, { method: 'PUT', json: { name: 'Renamed' } });
    const saved = (await admin.request(bots)).data.bots.find(b => b.id === bot.id);
    assert.equal(saved.voice.config.voice, 'coral');
    assert.deepEqual(renamed.data.bot.voice, saved.voice);
    assert.ok(!('tokens' in renamed.data.bot.voice) && !('credentials' in renamed.data.bot.voice));
    assert.equal(saved.user_id, bot.user_id);
    assert.equal(saved.name, 'Renamed');
    const exported = (await admin.request(bots + '/' + bot.id + '/export')).data;
    const imported = (await admin.request(bots + '/import', { method: 'POST', json: exported })).data.bot;
    assert.equal(imported.voice.config.voice, 'coral');
    assert.notEqual(imported.id, bot.id);
    assert.equal((await admin.request(first + '/voice-bots')).data.length, 1);
    const config = {
      ...saved.voice.config, voice: 'marin', model: 'gpt-live-1', backend: 'test-saved-backend',
      voicePrompt: 'Speak like the saved fixture.', instructions: 'Use the saved Responses instructions.',
      opening: 'Welcome from saved settings.', standby: true, threshold: 0.75, idle: 20,
    };
    await admin.request(bots + '/' + bot.id, {
      method: 'PUT', json: { voice: { enabled: true, config } },
    });
    const reloaded = (await admin.request(bots)).data.bots.find(b => b.id === bot.id);
    assert.deepEqual(reloaded.voice.config, config);
    assert.ok((await call(first, 'v=0-saved-voice')).messageId);
  } finally {
    await sandbox.stop();
  }
});
