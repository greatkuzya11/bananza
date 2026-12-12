'use strict';

const CONTACT_ERROR = Object.freeze({ error: 'Contact is unavailable', code: 'CONTACT_UNAVAILABLE' });

function createPersonalBlocksService(db, { privacy, changed = () => {} } = {}) {
  const memberPairs = db.prepare(`SELECT cm.user_id FROM chats c JOIN chat_members cm ON cm.chat_id=c.id
    WHERE c.id=? AND c.type='private' AND COALESCE(c.is_notes,0)=0 AND cm.user_id!=?`);
  const ownBlock = db.prepare('SELECT 1 FROM user_blocks WHERE user_id=? AND blocked_user_id=?');
  function isBlocked(a, b) { return privacy.isBlocked(Number(a), Number(b)); }
  function privateChatUnavailable(chatId, userId) {
    return memberPairs.all(Number(chatId), Number(userId)).some(row => isBlocked(userId, row.user_id));
  }
  function list(userId) {
    return db.prepare(`SELECT u.id,u.username,u.display_name,u.avatar_color,u.avatar_url,b.created_at
      FROM user_blocks b JOIN users u ON u.id=b.blocked_user_id WHERE b.user_id=? ORDER BY b.created_at DESC,u.id`)
      .all(userId);
  }
  function set(userId, targetId, blocked) {
    const target = Number(targetId);
    if (!Number.isInteger(target) || target <= 0 || target === Number(userId)) {
      const error = new Error('Invalid block target'); error.status = 400; throw error;
    }
    if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(target)) {
      const error = new Error('User not found'); error.status = 404; throw error;
    }
    if (blocked) db.prepare('INSERT OR IGNORE INTO user_blocks(user_id,blocked_user_id) VALUES(?,?)').run(userId, target);
    else db.prepare('DELETE FROM user_blocks WHERE user_id=? AND blocked_user_id=?').run(userId, target);
    changed(Number(userId), target, blocked);
    return { blocked_by_me: blocked, contact_unavailable: isBlocked(userId, target) };
  }

  // The same check runs before routing and again after asynchronous uploads.
  // Reading history, leaving a call and deleting one's own message remain available.
  function requestBlocked(req) {
    const path = req.path, method = req.method, uid = req.user?.id;
    if (!uid) return false;
    let match;
    if (method === 'POST' && path === '/api/chats/private') return isBlocked(uid, req.body?.targetUserId || 0);
    if (method === 'POST' && /^\/api\/chats\/\d+\/members$/.test(path)) return isBlocked(uid, req.body?.userId || 0);
    if (method === 'POST' && path === '/api/chats') {
      return (Array.isArray(req.body?.memberIds) ? req.body.memberIds : []).some(id => isBlocked(uid, id));
    }
    if (method === 'POST' && (match = path.match(/^\/api\/chats\/(\d+)\/(messages|voice-message|video-note|calls)$/))) {
      return privateChatUnavailable(match[1], uid);
    }
    if ((method === 'POST' || method === 'GET') && (match = path.match(/^\/api\/calls\/(\d+)\/(token|joined|external-link)$/))) {
      const call = db.prepare('SELECT chat_id FROM call_sessions WHERE id=?').get(Number(match[1]));
      return call ? privateChatUnavailable(call.chat_id, uid) : false;
    }
    if (method === 'POST' && (match = path.match(/^\/api\/messages\/(\d+)\/forward$/))) {
      return privateChatUnavailable(Number(req.body?.targetChatId) || 0, uid);
    }
    if ((method === 'PATCH' || method === 'POST') && (match = path.match(/^\/api\/messages\/(\d+)(?:\/(reactions|pin|poll-vote|poll-close|context-convert(?:\/restore-original)?|grok-image-risk-retry|poster))?$/))) {
      const message = db.prepare('SELECT chat_id FROM messages WHERE id=?').get(Number(match[1]));
      return message ? privateChatUnavailable(message.chat_id, uid) : false;
    }
    return false;
  }
  function registerRoutes(app, auth) {
    app.get('/api/blocks', auth, (req, res) => res.json({ users: list(req.user.id) }));
    app.get('/api/blocks/:userId', auth, (req, res) => {
      const id = Number(req.params.userId);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid block target' });
      res.json({ blocked_by_me: Boolean(ownBlock.get(req.user.id, id)) });
    });
    for (const [method, blocked] of [['put', true], ['delete', false]]) {
      app[method]('/api/blocks/:userId', auth, (req, res) => {
        try { res.json(set(req.user.id, req.params.userId, blocked)); }
        catch (error) { res.status(error.status || 500).json({ error: error.message }); }
      });
    }
  }
  return { isBlocked, privateChatUnavailable, list, set, requestBlocked, registerRoutes };
}
module.exports = { createPersonalBlocksService, CONTACT_ERROR };
