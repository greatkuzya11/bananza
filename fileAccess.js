const { parseCookies, serializeCookie, appendSetCookie } = require('./sessions');

const ACCESS_MODES = new Set(['off', 'audit', 'enforce']);
const DEFAULT_ACCESS_MODE = 'audit';
const DOCUMENT_GUEST_COOKIE_NAME = 'bz_doc_guest';
const DOCUMENT_GUEST_COOKIE_MAX_TOKENS = 5;
const DOCUMENT_GUEST_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const DOCUMENT_GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

function normalizeAccessMode(value) {
  const mode = String(value || '').trim().toLowerCase();
  return ACCESS_MODES.has(mode) ? mode : DEFAULT_ACCESS_MODE;
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function columnExists(db, table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
  } catch {
    return false;
  }
}

// Decides who may download files from uploads/. Files are reachable when the
// viewer uploaded them, or when they are attached to something inside a chat
// the viewer belongs to. Document guests reach images of their document only.
function createFileAccess({ db, sessionService, mode = DEFAULT_ACCESS_MODE, log = console } = {}) {
  if (!db) throw new Error('createFileAccess requires db');
  if (!sessionService) throw new Error('createFileAccess requires sessionService');
  const accessMode = normalizeAccessMode(mode);

  let memberFileStmt = null;
  let guestFileStmt = null;
  let backgroundStmt = null;

  // Prepared lazily: feature schemas (voice, calls) are created after db.js loads.
  function statements() {
    if (memberFileStmt) return;
    const visibleMessage = tableExists(db, 'user_hidden_messages')
      ? ' AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=@userId AND uh.message_id=m.id)' : '';
    const clauses = [
      `EXISTS (SELECT 1 FROM messages m
        JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=@userId
        WHERE m.file_id=@fileId AND COALESCE(m.is_deleted,0)=0${visibleMessage})`,
    ];
    if (tableExists(db, 'message_attachments')) {
      clauses.push(`EXISTS (SELECT 1 FROM message_attachments a
        JOIN messages m ON m.id=a.message_id
        JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=@userId
        WHERE a.file_id=@fileId AND COALESCE(m.is_deleted,0)=0${visibleMessage})`);
    }
    if (tableExists(db, 'document_assets')) {
      clauses.push(`EXISTS (SELECT 1 FROM document_assets da
        JOIN chat_members cm ON cm.chat_id=da.chat_id AND cm.user_id=@userId
        WHERE da.file_id=@fileId)`);
    }
    if (tableExists(db, 'voice_messages') && columnExists(db, 'voice_messages', 'transcription_file_id')) {
      clauses.push(`EXISTS (SELECT 1 FROM voice_messages vm
        JOIN messages m ON m.id=vm.message_id
        JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=@userId
        WHERE vm.transcription_file_id=@fileId AND COALESCE(m.is_deleted,0)=0${visibleMessage})`);
    }
    if (tableExists(db, 'call_artifact_runs') && tableExists(db, 'call_sessions')) {
      clauses.push(`EXISTS (SELECT 1 FROM call_artifact_runs r
        JOIN call_sessions s ON s.id=r.call_id
        JOIN chat_members cm ON cm.chat_id=s.chat_id AND cm.user_id=@userId
        WHERE r.file_id=@fileId)`);
    }
    memberFileStmt = db.prepare(`SELECT ${clauses.join(' OR ')} AS allowed`);
    guestFileStmt = tableExists(db, 'document_assets') && tableExists(db, 'documents')
      ? db.prepare(`
        SELECT 1 FROM document_assets da
        JOIN documents d ON d.chat_id=da.chat_id
        WHERE da.file_id=? AND d.invite_token=?
        LIMIT 1
      `)
      : null;
    backgroundStmt = db.prepare(`
      SELECT 1 FROM chats c
      JOIN chat_members cm ON cm.chat_id=c.id AND cm.user_id=?
      WHERE c.background_url=?
      LIMIT 1
    `);
  }

  const userStmt = db.prepare('SELECT id, is_admin, is_blocked FROM users WHERE id=?');

  // Media elements cannot send Authorization headers, so the session cookie is
  // the primary credential; Bearer covers API and native clients.
  function viewerFromRequest(req) {
    const verified = sessionService.verifyRequestCookie(req)
      || sessionService.verifyAccessToken(sessionService.bearerToken(req), { req });
    if (!verified) return null;
    const user = userStmt.get(verified.userId);
    if (!user || user.is_blocked) return null;
    return { id: Number(user.id), isAdmin: Boolean(user.is_admin) };
  }

  function guestTokensFromRequest(req) {
    const raw = parseCookies(req?.headers?.cookie)[DOCUMENT_GUEST_COOKIE_NAME] || '';
    return raw.split('.').filter((token) => DOCUMENT_GUEST_TOKEN_RE.test(token));
  }

  function canUserAccessFile(viewer, file) {
    if (!viewer || !file) return false;
    if (viewer.isAdmin) return true;
    if (Number(file.uploaded_by) === viewer.id) return true;
    statements();
    return Boolean(memberFileStmt.get({ userId: viewer.id, fileId: Number(file.id) })?.allowed);
  }

  function canGuestAccessFile(guestTokens, file) {
    if (!file || !guestTokens.length) return false;
    statements();
    if (!guestFileStmt) return false;
    return guestTokens.some((token) => Boolean(guestFileStmt.get(Number(file.id), token)));
  }

  function canAccessFile(req, file) {
    const viewer = viewerFromRequest(req);
    if (canUserAccessFile(viewer, file)) return { allowed: true, viewer };
    if (canGuestAccessFile(guestTokensFromRequest(req), file)) return { allowed: true, viewer, guest: true };
    return { allowed: false, viewer };
  }

  function canAccessBackground(req, backgroundUrl) {
    const viewer = viewerFromRequest(req);
    if (!viewer) return { allowed: false, viewer };
    if (viewer.isAdmin) return { allowed: true, viewer };
    statements();
    return { allowed: Boolean(backgroundStmt.get(viewer.id, backgroundUrl)), viewer };
  }

  // Returns true when the request may proceed. In audit mode denials are
  // logged but still served, so unknown consumers show up before enforcement.
  function decide(req, res, result, details = {}) {
    if (accessMode === 'off' || result.allowed) return true;
    const entry = {
      mode: accessMode,
      path: String(req.originalUrl || req.url || '').slice(0, 300),
      user_id: result.viewer?.id || null,
      ...details,
    };
    try { log.warn?.('[uploads] access denied', JSON.stringify(entry)); } catch {}
    if (accessMode === 'audit') return true;
    res.status(404).json({ error: 'Not found' });
    return false;
  }

  function authorizeFile(req, res, file) {
    if (accessMode === 'off') return true;
    return decide(req, res, canAccessFile(req, file), { file_id: Number(file?.id) || null });
  }

  function authorizeBackground(req, res, backgroundUrl) {
    if (accessMode === 'off') return true;
    return decide(req, res, canAccessBackground(req, backgroundUrl), { background: backgroundUrl });
  }

  function rememberDocumentGuest(req, res, token) {
    if (!DOCUMENT_GUEST_TOKEN_RE.test(String(token || ''))) return;
    const tokens = [token, ...guestTokensFromRequest(req).filter((value) => value !== token)]
      .slice(0, DOCUMENT_GUEST_COOKIE_MAX_TOKENS);
    appendSetCookie(res, serializeCookie(DOCUMENT_GUEST_COOKIE_NAME, tokens.join('.'), {
      maxAgeSeconds: DOCUMENT_GUEST_COOKIE_MAX_AGE_SECONDS,
      secure: Boolean(req?.secure),
      path: '/uploads',
    }));
  }

  function cacheControl() {
    return accessMode === 'off'
      ? 'public, max-age=31536000, immutable'
      : 'private, max-age=31536000, immutable';
  }

  return {
    mode: accessMode,
    canAccessFile,
    canAccessBackground,
    canUserAccessFile,
    authorizeFile,
    authorizeBackground,
    rememberDocumentGuest,
    cacheControl,
  };
}

module.exports = {
  createFileAccess,
  normalizeAccessMode,
  DOCUMENT_GUEST_COOKIE_NAME,
};
