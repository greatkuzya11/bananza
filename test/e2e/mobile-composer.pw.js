const { test, expect } = require('./fixtures');

const {
  clickMessageAction,
  getContext,
  installMediaMocks,
  makeUser,
  messageRowByText,
  openPrivateChat,
  registerViaUi,
} = require('./helpers');

async function installFakeVisualViewport(page, options = {}) {
  await page.addInitScript(({ ios = false } = {}) => {
    if (ios) {
      const iosNavigator = {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        platform: 'iPhone',
        maxTouchPoints: 5,
      };
      for (const [key, value] of Object.entries(iosNavigator)) {
        try {
          Object.defineProperty(window.navigator, key, {
            configurable: true,
            get() { return value; },
          });
        } catch {}
      }
    }

    const listeners = new Map();
    const state = {
      width: window.innerWidth || document.documentElement.clientWidth || 412,
      height: window.innerHeight || document.documentElement.clientHeight || 844,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
    };
    const fake = {
      get width() { return state.width; },
      get height() { return state.height; },
      get offsetTop() { return state.offsetTop; },
      get offsetLeft() { return state.offsetLeft; },
      get pageTop() { return state.offsetTop; },
      get pageLeft() { return state.offsetLeft; },
      get scale() { return state.scale; },
      addEventListener(type, callback) {
        if (typeof callback !== 'function') return;
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(callback);
      },
      removeEventListener(type, callback) {
        listeners.get(type)?.delete(callback);
      },
      dispatchEvent(event) {
        const type = event?.type || '';
        for (const callback of listeners.get(type) || []) {
          callback.call(fake, event);
        }
        const handler = fake[`on${type}`];
        if (typeof handler === 'function') handler.call(fake, event);
        return true;
      },
      onresize: null,
      onscroll: null,
    };

    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      get() { return fake; },
    });

    window.__bananzaSetVisualViewport = (next = {}, eventType = 'resize') => {
      Object.assign(state, {
        width: Number(next.width ?? state.width) || state.width,
        height: Number(next.height ?? state.height) || state.height,
        offsetTop: Number(next.offsetTop ?? state.offsetTop) || 0,
        offsetLeft: Number(next.offsetLeft ?? state.offsetLeft) || 0,
        scale: Number(next.scale ?? state.scale) || 1,
      });
      fake.dispatchEvent(new Event(eventType));
    };
  }, options);
}

async function setFakeVisualViewport(page, next, eventType = 'resize') {
  await page.evaluate(({ nextViewport, type }) => {
    window.__bananzaSetVisualViewport(nextViewport, type);
  }, { nextViewport: next, type: eventType });
}

async function readFullVisualViewportHeight(page) {
  return page.evaluate(() => window.visualViewport?.height || window.innerHeight || document.documentElement.clientHeight || 844);
}

async function readComposerLayout(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const inputArea = document.querySelector('#chatView .input-area');
    const chatView = document.getElementById('chatView');
    const header = document.querySelector('#chatView .chat-header');
    const messages = document.getElementById('messages');
    const msgInput = document.getElementById('msgInput');
    const inputRect = inputArea.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const messagesRect = messages.getBoundingClientRect();
    const msgRect = msgInput.getBoundingClientRect();
    const rows = Array.from(messages.querySelectorAll('.msg-row[data-msg-id]'));
    const lastMessageRect = rows.length
      ? rows[rows.length - 1].getBoundingClientRect()
      : { top: 0, bottom: 0, height: 0 };
    const lateSpacerHeight = Array.from(messages.querySelectorAll('.keyboard-late-layout-test'))
      .reduce((total, node) => total + (node.getBoundingClientRect().height || 0), 0);
    const chatViewStyle = window.getComputedStyle(chatView);
    const cssViewportTop = parseFloat(root.style.getPropertyValue('--mobile-visual-viewport-top')) || 0;
    const cssViewportHeight = parseFloat(root.style.getPropertyValue('--mobile-visual-viewport-height')) || 0;
    const cssViewportBottom = parseFloat(root.style.getPropertyValue('--mobile-visual-viewport-bottom')) || (cssViewportTop + cssViewportHeight);
    const cssIosViewportTop = parseFloat(root.style.getPropertyValue('--ios-visual-viewport-top')) || 0;
    const cssIosViewportBottom = parseFloat(root.style.getPropertyValue('--ios-visual-viewport-bottom')) || cssViewportBottom;
    const cssInputHeight = parseFloat(root.style.getPropertyValue('--mobile-chat-input-area-height')) || 0;
    const messagesStyle = window.getComputedStyle(messages);
    return {
      cssInputHeight,
      cssViewportBottom,
      cssIosViewportTop,
      cssIosViewportBottom,
      fakeViewportHeight: window.visualViewport.height,
      fakeViewportTop: window.visualViewport.offsetTop,
      headerTop: headerRect.top,
      headerBottom: headerRect.bottom,
      headerHeight: headerRect.height,
      inputBottom: inputRect.bottom,
      inputTop: inputRect.top,
      inputHeight: inputRect.height,
      messagesTop: messagesRect.top,
      messagesBottom: messagesRect.bottom,
      messagesScrollTop: messages.scrollTop,
      messagesScrollHeight: messages.scrollHeight,
      messagesClientHeight: messages.clientHeight,
      messagesBottomGap: Math.max(0, messages.scrollHeight - messages.scrollTop - messages.clientHeight),
      messagesPaddingBottom: parseFloat(messagesStyle.paddingBottom) || 0,
      lastMessageBottom: lastMessageRect.bottom,
      lastMessageHeight: lastMessageRect.height,
      lateSpacerHeight,
      msgHeight: msgRect.height,
      chatViewPaddingTop: parseFloat(chatViewStyle.paddingTop) || 0,
      snapshot: window.BananzaAppBridge.__testing.getMobileKeyboardDockSnapshot(),
    };
  });
}

async function appendSyntheticKeyboardMessages(page, finalKind) {
  await page.evaluate(({ kind }) => {
    const bridge = window.BananzaAppBridge;
    const testing = bridge.__testing;
    const chatId = Number(bridge.getCurrentChatId?.() || 0);
    const currentUser = bridge.getCurrentUser?.() || {};
    const otherUserId = (Number(currentUser.id || 0) || 1) + 1000;
    const baseId = kind === 'call-card' ? 880000 : (kind === 'voice-note' ? 890000 : 900000);
    const createdBase = Date.now();
    const common = {
      chat_id: chatId,
      user_id: otherUserId,
      display_name: 'Keyboard Bot',
      username: 'keyboard_bot',
      avatar_color: '#65aadd',
      is_read: true,
    };
    for (let index = 0; index < 30; index += 1) {
      testing.appendMessage({
        ...common,
        id: baseId + index,
        text: `Keyboard anchor filler ${index + 1}: long enough to make the message list scroll on mobile.`,
        created_at: new Date(createdBase + index * 1000).toISOString(),
      });
    }
    if (kind === 'call-card') {
      testing.appendMessage({
        ...common,
        id: baseId + 100,
        is_call_message: true,
        call: {
          id: baseId + 100,
          status: 'ended',
          media_kind: 'voice',
          room_mode: 'room',
          started_by_name: 'admin',
          duration_ms: 11000,
          can_join: false,
        },
        created_at: new Date(createdBase + 31000).toISOString(),
      });
    } else if (kind === 'voice-note') {
      testing.appendMessage({
        ...common,
        id: baseId + 100,
        file_id: baseId + 100,
        file_type: 'audio',
        file_name: 'voice-note.webm',
        file_stored: `keyboard-voice-note-${baseId}.webm`,
        is_voice_note: true,
        is_video_note: false,
        voice_duration_ms: 11000,
        transcription_status: 'idle',
        created_at: new Date(createdBase + 31000).toISOString(),
      });
    } else {
      testing.appendMessage({
        ...common,
        id: baseId + 100,
        text: 'Keyboard anchor final plain text message.',
        created_at: new Date(createdBase + 31000).toISOString(),
      });
    }
    const messages = document.getElementById('messages');
    if (messages) messages.scrollTop = messages.scrollHeight;
  }, { kind: finalKind });
}

async function scrollMessagesToBottom(page) {
  await page.evaluate(() => {
    const messages = document.getElementById('messages');
    if (messages) messages.scrollTop = messages.scrollHeight;
  });
}

async function appendKeyboardPreviewMessages(page, { images = 1, imageLast = false } = {}) {
  await appendSyntheticKeyboardMessages(page, 'text');
  await page.evaluate(({ images, imageLast }) => {
    const bridge = window.BananzaAppBridge;
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 1200;
    canvas.getContext('2d').fillRect(0, 0, 300, 1200);
    const url = canvas.toDataURL('image/png');
    const common = {
      chat_id: bridge.getCurrentChatId(), user_id: bridge.getCurrentUser().id,
      display_name: 'Preview test', is_read: true,
    };
    let id = 910000;
    const append = (data) => bridge.__testing.appendMessage({
      ...common, ...data, id: ++id, created_at: new Date(Date.now() + id).toISOString(),
    });
    for (let index = 0; index < images; index += 1) {
      append({ file_id: id + 1, file_type: 'image', file_name: `portrait-${index}.png`, client_file_url: url });
    }
    if (!imageLast) {
      for (let index = 0; index < 24; index += 1) append({ text: `After portrait ${index}: message for scroll anchoring.` });
    }
  }, { images, imageLast });
  await expect(page.locator('#messages .single-image-message')).toHaveCount(images);
  await page.locator('#messages .msg-image').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
  // Finish load-time media anchoring before observing only the resize behavior.
  await page.waitForTimeout(400);
  await scrollMessagesToBottom(page);
}

async function observePreviewResize(page, { heights, viewport = false, blur = false, history = false }) {
  return page.evaluate(async ({ heights, viewport, blur, history }) => {
    const messages = document.getElementById('messages');
    const button = document.getElementById('scrollBottomBtn');
    const frame = () => new Promise(requestAnimationFrame);
    const anchor = history ? Array.from(messages.querySelectorAll('.msg-row[data-msg-id]'))
      .find(row => row.getBoundingClientRect().bottom > messages.getBoundingClientRect().top + 6) : null;
    const offset = () => anchor ? anchor.getBoundingClientRect().top - messages.getBoundingClientRect().top : 0;
    const initialOffset = offset();
    let sawVisible = button.classList.contains('visible');
    const observer = new MutationObserver(records => {
      sawVisible ||= button.classList.contains('visible')
        || records.some(record => (record.oldValue || '').split(/\s+/).includes('visible'));
    });
    observer.observe(button, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    const samples = [];
    const sample = () => samples.push({
      gap: messages.scrollHeight - messages.clientHeight - messages.scrollTop,
      anchorDrift: offset() - initialOffset,
      imageHeight: messages.querySelector('.msg-image')?.getBoundingClientRect().height || 0,
    });
    sample();
    if (blur) document.getElementById('msgInput').blur();
    for (const height of heights) {
      if (viewport) window.__bananzaSetVisualViewport({ height, offsetTop: 0 });
      else messages.style.height = `${height}px`;
      for (let index = 0; index < 6; index += 1) { await frame(); sample(); }
    }
    // Also observe the blur/recovery timers, without manually restoring scroll.
    const until = performance.now() + 360;
    while (performance.now() < until) { await frame(); sample(); }
    observer.disconnect();
    return { samples, sawVisible };
  }, { heights, viewport, blur, history });
}

for (const imageLast of [false, true]) {
  test(`image preview resize stays anchored on every frame (image last: ${imageLast})`, async ({ page }) => {
    await installMediaMocks(page);
    await registerViaUi(page, makeUser('pwpreview'));
    await openPrivateChat(page, getContext().bobUser.displayName);
    await appendKeyboardPreviewMessages(page, { images: imageLast ? 1 : 2, imageLast });
    await page.locator('#messages').evaluate(el => {
      el.style.flex = '0 0 auto';
      el.style.minHeight = '0';
      el.style.height = '300px';
    });
    await expect.poll(() => page.locator('#messages .msg-image').first().evaluate(el => el.clientHeight)).toBe(240);
    await scrollMessagesToBottom(page);
    const result = await observePreviewResize(page, { heights: [600] });
    expect(result.samples.at(-1).imageHeight).toBe(480);
    expect(Math.max(...result.samples.map(sample => Math.abs(sample.gap)))).toBeLessThanOrEqual(2);
    expect(result.sawVisible).toBe(false);

    if (!imageLast) {
      await page.locator('#messages').evaluate(el => { el.style.height = '300px'; });
      await expect.poll(() => page.locator('#messages .msg-image').first().evaluate(el => el.clientHeight)).toBe(240);
      await page.locator('#messages').evaluate(el => {
        const row = [...el.querySelectorAll('.msg-row')].find(row => row.textContent.includes('After portrait 2:'));
        el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 10;
      });
      const history = await observePreviewResize(page, { heights: [600], history: true });
      expect(Math.max(...history.samples.map(sample => Math.abs(sample.anchorDrift)))).toBeLessThanOrEqual(2);
      expect(history.samples.at(-1).gap).toBeGreaterThan(8);
    }
  });
}

for (const ios of [false, true]) for (const images of [0, 2]) {
  test(`keyboard close with ${images} image previews never flashes bottom button (${ios ? 'iOS' : 'Android'})`, async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');
    await installFakeVisualViewport(page, { ios });
    await installMediaMocks(page);
    await registerViaUi(page, makeUser('pwpreviewkb'));
    await openPrivateChat(page, getContext().bobUser.displayName);
    await appendKeyboardPreviewMessages(page, { images });
    const fullHeight = await readFullVisualViewportHeight(page);
    for (const blur of [false, true]) {
      for (const stepped of [false, true]) {
        await page.locator('#msgInput').focus();
        await setFakeVisualViewport(page, { height: 430 });
        await expect.poll(async () => (await readComposerLayout(page)).snapshot.chatKeyboardLayout).toBe(true);
        await expect.poll(async () => (await readComposerLayout(page)).messagesBottomGap).toBeLessThanOrEqual(2);
        await page.waitForTimeout(400);
        const result = await observePreviewResize(page, {
          heights: stepped ? [520, 640, fullHeight] : [fullHeight], viewport: true, blur,
        });
        expect(Math.max(...result.samples.map(sample => Math.abs(sample.gap)))).toBeLessThanOrEqual(2);
        expect(result.sawVisible).toBe(false);
      }
    }
  });
}

async function growLastMessageSoon(page, height = 64) {
  await page.evaluate((spacerHeight) => {
    const messages = document.getElementById('messages');
    const rows = Array.from(messages?.querySelectorAll('.msg-row[data-msg-id]') || []);
    const lastRow = rows[rows.length - 1];
    const bubble = lastRow?.querySelector('.msg-bubble');
    if (!bubble) return;
    setTimeout(() => {
      const spacer = document.createElement('div');
      spacer.className = 'keyboard-late-layout-test';
      spacer.style.height = `${Math.max(0, Number(spacerHeight) || 0)}px`;
      spacer.style.minHeight = spacer.style.height;
      spacer.style.pointerEvents = 'none';
      bubble.appendChild(spacer);
    }, 60);
  }, height);
}

async function waitForLateMessageGrowth(page, previousHeight = 0) {
  const previous = Math.round(Math.max(0, Number(previousHeight) || 0));
  await expect.poll(async () => {
    const layout = await readComposerLayout(page);
    return Math.round(layout.lateSpacerHeight);
  }).toBeGreaterThan(previous);
}

async function expectIosKeyboardListAnchored(page) {
  await expect.poll(async () => {
    const layout = await readComposerLayout(page);
    return Math.round(layout.messagesBottomGap);
  }).toBeLessThanOrEqual(2);

  const layout = await readComposerLayout(page);
  expect(Math.round(layout.headerTop)).toBe(0);
  expect(Math.abs(Math.round(layout.inputBottom) - Math.round(layout.cssIosViewportBottom))).toBeLessThanOrEqual(2);
  expect(Math.round(layout.messagesBottom)).toBeLessThanOrEqual(Math.round(layout.inputTop) + 1);
  expect(Math.round(layout.lastMessageBottom)).toBeGreaterThanOrEqual(
    Math.round(layout.messagesBottom - layout.messagesPaddingBottom) - 2
  );
  return layout;
}

for (const mode of ['classic', 'glass']) {
  test(`QIP previews keep the reply composer on one line (${mode})`, async ({ page }, testInfo) => {
    await installMediaMocks(page);
    await registerViaUi(page, makeUser('pwqip'));
    await openPrivateChat(page, getContext().bobUser.displayName);
    await page.evaluate(mode => window.BananzaAppearance.apply(document, { theme: 'bananza', mode }), mode);
    await appendSyntheticKeyboardMessages(page, 'text');
    const row = messageRowByText(page, 'Keyboard anchor final plain text message.');
    await clickMessageAction(page, row, '.msg-reply-btn', testInfo);
    await expect(page.locator('#replyBar')).toBeVisible();
    const input = page.locator('#msgInput');
    const toolbar = page.locator('.input-row');
    const images = page.locator('#composerRichPreview img');
    await input.fill('AB');
    await expect(toolbar).not.toHaveClass(/is-multiline/);
    const initial = await readComposerLayout(page);

    for (const [value, count] of [
      ['A😀B', 0],
      ['A:qip-infium-004:B', 1],
      ['A:qip-infium-001:B', 1],
      ['A:qip-infium-270::qip-hd-qippda-cx:B', 2],
    ]) {
      await input.fill(value);
      await expect(images).toHaveCount(count);
      await expect(toolbar).not.toHaveClass(/is-multiline/);
      const current = await readComposerLayout(page);
      expect(Math.abs(current.inputHeight - initial.inputHeight)).toBeLessThanOrEqual(2);
      expect(Math.abs(current.messagesBottomGap - initial.messagesBottomGap)).toBeLessThanOrEqual(2);
      for (const image of await images.all()) {
        const fits = await image.evaluate(img => {
          const box = img.getBoundingClientRect();
          return box.height <= parseFloat(getComputedStyle(img).lineHeight) + 0.1
            && box.width === Number(img.getAttribute('width'));
        });
        expect(fits).toBe(true);
      }
    }

    await input.press('ArrowLeft');
    await input.press('Backspace');
    await expect(images).toHaveCount(1);
    await input.press('Backspace');
    await expect(input).toHaveValue('AB');
    await input.fill('A:qip-infium-270:\nB');
    await expect(toolbar).toHaveClass(/is-multiline/);
    const multiline = await readComposerLayout(page);
    expect(multiline.inputHeight).toBeGreaterThan(initial.inputHeight);
    expect(Math.abs(multiline.messagesBottomGap - initial.messagesBottomGap)).toBeLessThanOrEqual(2);
    await input.fill('A:qip-infium-270:B');
    await expect(toolbar).not.toHaveClass(/is-multiline/);
    await expect(page.locator('#replyBar')).toBeVisible();
    const restored = await readComposerLayout(page);
    expect(Math.abs(restored.inputHeight - initial.inputHeight)).toBeLessThanOrEqual(2);
    expect(Math.abs(restored.messagesBottomGap - initial.messagesBottomGap)).toBeLessThanOrEqual(2);
  });
}

for (const mode of ['desktop', 'mobile-closed', 'android', 'android-glass', 'ios']) {
  test(`composer resize moves messages with its top edge (${mode})`, async ({ page }, testInfo) => {
    const mobile = mode !== 'desktop';
    test.skip(mobile !== testInfo.project.name.includes('mobile'), 'viewport-specific regression');
    await installFakeVisualViewport(page, { ios: mode === 'ios' });
    await installMediaMocks(page);
    await registerViaUi(page, makeUser('pwresize'));
    await openPrivateChat(page, getContext().bobUser.displayName);
    if (mode === 'android-glass') {
      await page.evaluate(() => window.BananzaAppearance.apply(document, { theme: 'banan-hero', mode: 'glass' }));
    }
    const input = page.locator('#msgInput');
    await input.focus();
    if (mode.startsWith('android') || mode === 'ios') {
      await setFakeVisualViewport(page, { height: 430, offsetTop: 0 });
      await expect.poll(async () => (await readComposerLayout(page)).snapshot.chatKeyboardLayout).toBe(true);
    }
    // Let keyboard stabilization finish before selecting a position in history.
    await page.waitForTimeout(400);
    const empty = await readComposerLayout(page);
    await input.fill('Short chat\nMultiline message');
    const shortChat = await readComposerLayout(page);
    expect(shortChat.inputHeight).toBeGreaterThan(empty.inputHeight);
    expect(shortChat.messagesScrollTop).toBe(0);
    expect(shortChat.messagesScrollHeight).toBeLessThanOrEqual(shortChat.messagesClientHeight + 1);
    await page.locator('#sendBtn').click();
    await expect(input).toHaveValue('');
    await expect(page.locator('#messages')).toContainText('Multiline message');
    await expect.poll(async () => Math.abs((await readComposerLayout(page)).inputHeight - empty.inputHeight)).toBeLessThanOrEqual(2);
    const sent = await readComposerLayout(page);
    expect(sent.lastMessageBottom).toBeLessThanOrEqual(sent.inputTop + 2);
    expect(sent.messagesScrollTop).toBe(0);
    expect(sent.messagesScrollHeight).toBeLessThanOrEqual(sent.messagesClientHeight + 1);
    await appendSyntheticKeyboardMessages(page, 'text');
    await page.waitForTimeout(400);

    for (const history of [false, true]) {
      await input.fill('');
      await page.waitForTimeout(400);
      await page.evaluate((inHistory) => {
        const messages = document.getElementById('messages');
        messages.scrollTop = messages.scrollHeight - messages.clientHeight - (inHistory ? 350 : 0);
      }, history);

      for (const value of ['First line\nSecond line', 'First line', 'Line\n'.repeat(20), 'Line\n'.repeat(24), '']) {
        const before = await readComposerLayout(page);
        await input.fill(value);
        const after = await readComposerLayout(page);
        const growth = after.inputHeight - before.inputHeight;
        if (value === 'First line\nSecond line' || value === 'Line\n'.repeat(20)) expect(growth).toBeGreaterThan(0);
        if (value === 'Line\n'.repeat(24)) {
          expect(Math.abs(growth)).toBeLessThanOrEqual(2);
          expect(after.msgHeight).toBe(150);
        }
        expect(Math.abs(after.inputBottom - before.inputBottom)).toBeLessThanOrEqual(2);
        expect(Math.abs(before.lastMessageBottom - after.lastMessageBottom - growth)).toBeLessThanOrEqual(2);
        expect(Math.abs(after.messagesBottomGap - before.messagesBottomGap)).toBeLessThanOrEqual(2);
        expect(after.messagesBottom).toBeLessThanOrEqual(after.inputTop + 2);
        if (!history) expect(after.lastMessageBottom).toBeLessThanOrEqual(after.inputTop + 2);
        // Repeated input/layout events must not apply the same compensation twice.
        await input.dispatchEvent('input');
        await page.waitForTimeout(400);
        const settled = await readComposerLayout(page);
        expect(Math.abs(settled.lastMessageBottom - after.lastMessageBottom)).toBeLessThanOrEqual(2);
        expect(Math.abs(settled.messagesBottomGap - after.messagesBottomGap)).toBeLessThanOrEqual(2);
      }
    }
  });
}

for (const ios of [false, true]) test(`mentions scroll natively and one background tap dismisses the composer (${ios ? 'iOS viewport' : 'Android viewport'})`, async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');
  await installFakeVisualViewport(page, { ios });
  await installMediaMocks(page);
  await page.route('**/api/chats/*/mention-targets', (route) => route.fulfill({
    json: { targets: Array.from({ length: 40 }, (_, index) => ({
      user_id: index + 100,
      token: `member${index}`,
      display_name: `Member ${index}`,
    })) },
  }));
  await registerViaUi(page, makeUser('pwmentions'));
  await openPrivateChat(page, getContext().bobUser.displayName);
  const input = page.locator('#msgInput');
  await input.focus();
  const originalHeight = await page.evaluate(() => window.visualViewport.height);
  await setFakeVisualViewport(page, { height: 430, offsetTop: 0 });
  await expect.poll(async () => (await readComposerLayout(page)).snapshot.chatKeyboardLayout).toBe(true);
  await input.fill('@');
  const list = page.locator('.mention-picker-list');
  await expect(list).toBeVisible();
  await expect(list.locator('.mention-picker-item')).toHaveCount(40);
  await expect(list).toHaveCSS('touch-action', 'pan-y');
  await expect(list).toHaveCSS('overscroll-behavior', 'contain');
  // Use browser input rather than DOM-dispatched events so native scrolling runs.
  const box = await list.boundingBox();
  const x = box.x + box.width / 2;
  const startY = box.y + box.height - 24;
  const distance = Math.min(150, box.height - 48);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] });
  for (let step = 1; step <= 6; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY - distance * step / 6 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(20);
  await expect(input).toHaveValue('@');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  const messages = await page.locator('#messages').boundingBox();
  await page.touchscreen.tap(messages.x + 3, messages.y + 8);
  await expect(page.locator('#mentionPicker')).toBeHidden();
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('@');
  await setFakeVisualViewport(page, { height: originalHeight });
  await expect.poll(async () => (await readComposerLayout(page)).snapshot.chatKeyboardLayout).toBe(false);
  await cdp.detach();
});

test('mobile composer stays docked when multiline paste causes visual viewport drift', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');

  await installFakeVisualViewport(page);
  await installMediaMocks(page);

  const { bobUser } = getContext();
  const member = makeUser('pwcmp');

  await registerViaUi(page, member);
  await openPrivateChat(page, bobUser.displayName);

  const input = page.locator('#msgInput');
  await input.focus();
  await setFakeVisualViewport(page, { height: 430, offsetTop: 0 });

  await expect.poll(async () => {
    return page.evaluate(() => window.BananzaAppBridge.__testing.getMobileKeyboardDockSnapshot());
  }).toMatchObject({
    keyboardOpen: true,
    chatKeyboardLayout: true,
  });

  const before = await readComposerLayout(page);
  const keyboardDockBottom = Math.round(before.inputBottom);

  await input.fill([
    'Draw a restaurant logo that is called fishdildos.',
    'That means fish and dildo.',
    'Keep it minimalist and clean.',
    'Use a short visual mark.',
  ].join('\n'));

  const afterPaste = await readComposerLayout(page);
  const pasteBottomDelta = Math.abs(Math.round(afterPaste.inputBottom) - keyboardDockBottom);
  const pasteKeyboardGap = keyboardDockBottom - Math.round(afterPaste.inputBottom);
  expect(pasteBottomDelta).toBeLessThanOrEqual(2);
  expect(Math.max(0, pasteKeyboardGap)).toBeLessThanOrEqual(2);
  expect(Math.round(afterPaste.cssViewportBottom)).toBe(keyboardDockBottom);

  const inputGrowth = Math.max(0, afterPaste.msgHeight - before.msgHeight);
  const viewportDrift = Math.max(48, Math.min(110, Math.round(inputGrowth || 64)));
  await setFakeVisualViewport(page, { height: 430 - viewportDrift, offsetTop: 0 });

  await expect.poll(async () => {
    const layout = await readComposerLayout(page);
    return Math.abs(Math.round(layout.inputBottom) - keyboardDockBottom);
  }).toBeLessThanOrEqual(2);

  const finalLayout = await readComposerLayout(page);
  const finalKeyboardGap = keyboardDockBottom - Math.round(finalLayout.inputBottom);
  expect(Math.round(finalLayout.fakeViewportHeight)).toBe(430 - viewportDrift);
  expect(Math.round(finalLayout.cssViewportBottom)).toBe(keyboardDockBottom);
  expect(Math.max(0, finalKeyboardGap)).toBeLessThanOrEqual(2);
  expect(finalLayout.snapshot.dockActive).toBeTruthy();
});

test('iOS mobile composer stays docked when visual viewport starts below the browser toolbar', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');

  await installFakeVisualViewport(page, { ios: true });
  await installMediaMocks(page);

  const { bobUser } = getContext();
  const member = makeUser('pwios');

  await registerViaUi(page, member);
  await openPrivateChat(page, bobUser.displayName);

  const input = page.locator('#msgInput');
  await input.focus();
  await setFakeVisualViewport(page, { height: 430, offsetTop: 64 });

  await expect.poll(async () => {
    return page.evaluate(() => window.BananzaAppBridge.__testing.getMobileKeyboardDockSnapshot());
  }).toMatchObject({
    keyboardOpen: true,
    chatKeyboardLayout: true,
    iosKeyboardOpen: true,
    iosChatKeyboardLayout: true,
  });

  const initialLayout = await readComposerLayout(page);
  const dockBottom = Math.round(initialLayout.cssIosViewportBottom);
  expect(Math.round(initialLayout.cssIosViewportTop)).toBe(64);
  expect(dockBottom).toBe(494);
  expect(Math.abs(Math.round(initialLayout.inputBottom) - dockBottom)).toBeLessThanOrEqual(2);
  expect(Math.round(initialLayout.headerTop)).toBe(0);
  expect(Math.round(initialLayout.chatViewPaddingTop)).toBe(Math.round(initialLayout.headerHeight));
  expect(Math.round(initialLayout.messagesTop)).toBeGreaterThanOrEqual(Math.round(initialLayout.headerBottom) - 1);

  await setFakeVisualViewport(page, { height: 430, offsetTop: 128 }, 'scroll');

  await expect.poll(async () => {
    const layout = await readComposerLayout(page);
    return Math.abs(Math.round(layout.inputBottom) - dockBottom);
  }).toBeLessThanOrEqual(2);

  const driftLayout = await readComposerLayout(page);
  expect(Math.round(driftLayout.headerTop)).toBe(0);
  expect(Math.round(driftLayout.cssIosViewportBottom)).toBe(494);
  expect(Math.round(driftLayout.messagesTop)).toBeGreaterThanOrEqual(Math.round(driftLayout.headerBottom) - 1);
});

[
  ['text-message', 'text message'],
  ['call-card', 'call card'],
  ['voice-note', 'voice note'],
].forEach(([finalKind, label]) => {
  test(`iOS keyboard keeps message list anchored with ${label} as the last message`, async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');

    await installFakeVisualViewport(page, { ios: true });
    await installMediaMocks(page);

    const { bobUser } = getContext();
    const member = makeUser(`pwios${finalKind.replace(/[^a-z]/g, '')}`);

    await registerViaUi(page, member);
    await openPrivateChat(page, bobUser.displayName);

    const fullViewportHeight = await readFullVisualViewportHeight(page);
    await appendSyntheticKeyboardMessages(page, finalKind);
    await scrollMessagesToBottom(page);
    await expect.poll(async () => {
      const layout = await readComposerLayout(page);
      return Math.round(layout.messagesBottomGap);
    }).toBeLessThanOrEqual(2);

    const input = page.locator('#msgInput');
    await input.focus();
    const beforeFirstGrowth = (await readComposerLayout(page)).lateSpacerHeight;
    await growLastMessageSoon(page, finalKind === 'call-card' ? 72 : 56);
    await setFakeVisualViewport(page, { height: 430, offsetTop: 64 });
    await waitForLateMessageGrowth(page, beforeFirstGrowth);

    const firstOpen = await expectIosKeyboardListAnchored(page);
    expect(Math.round(firstOpen.cssIosViewportTop)).toBe(64);
    expect(Math.round(firstOpen.cssIosViewportBottom)).toBe(494);

    await input.evaluate((el) => el.blur());
    await setFakeVisualViewport(page, { height: fullViewportHeight, offsetTop: 0 });
    await page.waitForTimeout(240);
    await scrollMessagesToBottom(page);

    await input.focus();
    const beforeSecondGrowth = (await readComposerLayout(page)).lateSpacerHeight;
    await growLastMessageSoon(page, finalKind === 'call-card' ? 72 : 56);
    await setFakeVisualViewport(page, { height: 430, offsetTop: 64 });
    await waitForLateMessageGrowth(page, beforeSecondGrowth);

    const secondOpen = await expectIosKeyboardListAnchored(page);
    expect(Math.round(secondOpen.cssIosViewportTop)).toBe(64);
    expect(Math.round(secondOpen.cssIosViewportBottom)).toBe(494);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      await input.evaluate((el) => el.blur());
      await page.waitForTimeout(240);
      await scrollMessagesToBottom(page);

      await input.focus();
      const beforeStickyGrowth = (await readComposerLayout(page)).lateSpacerHeight;
      await growLastMessageSoon(page, finalKind === 'call-card' ? 72 : 56);
      await setFakeVisualViewport(page, { height: 430, offsetTop: 64 }, cycle % 2 ? 'scroll' : 'resize');
      await waitForLateMessageGrowth(page, beforeStickyGrowth);

      const stickyOpen = await expectIosKeyboardListAnchored(page);
      expect(Math.round(stickyOpen.cssIosViewportTop)).toBe(64);
      expect(Math.round(stickyOpen.cssIosViewportBottom)).toBe(494);
    }
  });
});
