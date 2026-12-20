(function () {
  'use strict';
  const live = window.BananzaLiveVoice;
  const bridge = () => window.BananzaAppBridge;
  const t = (key, p) => window.BananzaI18n.t('lv_' + key, p);
  const api = (url, body, method = body ? 'POST' : 'GET', opts = {}) =>
    bridge().api(url, { method, body, ...opts });
  const err = (e) => {
    const code =
      e?.code && typeof e.code === 'string' ? e.code : e?.name === 'NotAllowedError' ? 'micDenied' : 'error';
    const msg = t(code);
    return msg.startsWith('lv_') ? t('error') : msg;
  };
  function node(tag, cls = '', text = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function button(key, handler, cls = '') {
    const b = node('button', 'lv-btn ' + cls, t(key));
    b.type = 'button';
    b.onclick = handler;
    return b;
  }
  const clock = (seconds) =>
    String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  Object.assign(live, { node, button, t, api, err });
  function sourceLink(url) {
    const a = node('a', '', url);
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function addTurn(parent, who, bot, text) {
    const p = node('div', 'lv-turn ' + (bot ? '' : 'lv-own'));
    const content = node('div', '', text);
    content.setAttribute('data-i18n-skip', '');
    p.append(node('b', '', who), content);
    parent.append(p);
    return content;
  }
  const transcripts = new WeakMap();
  function loadTranscript(card) {
    if (!transcripts.has(card)) {
      const request = api('/api/messages/' + Number(card.dataset.liveMid) + '/voice-transcript')
        .then((data) => ({
          state: data.state,
          turns: data.turns.map((row) => {
            const bot = row.speaker === 'bot';
            const label = (bot ? data.bot : data.caller) + '  ·  ' + clock(Math.floor(row.start / 1000));
            return { label, bot, text: row.text };
          }),
          sources: data.sources.filter((url) => /^https?:\/\//i.test(url)),
        }))
        .catch((error) => {
          transcripts.delete(card);
          throw error;
        });
      transcripts.set(card, request);
    }
    return transcripts.get(card);
  }
  live.getTranscriptText = async (card) => {
    const { turns, sources } = await loadTranscript(card);
    return [...turns.map(({ label, text }) => label + '\n' + text), ...sources].join('\n\n');
  };
  function revealTranscriptEnd(card) {
    requestAnimationFrame(() => {
      if (!card.open || !card.isConnected) return;
      const messages = card.closest('#messages');
      const list = card.querySelector('.lv-turns');
      if (!messages || !list) return;
      list.scrollTop = list.scrollHeight;

      // Only move the timeline far enough to reveal this bubble, even in older history.
      const viewport = messages.getBoundingClientRect();
      const summary = card.querySelector('summary').getBoundingClientRect();
      if (summary.bottom <= viewport.top || summary.top >= viewport.bottom) return;
      const bubble = card.closest('.msg-bubble') || card;
      const overflow = bubble.getBoundingClientRect().bottom + 8 - viewport.bottom;
      if (overflow > 0) messages.scrollTop += Math.ceil(overflow);
    });
  }
  document.addEventListener(
    'toggle',
    async (e) => {
      const card = e.target;
      if (!card.matches?.('details.lv-card') || !card.open) return;
      if (card.dataset.loaded) return revealTranscriptEnd(card);
      const body = card.querySelector('.lv-body');
      body.textContent = t('loading');
      try {
        const data = await loadTranscript(card);
        card.dataset.loaded = 1;
        body.replaceChildren();
        const list = node('div', 'lv-turns');
        if (data.state !== 'complete') body.append(node('small', '', t('interrupted')));
        for (const row of data.turns) addTurn(list, row.label, row.bot, row.text);
        for (const url of data.sources) list.append(sourceLink(url));
        body.append(list);
        revealTranscriptEnd(card);
      } catch (e) {
        body.textContent = err(e);
      }
    },
    true
  );

  const view = document.getElementById('chatView');
  const header = view.querySelector('.chat-header');
  const trigger = document.getElementById('liveVoiceBtn');
  let active, lastChat, workspace;
  // Keep the timeline mounted and measured so drafts and scroll anchors survive the switch.
  function sizeWorkspace() {
    if (workspace) workspace.el.style.top = header.offsetHeight + 'px';
  }
  const headerSize = new ResizeObserver(sizeWorkspace);
  live.covers = (id) => !!workspace && Number(workspace.chat) === Number(id);
  // Use modal transitions without putting the chat or mini button in the modal stack.
  function reveal(el) {
    el.hidden = false;
    el.inert = false;
    el.classList.remove('is-closing');
    void el.offsetWidth;
    el.classList.add('is-open');
  }
  function conceal(el, remove = false, immediate = false) {
    const finish = () => {
      if (el.classList.contains('is-open')) return;
      el.hidden = true;
      el.classList.remove('is-closing');
      if (remove) el.remove();
    };
    el.inert = true;
    el.classList.remove('is-open');
    el.classList.add('is-closing');
    const fade = !immediate && el.getAnimations?.().find((a) => a.transitionProperty === 'opacity');
    if (fade) fade.finished.then(finish, finish);
    else finish();
  }
  function hideWorkspace(el, restore = true, remove = false) {
    if (workspace?.el !== el) {
      if (remove) el.remove();
      return;
    }
    const chat = workspace.chat;
    workspace = null;
    headerSize.disconnect();
    conceal(el, remove, !restore);
    view.classList.remove('lv-open');
    trigger.classList.remove('is-active');
    if (restore && chat === bridge().getCurrentChatId()) {
      bridge().refreshChatTimeline();
      document.getElementById('chatInfoBtn').focus({ preventScroll: true });
    }
  }
  function showWorkspace(el, chat, dismiss) {
    if (workspace?.el === el) return;
    workspace?.dismiss(false);
    bridge().dismissMobileComposer?.({ reason: 'voice' });
    workspace = { el, chat, dismiss };
    if (!el.isConnected) view.append(el);
    sizeWorkspace();
    headerSize.observe(header);
    view.classList.add('lv-open');
    trigger.classList.add('is-active');
    el.classList.add('modal-motion');
    reveal(el);
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }
  new MutationObserver(() => {
    if (document.documentElement.dataset.mobileScene === 'sidebar') workspace?.dismiss(false);
    active?.placeMini();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mobile-scene'] });
  view.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !workspace || event.target.matches('select,textarea,input')) return;
    event.preventDefault();
    event.stopPropagation();
    workspace.dismiss(true);
  });
  function icon(name) {
    if (name === 'wave') return trigger.querySelector('svg').cloneNode(true);
    const glyph = node('span', 'lv-icon');
    glyph.setAttribute('aria-hidden', 'true');
    if (name === 'square') return glyph;
    glyph.style.setProperty('--lv-icon', 'url("/vendor/lucide/' + name + '.svg")');
    return glyph;
  }
  function action(key, glyph, click, cls = 'weather-action-btn', compact = false) {
    const b = node('button', 'lv-action ' + cls);
    b.type = 'button';
    b.onclick = click;
    b.title = t(key);
    b.setAttribute('aria-label', t(key));
    b.append(icon(glyph));
    if (!compact) b.append(node('span', 'lv-label', t(key)));
    return b;
  }
  function avatar(bot) {
    const badge = node('span', 'lv-avatar', bot.name.slice(0, 1));
    badge.style.backgroundColor = bot.color;
    if (bot.avatar) {
      const img = node('img');
      img.src = bot.avatar;
      img.alt = '';
      badge.replaceChildren(img);
    }
    return badge;
  }
  const available = (chat) => api('/api/chats/' + chat + '/voice-bots');
  function openConversation(bot, chat) {
    if (bridge().getCurrentChatId() !== chat) return;
    if (active && (active.chat !== chat || active.bot.id !== bot.id)) return bridge().showToast(t('busy'));
    live.show(bot, { chat });
  }
  function conversationButton(bot, compact) {
    const b = node('button', compact ? 'icon-btn lv-member' : 'lv-conversation');
    b.type = 'button';
    b.title = t('bots');
    b.setAttribute('aria-label', t('bots') + ' · ' + bot.name);
    b.append(trigger.querySelector('svg').cloneNode(true));
    if (!compact) b.append(node('span', '', t('bots')));
    return b;
  }
  live.addMemberActions = async (list, chat) => {
    const items = [...list.querySelectorAll('[data-bot="1"]')];
    if (!items.length) return;
    const bots = await available(chat).catch(() => []);
    if (bridge().getCurrentChatId() !== chat) return;
    for (const item of items) {
      const bot = bots.find((b) => b.user_id === Number(item.dataset.uid));
      if (!bot || !item.isConnected) continue;
      const btn = conversationButton(bot, true);
      btn.onclick = (event) => {
        event.stopPropagation();
        bridge().closeManagedModal('chatInfoModal');
        openConversation(bot, chat);
      };
      item.querySelector('.user-list-copy').after(btn);
    }
  };
  live.addProfileAction = async (menu, chat, userId, hide, reposition) => {
    const card = menu.firstElementChild;
    const bots = await available(chat).catch(() => []);
    const bot = bots.find((b) => b.user_id === userId);
    if (!bot || card !== menu.firstElementChild || bridge().getCurrentChatId() !== chat) return;
    const btn = conversationButton(bot, false);
    btn.onclick = () => {
      hide();
      openConversation(bot, chat);
    };
    menu.append(btn);
    reposition();
  };
  live.onChatChanged = (chat) => {
    const id = chat && !chat.is_document ? chat.id : 0;
    if (workspace && workspace.chat !== id) workspace.dismiss(false);
    active?.placeMini(chat);
    if (id === lastChat) return;
    lastChat = id;
    trigger.classList.add('hidden');
    if (id && chat.type === 'private')
      available(id)
        .then((bots) => {
          if (id === lastChat) {
            trigger.classList.toggle('hidden', !bots?.length);
            bridge().syncChatHeaderActions();
          }
        })
        .catch(() => {});
  };
  function refresh() {
    lastChat = null;
    live.onChatChanged(bridge()?.getCurrentChat?.());
  }
  live.refresh = refresh;
  window.addEventListener('bananza:ready', refresh);
  document.getElementById('chatInfoBtn').addEventListener('click', () => {
    if (trigger.parentElement.getAttribute('aria-hidden') === 'false') refresh();
  });
  trigger.onclick = async () => {
    bridge().closeChatHeaderActions();
    if (workspace) return workspace.dismiss(true);
    const chat = bridge().getCurrentChatId();
    try {
      const bots = await available(chat);
      if (bridge().getCurrentChatId() !== chat) return;
      if (bots.length !== 1) return refresh();
      openConversation(bots[0], chat);
    } catch (e) {
      bridge().showToast(err(e));
    }
  };

  live.show = function (bot, { chat = null, test = false, preview = false } = {}) {
    if (active) return test && !active.test ? bridge().showToast(t('busy')) : active.expand();
    const s = { bot, test, chat, preview, muted: false };
    const testModal = test && document.getElementById('openAiVoiceTestModal');
    const dlg = node('section', 'lv lv-call ' + (test ? 'lv-dialog' : 'lv-workspace'));
    dlg.setAttribute('aria-label', bot.name);
    const head = node('header'),
      info = node('div', 'lv-title');
    info.append(node('small', '', test ? t('test') : t('ai')), node('h2', '', bot.name));
    let drag, position, dragged = false;
    const mini = action('return', 'mic', (event) => {
      // A pointer release after dragging can also generate a click.
      if (!dragged || event.detail === 0) expand();
    }, 'btn-primary lv-mini modal-motion');
    mini.hidden = true;
    function fitMini() {
      if (!position || mini.hidden) return;
      const viewport = window.visualViewport;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const x = Math.max(8, Math.min(position.x, width - mini.offsetWidth - 8));
      const y = Math.max(8, Math.min(position.y, height - mini.offsetHeight - 8));
      mini.style.left = `${x + (viewport?.offsetLeft ?? 0)}px`;
      mini.style.top = `${y + (viewport?.offsetTop ?? 0)}px`;
    }
    mini.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      dragged = false;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, rect: mini.getBoundingClientRect() };
      mini.setPointerCapture(event.pointerId);
    };
    mini.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!dragged && Math.hypot(dx, dy) < 6) return;
      dragged = true;
      if (!position) {
        // Leave the composer's positioning context only on the first real drag.
        mini.classList.add('lv-moved');
        if (mini.parentElement !== document.body) document.body.append(mini);
        mini.setPointerCapture(event.pointerId);
      }
      position = {
        x: drag.rect.left + dx - (window.visualViewport?.offsetLeft ?? 0),
        y: drag.rect.top + dy - (window.visualViewport?.offsetTop ?? 0),
      };
      fitMini();
    };
    mini.onpointerup = mini.onpointercancel = mini.onlostpointercapture = (event) => {
      if (drag?.id === event.pointerId) drag = null;
    };
    const miniSize = new ResizeObserver(fitMini);
    miniSize.observe(mini);
    window.addEventListener('resize', fitMini);
    window.visualViewport?.addEventListener('resize', fitMini);
    window.visualViewport?.addEventListener('scroll', fitMini);
    function placeMini(current = bridge().getCurrentChat()) {
      if (test || mini.hidden || mini.inert) return;
      if (position) return fitMini();
      const inChat =
        current && !current.is_document && document.documentElement.dataset.mobileScene !== 'sidebar';
      const parent = inChat ? view.querySelector('.input-area') : document.body;
      if (mini.parentElement !== parent) parent.append(mini);
    }
    function minimize(restore = true) {
      if (!s.id) return exit(null, restore);
      hideWorkspace(dlg, restore);
      mini.hidden = mini.inert = false;
      placeMini();
      reveal(mini);
    }
    const collapse = action('minimize', 'chevron-down', () => minimize(), 'icon-btn', true);
    const close = action('close', 'x', () => exit(), 'icon-btn', true);
    head.append(avatar(bot), info, collapse);
    if (!test) head.append(close);
    const stage = node('div', 'lv-stage'),
      sphere = node('section', 'lv-sphere'),
      orb = node('div', 'lv-orb');
    const status = node('strong', 'lv-status', t('ready')),
      timer = node('span', 'lv-time', '00:00');
    const turns = node('section', 'lv-turns'),
      approvals = node('div', 'lv-approval');
    const notice = node('p', 'lv-notice', test ? t('testInfo') : t('notice', { count: bot.context, chat: bridge().getCurrentChat()?.name || bot.name }));
    const warn = node('div', 'lv-warning');
    warn.setAttribute('role', 'alert');
    const controls = node('footer'),
      devices = node('div', 'lv-devices');
    const remote = node('audio');
    remote.autoplay = true;
    remote.setAttribute('playsinline', '');
    const mic = node('select'),
      speaker = node('select');
    const select = (el, key) => {
      el.add(new Option(t(key), ''));
      el.setAttribute('aria-label', t(key));
      el.title = t(key);
    };
    select(mic, 'mic');
    select(speaker, 'speaker');
    function device(input, glyph) {
      const field = node('div', 'lv-device');
      if (input === speaker) {
        const headphones = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        headphones.setAttribute('class', 'lv-output');
        headphones.setAttribute('viewBox', '0 0 24 24');
        headphones.setAttribute('aria-hidden', 'true');
        headphones.innerHTML =
          '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M3 16v-4a9 9 0 0 1 18 0v4M3 14h5v7H6a3 3 0 0 1-3-3zM21 14h-5v7h2a3 3 0 0 0 3-3z"/>';
        field.append(headphones);
      } else field.append(icon(glyph));
      field.append(input, icon('chevron-down'));
      devices.append(field);
    }
    if (!preview) device(mic, 'mic');
    if (remote.setSinkId) device(speaker);
    devices.hidden = !devices.childElementCount;
    speaker.onchange = async () => {
      try {
        await remote.setSinkId(speaker.value);
      } catch {
        warn.textContent = t('deviceError');
      }
    };
    const mute = action('mute', 'mic', () => {
      s.muted = !s.muted;
      if (s.track) s.track.enabled = !s.muted;
      mute.title = t(s.muted ? 'unmute' : 'mute');
      mute.setAttribute('aria-label', mute.title);
      mute.lastElementChild.textContent = mute.title;
      mute.classList.toggle('lv-off', s.muted);
    });
    const captions = action('captions', 'message-circle', () => {
      log.hidden = true;
      turns.hidden = !turns.hidden;
      if (!turns.hidden) turns.scrollTop = turns.scrollHeight;
      captions.setAttribute('aria-pressed', String(!turns.hidden));
    });
    captions.setAttribute('aria-pressed', 'true');
    const end = action('end', 'square', () => exit(), 'weather-action-btn lv-danger');
    const start = test && !preview ? action('start', 'wave', connect, 'btn-primary lv-primary') : null;
    const play = action('play', 'play', () =>
      remote
        .play()
        .then(() => (play.hidden = true))
        .catch(() => {})
    );
    play.classList.add('lv-play');
    play.hidden = true;
    controls.append(devices);
    if (start) controls.append(start);
    controls.append(play, mute, captions, end);
    sphere.append(orb, status, timer);
    const log = node('pre', 'lv-turns lv-json');
    log.hidden = true;
    if (test && !preview)
      head.insertBefore(
        button('log', () => {
          log.hidden = !log.hidden;
          turns.hidden = !s.id || !log.hidden;
        }),
        collapse
      );
    const transcript = node('div', 'lv-transcript');
    const highlights = node('section', 'lv-highlights');
    const items = node('div', 'lv-highlights-list');
    const toggle = node('button');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'true');
    const count = node('span');
    toggle.append(node('span', '', t('highlights')), count, icon('chevron-down'));
    highlights.hidden = true;
    items.setAttribute('data-i18n-skip', '');
    items.setAttribute('aria-live', 'polite');
    highlights.append(toggle, items);
    const following = el => el.scrollTop + el.clientHeight >= el.scrollHeight - 60;
    toggle.onclick = () => {
      const follow = following(turns);
      items.hidden = !items.hidden;
      toggle.setAttribute('aria-expanded', String(!items.hidden));
      if (!items.hidden) items.scrollTop = items.scrollHeight;
      if (follow) turns.scrollTop = turns.scrollHeight;
    };
    let received = 0;
    function showHighlights(rows) {
      if (!rows?.length) return;
      const followTurns = following(turns), followItems = following(items);
      for (const { url, title, text } of rows) {
        if (url && /^https?:\/\//i.test(url)) {
          const a = sourceLink(url);
          if (!a.host || a.username || a.password) continue;
          a.title = url;
          a.replaceChildren(node('span', '', title || a.host + a.pathname + a.search + a.hash));
          if (title) a.append(node('small', '', a.host));
          a.append(icon('external-link'));
          items.append(a);
        } else if (text) items.append(node('div', '', text));
      }
      received += rows.length;
      count.textContent = items.childElementCount;
      highlights.hidden = !items.childElementCount;
      if (followItems) items.scrollTop = items.scrollHeight;
      if (followTurns) turns.scrollTop = turns.scrollHeight;
    }
    transcript.append(highlights, turns);
    if (test && !preview) transcript.append(log);
    stage.append(sphere, transcript);
    dlg.append(head, stage, approvals, notice, warn, controls, remote);
    async function expand() {
      if (test) {
        const body = testModal.querySelector('.modal-body');
        body.replaceChildren(dlg);
        bridge().registerManagedModal(testModal.id, {
          onAfterClose() {
            if (!s.done) exit(null, false);
            body.replaceChildren();
          },
        });
        bridge().openManagedModal(testModal.id, { replaceStack: false, opener: document.activeElement });
        return;
      }
      if (
        bridge().getCurrentChatId() !== chat ||
        document.documentElement.dataset.mobileScene === 'sidebar'
      ) {
        try {
          await bridge().openChat(chat);
        } catch {
          bridge().showToast(t('unavailable'));
          return;
        }
      }
      if (
        s.done ||
        bridge().getCurrentChatId() !== chat ||
        document.documentElement.dataset.mobileScene === 'sidebar'
      )
        return;
      showWorkspace(dlg, chat, minimize);
      if (!mini.hidden) conceal(mini);
      turns.scrollTop = turns.scrollHeight;
      items.scrollTop = items.scrollHeight;
    }
    function running(on) {
      mute.hidden = end.hidden = captions.hidden = timer.hidden = !on;
      collapse.hidden = !on || test;
      turns.hidden = !on || !log.hidden;
      close.hidden = notice.hidden = on;
      if (start) start.hidden = on;
      if (!on) play.hidden = true;
    }
    active = Object.assign(s, { expand, placeMini });
    running(false);
    expand();
    const disposeOrb = live.orb(orb, s, bot.color || '#9966ff');
    const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());
    async function listDevices() {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        for (const [el, kind, key] of [
          [mic, 'audioinput', 'mic'],
          [speaker, 'audiooutput', 'speaker'],
        ]) {
          const value = el.value;
          el.length = 1;
          for (const d of list.filter((x) => x.kind === kind && x.deviceId))
            el.add(new Option(d.label || t(key) + ' ' + el.length, d.deviceId));
          if ([...el.options].some((o) => o.value === value)) el.value = value;
        }
      } catch {}
    }
    listDevices();
    function analyse(stream) {
      if (!s.ctx) return;
      const source = s.ctx.createMediaStreamSource(stream),
        analyser = s.ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      return analyser;
    }
    async function microphone() {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(mic.value ? { deviceId: { exact: mic.value } } : {}),
        },
      });
      if (s.done) {
        stopTracks(stream);
        return;
      }
      const track = stream.getAudioTracks()[0];
      track.enabled = !s.muted;
      try {
        if (s.sender) await s.sender.replaceTrack(track);
        else s.sender = s.pc.addTrack(track, stream);
        s.track?.stop();
        s.track = track;
        s.mic = analyse(stream);
        track.onended = () => {
          if (!s.done && track === s.track) fail({ code: 'deviceError' });
        };
        listDevices();
      } catch (e) {
        stopTracks(stream);
        throw e;
      }
    }
    mic.onchange = () => {
      if (s.track) microphone().catch(() => (warn.textContent = t('deviceError')));
    };
    const last = {};
    function caption(event) {
      const botTurn = event.type.includes('output_');
      const scroll = following(turns);
      let part = last[event.type];
      if (!part || event.start_ms - part.end > 1300) {
        part = last[event.type] = { el: addTurn(turns, botTurn ? bot.name : t('you'), botTurn, '') };
      }
      part.end = event.end_ms;
      part.el.append(document.createTextNode(event.delta));
      if (scroll) turns.scrollTop = turns.scrollHeight;
    }
    function renderApproval(item) {
      if (!item) {
        approvals.replaceChildren();
        delete approvals.dataset.item;
        return;
      }
      if (approvals.dataset.item === item.id) return;
      approvals.dataset.item = item.id;
      const detail = node('pre', '', JSON.stringify(item.args, null, 2));
      detail.setAttribute('data-i18n-skip', '');
      const answer = node('textarea');
      answer.placeholder = t('manual');
      const respond = async (approved) => {
        yes.disabled = no.disabled = true;
        try {
          await api(s.url + '/approvals', { id: item.id, approved, output: answer.value });
          if (approvals.dataset.item === item.id) renderApproval();
        } catch (e) {
          warn.textContent = err(e);
          yes.disabled = no.disabled = false;
        }
      };
      const yes = action('approve', 'check', () => respond(true), 'btn-primary lv-primary'),
        no = action('deny', 'x', () => respond(false));
      approvals.replaceChildren(
        node(
          'strong',
          '',
          t('permission') +
            ' · ' +
            (t('tool_' + item.name).startsWith('lv_') ? item.name : t('tool_' + item.name))
        ),
        detail
      );
      if (item.manual) approvals.append(answer);
      approvals.append(yes, no);
    }
    async function poll() {
      if (s.done) return;
      try {
        const url = received ? s.url + '?after=' + received : s.url;
        const state = await api(url, null, 'GET', { signal: AbortSignal.timeout(6000) });
        if (s.done) return;
        if (state?.closed || !state) return exit();
        s.busy = state.busy;
        s.activity = state.activity;
        s.errors = 0;
        if (state.events) {
          log.textContent = state.events.map((e) => clock(e.time) + '  ' + e.type).join('\n');
          log.scrollTop = log.scrollHeight;
        }
        if (state.problem) warn.textContent = t(state.problem);
        showHighlights(state.highlights);
        renderApproval(state.approvals[0]);
      } catch (e) {
        if (++s.errors >= 3 || [401, 403].includes(e.status)) return fail(e);
      }
      if (!s.done) s.poll = setTimeout(poll, 1500);
    }
    function update() {
      const elapsed = Math.floor((Date.now() - s.started) / 1000);
      timer.textContent = clock(elapsed) + ' / ' + clock(s.seconds);
      const key = s.paused
        ? 'sleep'
        : s.speech > 0.07
          ? 'speaking'
          : s.muted
            ? 'muted'
            : s.micLevel > 0.06
              ? 'hearing'
              : s.busy
                ? s.activity || 'thinking'
                : 'listening';
      status.textContent = t(key);
      const miniText = (approvals.dataset.item ? t('permission') : bot.name) + ' · ' + clock(elapsed);
      if (!test && mini.lastElementChild.textContent !== miniText)
        mini.lastElementChild.textContent = miniText;
      if (elapsed >= s.seconds) exit();
    }
    async function connect() {
      if (s.connecting || s.id || s.done) return;
      s.connecting = true;
      if (start) start.disabled = true;
      warn.textContent = '';
      status.textContent = t('connecting');
      try {
        if (!window.isSecureContext || !window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia)
          throw { code: 'unsupported' };
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (Audio) {
          s.ctx = new Audio();
          s.ctx.resume().catch(() => {});
        }
        const pc = (s.pc = new RTCPeerConnection());
        pc.ontrack = (event) => {
          if (s.done) return;
          const stream = event.streams[0] || new MediaStream([event.track]);
          remote.srcObject = stream;
          s.out = analyse(stream);
          remote.play().catch(() => {
            play.hidden = false;
          });
        };
        const dc = pc.createDataChannel('oai-events');
        dc.onmessage = ({ data }) => {
          if (s.done) return;
          let e;
          try {
            e = JSON.parse(data);
          } catch {
            return;
          }
          if (['session.input_transcript.delta', 'session.output_transcript.delta'].includes(e.type))
            caption(e);
          if (e.type === 'session.paused') s.paused = true;
          if (e.type === 'session.resumed') s.paused = false;
          if (e.type === 'session.closed') exit();
        };
        pc.onconnectionstatechange = () => {
          if (s.done) return;
          if (pc.connectionState === 'failed') fail({ code: 'interrupted' });
          if (pc.connectionState === 'disconnected')
            s.disconnect = setTimeout(() => {
              if (pc.connectionState === 'disconnected') fail({ code: 'interrupted' });
            }, 7000);
          if (pc.connectionState === 'connected') clearTimeout(s.disconnect);
        };
        if (!preview) await microphone();
        else if (s.ctx) {
          const silence = s.ctx.createMediaStreamDestination().stream;
          s.track = silence.getAudioTracks()[0];
          s.sender = pc.addTrack(s.track, silence);
        } else pc.addTransceiver('audio', { direction: 'recvonly' });
        if (s.done) return;
        await pc.setLocalDescription(await pc.createOffer());
        const result = await api(
          test ? '/api/admin/openai-voice-bots/test' : '/api/chats/' + chat + '/voice-sessions',
          {
            botId: bot.id,
            sdp: pc.localDescription.sdp,
            ...(test ? { config: bot.config, preview, draft: bot.draft } : { publishTranscript: true }),
          }
        );
        s.id = result.id;
        s.url = '/api/voice-sessions/' + s.id;
        if (s.done) {
          await api(s.url + '/close', {});
          return;
        }
        await pc.setRemoteDescription({ type: 'answer', sdp: result.sdp });
        if (s.done) return;
        s.started = Date.now();
        s.seconds = result.seconds;
        s.errors = 0;
        running(true);
        if (preview) mute.hidden = collapse.hidden = true;
        update();
        s.timer = setInterval(update, 200);
        poll();
      } catch (e) {
        if (!s.done) fail(e);
      }
    }
    function fail(e) {
      exit(err(e));
    }
    function leave() {
      exit();
    }
    window.addEventListener('pagehide', leave);
    function exit(error, restore = true) {
      if (s.done) return;
      s.done = true;
      active = null;
      window.removeEventListener('pagehide', leave);
      clearInterval(s.timer);
      clearTimeout(s.poll);
      clearTimeout(s.disconnect);
      s.track?.stop();
      remote.pause();
      remote.srcObject = null;
      s.ctx?.close().catch(() => {});
      disposeOrb();
      miniSize.disconnect();
      window.removeEventListener('resize', fitMini);
      window.visualViewport?.removeEventListener('resize', fitMini);
      window.visualViewport?.removeEventListener('scroll', fitMini);
      conceal(mini, true);
      const visible = workspace?.el === dlg;
      if (test) {
        if (restore && !error) bridge().closeManagedModal(testModal.id);
      } else {
        hideWorkspace(dlg, restore && !error, true);
      }
      const close = () => s.pc?.close();
      if (s.id)
        api(s.url + '/close', {}, 'POST', { keepalive: true })
          .catch(() => {})
          .finally(close);
      else close();
      if (error && !test) {
        if (!visible) return bridge().showToast(error);
        const panel = node('section', 'lv lv-workspace lv-failure');
        const dismiss = (restore = true) => {
          hideWorkspace(panel, restore, true);
        };
        panel.append(
          node('p', 'lv-warning', error),
          action('retry', 'wave', () => {
            dismiss(false);
            openConversation(bot, chat);
          }, 'btn-primary'),
          action('close', 'x', () => dismiss())
        );
        showWorkspace(panel, chat, dismiss);
      } else if (error) {
        const retry = action('retry', 'wave', () => live.show(bot, { chat, test, preview }), 'btn-primary');
        dlg.replaceChildren(node('p', 'lv-warning', error), retry);
      }
    }
    if (!start) connect();
  };
})();
