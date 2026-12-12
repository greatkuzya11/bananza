'use strict';

const MODES = new Set(['everyone', 'contacts', 'nobody']);
const DEFAULTS = Object.freeze({ online_visibility: 'contacts', last_seen_visibility: 'nobody' });

function initPrivacySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_privacy_settings (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      online_visibility TEXT NOT NULL DEFAULT 'contacts' CHECK(online_visibility IN ('everyone','contacts','nobody')),
      last_seen_visibility TEXT NOT NULL DEFAULT 'nobody' CHECK(last_seen_visibility IN ('everyone','contacts','nobody')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_presence (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      last_seen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_blocks (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(user_id, blocked_user_id), CHECK(user_id <> blocked_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_blocks_target ON user_blocks(blocked_user_id, user_id);
  `);
}

function createPrivacyService(db, { isOnline = () => false, now = () => new Date() } = {}) {
  const settings = db.prepare('SELECT online_visibility,last_seen_visibility FROM user_privacy_settings WHERE user_id=?');
  const blocks = db.prepare('SELECT 1 FROM user_blocks WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)');
  const related = db.prepare(`SELECT 1 FROM chat_members a JOIN chat_members b ON a.chat_id=b.chat_id
    JOIN chats c ON c.id=a.chat_id WHERE a.user_id=? AND b.user_id=?
    AND c.type IN ('private','group') AND COALESCE(c.is_notes,0)=0 AND COALESCE(c.is_document,0)=0 LIMIT 1`);
  const lastSeen = db.prepare('SELECT last_seen_at FROM user_presence WHERE user_id=?');
  const users = db.prepare('SELECT id FROM users WHERE COALESCE(is_ai_bot,0)=0 AND COALESCE(is_blocked,0)=0');

  function getSettings(userId) { return settings.get(userId) || { ...DEFAULTS }; }
  function isBlocked(a, b) { return a !== b && Boolean(blocks.get(a, b, b, a)); }
  function allowed(mode, viewer, subject) {
    if (viewer === subject) return true;
    if (isBlocked(viewer, subject)) return false;
    return mode === 'everyone' || (mode === 'contacts' && Boolean(related.get(viewer, subject)));
  }
  function present(viewerId, subjectId) {
    const viewer = Number(viewerId), subject = Number(subjectId);
    const prefs = getSettings(subject);
    const visible = allowed(prefs.online_visibility, viewer, subject);
    const online = visible ? Boolean(isOnline(subject)) : null;
    const seen = online !== true && allowed(prefs.last_seen_visibility, viewer, subject)
      ? lastSeen.get(subject)?.last_seen_at || null : null;
    return { user_id: subject, online, last_seen_at: seen };
  }
  function snapshot(viewerId) {
    const presence = users.all().map(({ id }) => present(viewerId, id));
    return { type: 'online', userIds: presence.filter(p => p.online === true).map(p => p.user_id), presence };
  }
  function updateSettings(userId, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid privacy settings');
    const current = getSettings(userId);
    const next = { ...current };
    for (const key of Object.keys(DEFAULTS)) {
      if (Object.hasOwn(input, key)) {
        if (!MODES.has(input[key])) throw new Error('Invalid privacy settings');
        next[key] = input[key];
      }
    }
    db.prepare(`INSERT INTO user_privacy_settings(user_id,online_visibility,last_seen_visibility) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET online_visibility=excluded.online_visibility,
      last_seen_visibility=excluded.last_seen_visibility, updated_at=datetime('now')`)
      .run(userId, next.online_visibility, next.last_seen_visibility);
    return next;
  }
  function markOffline(userId) {
    db.prepare(`INSERT INTO user_presence(user_id,last_seen_at) VALUES(?,?)
      ON CONFLICT(user_id) DO UPDATE SET last_seen_at=excluded.last_seen_at`).run(userId, now().toISOString());
  }
  function registerRoutes(app, auth, { changed = () => {}, sendToUser = () => {} } = {}) {
    app.get('/api/privacy', auth, (req, res) => res.json(getSettings(req.user.id)));
    app.get('/api/presence', auth, (req, res) => res.json(snapshot(req.user.id)));
    app.put('/api/privacy', auth, (req, res) => {
      try {
        const preferences = updateSettings(req.user.id, req.body);
        sendToUser(req.user.id, { type: 'privacy_updated', preferences });
        changed();
        res.json(preferences);
      } catch (error) { res.status(400).json({ error: error.message }); }
    });
  }
  return { getSettings, updateSettings, isBlocked, present, snapshot, markOffline, registerRoutes };
}

module.exports = { DEFAULTS, initPrivacySchema, createPrivacyService };
