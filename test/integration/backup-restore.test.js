const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');

const { spawnSync } = require('child_process');
const tar = require('tar');

const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario } = require('../support/scenario');
const { createBot: createTelegramBot, readBot: readTelegramBot, getBotToken } = require('../../telegramTranscription/settings');

let sandbox;

function tinyPngBuffer() {
  return Buffer.from(
    '89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360606060000000040001F61738550000000049454E44AE426082',
    'hex'
  );
}

test('admin backup restore previews archives, stays admin-only, and applies recovery admin without exiting in test mode', async () => {
  sandbox = await createSandbox({
    name: 'backup-restore',
    env: {
      BANANZA_TEST_RESTORE_NO_EXIT: '1',
    },
  });

  try {
    const scenario = await createBasicChatScenario(sandbox.baseUrl);
    const { admin, bob } = scenario;
    const poolNotes = (await bob.request('/api/chats')).data.find(row => row.is_notes);
    const football = (await bob.request('/api/foosball/solo', {method:'POST',
      json:{chatId:poolNotes.id,bot:'max',arena:'beach',level:'pro'}})).data;
    const pool = (await bob.request('/api/billiards/solo', {method:'POST',
      json:{chatId:poolNotes.id,bot:'max',rules:'classic',theme:'emerald',level:'pro'}})).data;
    await bob.request('/api/billiards/profile',{method:'POST',json:{action:'prefs',prefs:{music:false,swipeSensitivity:65}}});
    const liveBot = (await admin.request('/api/admin/ai-bots', { method: 'POST', json: {
      name: 'Backup voice', mention: 'backup_voice', enabled: true,
      voice: { enabled: true, config: { extraTools: [{type:'mcp',server_label:'docs',server_url:'https://example.com/mcp'}] },
        tokens: { docs: 'fixture' } },
    }})).data.bot;
    const liveDb = new Database(path.join(sandbox.appDir, 'bananza.db'));
    // Simulate an archive created before voice became an ordinary bot feature.
    liveDb.prepare("UPDATE ai_bots SET kind='voice', allow_text=0 WHERE id=?").run(liveBot.id);
    liveDb.prepare('INSERT INTO ai_voice_chats VALUES(?,?)').run(liveBot.id, scenario.groupChat.id);
    liveDb.prepare("INSERT INTO ai_voice_sessions(id,bot_id,user_id,chat_id,started,ended,state) VALUES('backup-test',?,?,?,1,2,'complete')").run(liveBot.id,bob.user.id,scenario.groupChat.id);
    liveDb.prepare("INSERT INTO ai_voice_transcripts VALUES('backup-test',1,'user',0,50,'Test')").run();
    const voiceSettings = { voice_context_full_chars: 1234, voice_context_summary_chars: 678,
      voice_context_tail_chars: 234, voice_context_budget_chars: 12345, voice_context_budget_tokens: 4321 };
    require('../../ai/settings').saveAiSettings(liveDb, voiceSettings);
    const { loadTranscript } = require('../../ai/live/transcript');
    const summaryModel = require('../../ai/settings').getAiSettings(liveDb).default_summary_model;
    for (const [id, status] of [['backup-summary-ready', 'completed'], ['backup-summary-pending', 'processing']]) {
      const mid = liveDb.prepare(`INSERT INTO messages(chat_id,user_id,text,ai_generated,ai_bot_id,ai_notice_type)
        VALUES(?,?,'Voice backup card',1,?,'live_voice')`).run(scenario.groupChat.id, liveBot.user_id, liveBot.id).lastInsertRowid;
      liveDb.prepare(`INSERT INTO ai_voice_sessions(id,bot_id,bot_name,user_id,chat_id,started,ended,state,message_id)
        VALUES(?,?,?, ?,?,1,2,'complete',?)`).run(id, liveBot.id, liveBot.name, bob.user.id, scenario.groupChat.id, mid);
      liveDb.prepare(`INSERT INTO ai_voice_transcripts VALUES(?,1,'user',0,100,?)`)
        .run(id, 'Backup original fact 4276. ' + 'detail '.repeat(1300));
      liveDb.prepare(`INSERT INTO ai_voice_summaries(session_id,status,summary_text,source_version,policy_version,
        model,summary_chars,attempts,updated_at,usage,job_token) VALUES(?,?,?,?,1,?,678,1,1,?,?)`)
        .run(id, status, status === 'completed' ? 'Saved caller decision: 4276 units.' : null,
          loadTranscript(liveDb, id).version, summaryModel,
          status === 'completed' ? JSON.stringify({calls:1,parts:[{input_tokens:8,output_tokens:9}]}) : null, 'backup-job-' + id);
    }
    const expectedVoiceSummaries = liveDb.prepare('SELECT * FROM ai_voice_summaries ORDER BY session_id').all();

    const profile=JSON.parse(liveDb.prepare('SELECT data FROM billiards_profiles WHERE user_id=?').get(bob.user.id).data);
    profile.lessons=Array.from({length:36},(_,i)=>i);
    profile.stars=Object.fromEntries(profile.lessons.map(i=>[i,i%3+1]));
    profile.cue='bottle';
    liveDb.prepare('UPDATE billiards_profiles SET data=? WHERE user_id=?').run(JSON.stringify(profile),bob.user.id);
    const savedSchool=(await bob.request('/api/billiards/profile',{method:'POST',json:{action:'school',version:0,index:35,op:'start'}})).data;
    liveDb.prepare("UPDATE users SET ui_theme='pearl', ui_visual_mode='glass'").run();
    liveDb.prepare("INSERT INTO user_privacy_settings(user_id,online_visibility,last_seen_visibility) VALUES(?,'nobody','contacts')").run(bob.user.id);
    liveDb.prepare("UPDATE chat_members SET mute_until='forever',notification_cutoff_at='2026-12-06T12:00:00.000Z' WHERE user_id=?").run(bob.user.id);
    let initiativeRuleId;
    let telegramBotId;
    const telegramImageUpdateId = 987654;
    const callRecordingsDir = path.join(sandbox.appDir, 'external-call-recordings');
    const modelsDir = path.join(sandbox.appDir, 'external-speech-models');
    const completedRecordingPath = path.join(callRecordingsDir, 'call-1', 'mixed.ogg');
    const modelPath = path.join(modelsDir, 'ggml-backup-test.bin');
    try {
      const chat = liveDb.prepare('SELECT id FROM chats ORDER BY id ASC LIMIT 1').get();
      const bot = liveDb.prepare(`
        INSERT INTO ai_bots(name, mention, enabled)
        VALUES('Backup initiative bot', 'backup_initiative_bot', 1)
      `).run();
      initiativeRuleId = Number(liveDb.prepare(`
        INSERT INTO ai_bot_initiative_rules(
          name, chat_id, bot_id, prompt_mode, last_attempt_at, last_attempt_status,
          last_attempt_reason, last_attempt_stage, last_attempt_detail, last_attempt_tries
        )
        VALUES('Backup initiative rule', ?, ?, 'idle_ping', '2026-08-26T10:00:00Z',
          'failed', 'provider_failed', 'provider', 'temporary upstream failure', 3)
      `).run(chat.id, bot.lastInsertRowid).lastInsertRowid);
      const sandboxSecret = fs.readFileSync(path.join(sandbox.appDir, '.secret'), 'utf8').trim();
      const telegramBot = createTelegramBot(liveDb, {
        name: 'Backup Telegram bot',
        active_provider: 'deepseek',
        transcription_enabled: true,
        image_generation_enabled: true,
        generate_image_from_transcription: true,
        image_bot_id: Number(bot.lastInsertRowid),
        universal_enabled: true,
        memory_enabled: true,
        memory_message_limit: 50,
        ignore_unsupported_messages: true,
        group_transcription_enabled: true,
        universal_bot_id: Number(bot.lastInsertRowid),
        bot_token: '123456:backup-telegram-token',
        allowed_user_ids: ['777'],
      }, sandboxSecret);
      telegramBotId = telegramBot.id;
      liveDb.prepare(`INSERT INTO telegram_transcription_jobs(
        telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
        telegram_message_thread_id, file_id, status, transcript_text
      ) VALUES(?, 987649, '-100777', '777', 123, 45, 'group-voice', 'delivering', 'group transcript')`).run(telegramBotId);
      liveDb.prepare(`INSERT INTO telegram_conversation_messages(
        telegram_bot_id, telegram_chat_id, telegram_user_id, update_id, role, text,
        image_data, image_mime_type, image_file_name
      ) VALUES(?, '777', '777', 987650, 'user', 'remember this image', ?, 'image/png', 'memory.png')`)
        .run(telegramBotId, tinyPngBuffer());
      const telegramStoredImagePath = path.posix.join('telegram', String(telegramBotId), 'backup-image.png');
      const telegramStoredImageFile = path.join(sandbox.appDir, 'uploads', ...telegramStoredImagePath.split('/'));
      fs.mkdirSync(path.dirname(telegramStoredImageFile), { recursive: true });
      fs.writeFileSync(telegramStoredImageFile, tinyPngBuffer());
      liveDb.prepare(`
        INSERT INTO telegram_image_generation_jobs(
          telegram_bot_id, update_id, telegram_chat_id, telegram_user_id, telegram_message_id,
          language_code, prompt_text, image_bot_id, image_bot_name, operation_kind, status,
          source_file_id, source_file_unique_id, source_file_name, source_mime_type, source_file_size,
          image_data, image_mime_type, image_file_name, stored_image_path
        ) VALUES(?, ?, '777', '777', 42, 'ru', 'backup image prompt', ?, 'Backup image bot',
          'universal_edit', 'delivering', 'telegram-source-id', 'telegram-source-unique', 'source.png',
          'image/png', 1234, ?, 'image/png', 'backup-image.png', ?)
      `).run(telegramBotId, telegramImageUpdateId, bot.lastInsertRowid, tinyPngBuffer(), telegramStoredImagePath);
      const adminRow = liveDb.prepare('SELECT id FROM users WHERE is_admin=1 ORDER BY id ASC LIMIT 1').get();
      const call = liveDb.prepare(`
        INSERT INTO call_sessions(chat_id, livekit_room_name, started_by)
        VALUES(?, 'backup-restore-call-room', ?)
      `).run(chat.id, adminRow.id);
      fs.mkdirSync(path.dirname(completedRecordingPath), { recursive: true });
      fs.mkdirSync(modelsDir, { recursive: true });
      fs.writeFileSync(completedRecordingPath, 'completed call recording');
      fs.writeFileSync(modelPath, 'speech model');
      liveDb.prepare(`
        INSERT INTO call_recordings(call_id, user_id, scope, file_path, status)
        VALUES(?, ?, 'mixed', ?, 'completed')
      `).run(call.lastInsertRowid, adminRow.id, completedRecordingPath);
      liveDb.prepare(`
        INSERT INTO app_settings(key, value, updated_at) VALUES(?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      `).run('call_settings', JSON.stringify({ call_recording_path: callRecordingsDir, call_transcription_provider: 'deepseek' }));
      require('../../videoNotes/settings').setVideoNoteSettings(liveDb, { video_note_transcription_provider: 'deepseek' });
      liveDb.prepare(`
        INSERT INTO app_settings(key, value, updated_at) VALUES(?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      `).run('voice_settings', JSON.stringify({
        active_provider: 'deepseek',
        whisper_models_dir: modelsDir, vosk_model_path: modelsDir,
        fallback_to_openai: true, fallback_model: 'ggml-base.bin',
      }));
      const hiddenSource = liveDb.prepare('INSERT INTO messages(chat_id,user_id,text) VALUES(?,?,?)').run(scenario.groupChat.id, admin.user.id, 'Hidden backup fixture');
      liveDb.prepare('INSERT INTO user_hidden_messages(user_id,message_id,chat_id) VALUES(?,?,?)').run(bob.user.id, hiddenSource.lastInsertRowid, scenario.groupChat.id);
      liveDb.prepare('INSERT INTO user_blocks(user_id,blocked_user_id) VALUES(?,?)').run(bob.user.id, admin.user.id);
    } finally {
      liveDb.close();
    }
    const uploaded = await admin.uploadTextFile('restore-note.txt', 'restore payload');
    const albumFile = await admin.uploadTextFile('restore-second.txt', 'second attachment');
    const removedFile = await admin.uploadTextFile('removed-before-backup.txt', 'removed');
    const album = await admin.request(`/api/chats/${scenario.groupChat.id}/messages`, {
      method: 'POST', json: { fileIds: [uploaded.id, removedFile.id], text: 'Backup album' },
    });
    const albumReply = await bob.request(`/api/chats/${scenario.groupChat.id}/messages`, {
      method: 'POST', json: { replyToId: album.data.id, text: 'Backup album reply' },
    });
    await admin.request(`/api/messages/${album.data.id}`, {
      method: 'PATCH', json: { fileIds: [uploaded.id, albumFile.id], text: 'Edited backup album' },
    });
    const documentChat = await admin.request('/api/documents', {
      method: 'POST',
      json: { title: 'Restore Image Doc' },
    });
    const documentImageForm = new FormData();
    documentImageForm.append('file', new Blob([tinyPngBuffer()], { type: 'image/png' }), 'restore-document-image.png');
    const documentImage = await admin.request(`/api/documents/${documentChat.data.id}/images`, {
      method: 'POST',
      formData: documentImageForm,
    });

    fs.writeFileSync(path.join(sandbox.appDir, '.env'), 'BACKUP_ENV=1\n');
    const exportResponse = await fetch(`${sandbox.baseUrl}/api/admin/backup/export?components=env,call_recordings,voice_models`, {
      headers: {
        Authorization: `Bearer ${admin.token}`,
      },
    });
    assert.equal(exportResponse.status, 200);
    const archiveBuffer = Buffer.from(await exportResponse.arrayBuffer());
    fs.writeFileSync(path.join(sandbox.appDir, '.env'), 'CURRENT_ENV=1\n');
    fs.writeFileSync(completedRecordingPath, 'current recording');
    fs.writeFileSync(modelPath, 'current model');

    function archiveForm() {
      const form = new FormData();
      form.append('backup', new Blob([archiveBuffer], { type: 'application/gzip' }), 'backup.tar.gz');
      return form;
    }

    const forbidden = await bob.request('/api/admin/backup/restore/preview', {
      method: 'POST',
      formData: archiveForm(),
      expectedStatus: 403,
    });
    assert.equal(forbidden.data.error, 'Admin only');

    const preview = await admin.request('/api/admin/backup/restore/preview', {
      method: 'POST',
      formData: archiveForm(),
    });
    assert.match(preview.data.restore_id, /^[a-f0-9]{32}$/);
    assert.equal(preview.data.manifest.included.database, 'bananza.db');
    assert.equal(preview.data.manifest.external_dependencies.deepseek_asr.temporary_audio_included, false);
    assert.ok(preview.data.manifest.notes.some(line=>line.includes('Billiards')));
    assert.ok(preview.data.manifest.notes.some(line=>line.includes('bananzaBotResponse')));
    assert.ok(preview.data.manifest.notes.some(line=>line.includes('cached summaries') && line.includes('Pending jobs resume')));
    assert.equal(preview.data.includes.database, true);
    assert.equal(preview.data.includes.uploads, true);
    assert.equal(preview.data.database.users >= 2, true);
    assert.equal(preview.data.uploads.files >= 1, true);
    assert.equal(preview.data.optional_components.env.status, 'included');
    assert.equal(preview.data.optional_components.call_recordings.files, 1);
    assert.equal(preview.data.optional_components.voice_models.files >= 1, true);

    const wrongConfirm = await admin.request('/api/admin/backup/restore/apply', {
      method: 'POST',
      json: {
        restore_id: preview.data.restore_id,
        confirm: 'NOPE',
        recovery_admin: {
          username: 'restore_admin',
          password: 'restore-password',
        },
      },
      expectedStatus: 400,
    });
    assert.equal(wrongConfirm.data.error, 'Type RESTORE to confirm');

    const shortPassword = await admin.request('/api/admin/backup/restore/apply', {
      method: 'POST',
      json: {
        restore_id: preview.data.restore_id,
        confirm: 'RESTORE',
        recovery_admin: {
          username: 'restore_admin',
          password: 'short',
        },
      },
      expectedStatus: 400,
    });
    assert.equal(shortPassword.data.error, 'Password: 6-100 characters');

    const applied = await admin.request('/api/admin/backup/restore/apply', {
      method: 'POST',
      json: {
        restore_id: preview.data.restore_id,
        confirm: 'RESTORE',
        recovery_admin: {
          username: 'restore_admin',
          password: 'restore-password',
        },
        restore_components: ['env', 'call_recordings', 'voice_models'],
      },
    });
    assert.equal(applied.data.ok, true);
    assert.equal(applied.data.restart_required, true);
    assert.equal(applied.data.login_required, true);
    assert.equal(applied.data.recovery_admin.username, 'restore_admin');

    const rollbackDir = applied.data.rollback_dir;
    assert.equal(fs.existsSync(path.join(rollbackDir, 'bananza.db')), true);
    assert.equal(fs.existsSync(path.join(rollbackDir, 'uploads')), true);
    assert.equal(fs.readFileSync(path.join(sandbox.appDir, '.env'), 'utf8'), 'BACKUP_ENV=1\n');
    assert.equal(fs.readFileSync(completedRecordingPath, 'utf8'), 'completed call recording');
    assert.equal(fs.readFileSync(modelPath, 'utf8'), 'speech model');

    // Test mode skips the process restart. Exercise the same startup migration explicitly.
    const restoredDb = new Database(path.join(sandbox.appDir, 'bananza.db'));
    require('../../ai/schema').initAiSchema(restoredDb);
    require('../../ai/schema').initAiSchema(restoredDb);
    assert.equal(restoredDb.pragma('integrity_check', { simple: true }), 'ok');
    const restoredVoice = require('../../voice/settings').getVoiceSettings(restoredDb);
    assert.equal(restoredVoice.active_provider, 'deepseek');
    assert.equal(require('../../calls/settings').getCallSettings(restoredDb).call_transcription_provider, 'deepseek');
    assert.equal(require('../../videoNotes/settings').getVideoNoteSettings(restoredDb).video_note_transcription_provider, 'deepseek');
    assert.equal(restoredVoice.fallback_to_openai, true);
    assert.equal(restoredVoice.fallback_model, 'ggml-base.bin');
    try {
      assert.equal(restoredDb.prepare('SELECT game_id FROM foosball_seats WHERE user_id=?').get(bob.user.id).game_id,football.code);
      assert.equal(restoredDb.prepare('SELECT arena FROM foosball_games WHERE id=?').get(football.code).arena,'beach');
      assert.equal(restoredDb.prepare('SELECT game_id FROM billiards_seats WHERE user_id=?').get(bob.user.id).game_id,pool.code);
      assert.deepEqual(JSON.parse(restoredDb.prepare('SELECT board FROM billiards_games WHERE id=?').get(pool.code).board),pool.board);
      const restoredSchool=JSON.parse(restoredDb.prepare('SELECT data FROM billiards_profiles WHERE user_id=?').get(bob.user.id).data);
      assert.deepEqual(restoredSchool,savedSchool);
      assert.equal(restoredSchool.cue,'bottle');
      assert.equal(restoredSchool.attempt.index,35);
      const poolPrefs=restoredSchool.prefs;
      assert.equal(poolPrefs.music,false);
      assert.equal(poolPrefs.swipeSensitivity,65);
      const recovery = restoredDb.prepare('SELECT password,is_admin,is_blocked FROM users WHERE username=?').get('restore_admin');
      assert.ok(recovery);
      assert.equal(recovery.is_admin, 1);
      assert.equal(recovery.is_blocked, 0);
      assert.equal(await bcrypt.compare('restore-password', recovery.password), true);
      const fileRow = restoredDb.prepare('SELECT stored_name FROM files WHERE id=?').get(uploaded.id);
      assert.deepEqual(restoredDb.prepare('SELECT file_id FROM message_attachments WHERE message_id=? ORDER BY position').all(album.data.id).map(row => row.file_id), [uploaded.id, albumFile.id]);
      assert.equal(restoredDb.prepare('SELECT text FROM messages WHERE id=?').get(album.data.id).text, 'Edited backup album');
      assert.equal(restoredDb.prepare('SELECT reply_to_id FROM messages WHERE id=?').get(albumReply.data.id).reply_to_id, album.data.id);
      assert.equal(restoredDb.prepare('SELECT id FROM files WHERE id=?').get(removedFile.id), undefined);
      const secondFile = restoredDb.prepare('SELECT stored_name FROM files WHERE id=?').get(albumFile.id);
      assert.equal(fs.readFileSync(path.join(sandbox.appDir, 'uploads', secondFile.stored_name), 'utf8'), 'second attachment');
      const documentAssetRow = restoredDb.prepare(`
        SELECT da.chat_id, da.file_id, da.kind, f.stored_name
        FROM document_assets da
        JOIN files f ON f.id=da.file_id
        WHERE da.id=?
      `).get(documentImage.data.asset.id);
      const newsSource = restoredDb.prepare('SELECT name, url FROM ai_news_sources WHERE url=?').get('https://lenta.ru/rss/top7');
      const initiativeRule = restoredDb.prepare(`
        SELECT name, last_attempt_at, last_attempt_status, last_attempt_reason,
          last_attempt_stage, last_attempt_detail, last_attempt_tries
        FROM ai_bot_initiative_rules WHERE id=?
      `).get(initiativeRuleId);
      const telegramImageJob = restoredDb.prepare('SELECT * FROM telegram_image_generation_jobs WHERE update_id=?').get(telegramImageUpdateId);
      assert.equal(restoredDb.prepare("SELECT fragment FROM ai_voice_transcripts WHERE session_id='backup-test'").pluck().get(),'Test');
      assert.deepEqual(restoredDb.prepare('SELECT * FROM ai_voice_summaries ORDER BY session_id').all(), expectedVoiceSummaries);
      const restoredAi = require('../../ai/settings').getAiSettings(restoredDb);
      for (const [key, value] of Object.entries(voiceSettings)) assert.equal(restoredAi[key], value);
      const restoredSummaryWorker = require('../../ai/live/summaries').createVoiceSummaries({
        db: restoredDb, getSettings: () => restoredAi, loadTranscript,
        generate: async () => ({ text: 'Recovered caller decision: 4276 units.', usage: { input_tokens: 5 } }),
      });
      try {
        restoredSummaryWorker.recover();
        await restoredSummaryWorker.idle();
        assert.equal(restoredDb.prepare("SELECT status FROM ai_voice_summaries WHERE session_id='backup-summary-pending'").pluck().get(), 'completed');
        assert.equal(restoredDb.prepare("SELECT summary_text FROM ai_voice_summaries WHERE session_id='backup-summary-ready'").pluck().get(), 'Saved caller decision: 4276 units.');
        assert.equal(restoredDb.pragma('integrity_check', { simple: true }), 'ok');
      } finally { restoredSummaryWorker.stop(); }

      const restoredLive = restoredDb.prepare('SELECT * FROM ai_voice_bot_settings WHERE bot_id=?').get(liveBot.id);
      assert.equal(JSON.parse(restoredLive.config).model,'gpt-live-1.1');
      assert.equal(restoredLive.enabled, 1);
      const migrated = restoredDb.prepare('SELECT * FROM ai_bots WHERE id=?').get(liveBot.id);
      assert.equal(migrated.kind, 'universal');
      assert.equal(migrated.allow_text, 1);
      assert.equal(migrated.user_id, liveBot.user_id);
      assert.equal(restoredDb.prepare('SELECT count(*) FROM chat_members WHERE user_id=?').pluck().get(migrated.user_id), 0);
      assert.equal(restoredDb.prepare('SELECT chat_id FROM ai_voice_chats WHERE bot_id=?').get(liveBot.id).chat_id,scenario.groupChat.id);
      const telegramSettings = readTelegramBot(restoredDb, telegramBotId);
      assert.equal(telegramSettings.active_provider, 'deepseek');
      const restoredSecret = fs.readFileSync(path.join(sandbox.appDir, '.secret'), 'utf8').trim();
      assert.ok(JSON.parse(require('../../voice/crypto').decryptText(restoredLive.credentials,restoredSecret)).docs.token==='fixture');
      assert.ok(fileRow);
      assert.equal(fs.existsSync(path.join(sandbox.appDir, 'uploads', fileRow.stored_name)), true);
      assert.ok(documentAssetRow);
      assert.equal(documentAssetRow.chat_id, documentChat.data.id);
      assert.equal(documentAssetRow.file_id, documentImage.data.asset.fileId);
      assert.equal(documentAssetRow.kind, 'image');
      assert.equal(documentAssetRow.stored_name, documentImage.data.asset.stored_name);
      assert.equal(fs.existsSync(path.join(sandbox.appDir, 'uploads', documentImage.data.asset.stored_name)), true);
      assert.equal(newsSource.name, 'Lenta.ru top7');
      assert.equal(initiativeRule.name, 'Backup initiative rule');
      assert.equal(initiativeRule.last_attempt_at, '2026-08-26T10:00:00Z');
      assert.equal(initiativeRule.last_attempt_status, 'failed');
      assert.equal(initiativeRule.last_attempt_reason, 'provider_failed');
      assert.equal(initiativeRule.last_attempt_stage, 'provider');
      assert.equal(initiativeRule.last_attempt_detail, 'temporary upstream failure');
      assert.equal(initiativeRule.last_attempt_tries, 3);
      assert.equal(telegramSettings.image_generation_enabled, true);
      assert.equal(telegramSettings.generate_image_from_transcription, true);
      assert.equal(telegramSettings.image_bot_id, telegramImageJob.image_bot_id);
      assert.equal(telegramSettings.universal_enabled, true);
      assert.equal(telegramSettings.memory_enabled, true);
      assert.equal(telegramSettings.memory_message_limit, 50);
      assert.equal(telegramSettings.ignore_unsupported_messages, true);
      assert.equal(telegramSettings.group_transcription_enabled, true);
      const groupJob = restoredDb.prepare('SELECT * FROM telegram_transcription_jobs WHERE telegram_bot_id=? AND update_id=987649').get(telegramBotId);
      assert.equal(groupJob.telegram_chat_id, '-100777');
      assert.equal(groupJob.telegram_message_thread_id, 45);
      assert.equal(groupJob.transcript_text, 'group transcript');
      const memory = restoredDb.prepare('SELECT * FROM telegram_conversation_messages WHERE telegram_bot_id=?').get(telegramBotId);
      assert.equal(memory.text, 'remember this image');
      assert.deepEqual(memory.image_data, tinyPngBuffer());
      assert.equal(memory.image_mime_type, 'image/png');
      assert.equal(telegramSettings.universal_bot_id, telegramImageJob.image_bot_id);
      assert.equal(getBotToken(restoredDb, telegramBotId, restoredSecret), '123456:backup-telegram-token');
      assert.equal(telegramImageJob.status, 'delivering');
      assert.equal(telegramImageJob.prompt_text, 'backup image prompt');
      assert.equal(telegramImageJob.operation_kind, 'universal_edit');
      assert.equal(telegramImageJob.source_file_id, 'telegram-source-id');
      assert.equal(telegramImageJob.source_file_unique_id, 'telegram-source-unique');
      assert.equal(telegramImageJob.source_file_name, 'source.png');
      assert.equal(telegramImageJob.source_mime_type, 'image/png');
      assert.equal(telegramImageJob.source_file_size, 1234);
      assert.deepEqual(telegramImageJob.image_data, tinyPngBuffer());
      assert.equal(telegramImageJob.stored_image_path, path.posix.join('telegram', String(telegramBotId), 'backup-image.png'));
      assert.equal(fs.existsSync(path.join(sandbox.appDir, 'uploads', ...telegramImageJob.stored_image_path.split('/'))), true);
      const appearance = restoredDb.prepare("SELECT ui_theme,ui_visual_mode FROM users WHERE ui_visual_mode='glass' LIMIT 1").get();
      assert.deepEqual(appearance, { ui_theme: 'pearl', ui_visual_mode: 'glass' });
      assert.ok(restoredDb.prepare('SELECT 1 FROM schema_migrations WHERE name=?').get('2026-10-04-glass-interface'));
      assert.deepEqual(restoredDb.prepare('SELECT online_visibility,last_seen_visibility FROM user_privacy_settings WHERE user_id=?').get(bob.user.id), { online_visibility: 'nobody', last_seen_visibility: 'contacts' });
      assert.equal(restoredDb.prepare('SELECT mute_until FROM chat_members WHERE user_id=? LIMIT 1').get(bob.user.id).mute_until, 'forever');
      assert.equal(restoredDb.prepare('SELECT COUNT(*) AS n FROM user_hidden_messages WHERE user_id=?').get(bob.user.id).n, 1);
      assert.ok(restoredDb.prepare('SELECT 1 FROM user_blocks WHERE user_id=? AND blocked_user_id=?').get(bob.user.id, admin.user.id));
      assert.equal(restoredDb.pragma('integrity_check', { simple: true }), 'ok');
    } finally {
      restoredDb.close();
    }
  } finally {
    await sandbox.stop();
    sandbox = null;
  }
});

test('restoring a backup made before group roles migrates owners and member permissions', async () => {
  sandbox = await createSandbox({
    name: 'backup-restore-roles',
    env: { BANANZA_TEST_RESTORE_NO_EXIT: '1' },
  });
  const workDir = fs.mkdtempSync(path.join(sandbox.appDir, '..', 'pre-roles-backup-'));
  try {
    const { admin, bob, carol } = await createBasicChatScenario(sandbox.baseUrl);
    const { data: group } = await bob.request('/api/chats', {
      method: 'POST',
      json: { name: `Pre-roles ${Date.now()}`, type: 'group', memberIds: [carol.user.id] },
    });
    const groupId = Number(group.id);

    const exportResponse = await fetch(`${sandbox.baseUrl}/api/admin/backup/export`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(exportResponse.status, 200);
    const extractDir = path.join(workDir, 'extract');
    fs.mkdirSync(extractDir, { recursive: true });
    const exportedPath = path.join(workDir, 'exported.tar.gz');
    fs.writeFileSync(exportedPath, Buffer.from(await exportResponse.arrayBuffer()));
    await tar.extract({ file: exportedPath, cwd: extractDir });

    // Turn the exported database into one from before group roles existed.
    const oldDb = new Database(path.join(extractDir, 'bananza.db'));
    try {
      oldDb.exec(`
        ALTER TABLE chat_members DROP COLUMN mute_until;
        ALTER TABLE chat_members DROP COLUMN notification_cutoff_at;
        DROP TABLE foosball_seats;
        DROP TABLE foosball_games;
        DROP TABLE foosball_results;
        DROP TABLE billiards_seats;
        DROP TABLE billiards_games;
        DROP TABLE billiards_results;
        DROP TABLE billiards_profiles;
        DROP TABLE user_privacy_settings;
        DROP TABLE user_presence;
        DROP TABLE user_blocks;
        DROP TABLE user_hidden_messages;
        DROP INDEX IF EXISTS idx_chat_members_chat_role;
        ALTER TABLE chat_members DROP COLUMN role;
        ALTER TABLE chats DROP COLUMN members_can_edit_info;
        ALTER TABLE chats DROP COLUMN members_can_add_members;
        ALTER TABLE chats DROP COLUMN members_can_pin;
      `);
      oldDb.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      oldDb.close();
    }
    for (const suffix of ['-wal', '-shm']) fs.rmSync(path.join(extractDir, `bananza.db${suffix}`), { force: true });
    const oldArchivePath = path.join(workDir, 'pre-roles.tar.gz');
    await tar.create({ gzip: true, file: oldArchivePath, cwd: extractDir }, fs.readdirSync(extractDir));

    const form = new FormData();
    form.append('backup', new Blob([fs.readFileSync(oldArchivePath)], { type: 'application/gzip' }), 'pre-roles.tar.gz');
    const preview = await admin.request('/api/admin/backup/restore/preview', { method: 'POST', formData: form });
    assert.equal(preview.data.includes.database, true);
    const applied = await admin.request('/api/admin/backup/restore/apply', {
      method: 'POST',
      json: {
        restore_id: preview.data.restore_id,
        confirm: 'RESTORE',
        recovery_admin: { username: 'roles_restore_admin', password: 'restore-password' },
      },
    });
    assert.equal(applied.data.ok, true);

    // The restored file still has the old schema until the next startup runs migrations.
    const beforeStartup = new Database(path.join(sandbox.appDir, 'bananza.db'), { readonly: true });
    try {
      const columns = beforeStartup.prepare('PRAGMA table_info(chat_members)').all().map((column) => column.name);
      assert.equal(columns.includes('role'), false);
    } finally {
      beforeStartup.close();
    }

    // Startup migrations (db.js) bring the restored database up to date.
    const startup = spawnSync(process.execPath, ['-e', `
      const db = require('./db');
      const payload = {
        roles: db.prepare('SELECT user_id, role FROM chat_members WHERE chat_id=? ORDER BY user_id').all(${groupId}),
        perms: db.prepare('SELECT members_can_edit_info, members_can_add_members, members_can_pin FROM chats WHERE id=?').get(${groupId}),
        muteColumns: db.prepare('PRAGMA table_info(chat_members)').all().filter(row => ['mute_until','notification_cutoff_at'].includes(row.name)).length,
        footballTables: db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'foosball_%'").get().n,
        billiardsTables: db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'billiards_%'").get().n,
        privacyTables: db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('user_privacy_settings','user_presence','user_blocks','user_hidden_messages')").get().n,
        nonGroupRoles: db.prepare("SELECT DISTINCT cm.role FROM chat_members cm JOIN chats c ON c.id=cm.chat_id WHERE c.type!='group'").all().map((row) => row.role),
        recoveryAdmin: db.prepare('SELECT is_admin FROM users WHERE username=?').get('roles_restore_admin'),
        integrity: db.pragma('integrity_check', { simple: true }),
      };
      db.close();
      console.log('ROLES_RESTORE ' + JSON.stringify(payload));
    `], { cwd: sandbox.appDir, encoding: 'utf8' });
    assert.equal(startup.status, 0, startup.stderr || startup.stdout);
    const line = startup.stdout.split(/\r?\n/).find((entry) => entry.startsWith('ROLES_RESTORE '));
    assert.ok(line, startup.stdout);
    const result = JSON.parse(line.slice('ROLES_RESTORE '.length));

    assert.deepEqual(result.roles, [
      { user_id: bob.user.id, role: 'owner' },
      { user_id: carol.user.id, role: 'member' },
    ].sort((a, b) => a.user_id - b.user_id));
    // Groups from old backups keep the old behavior: every member permission is on.
    assert.deepEqual(result.perms, { members_can_edit_info: 1, members_can_add_members: 1, members_can_pin: 1 });
    assert.deepEqual(result.nonGroupRoles, ['member']);
    assert.equal(result.footballTables, 3);
    assert.equal(result.billiardsTables, 4);
    assert.equal(result.privacyTables, 4);
    assert.equal(result.muteColumns, 2);
    assert.equal(result.recoveryAdmin.is_admin, 1);
    assert.equal(result.integrity, 'ok');
  } finally {
    await sandbox.stop();
    sandbox = null;
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
