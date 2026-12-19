const test = require('node:test');
const assert = require('node:assert/strict');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario } = require('../support/scenario');
const { validate, buildSession } = require('../../ai/live/config');
const base = '/api/admin/openai-voice-bots';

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

test('one private Live session with public transcript, approvals and no duplicate messages', async () => {
  const sandbox = await createSandbox({ name: 'live-voice' });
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
    const bot = await post(admin, base, {
      name: 'Luna',
      color: '#aa5500',
      enabled: true,
      config: { tools: ['send_message'], voicePrompt: 'secret prompt' },
      chats: [groupChat.id],
    });
    const state = (await admin.request(base)).data;
    assert.equal(state.bots[0].name, bot.name);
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
    const approvals = (await bob.request(url)).data.approvals;
    assert.equal(approvals.length, 1);
    const answer = { id: approvals[0].id, approved: true };
    await post(carol, url + '/approvals', answer, 403);
    await post(bob, url + '/approvals', answer);
    await post(bob, url + '/approvals', answer, 409);
    const result = await post(bob, url + '/close', {});
    assert.equal(result.state, 'complete');
    await post(bob, url + '/close', {});
    const rows = (await carol.request(chat + '/messages')).data.messages;
    assert.equal(rows.filter((x) => x.ai_notice_type === 'live_voice').length, 1);
    assert.equal(rows.filter((x) => x.text === 'Approved message').length, 1);
    const transcript = (await carol.request('/api/messages/' + result.messageId + '/voice-transcript')).data;
    assert.deepEqual(
      transcript.turns.map((r) => r.text),
      ['Hello world', 'Hi', 'Done']
    );
    assert.deepEqual(transcript.sources, ['https://example.com/doc']);
    assert.ok(rows.find((x) => x.id === result.messageId).file_id);
    const stats = (await admin.request(base + '/stats')).data;
    assert.equal(JSON.parse(stats[0].usage).seconds, 9);
    const demo = await post(admin, base + '/test', { botId: bot.id, sdp: 'v=0', config: bot.config });
    await post(admin, '/api/voice-sessions/' + demo.id + '/close', {});
    assert.equal((await carol.request(chat + '/messages')).data.messages.length, rows.length);
    const interrupted = await post(bob, chat + '/voice-sessions', offer);
    await admin.request(base + '/' + bot.id, { method: 'PUT', json: { ...bot, enabled: false } });
    const interruptedUrl = '/api/voice-sessions/' + interrupted.id;
    assert.equal((await bob.request(interruptedUrl)).data.closed, true);
    await post(bob, interruptedUrl + '/close', {});
    await post(bob, chat + '/voice-sessions', offer, 403);
    assert.equal((await carol.request(chat + '/messages')).data.messages.length, rows.length);
    await admin.request(base + '/' + bot.id, { method: 'DELETE' });
    assert.equal((await bob.request(chat + '/voice-bots')).data.length, 0);
    assert.ok(
      (await carol.request('/api/messages/' + result.messageId + '/voice-transcript')).data.turns.length
    );
    await admin.request('/api/messages/' + result.messageId, { method: 'DELETE' });
    await carol.request('/api/messages/' + result.messageId + '/voice-transcript', { expectedStatus: 404 });
  } finally {
    await sandbox.stop();
  }
});
