const { test, expect } = require('./fixtures');
const { getContext, loginViaUi, createApiSession, openExistingChat } = require('./helpers');

test('editor sends a finished synthetic recording to DeepSeek and inserts it in the chosen field', async ({ page }) => {
  test.skip(!require('../../voice/ffmpeg').isFfmpegAvailable(), 'Requires FFmpeg for browser audio');
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/deepseek-ai-bots/settings', {
    method: 'PUT', json: { deepseek_api_key: 'dictation-test-key' },
  });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const audio = context.createMediaStreamDestination();
      tone.connect(audio);
      tone.start();
      await context.resume();
      window.dictationTrack = audio.stream.getAudioTracks()[0];
      return audio.stream;
    };
  });
  await loginViaUi(page, adminUser);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsAiBotsPanel').click();
  await page.locator('#openAiOpenTextBots').click();
  await page.locator('#aiBotCreateNew').click();
  const profile = page.locator('#aiBotVoice');
  await profile.locator('[name=voiceEnabled] + .toggle-slider').click();
  const panel = profile.locator('details').filter({ has: page.locator('[name=overall]') });
  await panel.locator('summary').click();
  const controls = panel.locator('.ai-bot-actions').filter({ has: page.locator('option[value=deepseek]') });
  const provider = controls.locator('select').last();
  await expect(provider).toHaveValue('openai');
  await provider.selectOption('deepseek');
  await controls.locator('select').first().selectOption('voicePrompt');
  await expect(panel.locator('div.settings-hint')).toContainText('120');
  await controls.locator('button').click();
  await expect(provider).toBeDisabled();
  // Capture enough frames to encode a complete WebM, even on the mobile viewport.
  await page.waitForTimeout(700);
  await controls.locator('button').click();
  await expect(profile.locator('[name=voicePrompt]')).toHaveValue('DeepSeek test transcript');
  await expect(profile.locator('[name=overall]')).toHaveValue('');
  await expect(provider).toBeEnabled();
  expect(await page.evaluate(() => window.dictationTrack.readyState)).toBe('ended');
});

test('administrator enables voice on a text bot, has a WebRTC conversation and opens its card', async ({
  page,
}, info) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/ai-bots/settings', {
    method: 'PUT',
    json: { enabled: true, openai_api_key: 'sk-live-fixture' },
  });
  const name = 'Live ' + info.project.name;
  const group = (await api.request('/api/chats', { method: 'POST', json: { type: 'group', name, memberIds: [] } })).data;
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const Peer = window.RTCPeerConnection;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(),
        tone = ctx.createOscillator(),
        dest = ctx.createMediaStreamDestination();
      tone.connect(dest);
      tone.start();
      window.mockTrack = dest.stream.getAudioTracks()[0];
      return dest.stream;
    };
    window.RTCPeerConnection = class extends Peer {
      async setRemoteDescription(desc) {
        if (desc.sdp !== 'mock-answer') return super.setRemoteDescription(desc);
        const remote = (window.mockPeer = new Peer());
        remote.ondatachannel = ({ channel }) => {
          window.mockCaptions = channel;
          channel.onopen = () =>
            channel.send(
              JSON.stringify({
                type: 'session.output_transcript.delta',
                delta: 'Test caption',
                start_ms: 20,
                end_ms: 900,
              })
            );
        };
        remote.ontrack = (e) => remote.addTrack(e.track, e.streams[0]);
        await remote.setRemoteDescription(this.localDescription);
        this.onicecandidate = (e) => e.candidate && remote.addIceCandidate(e.candidate);
        remote.onicecandidate = (e) => e.candidate && this.addIceCandidate(e.candidate);
        await remote.setLocalDescription(await remote.createAnswer());
        await super.setRemoteDescription(remote.localDescription);
      }
    };
  });
  await loginViaUi(page, adminUser);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsAiBotsPanel').click();
  await page.locator('#openAiOpenTextBots').click();
  const editor = page.locator('#openAiTextBotsModal');
  const profile = editor.locator('#aiBotVoice');
  await expect(profile.locator('[name=voiceEnabled]')).toBeAttached();
  await editor.locator('#aiBotCreateNew').click();
  await expect(profile.locator('[name=voiceEnabled]')).not.toBeChecked();
  const botName = editor.locator('#aiBotName');
  await botName.fill(name);
  await editor.locator('#aiBotMention').fill('live_' + info.project.name.split('-')[0]);
  await profile.locator('[name=voiceEnabled] + .toggle-slider').click();
  await profile.locator('[name=voice]').fill('coral');
  await profile.locator('[name=tool_send_message]').evaluate(el => { el.checked = true; });
  await editor.locator('#aiBotSave').click();
  const selected = editor.locator('.ai-bot-list-item.active');
  await expect(selected.locator('strong')).toHaveText(name);
  await expect(profile.locator('[name=voice]')).toHaveValue('coral');
  const botId = Number(await selected.getAttribute('data-bot-id'));
  const status = editor.locator('#aiBotEditorStatusBottom');
  await expect(status).toHaveClass(/is-success/);
  const style = editor.locator('#aiBotStyle');
  const tone = editor.locator('#aiBotTone');
  await style.fill('');
  await tone.fill('');
  await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/admin/ai-bots/' + botId)),
    editor.locator('#aiBotSave').click(),
  ]);
  await expect(status).toHaveClass(/is-success/);
  await expect(profile.locator('[name=voice]')).toHaveValue('coral');
  await api.request('/api/admin/ai-bots/chat-settings', {
    method: 'PUT', json: { chatId: group.id, botId, enabled: true },
  });
  const body = editor.locator('.modal-body');
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await profile.evaluate(el => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: info.outputPath('editor.png'), scale: 'css' });
  await page.route('**/api/admin/openai-voice-bots/models', route =>
    route.fulfill({ json: ['gpt-6-luna', 'gpt-4.1', 'o3'] })
  );
  const backend = profile.locator('select[name=backend]');
  const panel = profile.locator('details').filter({ has: page.locator('select[name=backend]') });
  await panel.locator('summary').click();
  await expect(backend.locator('option[value="o3"]')).toHaveCount(1);
  const originalModel = await backend.inputValue();
  await backend.selectOption('gpt-4.1');
  await panel.locator('button').click();
  await expect(panel.locator('button')).toBeEnabled();
  await expect(backend).toHaveValue('gpt-4.1');
  await backend.selectOption({ value: '' });
  await panel.locator('[name=customModel]').fill('gpt-6-sol');
  await expect(panel.locator('[name=effort] option[value=minimal]')).toHaveJSProperty('disabled', true);
  await backend.selectOption(originalModel);
  await expect(panel.locator('[name=customModel]')).toBeHidden();
  await page.screenshot({ path: info.outputPath('responses.png'), scale: 'css' });
  if (info.project.name.includes('mobile')) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 680 });
    expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.setViewportSize(viewport);
  }
  await botName.fill(name + ' draft');
  await editor.locator('#aiBotVoiceTest').click();
  const testCall = page.locator('#openAiVoiceTestModal');
  await expect(testCall.locator('footer .btn-primary')).toBeVisible();
  await testCall.locator('footer .btn-primary').click();
  await expect(testCall.locator('section.lv-turns')).toContainText('Test caption');
  await testCall.locator('.modal-close').click();
  await expect(testCall).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.mockTrack.readyState)).toBe('ended');
  await expect(botName).toHaveValue(name + ' draft');
  await profile
    .locator('.ai-bot-actions')
    .first()
    .getByRole('button', { name: /Статистика|Usage/ })
    .click();
  const stats = page.locator('#openAiVoiceDetailsModal');
  await expect(stats).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stats).toBeHidden();
  await expect(botName).toHaveValue(name + ' draft');
  await profile.locator('details').filter({ has: page.locator('[name=advanced]') }).locator('summary').click();
  await editor.getByRole('button', { name: /^Конфигурация$|^Configuration$/ }).click();
  await expect(stats.locator('pre')).toContainText('gpt-live');
  await expect(stats.locator('pre')).toContainText(name + ' draft');
  await stats.locator('.modal-close').click();
  await expect(stats).toBeHidden();
  await expect(botName).toHaveValue(name + ' draft');
  await editor.locator('.modal-close').click();
  await expect(editor).toBeHidden();
  await expect(page.locator('#aiBotSettingsModal')).toHaveAttribute('aria-modal', 'true');
  await page.reload();
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsAiBotsPanel').click();
  await page.locator('#openAiOpenTextBots').click();
  await editor.locator(`.ai-bot-list-item[data-bot-id="${botId}"]`).click();
  await expect(style).toHaveValue('');
  await expect(tone).toHaveValue('');
  await expect(profile.locator('[name=voice]')).toHaveValue('coral');
  await editor.locator('.modal-close').click();
  await page.locator('#aiBotSettingsModal .modal-close').click();
  await page.locator('#settingsModal .modal-close').click();
  await openExistingChat(page, name);
  await page.locator('#msgInput').fill('Draft');
  await page.locator('#chatInfoBtn').click();
  await expect(page.locator('#liveVoiceBtn')).toBeHidden();
  await page.locator('#chatSettingsActionBtn').click();
  await page.locator('#chatMemberList .lv-member').click();
  const voice = page.locator('#chatView > section.lv-call');
  await expect(voice).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#chatView .chat-header')).toBeVisible();
  await expect(page.locator('#messages')).toBeHidden();
  await expect(page.locator('#msgInput')).toBeHidden();
  await expect(voice.locator('input[type="range"]')).toHaveCount(0);
  await expect(voice.locator('.lv-devices select').first()).toHaveCSS(
    'opacity',
    info.project.name.includes('mobile') ? '0' : '1'
  );
  expect(
    await voice.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)
  ).toBe(true);
  await expect(voice.locator('footer .btn-primary')).toHaveCount(0);
  await expect(page.locator('#chatView > .lv-call section.lv-turns')).toContainText('Test caption');
  await expect(page.locator('.lv-approval')).toContainText('Approved message');
  await page.locator('.lv-approval button').last().click();
  await expect(page.locator('.lv-approval')).toBeEmpty();
  const highlights = voice.locator('.lv-highlights');
  const source = highlights.locator('a[href="https://example.com/doc"]');
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', 'https://example.com/doc');
  await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(source).toHaveAttribute('target', '_blank');
  await expect(source).toContainText('Product details');
  await expect(highlights).toContainText('Price 125 €');
  await expect(highlights).not.toContainText('Not for display');
  await expect(highlights.locator('a[href="https://example.com/store"]')).toBeVisible();
  const captionButton = voice.locator('footer [aria-pressed]');
  await captionButton.click();
  await expect(voice.locator('section.lv-turns')).toBeHidden();
  await expect(source).toBeVisible();
  await highlights.locator('button').click();
  await expect(source).toBeHidden();
  await highlights.locator('button').click();
  await captionButton.click();
  await page.evaluate(() => {
    for (let i = 1; i <= 20; i++) {
      window.mockCaptions.send(
        JSON.stringify({
          type: i % 2 ? 'session.input_transcript.delta' : 'session.output_transcript.delta',
          delta: 'Test caption ' + i,
          start_ms: i * 3000,
          end_ms: i * 3000 + 900,
        })
      );
    }
  });
  const captions = voice.locator('section.lv-turns');
  await expect(captions).toContainText('Test caption 20');
  expect(
    await captions.evaluate((list) => {
      const bounds = list.getBoundingClientRect();
      const frame = list.parentElement.getBoundingClientRect();
      return (
        list.scrollHeight > list.clientHeight &&
        list.scrollHeight - list.clientHeight - list.scrollTop <= 1 &&
        bounds.top >= frame.top + 10 &&
        bounds.bottom <= frame.bottom - 10 &&
        bounds.right <= frame.right - 6 &&
        list.scrollWidth <= list.clientWidth
      );
    })
  ).toBe(true);
  const checkToolbar = async () => {
    expect(
      await voice.locator('footer').evaluate((bar) => {
        const row = bar.getBoundingClientRect();
        return (
          bar.scrollWidth <= bar.clientWidth &&
          [...bar.querySelectorAll('.lv-device, button:not([hidden])')].every((control) => {
            const rect = control.getBoundingClientRect();
            return Math.abs(rect.top + rect.height / 2 - row.top - row.height / 2) < 1;
          })
        );
      })
    ).toBe(true);
  };
  await checkToolbar();
  await page.screenshot({ path: info.outputPath('conversation.png'), scale: 'css' });
  if (info.project.name.includes('mobile')) {
    const viewport = page.viewportSize();
    expect(
      await voice
        .locator('.lv-transcript')
        .evaluate((el) => el.clientHeight > el.previousElementSibling.clientHeight)
    ).toBe(true);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: viewport.height });
      await checkToolbar();
    }
    await page.setViewportSize(viewport);
  }
  await page.locator('#chatView > .lv-call footer button:visible').first().click();
  await expect.poll(() => page.evaluate(() => window.mockTrack.enabled)).toBe(false);
  await voice.locator('header .icon-btn:visible').click();
  await expect(page.locator('#messages')).toBeVisible();
  await expect(page.locator('#msgInput')).toBeVisible();
  await expect(page.locator('#msgInput')).toHaveValue('Draft');
  const floatingButton = page.locator('#chatView .input-area .lv-mini');
  await expect(floatingButton).toBeVisible();
  await expect(floatingButton).toHaveCSS('transform', 'none');
  await page.locator('#scrollBottomBtn').evaluate((btn) => btn.classList.add('visible'));
  await expect(page.locator('#scrollBottomBtn')).toHaveCSS('opacity', '1');
  expect(
    await floatingButton.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const arrow = document.querySelector('#scrollBottomBtn').getBoundingClientRect();
      const gap = arrow.top - rect.bottom;
      return (
        gap >= 6 &&
        gap <= 16 &&
        getComputedStyle(button).position === 'absolute' &&
        getComputedStyle(button).boxShadow !== 'none'
      );
    })
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('minimized.png'), scale: 'css' });
  await page.locator('#scrollBottomBtn').evaluate((btn) => btn.classList.remove('visible'));
  const before = await floatingButton.boundingBox();
  const x = before.x + 24;
  const y = before.y + 16;
  if (info.project.name.includes('mobile')) {
    const session = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x: x - 20, y: y - 60 }]);
    await touch('touchMove', [{ x: x - 40, y: y - 120 }]);
    await touch('touchEnd', []);
    await session.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 40, y - 120, { steps: 8 });
    await page.mouse.up();
  }
  await expect(voice).toBeHidden();
  const moved = await page.locator('.lv-mini').boundingBox();
  expect(moved.y).toBeCloseTo(before.y - 120, 0);
  expect(moved.x).toBeCloseTo(before.x - 40, 0);
  await page.locator('.lv-mini').click();
  await expect(voice).toBeVisible();
  await expect(source).toHaveCount(1);
  await expect(source).toBeVisible();
  if (info.project.name.includes('mobile')) {
    await page.locator('#backBtn').click();
    await expect(page.locator('body > .lv-mini')).toBeVisible();
  }
  await openExistingChat(page, 'General');
  await expect(page.locator('.lv-mini')).toBeVisible();
  await expect(voice).toBeHidden();
  await page.locator('.lv-mini').click();
  await expect(page.locator('#chatTitle')).toContainText(name);
  await expect(voice).toBeVisible();
  const transcriptRequests = [];
  page.on('request', request => {
    if (request.url().endsWith('/voice-transcript')) transcriptRequests.push(request.url());
  });
  await voice.locator('footer .lv-danger').click();
  await expect(voice).toHaveCount(0);
  const summary = page.locator('.lv-card summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('.lv-card-caller')).toHaveText(adminUser.displayName);
  await expect(summary.locator('.lv-card-duration')).toHaveText(/^\d+:\d\d$/);
  await expect(summary.locator('.lv-card-toggle')).toHaveText(/Transcript|Расшифровка/);
  await expect(summary.locator('.lv-wave')).toBeVisible();
  expect((await summary.locator('.lv-wave path').getAttribute('d')).match(/M/g)).toHaveLength(48);
  await expect(summary).not.toContainText(name);
  await page.locator('html').evaluate(el => el.dataset.visualMode = 'glass');
  expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(transcriptRequests).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('card.png'), scale: 'css' });
  const row = page.locator('.msg-row:has(.lv-card)');
  await page.evaluate(() => {
    window.copiedTranscripts = [];
    navigator.clipboard.writeText = async (text) => { window.copiedTranscripts.push(text); };
  });
  const copy = page.locator('.msg-actions.actions-floating-open .msg-copy-btn');
  await row.locator('.msg-time').click();
  await copy.click();
  await expect.poll(() => page.evaluate(() => window.copiedTranscripts[0])).toMatch(
    /00:00\nHello world[\s\S]*00:00\nHi[\s\S]*00:03\nDone[\s\S]*https:\/\/example\.com\/doc/
  );
  await expect(page.locator('.lv-card')).toHaveJSProperty('open', false);
  await summary.locator('.lv-wave').click();
  await expect(page.locator('.lv-card')).toContainText('Hello world');
  expect(transcriptRequests).toHaveLength(1);
  await expect(page.locator('.lv-card')).toHaveCount(1);
  await expect(page.locator('.lv-card button')).toHaveCount(0);
  if (!(await copy.isVisible())) await row.locator('.msg-time').click();
  await copy.click();
  await expect.poll(() => page.evaluate(() => window.copiedTranscripts[1])).toBe(
    await page.evaluate(() => window.copiedTranscripts[0])
  );
  expect(await page.evaluate(() => window.mockTrack.readyState)).toBe('ended');
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(() => {});
  });
  await page.locator('#messages [data-is-ai-bot="1"]').last().click();
  await page.locator('#avatarUserMenu .lv-conversation').click();
  await expect(voice).toBeVisible();
  await expect(voice.locator('.lv-notice')).toContainText(name);
  await voice.locator('header .icon-btn:visible').click();
  await expect(voice).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('opening a long transcript reveals its end without jumping to newer messages', async ({ page }, info) => {
  const { adminUser, bobUser, bobUserId } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  const name = 'Transcript scroll ' + info.project.name;
  const { data: group } = await api.request('/api/chats', {
    method: 'POST', json: { type: 'group', name, memberIds: [bobUserId] },
  });
  const url = '/api/chats/' + group.id + '/messages';
  const send = text => api.request(url, { method: 'POST', json: { text } });
  await send('Earlier messages\n'.repeat(60));
  await api.login(bobUser);
  const { data: message } = await send('Voice conversation');
  await send('Later messages\n'.repeat(60));
  await page.route('**' + url + '?*', async route => {
    const response = await route.fetch();
    const json = await response.json();
    for (const row of json.messages) {
      if (row.id === message.id) row.ai_notice_type = 'live_voice';
    }
    await route.fulfill({ response, json });
  });
  let requests = 0;
  await page.route('**/api/messages/' + message.id + '/voice-transcript', route => {
    requests++;
    return route.fulfill({ json: {
      state: 'complete', caller: 'Alice', bot: 'Bot', sources: [],
      turns: Array.from({ length: 30 }, (_, i) => ({
        speaker: i % 2 ? 'bot' : 'user', text: 'Turn ' + i, start: i * 1000,
      })),
    } });
  });
  await loginViaUi(page, adminUser);
  await openExistingChat(page, name);
  const summary = page.locator('.lv-card summary');
  const turns = page.locator('.lv-card .lv-turns');
  for (let attempt = 0; attempt < 2; attempt++) {
    await summary.evaluate(el => el.scrollIntoView({ block: 'end' }));
    await summary.click();
    await expect(turns.locator('.lv-turn').last()).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => turns.evaluate(el => {
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
      const bottom = el.closest('.msg-bubble').getBoundingClientRect().bottom;
      return el.scrollHeight > el.clientHeight && gap <= 1 &&
        bottom <= document.querySelector('#chatView .input-area').getBoundingClientRect().top + 1;
    })).toBe(true);
    await turns.evaluate(el => el.scrollTop = 0);
    await summary.click();
    await expect(turns).toBeHidden();
  }
  expect(requests).toBe(1);
});

test('saving an existing universal bot immediately after enabling voice waits for its settings', async ({ page }, info) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  const url = '/api/admin/openai-universal-bots';
  const { bot } = (await api.request(url, {
    method: 'POST',
    json: { name: 'Existing ' + info.project.name, mention: 'existing_' + info.project.name.split('-')[0] },
  })).data;
  await loginViaUi(page, adminUser);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsAiBotsPanel').click();
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith(url)),
    page.locator('#openAiOpenUniversalBots').click(),
  ]);
  const editor = page.locator('#openAiUniversalBotsModal');
  const selected = editor.locator(`.ai-bot-list-item[data-bot-id="${bot.id}"]`);
  const profile = editor.locator('#openAiUniversalBotVoice');
  const status = editor.locator('#openAiUniversalBotEditorStatusBottom');
  const save = editor.locator('#openAiUniversalBotSaveBottom');
  async function saveWhileLoading() {
    await selected.click();
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/api/admin/openai-voice-bots', async route => {
      await pending;
      await route.continue();
    }, { times: 1 });
    await profile.locator('[name=voiceEnabled] + .toggle-slider').click();
    await save.click();
    await expect(save).toBeDisabled();
    return release;
  }

  const writes = [];
  page.on('request', request => {
    if (request.url().includes(url) && request.method() !== 'GET') writes.push(request.url());
  });
  const releaseAfterSwitch = await saveWhileLoading();
  await editor.locator('#openAiUniversalBotCreateNew').click();
  releaseAfterSwitch();
  await expect(save).toBeEnabled();
  expect(writes).toHaveLength(0);

  const release = await saveWhileLoading();
  release();
  await expect(status).toHaveClass(/is-success/);
  expect(writes).toHaveLength(1);
  const saved = (await api.request(url)).data.bots.find(b => b.id === bot.id);
  expect(saved.voice.enabled).toBe(true);
  expect(saved.voice.config.voice).toBe('gleam');
  expect(saved.response_model).toBe(bot.response_model);

  await page.route('**' + url + '/' + bot.id, route => route.fulfill({
    status: 500, json: { error: 'botSaveFailed', code: 'botSaveFailed' },
  }));
  await save.click();
  await expect(status).toHaveClass(/is-error/);
  await expect(status).toContainText('[ai-bot]');
});

test('voice button connects immediately and retries after microphone denial', async ({ page }, info) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/ai-bots/settings', {
    method: 'PUT', json: { enabled: true, openai_api_key: 'sk-live-fixture' },
  });
  const name = 'Direct ' + info.project.name;
  await loginViaUi(page, adminUser);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsAiBotsPanel').click();
  await page.locator('#openAiOpenUniversalBots').click();
  const editor = page.locator('#openAiUniversalBotsModal');
  const profile = editor.locator('#openAiUniversalBotVoice');
  await expect(profile.locator('[name=voiceEnabled]')).toBeAttached();
  await editor.locator('#openAiUniversalBotCreateNew').click();
  await editor.locator('#openAiUniversalBotName').fill(name);
  await editor.locator('#openAiUniversalBotMention').fill('direct_' + info.project.name.split('-')[0]);
  await profile.locator('[name=voiceEnabled] + .toggle-slider').click();
  await expect(profile.locator('[name=voice]')).toBeVisible();
  await editor.locator('#openAiUniversalBotSaveBottom').click();
  await expect(editor.locator('.ai-bot-list-item.active strong')).toHaveText(name);
  const status = editor.locator('#openAiUniversalBotEditorStatusBottom');
  await expect(status).toHaveClass(/is-success/);
  await profile.locator('[name=voice]').fill('coral');
  await Promise.all([
    page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/admin\/openai-universal-bots\/\d+$/.test(r.url())),
    editor.locator('#openAiUniversalBotSaveBottom').click(),
  ]);
  await expect(status).toHaveClass(/is-success/);
  const bot = (await api.request('/api/admin/openai-universal-bots')).data.bots.find(b => b.name === name);
  expect(bot.voice.enabled).toBe(true);
  expect(bot.voice.config.voice).toBe('coral');
  await api.request('/api/chats/private', { method: 'POST', json: { targetUserId: bot.user_id } });
  await page.reload();
  await page.evaluate(() => {
    window.micRequests = 0;
    document.documentElement.dataset.modalAnimation = 'zoom';
    document.documentElement.style.setProperty('--modal-animation-speed-factor', '2');
    navigator.mediaDevices.getUserMedia = () => {
      window.micRequests++;
      return new Promise((_, reject) => {
        window.denyMic = () => reject(new DOMException('Denied', 'NotAllowedError'));
      });
    };
  });
  await openExistingChat(page, name);
  await page.locator('#chatInfoBtn').click();
  expect(await page.evaluate(() => window.micRequests)).toBe(0);
  await page.locator('#liveVoiceBtn').click();
  const voice = page.locator('#chatView > section.lv-call');
  await expect(voice.locator('h2')).toHaveText(name);
  await expect(voice).toHaveCSS('transition-duration', '0.48s, 0.48s');
  await expect(voice.locator('footer .btn-primary')).toHaveCount(0);
  await expect(page.locator('.lv-picker')).toHaveCount(0);
  expect(await page.evaluate(() => window.micRequests)).toBe(1);
  await page.evaluate(() => window.denyMic());
  await expect(page.locator('.lv-failure')).toBeVisible();
  await expect(page.locator('.lv-failure')).toHaveCSS('transition-duration', '0.48s, 0.48s');
  await page.evaluate(() => { document.documentElement.dataset.modalAnimation = 'none'; });
  await page.locator('.lv-failure .btn-primary').click();
  await expect(voice.locator('h2')).toHaveText(name);
  await expect(voice).toHaveCSS('transition-duration', '0s, 0s');
  expect(await page.evaluate(() => window.micRequests)).toBe(2);
  await voice.locator('header .icon-btn:visible').click();
  await expect(page.locator('#msgInput')).toBeVisible();
});
