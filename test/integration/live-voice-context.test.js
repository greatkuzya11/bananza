'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario, waitFor } = require('../support/scenario');

test('persisted full transcripts, shared summaries and original details reach every text provider request', async () => {
  const sandbox = await createSandbox({ name: 'voice-context', env: { BANANZA_TEST_VOICE_CONTEXT_PROBE: '1' } });
  let db;
  try {
    const { admin, bob, carol, groupChat, privateChat } = await createBasicChatScenario(sandbox.baseUrl);
    const chat = '/api/chats/' + groupChat.id;
    await admin.request('/api/admin/ai-bots/settings', { method: 'PUT', json: {
      enabled: true, openai_api_key: 'sk-voice-probe', default_summary_model: 'gpt-5.4-mini',
      grok_enabled: true, grok_api_key: 'grok-probe', deepseek_enabled: true, deepseek_api_key: 'deepseek-probe',
      qwen_enabled: true, qwen_api_key: 'qwen-probe', qwen_base_url: 'https://api.openai.com/v1',
      yandex_enabled: true, yandex_api_key: 'yandex-probe', yandex_folder_id: 'fixture',
      voice_context_budget_tokens: 16000,
    } });
    const bots = [];
    for (const [provider, route] of [
      ['openai', '/api/admin/ai-bots'], ['openai', '/api/admin/openai-universal-bots'],
      ['grok', '/api/admin/grok-ai-bots'], ['deepseek', '/api/admin/deepseek-ai-bots'],
      ['qwen', '/api/admin/qwen-ai-bots'], ['yandex', '/api/admin/yandex-ai-bots'],
    ]) {
      const index = bots.length;
      const { bot } = (await admin.request(route, { method: 'POST', json: {
        name: 'Voice reader ' + index, mention: 'voicereader' + index, enabled: true,
        allow_text: true, allow_image_generate: false, allow_image_edit: false, allow_document: false,
        ...(index === 0 ? { voice: { enabled: true } } : {}),
      } })).data;
      await admin.request(route + '/chat-settings', { method: 'PUT', json: {
        botId: bot.id, chatId: groupChat.id, enabled: true, mode: 'simple', auto_react_on_mention: false,
      } });
      bots.push({ ...bot, provider });
    }
    db = new Database(path.join(sandbox.appDir, 'bananza.db'));
    let sequence = 0;
    function conversation(text, chatId = groupChat.id) {
      const bot = bots[0];
      const id = 'context-fixture-' + (++sequence);
      const mid = Number(db.prepare(`INSERT INTO messages(chat_id,user_id,text,ai_generated,ai_bot_id,ai_notice_type)
        VALUES(?,?,'Voice fixture',1,?,'live_voice')`).run(chatId, bot.user_id, bot.id).lastInsertRowid);
      db.prepare(`INSERT INTO ai_voice_sessions(id,bot_id,bot_name,user_id,chat_id,started,ended,state,message_id)
        VALUES(?,?,?,?,?,?,?,'complete',?)`).run(id, bot.id, bot.name, bob.user.id, chatId, Date.now() - 1000, Date.now(), mid);
      // Deliberately many deltas, including split words: no 200-delta truncation.
      const insert = db.prepare('INSERT INTO ai_voice_transcripts VALUES(?,?,?,?,?,?)');
      for (let offset = 0, seq = 1; offset < text.length; offset += 17, seq++) {
        insert.run(id, seq, 'user', seq * 5, seq * 5 + 5, text.slice(offset, offset + 17));
      }
      return { id, mid };
    }
    async function ask(bot, text, replyToId) {
      const followup = (await carol.request(chat + '/messages', { method: 'POST', json: {
        text: '@' + bot.mention + ' ' + text, ...(replyToId ? { replyToId } : {}),
      } })).data;
      let flags;
      await waitFor(async () => {
        const { messages } = (await carol.request(chat + '/messages')).data;
        const answer = messages.find(message => message.reply_to_id === followup.id && message.ai_bot_id === bot.id);
        assert.ok(answer, 'Waiting for the bot response');
        assert.ok(answer.text.startsWith('voice-probe:'), answer.text);
        flags = JSON.parse(answer.text.slice('voice-probe:'.length));
        return true;
      });
      return flags;
    }
    const full = conversation('VOICE_CONTEXT_START_93 ' + 'a'.repeat(3200) + ' VOICE_CONTEXT_MIDDLE_94 ' +
      'b'.repeat(3200) + ' VOICE_CONTEXT_END_95');
    conversation('VOICE_FORBIDDEN_88 чужой чат', privateChat.id);
    for (const bot of bots) {
      const flags = await ask(bot, 'Что мы обсудили?', full.mid);
      assert.deepEqual(flags, { start: true, middle: true, end: true, detail: false,
        summary: false, forbidden: false, rawMetadata: false }, bot.provider + ':' + bot.mention);
    }
    assert.equal(db.prepare('SELECT count(*) FROM ai_voice_summaries').pluck().get(), 0);

    const long = conversation('VOICE_CONTEXT_START_93 ' + 'c'.repeat(5000) +
      ' адрес доставки ULTRADETAIL_4276. ' + 'd'.repeat(9000) + ' VOICE_CONTEXT_END_95');
    await ask(bots[0], 'Подведи итоги', long.mid); // Lazily queues an old published conversation.
    await waitFor(() => assert.equal(db.prepare('SELECT status FROM ai_voice_summaries WHERE session_id=?').pluck().get(long.id), 'completed'));
    const saved = db.prepare('SELECT * FROM ai_voice_summaries WHERE session_id=?').get(long.id);
    assert.ok(saved.summary_text.includes('VOICE_SHARED_SUMMARY_61'));
    assert.ok(!saved.summary_text.includes('ULTRADETAIL_4276'));
    assert.equal(saved.attempts, 1);
    assert.equal(saved.summary_chars, 3000);
    const summarized = await ask(bots[1], 'Подведи итоги', long.mid);
    assert.equal(summarized.summary, true);
    assert.equal(summarized.detail, false);
    assert.equal(summarized.end, true);
    const exact = await ask(bots[3], 'Какой адрес доставки?', long.mid);
    assert.equal(exact.detail, true);
    assert.equal(exact.summary, true);
    assert.equal(exact.rawMetadata, false);
    assert.equal(db.prepare('SELECT attempts FROM ai_voice_summaries WHERE session_id=?').pluck().get(long.id), 1);

    await carol.request(chat + '/messages/hide', { method: 'POST', json: { messageIds: [full.mid, long.mid] } });
    const hidden = await ask(bots[2], 'Напомни адрес доставки');
    assert.deepEqual(hidden, { start: false, middle: false, end: false, detail: false,
      summary: false, forbidden: false, rawMetadata: false });
    assert.equal((await bob.request('/api/messages/' + long.mid + '/voice-transcript')).data.turns[0].text.includes('ULTRADETAIL_4276'), true);
    await admin.request('/api/messages/' + long.mid, { method: 'DELETE' });
    assert.equal(db.prepare('SELECT count(*) FROM ai_voice_summaries WHERE session_id=?').pluck().get(long.id), 0);
    assert.equal(db.prepare('SELECT count(*) FROM ai_voice_transcripts WHERE session_id=?').pluck().get(long.id), 0);
  } finally {
    db?.close();
    await sandbox.stop();
  }
});
