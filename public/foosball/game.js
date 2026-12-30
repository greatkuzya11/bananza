import { icon } from './icons.mjs';
import { goalMotion } from './goal.mjs';
import { interpolate, networkPlayback } from './playback.mjs';
import { prepare, solo, tableConfig } from './solo.mjs';
import { shotDirection } from './engine/aim.mjs';
import { createRenderer } from './render.js';

export function mount({ screen, t, button, node, arena, hero, remaining, close, send, resign, rematch }, initial) {
  let g = initial,
    paused = false,
    hidden = document.hidden,
    confirm = false,
    finished = false;
  let playback = networkPlayback(g.seat, send),
    localGame,
    local = !!g.bot && typeof WebAssembly !== 'undefined',
    engine,
    latest,
    received = 0,
    goalUntil = 0,
    motion,
    resultTimer,
    raf,
    deadline = 0,
    ready = 0,
    connected = false;
  const abort = new AbortController();
  const on = (target, name, fn) => target.addEventListener(name, fn, { signal: abort.signal });
  screen.style.setProperty('--stadium', 'url("/foosball/arenas/' + g.arena + '.webp")');
  function setIcon(b, symbol, label) {
    b.replaceChildren(icon(symbol));
    b.title = t(label);
    b.setAttribute('aria-label', b.title);
  }
  function control(symbol, label, run) {
    const b = button('fb-control fb-' + symbol, '', run);
    setIcon(b, symbol, label);
    return b;
  }
  const nav = node('div', 'fb-hud'),
    back = control('back', 'Return to chat', close),
    badge = node('b', 'fb-unread');
  back.append(badge);
  const label = node('div', 'fb-label');
  const rule = node('span', '', t('First to 5'));
  rule.prepend(icon('cup'));
  label.append(node('b', '', arena(g.arena)), rule);
  const title = node('div', 'fb-score');
  const count = node('strong', '');
  const tracks = [];
  for (const seat of [0, 1]) {
    if (seat) title.append(count);
    const name = seat === g.seat ? t('You') : g.bot ? hero(g.bot) : g.players[seat].display_name;
    const team = node('div', 'fb-team fb-team-' + seat);
    const progress = node('div', 'fb-progress');
    progress.setAttribute('aria-hidden', 'true');
    for (let n = 0; n < 5; n++) progress.append(node('i', ''));
    tracks.push(progress);
    const text = node('span', '', name);
    text.title = name;
    team.append(icon('kit'), text, progress);
    title.append(team);
  }
  let audio,
    muted = false;
  function effect(sound) {
    if (muted || !audio || audio.state !== 'running') return;
    const osc = audio.createOscillator(),
      gain = audio.createGain(),
      now = audio.currentTime;
    const goal = sound === 'goal',
      hit = sound?.includes('player');
    const duration = goal ? 0.48 : hit ? 0.095 : 0.055;
    osc.type = goal ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(goal ? 940 : hit ? 240 : 410, now);
    osc.frequency.exponentialRampToValueAtTime(goal ? 1560 : 65, now + duration);
    gain.gain.setValueAtTime(goal ? 0.11 : 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start();
    osc.stop(now + duration);
  }
  on(screen, 'pointerdown', () => {
    if (!window.AudioContext || muted) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  });
  const sound = control('audio', 'Sound off', () => {
    muted = !muted;
    setIcon(sound, muted ? 'silent' : 'audio', muted ? 'Sound on' : 'Sound off');
  });
  const expand = control('expand', 'Full screen', () =>
    document.fullscreenElement ? document.exitFullscreen() : screen.requestFullscreen()
  );
  expand.hidden = !document.fullscreenEnabled;
  on(document, 'fullscreenchange', () => {
    const full = document.fullscreenElement === screen;
    setIcon(expand, full ? 'shrink' : 'expand', full ? 'Exit full screen' : 'Full screen');
  });
  const pause = control('pause', 'Pause match', () => {
    paused = true;
    ready = goalUntil = 0;
    leave();
    dialog();
  });
  const actions = node('div', 'fb-actions');
  actions.append(sound, expand, pause);
  nav.append(back, label, title, actions);
  const viewport = node('div', 'fb-viewport'),
    field = node('div', 'fb-table');
  const panel = node('div', 'fb-panel'),
    notice = node('div', 'fb-notice');
  viewport.append(field, notice, panel);
  screen.replaceChildren(nav, viewport);
  const display = createRenderer(field, g.arena);
  let vertical = false;
  function size() {
    const { clientWidth: w, clientHeight: h } = viewport;
    vertical = h > w;
    const width = Math.min(vertical ? h : w, ((vertical ? w : h) * 14.4) / 8.8);
    field.style.width = width + 'px';
    const tableWidth = vertical ? (width * 8.8) / 14.4 : width;
    nav.style.width = Math.min(w, Math.max(tableWidth, vertical || h <= 520 ? 420 : 700)) + 'px';
    field.style.transform = vertical ? 'rotate(-90deg)' : 'none';
    display.resize(width);
  }
  const obs = new ResizeObserver(size);
  obs.observe(viewport);
  size();
  const holds = new Map();
  let geometry, rest;
  tableConfig().then(
    (C) => {
      geometry = C;
    },
    () => {}
  );
  function guide(time) {
    if (!geometry || !latest?.ball || !holds.size || motion || paused || finished || !connected) {
      rest = null;
      return null;
    }
    const [x, y, z] = latest.ball;
    // Wait for a deliberate hold and a settled ball. Recompute the line
    // as the player slides the rod, including locally predicted motion.
    if (!rest || Math.hypot(x - rest.x, y - rest.y) > 0.025) rest = { x, y, time };
    if (time - rest.time < 120) return null;
    for (const { i } of holds.values()) {
      const direction = shotDirection(geometry, geometry.rows[i], latest.rods[2 * i], x, y, z);
      if (direction) return direction;
    }
    return null;
  }
  // Coalesce high-frequency touch events without losing a short tap or swipe.
  const pending = new Map();
  function queue(i, flag, x = 0, y = 0) {
    const entry = pending.get(i) || [i, 0, 0, 0];
    if (flag === 1) entry[1] = 1;
    else entry[1] |= flag;
    entry[2] += x;
    entry[3] += y;
    pending.set(i, entry);
  }
  function takeControls() {
    const controls = [];
    for (const [i, flags, x, y] of pending.values())
      controls.push([i, flags, Math.max(-1024, Math.min(1024, x)), Math.max(-768, Math.min(768, y))]);
    pending.clear();
    return controls;
  }
  function reset() {
    if (!motion) holds.clear();
    pending.clear();
    localGame = null;
    playback = networkPlayback(g.seat, send);
    connected = false;
    field.setAttribute('aria-busy', 'true');
  }
  function point(e) {
    const rect = field.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width,
      v = (e.clientY - rect.top) / rect.height;
    return vertical ? [1 - v, u] : [u, v];
  }
  on(field, 'pointerdown', (e) => {
    if (paused || finished || (!motion && (!connected || Date.now() < ready)) || e.button !== 0) return;
    const [u, v] = point(e);
    const x = (u - 0.5) * 14.4;
    const i = g.seat + 2 * Math.max(0, Math.min(2, Math.round((x + 5 - g.seat * 2) / 4)));
    if ([...holds.values()].some((p) => p.i === i)) return;
    field.setPointerCapture(e.pointerId);
    holds.set(e.pointerId, { i, u, v });
    queue(i, 1);
  });
  function move(e) {
    const p = holds.get(e.pointerId);
    if (!p) return;
    const [u, v] = point(e);
    queue(p.i, 0, (u - p.u) * 1024, (v - p.v) * 768);
    p.u = u;
    p.v = v;
  }
  on(field, 'pointermove', move);
  function up(e) {
    const p = holds.get(e.pointerId);
    if (!p) return;
    queue(p.i, 2);
    holds.delete(e.pointerId);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(field, type, up);
  function leave() {
    motion = null;
    localGame?.flush();
    if (!finished) send('leave');
    reset();
  }
  function connect() {
    if (!abort.signal.aborted && !hidden && !paused && !finished) send('join', { local });
  }
  on(document, 'visibilitychange', () => {
    hidden = document.hidden;
    if (hidden) leave();
    else connect();
  });
  on(window, 'pagehide', leave);
  on(window, 'pageshow', connect);
  on(window, 'blur', () => {
    for (const { i } of holds.values()) queue(i, 2);
    holds.clear();
  });
  const heartbeat = setInterval(() => {
    if (hidden || paused || finished) return;
    if (connected && performance.now() - received > 3500) leave();
    if (connected) send('ping');
    else connect();
  }, 2000);
  function dialog() {
    panel.hidden = !(paused || (finished && !resultTimer) || confirm);
    panel.replaceChildren();
    if (panel.hidden) return;
    const box = node('div', 'fb-dialog');
    box.append(
      node(
        'h2',
        '',
        t(finished ? (g.winner === g.seat ? 'You win!' : 'You lost') : confirm ? 'Resign this match?' : 'Paused')
      )
    );
    box.append(node('strong', '', g.score.join(' : ')));
    if (finished) {
      if (g.reason !== 'goals')
        box.append(node('small', '', t(g.winner === g.seat ? 'Win by default' : 'Forfeit')));
      box.append(button('bz-gold', t('Rematch'), rematch));
    } else {
      if (deadline) box.append(node('time', ''));
      box.append(
        button(
          'bz-gold',
          t(confirm ? 'Resign' : 'Resume'),
          confirm
            ? resign
            : () => {
                paused = false;
                dialog();
                connect();
              }
        ),
        button('fb-link', t(confirm ? 'Cancel' : 'Resign'), () => {
          confirm = !confirm;
          dialog();
        })
      );
    }
    box.append(button('fb-link', t('Return to chat'), close));
    panel.append(box);
  }
  function followShot(shot, time) {
    // Solo can see the same goal locally before its confirmation arrives.
    if (motion) return;
    const before = latest;
    const approach = before && !localGame ? 55 : 0;
    const follow = goalMotion(shot, time + approach, !!g.bot);
    motion = {
      start: time,
      sample(now) {
        for (const [i, , x, y] of takeControls()) if (x || y) follow.move(i, x, y, now);
        if (approach && now < time + approach)
          return interpolate(before, shot, Math.max(0, (now - time) / approach));
        return follow.sample(now);
      },
    };
  }
  function apply(next) {
    const now = Date.now();
    if (g.score.join() !== next.score.join()) {
      goalUntil = now + 1200;
      effect('goal');
      display.celebrate();
      reset();
      if (motion && next.status === 'finished') {
        resultTimer = setTimeout(
          () => {
            resultTimer = null;
            dialog();
          },
          Math.max(0, motion.start + 1200 - performance.now())
        );
      }
    }
    g = next;
    finished = g.status === 'finished';
    deadline = g.expires ? now + g.expires - g.now : 0;
    ready = g.ready ? now + g.ready - g.now : 0;
    if (!ready || finished || ready > now) reset();
    count.textContent = g.score.join(' : ');
    tracks.forEach((track, seat) => {
      for (let i = 0; i < 5; i++) track.children[i].classList.toggle('filled', i < g.score[seat]);
    });
    count.dataset.phase = finished ? 'finished' : deadline ? 'paused' : 'active';
    pause.hidden = finished;
    dialog();
  }
  function packet(frame) {
    if (paused || hidden || finished) return;
    received = performance.now();
    if (frame.check) {
      localGame?.check(frame);
      return;
    }
    if (frame.impact) {
      followShot(frame, performance.now());
      return;
    }
    if (motion) {
      motion = null;
      pending.clear();
      for (const { i } of holds.values()) queue(i, 1);
    }
    if (!connected) field.setAttribute('aria-busy', 'false');
    connected = true;
    ready = 0;
    if (frame.history) {
      localGame = null;
      playback = networkPlayback(g.seat, send);
      if (!engine) {
        send('stream', { round: frame.round });
        return;
      }
      try {
        localGame = solo(engine, g, frame, send, effect);
      } catch {
        local = false;
        send('stream', { round: frame.round });
      }
      return;
    }
    if (localGame) {
      localGame = null;
      for (const { i } of holds.values()) queue(i, 1);
    }
    playback.push(frame);
    if (frame.sound) effect(frame.sound);
  }
  function pose(time) {
    if (localGame) return localGame.sample(time, takeControls);
    for (const [i, flags, x, y] of takeControls()) {
      if (flags & 1) playback.input('grab', i, 0, 0, time);
      if (x || y) playback.input('move', i, x, y, time);
      if (flags & 2) playback.input('up', i, 0, 0, time);
    }
    return playback.sample(time);
  }
  function draw(time) {
    const now = Date.now();
    let text = '',
      kind = '';
    if (!finished && !paused) {
      if (now < goalUntil) {
        text = t('Goal!');
        kind = 'goal';
      } else if (deadline) text = t('Waiting for opponent') + ' · ' + remaining(deadline);
      else if (ready > now) {
        text = String(Math.ceil((ready - now) / 1000));
        kind = 'countdown';
      } else if (!connected && !received && !ready && !motion) text = t('Connecting to the match…');
    }
    if (notice.textContent !== text || notice.dataset.kind !== kind) {
      notice.dataset.kind = kind;
      if (kind) {
        const value = node('span', '', text);
        if (kind === 'countdown') value.style.animationDuration = ready - now - (Number(text) - 1) * 1000 + 'ms';
        notice.replaceChildren(value);
      } else notice.textContent = text;
    }
    const clock = panel.querySelector('time');
    if (clock && clock.textContent !== remaining(deadline)) clock.textContent = remaining(deadline);
    if (!motion && connected) {
      const current = pose(time);
      if (current?.impact) followShot(current, time);
      else if (current) latest = current;
    }
    if (motion) {
      latest = motion.sample(time);
      if (finished && time - motion.start > 3000) motion = null;
    }
    display.draw(latest, guide(time));
    raf = requestAnimationFrame(draw);
  }
  apply(g);
  // Load WASM during the countdown. Slow or unsupported clients can stream this serve.
  if (local)
    prepare().then(
      (value) => {
        engine = value;
      },
      () => {
        local = false;
      }
    );
  connect();
  raf = requestAnimationFrame(draw);
  return {
    apply,
    packet,
    connect,
    unread: (n) => {
      badge.textContent = n ? String(n) : '';
    },
    destroy() {
      leave();
      abort.abort();
      cancelAnimationFrame(raf);
      clearInterval(heartbeat);
      clearTimeout(resultTimer);
      obs.disconnect();
      display.destroy();
      audio?.close();
    },
  };
}
