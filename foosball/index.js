'use strict';
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const ids = (row) => [row.host, row.guest].filter(Boolean);
const pauseMs = 180000;
function check(ok, status = 400, message = 'Invalid game action') {
  if (!ok) throw Object.assign(new Error(message), { status });
}

module.exports = function createFoosball({
  app,
  db,
  auth,
  sendToUser,
  notify,
  canContact,
  recordChatSystemEvent,
  broadcastChatSystemEvent,
}) {
  const rooms = new Map();
  const byId = db.prepare('SELECT * FROM foosball_games WHERE id=?');
  const current = db.prepare(
    'SELECT g.* FROM foosball_seats s JOIN foosball_games g ON g.id=s.game_id WHERE s.user_id=?'
  );
  const pending = db.prepare("SELECT * FROM foosball_games WHERE guest=? AND status='pending' ORDER BY updated");
  const expired = db.prepare('SELECT * FROM foosball_games WHERE expires<=?');
  const reserve = db.prepare('INSERT INTO foosball_seats VALUES(?,?)');
  const person = db.prepare('SELECT id,display_name,avatar_color,avatar_url FROM users WHERE id=?');
  const members = db.prepare(`SELECT u.id,u.is_blocked FROM chat_members m JOIN users u ON u.id=m.user_id
      WHERE m.chat_id=? AND COALESCE(u.is_ai_bot,0)=0`);
  const chat = db.prepare("SELECT * FROM chats WHERE id=? AND type='private' AND NOT COALESCE(is_document,0)");
  function peer(chatId, uid, solo) {
    const c = chat.get(chatId),
      people = members.all(chatId);
    if (!c || !people.some((u) => u.id === uid) || people.some((u) => u.is_blocked)) return false;
    if (solo) return c.is_notes && c.created_by === uid && people.length === 1 ? null : false;
    return !c.is_notes && people.length === 2 && canContact(chatId, uid)
      ? people.find((u) => u.id !== uid).id
      : false;
  }
  const allowed = (r) => r && peer(r.chat_id, r.host, !r.guest) === r.guest;
  function get(id, uid) {
    const r = byId.get(id);
    check(allowed(r) && ids(r).includes(uid), 403, 'Game unavailable');
    return r;
  }
  function view(r, uid) {
    const room = rooms.get(r.id);
    return {
      code: r.id,
      chatId: r.chat_id,
      seat: uid === r.host ? 0 : 1,
      players: ids(r).map((id) => person.get(id)),
      arena: r.arena,
      level: r.level,
      bot: r.bot,
      score: [r.home, r.away],
      status: r.status,
      winner: r.winner,
      reason: r.reason,
      rematch: !!r.rematch,
      expires: r.expires,
      now: Date.now(),
      ready: room?.ready || 0,
      online: ids(r).map((id) => !!room?.sockets.has(id)),
    };
  }
  function write(run) {
    const out = [];
    const data = db.transaction(() => run(out)).immediate();
    for (const fn of out) fn();
    return data;
  }
  function signal(out, r, event, actor) {
    out.push(() => {
      for (const uid of ids(r)) {
        sendToUser(uid, { type: 'foosball_update', event, gameId: r.id, chatId: r.chat_id, actor });
        if (!r.guest || ['sync', 'goal', 'unavailable'].includes(event)) continue;
        if (event !== 'finished' && uid !== (event === 'expired' ? r.host : actor === r.host ? r.guest : r.host))
          continue;
        const other = uid === r.host ? r.guest : r.host;
        notify(uid, {
          event,
          gameId: r.id,
          chatId: r.chat_id,
          actorId: other,
          name: person.get(other)?.display_name,
        });
      }
    });
  }
  function end(out, r, reason, actor, winner = null) {
    const finished = winner !== null;
    const now = Date.now();
    db.prepare('DELETE FROM foosball_seats WHERE game_id=?').run(r.id);
    db.prepare('UPDATE foosball_games SET status=?,reason=?,winner=?,expires=NULL,updated=? WHERE id=?').run(
      finished ? 'finished' : 'closed',
      reason,
      winner,
      now,
      r.id
    );
    if (finished)
      db.prepare('INSERT INTO foosball_results VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
        r.id,
        r.host,
        r.guest,
        r.bot,
        r.level,
        r.arena,
        r.home,
        r.away,
        winner,
        reason,
        now
      );
    if (r.guest && r.status === 'active' && reason !== 'unavailable') {
      const item = recordChatSystemEvent({
        chatId: r.chat_id,
        eventType: 'foosball_result',
        actorId: finished ? ids(r)[winner] : actor,
        metadata: { game: r.id, home: r.home, away: r.away, reason, finished },
        broadcast: false,
      });
      out.push(() => broadcastChatSystemEvent(r.chat_id, item));
    }
    out.push(() => stop(r.id));
    signal(out, r, finished ? 'finished' : reason, actor);
  }
  function expire() {
    const rows = expired.all(Date.now());
    if (!rows.length) return;
    write((out) => {
      for (const r of rows) {
        if (!allowed(r)) end(out, r, 'unavailable');
        else if (r.status === 'pending') end(out, r, 'expired');
        else {
          const online = rooms.get(r.id)?.sockets;
          if (online?.size === 1) end(out, r, 'timeout', null, online.has(r.host) ? 0 : 1);
          else end(out, r, 'abandoned', r.host);
        }
      }
    });
  }
  function reconcile() {
    const rows = db.prepare("SELECT * FROM foosball_games WHERE status IN ('active','pending')").all();
    write((out) => {
      for (const r of rows) if (!allowed(r)) end(out, r, 'unavailable');
    });
    for (const id of rooms.keys()) if (!byId.get(id)) stop(id);
    expire();
  }
  function dismiss(out, uid) {
    for (const other of pending.all(uid)) end(out, other, 'busy', uid);
  }
  function start(out, uid, body, solo, previous) {
    const { arena } = previous || body,
      chatId = previous?.chat_id || Number(body.chatId);
    const guest = peer(chatId, uid, solo);
    check(guest !== false, 403, 'Game unavailable');
    check(!current.get(uid), 409, 'You already have a foosball match');
    if (guest) check(!current.get(guest), 409, 'Opponent is playing foosball');
    const { bot, level } = previous || body;
    check(['jungle', 'beach', 'galaxy'].includes(arena));
    if (solo) check(['kuzy', 'dron', 'max'].includes(bot) && ['easy', 'club', 'pro', 'banana'].includes(level));
    const id = randomUUID(),
      now = Date.now();
    dismiss(out, uid);
    db.prepare(
      `INSERT INTO foosball_games (id,chat_id,host,guest,status,arena,bot,level,rematch,expires,updated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      chatId,
      uid,
      guest,
      solo ? 'active' : 'pending',
      arena,
      solo ? bot : null,
      solo ? level : null,
      +!!previous,
      solo ? null : now + 120000,
      now
    );
    reserve.run(uid, id);
    const r = byId.get(id);
    signal(out, r, solo ? 'sync' : 'invited', uid);
    return view(r, uid);
  }
  function action(out, uid, { id, action }) {
    const r = get(id, uid);
    if (action === 'rematch') {
      check(r.status === 'finished', 409);
      return start(out, uid, {}, !r.guest, r);
    }
    if (action === 'resign') {
      check(r.status === 'active', 409);
      end(out, r, 'resigned', uid, uid === r.host ? 1 : 0);
    } else {
      check(r.status === 'pending', 409, 'Invitation is no longer active');
      check(action === 'cancel' ? uid === r.host : uid === r.guest, 403);
      if (action === 'accept') {
        check(!current.get(uid), 409, 'You already have a foosball match');
        reserve.run(uid, id);
        db.prepare("UPDATE foosball_games SET status='active',expires=?,updated=? WHERE id=?").run(
          Date.now() + pauseMs,
          Date.now(),
          id
        );
        dismiss(out, uid);
        signal(out, r, 'accepted', uid);
      } else {
        check(action === 'decline' || action === 'cancel');
        end(out, r, action === 'decline' ? 'declined' : 'cancelled', uid);
      }
    }
    return view(byId.get(id), uid);
  }

  let worker;
  function stop(id) {
    if (!rooms.delete(id)) return;
    worker?.postMessage({ id, op: 'stop' });
    if (!rooms.size && worker) {
      worker.terminate();
      worker = null;
    }
  }
  function engine() {
    if (worker) return worker;
    const active = new Worker(require.resolve('./worker.mjs'));
    worker = active;
    active.on('message', (packet) => {
      if (worker !== active || !db.open) return;
      const room = rooms.get(packet.id);
      if (!room) return;
      if (packet.goal >= 0) {
        const r = byId.get(packet.id);
        if (!allowed(r) || r.status !== 'active') return reconcile();
        const key = packet.goal ? 'away' : 'home';
        r[key]++;
        write((out) => {
          db.prepare('UPDATE foosball_games SET home=?,away=?,updated=? WHERE id=?').run(
            r.home,
            r.away,
            Date.now(),
            r.id
          );
          // Deliver the final pose before the score update, even on match point.
          out.push(() => {
            const data = JSON.stringify({ type: 'foosball_frame', ...packet });
            for (const ws of room.sockets.values()) if (ws.readyState === 1) ws.send(data);
          });
          if (r[key] === 5) end(out, r, 'goals', null, packet.goal);
          else {
            if (room.running) countdown(room);
            signal(out, r, 'goal', null);
          }
        });
        return;
      }
      if (!room.running || (packet.round && packet.round !== room.round)) return;
      const data = JSON.stringify({ type: 'foosball_frame', ...packet });
      for (const ws of room.sockets.values())
        if (ws.readyState === 1 && (packet.history || ws.bufferedAmount < 32768)) ws.send(data);
    });
    active.on('error', (error) => {
      console.error('Foosball worker:', error.message);
      if (worker !== active || !db.open) return;
      worker = null;
      for (const room of rooms.values())
        if (room.running) {
          countdown(room);
          const row = byId.get(room.id);
          if (row) write((out) => signal(out, row, 'sync', null));
        }
    });
    active.unref();
    return active;
  }
  function countdown(room) {
    room.running = false;
    room.ready = Date.now() + 3000;
  }
  function play(room) {
    room.ready = Date.now();
    room.running = true;
    room.round = randomUUID();
    engine().postMessage({
      id: room.id,
      op: 'play',
      options: room.options,
      local: room.local,
      round: room.round,
    });
  }
  function presence(r, room) {
    const ready = room.sockets.size === ids(r).length;
    if (ready) {
      // Only the first full table needs a countdown. A returning player resumes immediately.
      if (room.wasReady) play(room);
      else countdown(room);
      room.wasReady = true;
    } else {
      room.running = false;
      room.ready = 0;
      worker?.postMessage({ id: r.id, op: 'pause' });
    }
    room.idle = Date.now();
    const until = ready || !r.guest ? null : r.expires || Date.now() + pauseMs;
    write((out) => {
      db.prepare('UPDATE foosball_games SET expires=?,updated=? WHERE id=?').run(until, Date.now(), r.id);
      signal(out, r, 'sync', null);
    });
  }
  function disconnect(ws) {
    const id = ws.foosballId,
      room = rooms.get(id);
    ws.foosballId = null;
    if (!room || room.sockets.get(ws.userId) !== ws) return;
    room.sockets.delete(ws.userId);
    if (!db.open) return;
    const r = byId.get(id);
    if (r?.status === 'active') presence(r, room);
    else stop(id);
  }
  function control(ws, { id, op, i, x, y, seq, local, round, target, controls }) {
    if (!db.open || typeof id !== 'string' || id.length !== 36) return;
    const uid = ws.userId;
    let room = rooms.get(id);
    if (op === 'join') {
      if (room?.sockets.get(uid) === ws) {
        ws.footballSeen = Date.now();
        return;
      }
      expire();
      const r = get(id, uid);
      if (r.status !== 'active') return;
      if (ws.foosballId) disconnect(ws);
      room = rooms.get(id) || { id, sockets: new Map(), host: r.host, options: { level: r.level, bot: r.bot } };
      rooms.set(id, room);
      const old = room.sockets.get(uid);
      if (old?.readyState === 1)
        old.send(JSON.stringify({ type: 'foosball_update', event: 'replaced', gameId: id }));
      ws.foosballId = id;
      ws.footballSeen = Date.now();
      room.sockets.set(uid, ws);
      room.local = !!r.bot && local === true;
      if (old) worker?.postMessage({ id, op: 'pause' });
      presence(r, room);
      return;
    }
    if (!room || room.sockets.get(uid) !== ws) return;
    if (op === 'leave') return disconnect(ws);
    ws.footballSeen = Date.now();
    if (!room.running || op === 'ping') return;
    if (!ws.inputReset || ws.inputReset < Date.now()) {
      ws.inputs = 0;
      ws.inputReset = Date.now() + 1000;
    }
    if (++ws.inputs > 360) return;
    if (op === 'advance' || op === 'stream') {
      if (room.local && room.round === round) worker?.postMessage({ id, op, round, target, controls });
      return;
    }
    if (!['grab', 'move', 'up'].includes(op)) return;
    if (!Number.isInteger(i) || i < 0 || i > 5 || i % 2 !== Number(uid !== room.host)) return;
    if (op === 'move' && (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1024 || Math.abs(y) > 768))
      return;
    if (!Number.isSafeInteger(seq) || seq < 1) seq = 0;
    worker?.postMessage({ id, op, i, seq, x: op === 'move' ? x : 0, y: op === 'move' ? y : 0 });
  }

  function route(method, path, fn) {
    app[method]('/api/foosball' + path, auth, (req, res, next) => {
      try {
        res.setHeader('Cache-Control', 'private, no-store');
        expire();
        res.json(fn(req.user.id, req.body || {}, req.params));
      } catch (e) {
        if (!e.status) return next(e);
        res.status(e.status).json({ error: e.message });
      }
    });
  }
  route('get', '/state', (uid) => {
    const row = current.get(uid);
    return {
      current: allowed(row) ? view(row, uid) : null,
      incoming: pending
        .all(uid)
        .filter(allowed)
        .map((r) => view(r, uid)),
    };
  });
  route('get', '/stats', (uid) =>
    db
      .prepare(
        `SELECT bot IS NOT NULL AS solo, COUNT(*) AS games,
    SUM(CASE WHEN (winner=0 AND host=?) OR (winner=1 AND guest=?) THEN 1 ELSE 0 END) AS wins
    FROM foosball_results WHERE host=? OR guest=? GROUP BY solo`
      )
      .all(uid, uid, uid, uid)
  );
  route('get', '/games/:id', (uid, _, { id }) => view(get(id, uid), uid));
  for (const kind of ['solo', 'invites'])
    route('post', '/' + kind, (uid, b) => write((out) => start(out, uid, b, kind === 'solo')));
  route('post', '/games/:id/:action', (uid, _, p) => write((out) => action(out, uid, p)));

  // SQLite keeps the score. Give both clients time to rejoin after an application restart.
  db.prepare("UPDATE foosball_games SET expires=? WHERE status='active' AND guest IS NOT NULL").run(
    Date.now() + pauseMs
  );
  reconcile();
  let nextExpiry = 0;
  setInterval(() => {
    if (!db.open) return;
    const now = Date.now();
    if (now >= nextExpiry) {
      expire();
      nextExpiry = now + 500;
    }
    for (const [id, room] of rooms) {
      for (const ws of room.sockets.values()) if (ws.footballSeen + 10000 < now) disconnect(ws);
      if (room.ready && room.ready <= now && !room.running) play(room);
      if (!room.sockets.size && now - room.idle > pauseMs) {
        if (!room.options.bot) stop(id);
        else {
          worker?.postMessage({ id, op: 'sleep' });
          room.idle = Infinity;
        }
      }
    }
  }, 50).unref();
  setInterval(
    () =>
      db.open &&
      db
        .prepare("DELETE FROM foosball_games WHERE status IN ('closed','finished') AND updated<?")
        .run(Date.now() - 7 * 86400000),
    3600000
  ).unref();
  return {
    control,
    disconnect,
    reconcile,
    deliver(uid, id, event) {
      const r = byId.get(id);
      return (
        !!allowed(r) &&
        ids(r).includes(uid) &&
        (event !== 'invited' || (r.status === 'pending' && r.expires > Date.now())) &&
        (event !== 'accepted' || r.status === 'active')
      );
    },
  };
};
