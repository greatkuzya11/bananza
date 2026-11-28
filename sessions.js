const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const SESSION_KINDS = new Set(['web', 'android', 'api']);
const DEFAULT_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const TOUCH_INTERVAL_MS = 60 * 1000;
const PRUNE_AFTER_DAYS = 30;
const SESSION_COOKIE_NAME = 'bz_sid';
const CLIENT_HEADER = 'x-bananza-client';
const USER_AGENT_MAX = 400;
const LABEL_MAX = 80;

function toSqlDate(date) {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function newSessionId() {
  return crypto.randomBytes(24).toString('hex');
}

function cleanText(value, max) {
  const text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

function requestIp(req) {
  return cleanText(req?.ip || req?.socket?.remoteAddress || '', 64);
}

function requestUserAgent(req) {
  return cleanText(req?.headers?.['user-agent'] || '', USER_AGENT_MAX);
}

function detectClientKind(req, fallback = 'web') {
  const header = String(req?.headers?.[CLIENT_HEADER] || '').trim().toLowerCase();
  if (header === 'android') return 'android';
  if (/BananzaAndroid\//.test(String(req?.headers?.['user-agent'] || ''))) return 'android';
  return SESSION_KINDS.has(fallback) ? fallback : 'web';
}

// Small, dependency-free User-Agent summary for the device list.
function describeUserAgent(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return { browser: '', os: '' };
  let os = '';
  if (/Android/i.test(ua)) {
    const version = /Android\s+([\d.]+)/i.exec(ua)?.[1];
    os = version ? `Android ${version}` : 'Android';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    os = /iPad/i.test(ua) ? 'iPadOS' : 'iOS';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }
  let browser = '';
  if (/BananzaAndroid\//.test(ua)) browser = 'BananZa Android';
  else if (/; wv\)/i.test(ua)) browser = 'WebView';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/YaBrowser\//i.test(ua)) browser = 'Yandex Browser';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) || /CriOS\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/node|undici|curl|python|okhttp|axios/i.test(ua)) browser = ua.split(/[\s/]/)[0];
  return { browser, os };
}

function parseCookies(header) {
  const result = {};
  String(header || '').split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index <= 0) return;
    const name = part.slice(0, index).trim();
    if (!name || Object.prototype.hasOwnProperty.call(result, name)) return;
    const raw = part.slice(index + 1).trim();
    try {
      result[name] = decodeURIComponent(raw);
    } catch {
      result[name] = raw;
    }
  });
  return result;
}

function serializeCookie(name, value, { maxAgeSeconds = null, secure = false, path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeSeconds !== null) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function appendSetCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) res.setHeader('Set-Cookie', cookie);
  else res.setHeader('Set-Cookie', [].concat(existing, cookie));
}

function createSessionService({ db, jwtSecret, onSessionsRevoked = null } = {}) {
  if (!db) throw new Error('createSessionService requires db');
  if (!jwtSecret) throw new Error('createSessionService requires jwtSecret');

  const insertSessionStmt = db.prepare(`
    INSERT INTO user_sessions(id, user_id, kind, label, user_agent, ip, expires_at)
    VALUES(?,?,?,?,?,?,?)
  `);
  const sessionByIdStmt = db.prepare('SELECT * FROM user_sessions WHERE id=?');
  const userAuthStateStmt = db.prepare('SELECT id, is_blocked, COALESCE(sessions_valid_after,0) AS sessions_valid_after FROM users WHERE id=?');
  const touchSessionStmt = db.prepare("UPDATE user_sessions SET last_seen_at=datetime('now'), ip=COALESCE(?, ip) WHERE id=?");
  const listSessionsStmt = db.prepare(`
    SELECT id, kind, label, user_agent, ip, created_at, last_seen_at, expires_at
    FROM user_sessions
    WHERE user_id=? AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > datetime('now'))
    ORDER BY last_seen_at DESC, created_at DESC
  `);
  const revokeOneStmt = db.prepare(`
    UPDATE user_sessions SET revoked_at=datetime('now'), revoked_reason=?
    WHERE id=? AND user_id=? AND revoked_at IS NULL
  `);
  const activeIdsForUserStmt = db.prepare('SELECT id FROM user_sessions WHERE user_id=? AND revoked_at IS NULL');
  const revokeAllStmt = db.prepare(`
    UPDATE user_sessions SET revoked_at=datetime('now'), revoked_reason=?
    WHERE user_id=? AND revoked_at IS NULL AND id IS NOT ?
  `);
  const bumpValidAfterStmt = db.prepare('UPDATE users SET sessions_valid_after=? WHERE id=?');
  const pruneStmt = db.prepare(`
    DELETE FROM user_sessions
    WHERE (revoked_at IS NOT NULL AND revoked_at < datetime('now', ?))
       OR (expires_at IS NOT NULL AND expires_at < datetime('now', ?))
  `);

  const lastTouch = new Map();

  function createSession(user, {
    kind = 'web',
    req = null,
    ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
    label = null,
  } = {}) {
    const userId = Number(user?.id);
    if (!Number.isInteger(userId) || userId <= 0) throw new Error('Invalid user for session');
    const sessionKind = SESSION_KINDS.has(kind) ? kind : 'web';
    const neverExpires = ttlSeconds === null;
    const ttl = neverExpires ? null : Math.max(60, Math.floor(Number(ttlSeconds) || DEFAULT_SESSION_TTL_SECONDS));
    const id = newSessionId();
    const expiresAt = neverExpires ? null : toSqlDate(new Date(Date.now() + ttl * 1000));
    insertSessionStmt.run(
      id,
      userId,
      sessionKind,
      cleanText(label, LABEL_MAX),
      requestUserAgent(req),
      requestIp(req),
      expiresAt,
    );
    const options = neverExpires ? {} : { expiresIn: ttl };
    const token = jwt.sign({ id: userId, username: user.username, sid: id }, jwtSecret, options);
    return { token, sessionId: id, expiresAt, ttlSeconds: ttl };
  }

  function touch(sessionId, req) {
    const now = Date.now();
    const previous = lastTouch.get(sessionId) || 0;
    if (now - previous < TOUCH_INTERVAL_MS) return;
    lastTouch.set(sessionId, now);
    try { touchSessionStmt.run(req ? requestIp(req) : null, sessionId); } catch {}
  }

  // Returns { userId, username, sessionId, legacy } or null.
  // With reportBlocked, a validly signed token of a blocked user yields { blocked: true }.
  function verifyAccessToken(token, { req = null, touchSession = true, reportBlocked = false } = {}) {
    if (!token || typeof token !== 'string') return null;
    let payload;
    try {
      payload = jwt.verify(token, jwtSecret);
    } catch {
      return null;
    }
    const userId = Number(payload?.id);
    if (!Number.isInteger(userId) || userId <= 0) return null;
    const user = userAuthStateStmt.get(userId);
    if (!user) return null;
    if (user.is_blocked) return reportBlocked ? { blocked: true, userId } : null;
    const sid = typeof payload.sid === 'string' ? payload.sid : '';
    if (!sid) {
      // Legacy token issued before sessions existed: valid until it expires,
      // unless the user has since revoked all sessions.
      const issuedAt = Number(payload.iat || 0);
      if (Number(user.sessions_valid_after || 0) > 0 && issuedAt <= Number(user.sessions_valid_after)) return null;
      return { userId, username: payload.username || '', sessionId: null, legacy: true };
    }
    const session = sessionByIdStmt.get(sid);
    if (!session || Number(session.user_id) !== userId || session.revoked_at) return null;
    if (session.expires_at && Date.parse(`${session.expires_at.replace(' ', 'T')}Z`) <= Date.now()) return null;
    if (touchSession) touch(sid, req);
    return { userId, username: payload.username || '', sessionId: sid, legacy: false };
  }

  function bearerToken(req) {
    const header = req?.headers?.authorization;
    if (!header || !header.startsWith('Bearer ')) return '';
    return header.slice(7);
  }

  function cookieToken(req) {
    return parseCookies(req?.headers?.cookie)[SESSION_COOKIE_NAME] || '';
  }

  function verifyRequestCookie(req) {
    return verifyAccessToken(cookieToken(req), { req });
  }

  function notifyRevoked(userId, sessionIds, reason, { allLegacy = false } = {}) {
    sessionIds.forEach((id) => lastTouch.delete(id));
    if (typeof onSessionsRevoked !== 'function') return;
    try {
      onSessionsRevoked({ userId: Number(userId), sessionIds, reason, allLegacy });
    } catch (error) {
      console.warn('[sessions] revoke hook failed:', error?.message || error);
    }
  }

  function revokeSession(userId, sessionId, reason = 'user') {
    const changed = revokeOneStmt.run(cleanText(reason, 40), String(sessionId || ''), Number(userId)).changes;
    if (changed) notifyRevoked(userId, [String(sessionId)], reason);
    return changed > 0;
  }

  function revokeAllForUser(userId, { exceptSessionId = null, reason = 'user' } = {}) {
    const uid = Number(userId);
    const keep = exceptSessionId ? String(exceptSessionId) : null;
    const ids = activeIdsForUserStmt.all(uid).map((row) => row.id).filter((id) => id !== keep);
    db.transaction(() => {
      revokeAllStmt.run(cleanText(reason, 40), uid, keep);
      bumpValidAfterStmt.run(nowSeconds(), uid);
    })();
    notifyRevoked(uid, ids, reason, { allLegacy: true });
    return ids.length;
  }

  function getSession(sessionId) {
    return sessionId ? sessionByIdStmt.get(String(sessionId)) || null : null;
  }

  function listSessions(userId, { currentSessionId = null } = {}) {
    return listSessionsStmt.all(Number(userId)).map((row) => {
      const device = describeUserAgent(row.user_agent);
      return {
        id: row.id,
        kind: row.kind,
        label: row.label || '',
        browser: device.browser,
        os: device.os,
        ip: row.ip || '',
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
        expires_at: row.expires_at,
        current: Boolean(currentSessionId && row.id === currentSessionId),
      };
    });
  }

  function prune() {
    try {
      const window = `-${PRUNE_AFTER_DAYS} days`;
      return pruneStmt.run(window, window).changes;
    } catch {
      return 0;
    }
  }

  function setSessionCookie(req, res, token, ttlSeconds = DEFAULT_SESSION_TTL_SECONDS) {
    appendSetCookie(res, serializeCookie(SESSION_COOKIE_NAME, token, {
      maxAgeSeconds: ttlSeconds === null ? DEFAULT_SESSION_TTL_SECONDS : ttlSeconds,
      secure: Boolean(req?.secure),
    }));
  }

  function clearSessionCookie(req, res) {
    appendSetCookie(res, serializeCookie(SESSION_COOKIE_NAME, '', {
      maxAgeSeconds: 0,
      secure: Boolean(req?.secure),
    }));
  }

  return {
    createSession,
    verifyAccessToken,
    verifyRequestCookie,
    bearerToken,
    cookieToken,
    revokeSession,
    revokeAllForUser,
    getSession,
    listSessions,
    prune,
    setSessionCookie,
    clearSessionCookie,
    detectClientKind,
  };
}

module.exports = {
  createSessionService,
  describeUserAgent,
  parseCookies,
  serializeCookie,
  appendSetCookie,
  detectClientKind,
  SESSION_COOKIE_NAME,
  DEFAULT_SESSION_TTL_SECONDS,
};
