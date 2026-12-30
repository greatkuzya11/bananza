const { test, expect, getTestClientHeaders } = require('./fixtures');
const { installMediaMocks, makeUser, createApiSession, loginViaUi } = require('./helpers');

async function player(p, tag) {
  const api = createApiSession(),
    user = makeUser(tag);
  await api.register(user);
  await installMediaMocks(p);
  return { api, user };
}
async function enter(p, user, chat) {
  await loginViaUi(p, user);
  await p
    .locator('#chatList [data-chat-id="' + chat.id + '"]')
    .first()
    .click();
}
async function catalog(p) {
  await p.locator('#chatInfoBtn').click();
  await p.locator('#poolAction').click();
  await expect(p.locator('.bz-tile')).toHaveCount(2);
}
const live = async (p) => {
  await expect(p.locator('.fb-table')).toBeVisible();
  await expect(p.locator('.fb-table')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 });
  await expect(p.locator('.fb-notice')).toBeEmpty({ timeout: 15000 });
};
// Hold outgoing controls until after observation. A round trip cannot affect the result.
async function checkImmediateDrag(page, solo) {
  const result = await page.locator('.fb-table').evaluate(async (field) => {
    const rect = field.getBoundingClientRect(),
      portrait = rect.height > rect.width;
    const ctx = field.querySelectorAll('canvas')[1].getContext('2d');
    const ellipse = ctx.ellipse,
      arc = ctx.arc,
      send = WebSocket.prototype.send;
    const queued = [],
      ball = new Set();
    let moved = false,
      started,
      first;
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && data.includes('"foosball"')) queued.push([this, data]);
      else send.call(this, data);
    };
    ctx.ellipse = function (x, y, ...rest) {
      if (x < -4 && Math.abs(y - 0.105) > 0.1) {
        moved = true;
        first ??= performance.now() - started;
      }
      return ellipse.call(this, x, y, ...rest);
    };
    ctx.arc = function (x, y, r, ...rest) {
      if (r === 0.285) ball.add(x);
      return arc.call(this, x, y, r, ...rest);
    };
    const point = (type, v) =>
      field.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          bubbles: true,
          clientX: rect.left + rect.width * (portrait ? v : 0.15),
          clientY: rect.top + rect.height * (portrait ? 0.85 : v),
        })
      );
    const capture = field.setPointerCapture;
    field.setPointerCapture = () => {};
    try {
      started = performance.now();
      point('pointerdown', 0.5);
      point('pointermove', 0.6);
      for (let n = 0; n < 8; n++) await new Promise(requestAnimationFrame);
      point('pointerup', 0.6);
      return {
        moved,
        first,
        positions: ball.size,
        local: queued.some(([, data]) => JSON.parse(data).op === 'advance'),
      };
    } finally {
      field.setPointerCapture = capture;
      ctx.ellipse = ellipse;
      ctx.arc = arc;
      WebSocket.prototype.send = send;
      for (const [ws, data] of queued) send.call(ws, data);
    }
  });
  console.log('foosball drag with WS held', result);
  expect(result.moved).toBe(true);
  if (solo) {
    expect(result.local).toBe(true);
    expect(result.positions).toBeGreaterThan(1);
  }
}
test('catalog, solo, pause, independent billiards and resume', async ({ page, isMobile }) => {
  const { api, user } = await player(page, 'soccer');
  const notes = (await api.request('/api/chats')).data.find((r) => r.is_notes);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, user, notes);
  await catalog(page);
  await page.locator('.bz-tile img').evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())));
  await page.screenshot({ path: test.info().outputPath('catalog.png'), animations: 'disabled' });
  await page.locator('[data-game=foosball]').click();
  await expect(page.locator('[data-level]')).toHaveCount(4);
  await page.locator('[data-bot=max]').click();
  await page.locator('[data-level=banana]').click();
  await page.locator('[data-arena=galaxy]').click();
  await page.screenshot({ path: test.info().outputPath('setup.png') });
  await page.locator('.bz-form>.bz-gold').click();
  const digit = page.locator('.fb-notice[data-kind=countdown] span');
  await expect(digit).toBeVisible();
  await expect(digit).toHaveCSS('animation-name', 'fb-count');
  await expect(page.locator('.fb-notice')).toHaveCSS('border-top-width', '0px');
  await expect(page.locator('.fb-hud')).toHaveCSS('backdrop-filter', /blur/);
  await expect(page.locator('.fb-control svg')).toHaveCount(4);
  await live(page);
  await expect(page.locator('.fb-tip')).toHaveCount(0);
  await checkImmediateDrag(page, true);
  const g = (await api.request('/api/foosball/state')).data.current;
  expect([g.bot, g.level, g.arena]).toEqual(['max', 'banana', 'galaxy']);
  await page.screenshot({ path: test.info().outputPath('pitch.png') });
  const rect = await page.locator('.fb-table').boundingBox();
  await page.mouse.move(rect.x + rect.width * 0.4, rect.y + rect.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.55, rect.y + rect.height * 0.65, { steps: 5 });
  await page.mouse.up();
  if (isMobile) {
    const cdp = await page.context().newCDPSession(page);
    const points = [0.3, 0.57].map((v, id) => ({ id, x: rect.x + rect.width * 0.5, y: rect.y + rect.height * v }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: points.map((p) => ({ ...p, x: p.x + 40, y: p.y + 15 })),
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  }
  await page.locator('.fb-hud button').last().click();
  await expect(page.locator('.fb-dialog')).toBeVisible();
  await page.locator('.fb-dialog .bz-gold').click();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.locator('.fb-table')).toHaveAttribute('aria-busy', 'false', { timeout: 1500 });
  await expect(page.locator('.fb-notice')).toBeEmpty({ timeout: 1500 });
  await checkImmediateDrag(page, true);
  await page.locator('.fb-hud button').last().click();
  await page.locator('.fb-hud button').first().click();
  await expect(page.locator('#footballBar')).toBeVisible();
  await catalog(page);
  await page.locator('[data-game=billiards]').click();
  const club = page.frameLocator('.pool-frame');
  await club.locator('.lobby-main').click();
  await club.locator('.dialog-body>.gold-button').click();
  await club.locator('.return-chat').click();
  await expect(page.locator('#poolBar')).toBeVisible();
  await page.locator('#footballBar button').click();
  await live(page);
  await page.goBack();
  await expect(page.locator('#footballBar')).toBeVisible();
  expect(errors).toEqual([]);
});
test('foosball invite, both players ready, pause, resume, forfeit and rematch', async ({
  page,
  browser,
}, info) => {
  const peer = await browser.newPage({
    viewport: page.viewportSize(),
    extraHTTPHeaders: getTestClientHeaders(info),
  });
  const a = await player(page, 'kicker'),
    b = await player(peer, 'goalie');
  const chat = (
    await a.api.request('/api/chats/private', { method: 'POST', json: { targetUserId: b.api.user.id } })
  ).data;
  await enter(page, a.user, chat);
  await enter(peer, b.user, chat);
  await peer.evaluate(() => window.BananzaI18n.setLanguage('en'));
  await catalog(page);
  await page.locator('[data-game=foosball]').click();
  await expect(page.locator('.bz-form [data-bot]')).toHaveCount(0);
  await page.locator('[data-arena=beach]').click();
  await page.locator('.bz-form>.bz-gold').click();
  await expect(peer.locator('.football-card')).toContainText('invites you to play foosball');
  await peer.locator('.football-card .btn-primary').click();
  await Promise.all([live(page), live(peer)]);
  await checkImmediateDrag(page, false);
  await page.screenshot({ path: test.info().outputPath('beach.png') });
  await page.locator('.fb-hud button').first().click();
  await expect(peer.locator('.fb-notice')).toHaveText(/2:5\d|3:00/);
  const pool = (
    await a.api.request('/api/billiards/invites', {
      method: 'POST',
      json: {
        chatId: chat.id,
        rules: 'classic',
        theme: 'emerald',
      },
    })
  ).data;
  await expect(page.locator('#poolBar')).toBeVisible();
  await b.api.request('/api/billiards/invites/' + pool.code + '/accept', { method: 'POST', json: {} });
  const club = page.frameLocator('.pool-frame');
  await expect(club.locator('#football-return')).toBeVisible();
  await expect(peer.locator('.fb-table')).toBeVisible();
  await club.locator('#football-return').click();
  await Promise.all([live(page), live(peer)]);
  await peer.locator('.fb-hud button').last().click();
  await peer.locator('.fb-dialog .fb-link').first().click();
  await peer.locator('.fb-dialog .bz-gold').click();
  await expect(page.locator('.fb-dialog h2')).toHaveText(/Победа|You win/);
  await page.locator('.fb-dialog .bz-gold').click();
  await expect(peer.locator('.football-card')).toBeVisible();
  await expect(page.locator('[data-system-event-type=foosball_result]')).toHaveCount(1);
  await expect(page.locator('[data-system-event-type=foosball_result]')).toContainText(/\d\s*:\s*\d/);
  await peer.close();
});
test('jungle arena works without WebGL and reconnects after a network interruption', async ({ page }) => {
  const { api, user } = await player(page, 'jungle');
  const notes = (await api.request('/api/chats')).data.find((r) => r.is_notes);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl' ? null : original.call(this, type, ...args);
    };
  });
  await enter(page, user, notes);
  await catalog(page);
  await page.locator('[data-game=foosball]').click();
  await page.locator('.bz-form>.bz-gold').click();
  await live(page);
  await page.screenshot({ path: test.info().outputPath('fallback.png') });
  const get = async () => (await api.request('/api/foosball/state')).data.current;
  const before = await get();
  await page.context().setOffline(true);
  try {
    await expect.poll(async () => (await get()).online[0], { timeout: 14000 }).toBe(false);
  } finally {
    await page.context().setOffline(false);
  }
  await expect.poll(async () => (await get()).online[0], { timeout: 15000 }).toBe(true);
  await live(page);
  expect((await get()).code).toBe(before.code);
});

test('goal keeps ball, rods and net moving through score sync and match point', async ({ page }) => {
  const { baseUrl } = require('./helpers').getContext();
  // Capture the short-lived peak of the impact even on a busy test runner.
  await page.clock.install({ time: new Date('2026-01-01T10:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T10:01:00Z'));
  await page.goto(baseUrl + '/foosball/engine/table.json');
  await page.addStyleTag({ url: '/css/games.css' });
  await page.evaluate(async () => {
    const { mount } = await import('/foosball/game.js');
    const node = (tag, cls, label = '') =>
      Object.assign(document.createElement(tag), { className: cls, textContent: label });
    const screen = node('div', 'bz-games bz-pitch');
    document.body.replaceChildren(screen);
    const state = {
      arena: 'beach',
      seat: 0,
      players: [{}, { display_name: 'B' }],
      score: [3, 0],
      ready: 1,
      now: 1,
      status: 'active',
    };
    const game = mount(
      {
        screen,
        node,
        button: (cls, label) => node('button', cls, label),
        t: (s) => s,
        arena: (s) => s,
        send: () => {},
      },
      state
    );
    const [, overlay, , fx] = screen.querySelectorAll('canvas');
    const base = overlay.getContext('2d'),
      net = fx.getContext('2d');
    const arc = base.arc,
      ellipse = base.ellipse,
      line = net.lineTo;
    const ball = new Set(),
      rod = new Set();
    let stretch = 0;
    base.arc = function (x, y, r, ...args) {
      if (r === 0.285) ball.add(x);
      return arc.call(this, x, y, r, ...args);
    };
    base.ellipse = function (x, y, ...args) {
      if (x < -4) rod.add(y);
      return ellipse.call(this, x, y, ...args);
    };
    net.lineTo = function (x, y) {
      stretch = Math.max(stretch, x);
      return line.call(this, x, y);
    };
    const shot = {
      goal: 0,
      ball: [6.05, 0.2, 0.26, 0, 0, 0, 1],
      rods: Array(12).fill(0),
      impact: { velocity: [6, 0, 0], rods: [2, 4, ...Array(10).fill(0)] },
    };
    game.packet(shot);
    game.apply({ ...state, score: [4, 0], ready: 3001 });
    window.goalTest = { game, state, shot, read: () => ({ ball: ball.size, rod: rod.size, stretch }) };
  });
  await page.clock.runFor(250);
  const metrics = await page.evaluate(() => window.goalTest.read());
  await page.clock.fastForward(1100);
  await expect(page.locator('.fb-team-0 .filled')).toHaveCount(4);
  await expect(page.locator('.fb-notice')).toHaveText('2');
  await page.clock.fastForward(1700);
  await expect(page.locator('.fb-notice')).toBeEmpty();
  await page.evaluate(() => {
    const { game } = window.goalTest;
    game.packet({ tick: 2, ball: [0, 0, 0.26, 0, 0, 0, 1], rods: Array(12).fill(0) });
  });
  await page.clock.runFor(32);
  await page.evaluate(() => {
    const { game, shot, state } = window.goalTest;
    game.packet(shot);
    game.apply({ ...state, score: [5, 0], status: 'finished', winner: 0, reason: 'goals' });
  });
  await expect(page.locator('.fb-dialog')).toHaveCount(0);
  await page.clock.fastForward(1350);
  await expect(page.locator('.fb-dialog')).toBeVisible();
  await page.evaluate(() => window.goalTest.game.destroy());
  expect(metrics.ball).toBeGreaterThan(3);
  expect(metrics.rod).toBeGreaterThan(3);
  expect(metrics.stretch).toBeGreaterThan(6.94);
});
