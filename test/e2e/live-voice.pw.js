const { test, expect } = require('./fixtures');
const { getContext, loginViaUi, createApiSession, openExistingChat } = require('./helpers');

test('administrator creates a voice bot, has a WebRTC conversation and opens its card', async ({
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
  await api.request('/api/chats', { method: 'POST', json: { type: 'group', name, memberIds: [] } });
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
  await page.locator('#openAiOpenVoiceBots').click();
  const editor = page.locator('#openAiVoiceBotsModal');
  await expect(editor).toHaveAttribute('data-managed-modal', '1');
  await expect(editor.locator('.modal-content.wide .modal-header')).toBeVisible();
  await expect(page.locator('#aiBotSettingsModal')).toHaveClass(/is-underlay/);
  await editor.locator('#openAiVoiceBotCreateNew').click();
  const botName = editor.locator('input[name=name]').first();
  await botName.fill(name);
  const scope = editor.locator('.lv-chat-access .ai-bot-toggle-label').filter({ hasText: name });
  await scope.locator('.toggle-switch').click();
  await expect(scope.locator('input')).toBeChecked();
  await editor.locator('#openAiVoiceBotSave').click();
  await expect(editor.locator('.ai-bot-list-item.active strong')).toHaveText(name);
  await expect(scope.locator('input')).toBeChecked();
  await expect(editor.locator('.ai-bot-avatar-row .avatar-large')).toBeVisible();
  const body = editor.locator('.modal-body');
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('editor.png'), scale: 'css' });
  if (info.project.name.includes('mobile')) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 680 });
    expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.setViewportSize(viewport);
  }
  await editor.locator('[name=global] + .toggle-slider').click();
  await expect(scope).toBeHidden();
  await editor.locator('[name=global] + .toggle-slider').click();
  await expect(scope).toBeVisible();
  await botName.fill(name + ' draft');
  await editor.locator('#openAiVoiceBotTest').click();
  const testCall = page.locator('#openAiVoiceTestModal');
  await expect(testCall.locator('footer .btn-primary')).toBeVisible();
  await testCall.locator('footer .btn-primary').click();
  await expect(testCall.locator('section.lv-turns')).toContainText('Test caption');
  await testCall.locator('.modal-close').click();
  await expect(testCall).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.mockTrack.readyState)).toBe('ended');
  await expect(botName).toHaveValue(name + ' draft');
  await editor
    .locator('.ai-bot-actions')
    .first()
    .getByRole('button', { name: /Статистика|Usage/ })
    .click();
  const stats = page.locator('#openAiVoiceDetailsModal');
  await expect(stats).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stats).toBeHidden();
  await expect(botName).toHaveValue(name + ' draft');
  await editor.getByRole('button', { name: /^Конфигурация$|^Configuration$/ }).click();
  await expect(stats.locator('pre')).toContainText('gpt-live');
  await stats.locator('.modal-close').click();
  await expect(stats).toBeHidden();
  await expect(botName).toHaveValue(name + ' draft');
  await editor.locator('.modal-close').click();
  await expect(editor).toBeHidden();
  await expect(page.locator('#aiBotSettingsModal')).toHaveAttribute('aria-modal', 'true');
  await page.reload();
  await openExistingChat(page, name);
  await page.locator('#msgInput').fill('Draft');
  await page.locator('#chatInfoBtn').click();
  await page.locator('#liveVoiceBtn').click();
  await expect(page.locator('#chatView > section.lv-picker')).toBeVisible();
  await page.locator('.lv-agent').filter({ hasText: name }).click();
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
  await page.screenshot({ path: info.outputPath('ready.png'), scale: 'css' });
  await voice.locator('footer .btn-primary').click();
  await expect(page.locator('#chatView > .lv-call section.lv-turns')).toContainText('Test caption');
  await expect(page.locator('.lv-approval')).toContainText('Approved message');
  await page.locator('.lv-approval button').last().click();
  await expect(page.locator('.lv-approval')).toBeEmpty();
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
  await page.locator('.lv-mini').click();
  await expect(voice).toBeVisible();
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
  await voice.locator('footer .lv-danger').click();
  await expect(voice).toHaveCount(0);
  await expect(page.locator('.lv-card summary')).toBeVisible();
  await page.screenshot({ path: info.outputPath('card.png'), scale: 'css' });
  await page.locator('.lv-card summary').click();
  await expect(page.locator('.lv-card')).toContainText('Hello world');
  await expect(page.locator('.lv-card')).toHaveCount(1);
  expect(await page.evaluate(() => window.mockTrack.readyState)).toBe('ended');
  expect(errors).toEqual([]);
});
