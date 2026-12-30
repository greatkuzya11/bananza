(() => {
  'use strict';
  const bridge = () => window.BananzaAppBridge;
  const chat = () => bridge()?.getCurrentChat();
  const t = (key, params) => bridge().t(key, params);
  const api = (path, body) => bridge().api('/api/foosball/' + path, body ? { method: 'POST', body } : {});
  const pool = () => window.BananzaBilliards;
  const launch = document.getElementById('poolAction');
  const app = document.getElementById('app');
  const bar = document.getElementById('footballBar');
  if (!launch || !bar) return;
  function node(tag, cls, text) {
    const e = document.createElement(tag);
    e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const report = (e) => bridge().showToast(t(e.serverError || 'Game unavailable'));
  function button(cls, text, run) {
    const e = node('button', cls, text);
    e.type = 'button';
    e.onclick = async () => {
      if (e.disabled) return;
      e.disabled = true;
      try {
        await run();
      } catch (err) {
        report(err);
        void sync();
      } finally {
        e.disabled = false;
      }
    };
    return e;
  }
  const image = (src) => {
    const img = node('img', '');
    img.alt = '';
    img.src = src;
    return img;
  };
  const screen = node('section', 'bz-games');
  screen.hidden = true;
  const invites = node('div', 'football-invites');
  const alerts = node('div', 'pool-invites');
  alerts.append(invites);
  document.body.append(screen, alerts);
  const arena = (id) => t({ jungle: 'Banana Jungle', beach: 'Banana Beach', galaxy: 'Banana Galaxy' }[id]);
  const hero = (id) => t({ kuzy: 'Kuzya', dron: 'Dron', max: 'Max' }[id]);
  const rival = (g) => (g.bot ? hero(g.bot) : g.players[1 - g.seat].display_name);
  const score = (g) => g.score.join(' : ');
  const send = (id, op, data) => bridge().sendFoosball({ id, op, ...data });
  const action = (g, op) => api('games/' + g.code + '/' + op, {});
  let current = null,
    incoming = [],
    session = null,
    generation = 0,
    retry,
    frame,
    indicator = '',
    ticker;
  const dismissed = new Set();
  const remaining = (deadline) => {
    const secs = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  };
  function timer(g) {
    const e = node('time', 'pool-timer', remaining(g.deadline));
    e.dataset.footballUntil = g.deadline;
    return e;
  }
  function tick() {
    for (const e of document.querySelectorAll('[data-football-until]')) {
      const text = remaining(+e.dataset.footballUntil);
      if (e.textContent !== text) e.textContent = text;
    }
    const doc = frame?.contentDocument;
    if (!doc?.body) return;
    let badge = doc.getElementById('football-return');
    if (!current?.expires || current.status !== 'active') {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = button('', '', () => resume(current));
      badge.id = 'football-return';
      badge.style.cssText =
        'position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:2147483647;border:1px solid #ffde77;background:#102e27;color:white;font:bold 14px system-ui;padding:9px 16px;border-radius:20px;white-space:nowrap;cursor:pointer';
    }
    const owner = doc.fullscreenElement || doc.body;
    if (badge.parentNode !== owner) owner.append(badge);
    badge.textContent = '⚽ ' + t('Resume') + ' · ' + remaining(current.deadline);
  }
  function render(c = chat(), eligible = !launch.classList.contains('hidden')) {
    const g = current?.chatId === c?.id ? current : incoming.find((i) => i.chatId === c?.id);
    bar.classList.toggle('hidden', !eligible || !g);
    bar.replaceChildren();
    if (!g || !eligible) return;
    const copy = node('div', 'pool-copy'),
      detail = node('span', '');
    const pending = g.status === 'pending';
    copy.append(node('strong', '', t('Foosball with {name}', { name: rival(g) })), detail);
    detail.textContent = pending
      ? t(g.seat ? 'Foosball invitation' : 'Waiting for reply')
      : arena(g.arena) + ' · ' + score(g);
    if (g.expires) detail.append(' · ', pending ? '' : t('Paused') + ' ', timer(g));
    const control = pending
      ? button('btn btn-secondary', t(g.seat ? 'View' : 'Cancel'), async () => {
          if (g.seat) {
            dismissed.delete(g.code);
            showInvites();
          } else {
            await action(g, 'cancel');
            await sync();
          }
        })
      : button('btn btn-secondary football-resume', t('Resume'), () => resume(g));
    bar.append(node('span', 'football-icon', '⚽'), copy, control);
  }
  function showInvites() {
    invites.replaceChildren();
    for (const id of dismissed) if (!incoming.some((g) => g.code === id)) dismissed.delete(id);
    for (const g of incoming) {
      if (dismissed.has(g.code)) continue;
      const card = node('section', 'pool-card football-card');
      const header = node('div', 'pool-caption');
      const title = t(g.rematch ? '{name} offers a foosball rematch' : '{name} invites you to play foosball', {
        name: rival(g),
      });
      const hide = button('pool-dismiss', '×', () => {
        dismissed.add(g.code);
        showInvites();
      });
      hide.setAttribute('aria-label', t('Minimize invitation'));
      header.append('⚽', node('strong', '', title), hide);
      const detail = node('span', '', arena(g.arena) + ' · ');
      detail.append(timer(g));
      const choices = node('div', 'pool-choices');
      choices.append(
        button('btn btn-primary', t('Accept'), async () => {
          const accepted = await action(g, 'accept');
          await resume(accepted);
          await sync();
        }),
        button('btn btn-secondary', t('Decline'), async () => {
          await action(g, 'decline');
          await sync();
        })
      );
      card.append(header, detail, choices);
      invites.append(card);
    }
  }
  let skipBack = false;
  function returnToChat() {
    if (history.state?.games) {
      skipBack = true;
      history.back();
    }
  }
  function close(transfer = false) {
    if (!session) return;
    session.game?.destroy();
    const restoreInert = session.restoreInert;
    session = null;
    if (document.fullscreenElement === screen) document.exitFullscreen().catch(() => {});
    app.inert = restoreInert;
    screen.hidden = true;
    screen.replaceChildren();
    if (!transfer) returnToChat();
    bridge().recoverChatViewportLayout({ reason: 'games' });
    bridge().refreshPoolChat(!transfer);
    if (!transfer) document.getElementById('chatInfoBtn')?.focus({ preventScroll: true });
  }
  function open(c, kind) {
    if (session) close(true);
    pool().close(true);
    const s = (session = { chat: c, kind, restoreInert: app.inert });
    if (history.state?.pool || history.state?.games) history.replaceState({ games: true }, '', location.href);
    else history.pushState({ games: true }, '', location.href);
    bridge().closeChatHeaderActions();
    bridge().dismissMobileComposer?.({ reason: 'games' });
    app.inert = true;
    screen.hidden = false;
    screen.className = 'bz-games bz-' + kind;
    screen.replaceChildren();
    screen.setAttribute('aria-label', t('Games'));
    screen.tabIndex = -1;
    screen.focus();
    return s;
  }
  function heading(back, label) {
    const nav = node('div', 'bz-nav'),
      leave = button('bz-back', '‹', back);
    leave.setAttribute('aria-label', t(label));
    leave.title = t(label);
    nav.append(leave, node('div', 'bz-brand', t('Bananas Heroes')));
    return nav;
  }
  function catalog(c) {
    open(c, 'catalog');
    const content = node('div', 'bz-content');
    content.append(
      heading(() => close(), 'Return to chat'),
      node('h1', '', t('Choose a game'))
    );
    const list = node('div', 'bz-tiles');
    for (const isPool of [true, false]) {
      const g = isPool ? pool().current() : current;
      const tile = button('bz-tile', '', () => {
        if (isPool) {
          close(true);
          pool().launch();
          if (!pool().playing()) returnToChat();
        } else if (current?.status === 'active') return resume(current);
        else if (current) {
          close();
          if (current.chatId !== c.id) return bridge().openChatFromPush(current.chatId);
        } else return setup(c);
      });
      tile.dataset.game = isPool ? 'billiards' : 'foosball';
      const inner = node('div', 'bz-info');
      const name = g
        ? isPool
          ? g.bot
            ? hero(g.bot)
            : g.names[1 - g.seat]
          : rival(g)
        : c.is_notes
          ? null
          : c.private_user?.display_name;
      const details = g
        ? g.status === 'pending'
          ? t('Waiting for reply')
          : isPool
            ? t(g.board.turn === g.seat ? 'Your turn' : 'Opponent’s turn')
            : score(g)
        : t(c.is_notes || c.type === 'notes' ? 'Play against AI' : 'Head to head');
      inner.append(
        node('strong', '', t(isPool ? 'Banana Pool' : 'Banana Foosball')),
        node('small', '', details + (name ? ' · ' + name : '')),
        node('span', 'bz-gold', t(g ? (g.status === 'pending' ? 'View' : 'Resume') : 'Play') + '  ›')
      );
      tile.append(image(isPool ? '/billiards/art/clubhouse.webp' : '/foosball/cover.webp'), inner);
      list.append(tile);
    }
    content.append(list);
    screen.append(content);
  }
  async function setup(c) {
    const s = open(c, 'setup'),
      solo = !!Number(c.is_notes) || c.type === 'notes';
    const options = { chatId: c.id, arena: 'jungle', bot: 'kuzy', level: 'club' };
    const main = node('div', 'bz-content');
    main.append(
      heading(() => catalog(c), 'Games'),
      node('h1', '', t('Banana Foosball'))
    );
    const form = node('div', 'bz-form');
    function picker(key, title, choices, label, src) {
      const row = node('div', 'bz-picker ' + key);
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', t(title));
      for (const id of choices) {
        const b = button('bz-choice', '', () => {
          options[key] = id;
          for (const item of row.children) item.setAttribute('aria-pressed', String(item === b));
        });
        b.dataset[key] = id;
        if (src) b.append(image(src(id)));
        b.append(node('span', '', label(id)));
        b.setAttribute('aria-pressed', String(options[key] === id));
        row.append(b);
      }
      form.append(node('h3', '', t(title)), row);
    }
    if (solo) {
      picker('bot', 'Opponent', ['kuzy', 'dron', 'max'], hero, (id) => '/billiards/heroes/' + id + '.webp');
      picker('level', 'Difficulty', ['easy', 'club', 'pro', 'banana'], (id) =>
        t({ easy: 'Beginner', club: 'Experienced', pro: 'Master', banana: 'Banana' }[id])
      );
    } else form.append(node('h3', '', t('Foosball with {name}', { name: c.private_user.display_name })));
    picker('arena', 'Arena', ['jungle', 'beach', 'galaxy'], arena, (id) => '/foosball/arenas/' + id + '.webp');
    form.append(
      node('p', 'bz-help', t('First to five goals. Slide along a rod to move and swipe across it to kick.'))
    );
    const play = button('bz-gold', t(solo ? 'Start match' : 'Invite'), async () => {
      const g = await api(solo ? 'solo' : 'invites', options);
      if (session === s) {
        if (solo) await resume(g);
        else close();
      }
      await sync();
    });
    form.append(play);
    main.append(form);
    screen.append(main);
    const rows = await api('stats');
    const stats = rows.find((r) => !!r.solo === solo);
    if (stats)
      form.append(
        node(
          'p',
          'bz-stats',
          t('Matches {games} · Wins {wins} · Losses {losses}', { ...stats, losses: stats.games - stats.wins })
        )
      );
  }
  async function resume(g) {
    if (!g) return;
    if (chat()?.id !== g.chatId) {
      pool().close(true);
      close(true);
      await bridge().openChatFromPush(g.chatId);
    }
    if (chat()?.id !== g.chatId) return;
    const s = open(chat(), 'pitch');
    s.id = g.code;
    screen.append(button('bz-back', '‹ ' + t('Return to chat'), () => close()));
    try {
      const { mount } = await import('/foosball/game.js?v=5');
      if (session !== s) return;
      s.game = mount(
        {
          screen,
          t,
          button,
          node,
          arena,
          hero,
          remaining,
          close: () => close(),
          send: (op, data) => send(g.code, op, data),
          async resign() {
            await action(g, 'resign');
            await sync();
          },
          async rematch() {
            const next = await action(g, 'rematch');
            if (session === s) {
              if (next.bot) await resume(next);
              else close();
            }
            await sync();
          },
        },
        g
      );
      unread();
      await sync();
    } catch (e) {
      if (session === s) close();
      report(e);
    }
  }
  function unread() {
    session?.game?.unread(chat()?.unread_count || 0);
  }
  let requestedMatch = null;
  async function sync(auto) {
    if (auto) requestedMatch = auto;
    if (!bridge()?.getCurrentUser?.()) return;
    const seq = ++generation;
    clearTimeout(retry);
    try {
      const data = await api('state');
      if (seq !== generation) return;
      current = data.current;
      incoming = data.incoming;
      for (const g of [current, ...incoming]) if (g?.expires) g.deadline = Date.now() + g.expires - g.now;
      clearInterval(ticker);
      tick();
      if (incoming.length || current?.expires) ticker = setInterval(tick, 500);
      render();
      showInvites();
      const state = [current?.chatId, current?.status, ...incoming.map((g) => g.code)].join();
      if (indicator !== state) {
        indicator = state;
        bridge().refreshPoolChat(false);
      }
      const s = session;
      const requested = requestedMatch;
      requestedMatch = null;
      if (s?.game) {
        const g = current?.code === s.id ? current : await api('games/' + s.id).catch(() => null);
        if (session !== s || seq !== generation) return;
        if (!g || g.status === 'closed') close();
        else s.game.apply(g);
      } else if (
        requested &&
        current?.code === requested &&
        current.status === 'active' &&
        !s &&
        !pool().playing() &&
        chat()?.id === current.chatId &&
        !document.hidden
      )
        await resume(current);
    } catch {
      if (seq === generation) retry = setTimeout(() => sync(), 3000);
    }
  }
  function update(m) {
    if (m.type === 'foosball_frame') {
      if (session?.id === m.id) session.game?.packet(m);
      return;
    }
    if (m.event === 'replaced') {
      if (session?.id === m.gameId) {
        close();
        bridge().showToast(t('Match opened on another device'));
      }
      return;
    }
    if (
      ['declined', 'cancelled', 'expired', 'busy', 'abandoned'].includes(m.event) &&
      m.actor !== bridge().getCurrentUser()?.id
    ) {
      const g = [current, ...incoming].find((g) => g?.code === m.gameId);
      bridge().showToast(
        t(
          m.event === 'abandoned'
            ? 'Foosball ended without a result'
            : m.event === 'busy'
              ? 'Opponent is playing foosball'
              : 'pool_' + m.event,
          { name: g ? rival(g) : t('Opponent') }
        )
      );
    }
    void sync(m.event === 'accepted' && m.actor !== bridge().getCurrentUser()?.id ? m.gameId : null);
  }
  window.addEventListener(
    'popstate',
    (e) => {
      if (!session && !skipBack) return;
      e.stopImmediatePropagation();
      skipBack = false;
      if (session) close(true);
    },
    true
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (session && e.key === 'Escape') {
        e.stopImmediatePropagation();
        close();
      }
    },
    true
  );
  if (bridge()?.getCurrentUser?.()) void sync();
  window.addEventListener('bananza:ready', () => {
    void sync();
    bridge().onLanguageChange(() => {
      if (session?.kind === 'catalog') catalog(session.chat);
      void sync();
    });
  });
  window.BananzaGames = {
    catalog,
    render,
    close,
    update,
    unread,
    alerts,
    visible: () => !!session,
    covers: (id) => session?.chat.id === Number(id),
    connected: () => {
      session?.game?.connect();
      void sync();
    },
    removed: (id) => {
      if (session?.chat.id === id) close();
      void sync();
    },
    status: (id) =>
      current?.chatId === id ? current.status : incoming.some((g) => g.chatId === id) ? 'incoming' : null,
    poolOpened: (f) => {
      frame = f;
      f.addEventListener('load', tick);
    },
    poolClosed: () => {
      frame = null;
    },
  };
})();
