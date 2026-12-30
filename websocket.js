const { WebSocketServer } = require('ws');
const db = require('./db');

const { createPrivacyService } = require('./privacy');
const { isMuted } = require('./notificationPolicy');
const hiddenMessages = require('./hiddenMessages').createHiddenMessagesService(db);
const clients = new Map(); // userId -> Set<ws>

const privacyService = createPrivacyService(db, { isOnline: id => clients.has(id) });

// options.verifyToken(token, req) -> { userId, username, sessionId } | null
function setupWebSocket(server, { verifyToken, getFoosball } = {}) {
  if (typeof verifyToken !== 'function') throw new Error('setupWebSocket requires verifyToken');
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/ws') return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');

    if (!token) { ws.close(4001, 'No token'); return; }

    const verified = verifyToken(token, req);
    if (verified?.blocked) { ws.close(4003, 'Blocked'); return; }
    if (!verified) { ws.close(4001, 'Invalid token'); return; }
    const user = { id: verified.userId, username: verified.username };

    ws.userId = user.id;
    ws.username = user.username;
    ws.sessionId = verified.sessionId || null;
    ws.isAlive = true;

    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id).add(ws);

    // Update last activity timestamp for user
    try {
      db.prepare("UPDATE users SET last_activity = datetime('now') WHERE id = ?").run(user.id);
    } catch (e) {}

    broadcastOnlineUsers();

    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'foosball' && raw.length < 512) {
          getFoosball?.().control(ws, msg);
          return;
        }
        const typingChatId = Number(msg.chatId);
        if (msg.type === 'typing' && Number.isInteger(typingChatId) && typingChatId > 0
          && db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(typingChatId, ws.userId)) {
          broadcastToChat(typingChatId, {
            type: 'typing', chatId: typingChatId,
            userId: ws.userId, username: ws.username,
          }, ws.userId);
        }
      } catch {}
    });

    ws.on('close', () => {
      if (ws.foosballId) getFoosball?.().disconnect(ws);
      const s = clients.get(user.id);
      if (s) { s.delete(ws); if (s.size === 0) { clients.delete(user.id); privacyService.markOffline(user.id); } }
      broadcastOnlineUsers();
    });
  });

  const heartbeat = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));

  return wss;
}

function recipientPayload(userId, data, chatId = data.chatId || data.message?.chat_id) {
  data = hiddenMessages.sanitizePayload(userId, data);
  if (!data) return null;
  const actorId = Number(data.actorId || data.actor?.id || data.userId || data.message?.user_id || data.call?.started_by || 0);
  const blocked = actorId > 0 && privacyService.isBlocked(Number(userId), actorId);
  if (blocked && (['typing', 'call_invite'].includes(data.type) || (data.type === 'chat_created' && data.is_invite))) return null;
  if (!['message', 'reaction', 'pins_updated'].includes(data.type) || !chatId) return data;
  const prefs = db.prepare('SELECT * FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, userId);
  return { ...data, suppress_alerts: blocked || isMuted(prefs),
    suppress_notifications: blocked || isMuted(prefs) || prefs?.notify_enabled === 0,
    suppress_sound: blocked || isMuted(prefs) || prefs?.sounds_enabled === 0 };
}

function broadcastToChat(chatId, data, excludeUserId) {
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId);
  for (const { user_id } of members) {
    if (user_id === excludeUserId) continue;
    sendToUser(user_id, data, chatId);
  }
}

function broadcastToChatAll(chatId, data) {
  broadcastToChat(chatId, data);
}

function broadcastOnlineUsers() {
  clients.forEach((conns, viewerId) => {
    const json = JSON.stringify(privacyService.snapshot(viewerId));
    conns.forEach(ws => { if (ws.readyState === 1) ws.send(json); });
  });
}

function sendToUser(userId, data, chatId) {
  const conns = clients.get(userId);
  if (conns) {
    const payload = recipientPayload(userId, data, chatId);
    if (!payload) return;
    const json = JSON.stringify(payload);
    conns.forEach(ws => { if (ws.readyState === 1) ws.send(json); });
  }
}

function sendToSession(userId, sessionId, data) {
  const conns = clients.get(Number(userId));
  if (!conns || !sessionId) return;
  const json = JSON.stringify(data);
  conns.forEach(ws => { if (ws.sessionId === sessionId && ws.readyState === 1) ws.send(json); });
}

// Close sockets authenticated by revoked sessions. includeLegacy also closes
// sockets opened with pre-session tokens (no sid).
function closeSessionSockets(userId, sessionIds = [], { includeLegacy = false } = {}) {
  const conns = clients.get(Number(userId));
  if (!conns) return 0;
  const ids = new Set(sessionIds.map(String));
  let closed = 0;
  [...conns].forEach((ws) => {
    const match = ws.sessionId ? ids.has(ws.sessionId) : includeLegacy;
    if (!match) return;
    closed += 1;
    try { ws.close(4001, 'Session revoked'); } catch {}
  });
  return closed;
}

module.exports = { privacyService, setupWebSocket, broadcastToChat, broadcastToChatAll, broadcastOnlineUsers, sendToUser, sendToSession, closeSessionSockets, clients };
