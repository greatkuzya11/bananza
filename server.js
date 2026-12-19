const { installLogging, httpLogging } = require('./logging');
const logger = installLogging();
require('dotenv').config();
require('./networkSafety').installNetworkSafety();

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');

const {
  deleteVideoPoster,
  getVideoPosterPath,
  hasVideoPoster,
  isSupportedVideoPosterMime,
  saveVideoPosterFromBuffer,
  saveVideoPosterFromPath,
} = require('./videoPosters');
const {
  GENERAL_UPLOAD_LIMIT_BYTES,
  GENERAL_UPLOAD_LIMIT_LABEL,
  classifyUpload,
  isPreviewableFileType,
  normalizeMimeType,
} = require('./uploadUtils');
const { createBackupFeature, applyPendingRestoreOnStartup } = require('./backup');

const ROOT_DIR = __dirname;
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

applyPendingRestoreOnStartup({
  rootDir: ROOT_DIR,
  uploadsDir: UPLOADS_DIR,
});

const db = require('./db');
const { privacyService, broadcastOnlineUsers, setupWebSocket, broadcastToChatAll, sendToUser, sendToSession, closeSessionSockets, clients } = require('./websocket');
const { createSessionService } = require('./sessions');
const { createFileAccess } = require('./fileAccess');
const { extractUrls, fetchPreview } = require('./linkPreview');
const { createVoiceFeature } = require('./voice');
const { createWeatherFeature } = require('./weather');
const { createMapFeature, locationPayload, normalizeMessageLocation } = require('./maps');
const { createForwardingFeature } = require('./forwarding');
const { createMessageCopyService } = require('./messageCopy');
const { createPushFeature } = require('./push');
const { computeMute, isMuted } = require('./notificationPolicy');
const { createPersonalBlocksService, CONTACT_ERROR } = require('./personalBlocks');
const { createHiddenMessagesService } = require('./hiddenMessages');
const hiddenMessages = createHiddenMessagesService(db);
const { createSoundSettingsFeature } = require('./soundSettings');
const { createAiBotFeature } = require('./ai');
const { createAiInitiativeFeature } = require('./ai/initiative');
const { createChatFoldersFeature } = require('./chatFolders');
const { createCallFeature } = require('./calls');
const { createDocumentsFeature } = require('./documents');
const { createPollService, POLL_CLOSE_PRESETS, toDbDate } = require('./polls');
const { createMessageActionsService } = require('./messageActions');
const { createVideoNoteFeature } = require('./videoNotes');
const { createVideoNoteStorage } = require('./videoNotes/storage');
const { createTelegramTranscriptionFeature } = require('./telegramTranscription');
const { extractMentionTokens } = require('./mentionTokens');
const { createChatRoles, MEMBER_PERMISSION_COLUMNS } = require('./chatRoles');

// JWT Secret
const SECRET_PATH = path.join(__dirname, '.secret');
let JWT_SECRET;
if (fs.existsSync(SECRET_PATH)) {
  JWT_SECRET = fs.readFileSync(SECRET_PATH, 'utf8').trim();
} else {
  JWT_SECRET = crypto.randomBytes(64).toString('hex');
  fs.writeFileSync(SECRET_PATH, JWT_SECRET, { mode: 0o600 });
}

// Express setup
const app = express();
app.set('trust proxy', 1);
app.use(httpLogging(logger));
const server = http.createServer(app);
const disableSessionPushStmt = db.prepare(`
  UPDATE push_subscriptions
  SET disabled_at=datetime('now'), last_error='session_revoked', updated_at=datetime('now')
  WHERE user_id=? AND session_id=? AND disabled_at IS NULL
`);
const disableUnboundPushStmt = db.prepare(`
  UPDATE push_subscriptions
  SET disabled_at=datetime('now'), last_error='session_revoked', updated_at=datetime('now')
  WHERE user_id=? AND session_id IS NULL AND disabled_at IS NULL
`);
const sessionService = createSessionService({
  db,
  jwtSecret: JWT_SECRET,
  onSessionsRevoked: ({ userId, sessionIds, reason, allLegacy }) => {
    for (const sessionId of sessionIds) {
      disableSessionPushStmt.run(userId, sessionId);
      sendToSession(userId, sessionId, { type: 'session_revoked', reason });
    }
    closeSessionSockets(userId, sessionIds, { includeLegacy: allLegacy });
    if (allLegacy) disableUnboundPushStmt.run(userId);
  },
});
sessionService.prune();
const fileAccess = createFileAccess({
  db,
  sessionService,
  mode: process.env.UPLOADS_ACCESS_MODE,
});
setInterval(() => sessionService.prune(), 6 * 60 * 60 * 1000).unref();
setupWebSocket(server, { verifyToken: (token, req) => sessionService.verifyAccessToken(token, { req, reportBlocked: true }) });

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf) => {
    if (req.originalUrl === '/api/livekit/webhook') {
      req.rawBody = Buffer.from(buf);
    }
  },
}));
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/vendor/livekit-client.umd.js', (_req, res) => {
  try {
    res.type('application/javascript').sendFile(require.resolve('livekit-client'));
  } catch {
    res.status(404).end();
  }
});

// Uploads
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const AVATARS_DIR = path.join(UPLOADS_DIR, 'avatars');
if (!fs.existsSync(AVATARS_DIR)) fs.mkdirSync(AVATARS_DIR, { recursive: true });

const BACKGROUNDS_DIR = path.join(UPLOADS_DIR, 'backgrounds');
if (!fs.existsSync(BACKGROUNDS_DIR)) fs.mkdirSync(BACKGROUNDS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (_req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname).toLowerCase()),
});
const upload = multer({
  storage,
  limits: { fileSize: GENERAL_UPLOAD_LIMIT_BYTES },
});
const videoPosterUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const AVATAR_MIME = { 'image/jpeg': true, 'image/png': true, 'image/webp': true };
const avatarStorage = multer.diskStorage({
  destination: AVATARS_DIR,
  filename: (_req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname).toLowerCase()),
});
const avatarUpload = multer({
  storage: avatarStorage, limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (AVATAR_MIME[file.mimetype]) cb(null, true);
    else cb(new Error('Only JPG, PNG, WebP allowed'));
  },
});

// Background storage (separate from general uploads)
const backgroundStorage = multer.diskStorage({
  destination: BACKGROUNDS_DIR,
  filename: (_req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname).toLowerCase()),
});
const backgroundUpload = multer({
  storage: backgroundStorage, limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (AVATAR_MIME[file.mimetype]) cb(null, true);
    else cb(new Error('Only JPG, PNG, WebP allowed'));
  },
});

// Rate limiters
const authLimiter = rateLimit({
  windowMs: 60_000,
  max: process.env.BANANZA_TEST_MOCKS === '1' ? 200 : 10,
  message: { error: 'Too many attempts' },
});
const msgLimiter  = rateLimit({ windowMs: 60_000, max: 60, message: { error: 'Too many messages' } });
const upLimiter   = rateLimit({ windowMs: 60_000, max: 20, message: { error: 'Too many uploads' } });

// Auth middleware
const AVATAR_COLORS = ['#e17076','#7bc862','#e5ca77','#65aadd','#a695e7','#ee7aae','#6ec9cb','#faa774','#9b2f4a','#7f8f2f','#2f5d9b','#5f3f8f','#9a5a2f','#6f7b8a','#2fae8f','#4b5563'];
const appearanceCatalog = require('./public/js/appearance');
const UI_THEMES = new Set(appearanceCatalog.themeIds);
const UI_VISUAL_MODES = new Set(appearanceCatalog.modeIds);
const POLL_STYLES = new Set(['pulse', 'stack', 'orbit']);
const UI_MODAL_ANIMATIONS = new Set(['soft', 'lift', 'zoom', 'slide', 'fade', 'none']);
const UI_MODAL_ANIMATION_SPEED_DEFAULT = 8;
const UI_MODAL_ANIMATION_SPEED_MIN = 1;
const UI_MODAL_ANIMATION_SPEED_MAX = 10;
const UI_MOBILE_FONT_SIZE_DEFAULT = 5;
const UI_MOBILE_FONT_SIZE_MIN = 1;
const UI_MOBILE_FONT_SIZE_MAX = 10;
const UI_LANGUAGES = new Set(['ru', 'en']);
const UI_LANGUAGE_DEFAULT = 'ru';
const PROFILE_STATUS_KEYS = new Set(['', 'available', 'busy', 'dnd', 'away', 'working', 'resting', 'custom']);
const PROFILE_STATUS_CUSTOM_MAX = 48;
const RECENT_EMOJI_LIMIT = 32;
const API_TOKEN_DEFAULT_SECONDS = 30 * 24 * 60 * 60;
const API_TOKEN_MIN_SECONDS = 60;
const API_TOKEN_MAX_SECONDS = 10 * 365 * 24 * 60 * 60;
const USER_PUBLIC_FIELDS = 'id,username,display_name,is_admin,is_blocked,avatar_color,avatar_url,profile_status_key,profile_status_text,ui_theme,ui_visual_mode,ui_modal_animation,ui_modal_animation_speed,ui_mobile_font_size,ui_language,ui_show_chat_folder_strip_in_all_chats';
const USER_REALTIME_FIELDS = `${USER_PUBLIC_FIELDS},is_ai_bot`;
const POLL_MAX_OPTIONS = 10;
const POLL_MIN_OPTIONS = 2;

function normalizeModalAnimationSpeed(speed) {
  const next = Math.round(Number(speed));
  if (!Number.isFinite(next)) return UI_MODAL_ANIMATION_SPEED_DEFAULT;
  return Math.min(UI_MODAL_ANIMATION_SPEED_MAX, Math.max(UI_MODAL_ANIMATION_SPEED_MIN, next));
}

function normalizeMobileFontSize(size) {
  const next = Math.round(Number(size));
  if (!Number.isFinite(next)) return UI_MOBILE_FONT_SIZE_DEFAULT;
  return Math.min(UI_MOBILE_FONT_SIZE_MAX, Math.max(UI_MOBILE_FONT_SIZE_MIN, next));
}

function normalizeUiLanguage(language) {
  const next = String(language || '').trim().toLowerCase();
  return UI_LANGUAGES.has(next) ? next : UI_LANGUAGE_DEFAULT;
}

function normalizeProfileStatusInput(rawKey, rawText, { strict = false } = {}) {
  const key = String(rawKey || '').trim().toLowerCase();
  if (!PROFILE_STATUS_KEYS.has(key)) {
    if (strict) {
      const error = new Error('Unknown profile status');
      error.status = 400;
      throw error;
    }
    return { key: '', text: '' };
  }

  if (key === 'custom') {
    const text = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!text) {
      if (!strict) return { key: '', text: '' };
      const error = new Error('Custom status is required');
      error.status = 400;
      throw error;
    }
    if (text.length > PROFILE_STATUS_CUSTOM_MAX) {
      if (!strict) return { key, text: text.slice(0, PROFILE_STATUS_CUSTOM_MAX) };
      const error = new Error('Custom status too long');
      error.status = 400;
      throw error;
    }
    return { key, text };
  }

  return { key, text: '' };
}

function boolValue(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1') return true;
  if (value === 0 || value === '0') return false;
  return !!fallback;
}

function normalizePollOptionText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function normalizePollPayload(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const style = typeof input.style === 'string' && input.style.trim()
    ? input.style.trim()
    : 'pulse';
  if (!POLL_STYLES.has(style)) {
    const error = new Error('Unknown poll style');
    error.status = 400;
    throw error;
  }
  const rawOptions = Array.isArray(input.options) ? input.options : [];
  const options = rawOptions.map(normalizePollOptionText).filter(Boolean);
  if (options.length < POLL_MIN_OPTIONS || options.length > POLL_MAX_OPTIONS) {
    const error = new Error(`Poll must have ${POLL_MIN_OPTIONS}-${POLL_MAX_OPTIONS} options`);
    error.status = 400;
    throw error;
  }
  const normalizedKeys = options.map((option) => option.toLowerCase());
  if (new Set(normalizedKeys).size !== normalizedKeys.length) {
    const error = new Error('Poll options must be unique');
    error.status = 400;
    throw error;
  }
  const closePreset = typeof input.close_preset === 'string' && input.close_preset.trim()
    ? input.close_preset.trim()
    : null;
  if (closePreset && !Object.prototype.hasOwnProperty.call(POLL_CLOSE_PRESETS, closePreset)) {
    const error = new Error('Unknown poll close preset');
    error.status = 400;
    throw error;
  }
  const closesAt = closePreset ? toDbDate(Date.now() + POLL_CLOSE_PRESETS[closePreset]) : null;
  return {
    style,
    options,
    allows_multiple: boolValue(input.allows_multiple, false),
    show_voters: boolValue(input.show_voters, false),
    close_preset: closePreset,
    closes_at: closesAt,
  };
}

function normalizeAiResponseModeHint(value) {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'auto' || mode === 'text' || mode === 'image' || mode === 'document') return mode;
  return null;
}

function normalizeAiDocumentFormatHint(value) {
  const format = String(value || '').trim().toLowerCase();
  if (format === 'md' || format === 'txt') return format;
  return null;
}

function publicUser(u) {
  const profileStatus = normalizeProfileStatusInput(u.profile_status_key, u.profile_status_text);
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    is_admin: u.is_admin,
    is_blocked: u.is_blocked,
    avatar_color: u.avatar_color,
    avatar_url: u.avatar_url,
    profile_status_key: profileStatus.key,
    profile_status_text: profileStatus.text,
    ui_theme: UI_THEMES.has(u.ui_theme) ? u.ui_theme : 'bananza',
    ui_visual_mode: UI_VISUAL_MODES.has(u.ui_visual_mode) ? u.ui_visual_mode : 'classic',
    ui_modal_animation: UI_MODAL_ANIMATIONS.has(u.ui_modal_animation) ? u.ui_modal_animation : 'soft',
    ui_modal_animation_speed: normalizeModalAnimationSpeed(u.ui_modal_animation_speed),
    ui_mobile_font_size: normalizeMobileFontSize(u.ui_mobile_font_size),
    ui_language: normalizeUiLanguage(u.ui_language),
    ui_show_chat_folder_strip_in_all_chats: boolValue(u.ui_show_chat_folder_strip_in_all_chats, false),
  };
}

function apiTokenError(message = 'Invalid token lifetime') {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeApiTokenLifetime(input = {}) {
  const neverExpires = boolValue(input?.neverExpires, false);
  if (neverExpires) return { neverExpires: true, expiresInSeconds: null };
  if (!Object.prototype.hasOwnProperty.call(input || {}, 'expiresInSeconds')
    || input.expiresInSeconds === null
    || input.expiresInSeconds === '') {
    return { neverExpires: false, expiresInSeconds: API_TOKEN_DEFAULT_SECONDS };
  }
  const seconds = Number(input.expiresInSeconds);
  if (!Number.isInteger(seconds)) throw apiTokenError();
  if (seconds < API_TOKEN_MIN_SECONDS || seconds > API_TOKEN_MAX_SECONDS) throw apiTokenError();
  return { neverExpires: false, expiresInSeconds: seconds };
}

function issueApiTokenForUser(user, lifetime, { req = null, label = null } = {}) {
  const { token, sessionId } = sessionService.createSession(user, {
    kind: 'api',
    req,
    ttlSeconds: lifetime.neverExpires ? null : lifetime.expiresInSeconds,
    label: label || 'API token',
  });
  const decoded = jwt.decode(token) || {};
  return {
    token,
    session_id: sessionId,
    token_type: 'Bearer',
    expires_in_seconds: lifetime.neverExpires ? null : lifetime.expiresInSeconds,
    expires_at: decoded.exp ? new Date(decoded.exp * 1000).toISOString() : null,
    never_expires: Boolean(lifetime.neverExpires),
    user: publicUser(user),
  };
}

function apiTokenLabel(value) {
  return typeof value === 'string' ? value.trim().slice(0, 80) || null : null;
}

// Creates a revocable session for an interactive login and sets the media cookie.
function startUserSession(req, res, user) {
  const { token, ttlSeconds } = sessionService.createSession(user, {
    kind: sessionService.detectClientKind(req),
    req,
  });
  sessionService.setSessionCookie(req, res, token, ttlSeconds);
  return token;
}

function realtimeUser(u) {
  return {
    ...publicUser(u),
    is_ai_bot: Number(u?.is_ai_bot) || 0,
  };
}

const personalBlocks = createPersonalBlocksService(db, {
  privacy: privacyService,
  changed: (userId, targetId, blocked) => {
    if (blocked) { callFeature?.endPrivateCallsBetween(userId, targetId); billiards.reconcile(); }
    sendToUser(userId, { type: 'personal_blocks_updated' });
    for (const id of [userId, targetId]) sendChatListUpdated(id, { reason: 'contact_policy' });
    broadcastOnlineUsers();
  },
});

function auth(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const verified = sessionService.verifyAccessToken(h.slice(7), { req, reportBlocked: true });
    if (verified?.blocked) return res.status(403).json({ error: 'Blocked' });
    if (!verified) return res.status(401).json({ error: 'Invalid token' });
    const u = db.prepare(`SELECT ${USER_PUBLIC_FIELDS}, can_add_bots_to_chats FROM users WHERE id=?`).get(verified.userId);
    if (!u || u.is_blocked) return res.status(403).json({ error: 'Blocked' });
    req.authSessionId = verified.sessionId;
    req.authLegacyToken = verified.legacy;
    const user = publicUser(u);
    Object.defineProperty(user, 'can_add_bots_to_chats', {
      value: Number(u.can_add_bots_to_chats) || 0,
      enumerable: false,
      configurable: true,
      writable: true,
    });
    req.user = user;
    req.enforceCommunication = () => {
      if (!personalBlocks.requestBlocked(req)) return true;
      res.status(403).json(CONTACT_ERROR);
      return false;
    };
    if (!req.enforceCommunication()) return;
    const targetMessage = req.path.match(/^\/api\/messages\/(\d+)(?:\/|$)/);
    if (targetMessage && hiddenMessages.isHidden(user.id, Number(targetMessage[1]))) return res.status(404).json({ error: 'Message not found' });
    const json = res.json.bind(res);
    res.json = value => json(hiddenMessages.sanitizePayload(user.id, value));
    next();
  } catch { res.status(401).json({ error: 'Invalid token' }); }
}

function adminOnly(req, res, next) {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Admin only' });
  next();
}

require('./adminLogs').registerAdminLogs({
  app, auth, adminOnly, logger,
  canReadLogs: (req) => {
    const verified = sessionService.verifyAccessToken(sessionService.bearerToken(req), { req });
    if (!verified) return false;
    const user = db.prepare('SELECT is_admin, is_blocked FROM users WHERE id=?').get(verified.userId);
    return Boolean(user?.is_admin && !user.is_blocked);
  },
});

const sharedUserIdsStmt = db.prepare(`
  SELECT DISTINCT cm2.user_id
  FROM chat_members cm1
  JOIN chat_members cm2 ON cm2.chat_id=cm1.chat_id
  WHERE cm1.user_id=?
`);

function notifyUserUpdated(userId) {
  const id = Number(userId);
  if (!id) return;
  const user = db.prepare(`SELECT ${USER_REALTIME_FIELDS} FROM users WHERE id=?`).get(id);
  if (!user) return;
  const payload = { type: 'user_updated', user: realtimeUser(user) };
  const targets = new Set(sharedUserIdsStmt.all(id).map((row) => Number(row.user_id) || 0).filter(Boolean));
  targets.add(id);
  for (const targetId of targets) sendToUser(targetId, payload);
}

function notifyUserDirectoryChanged(userId) {
  const id = Number(userId || 0);
  if (!id) return;
  sendToUser(id, { type: 'user_directory_changed' });
}

const pushFeature = createPushFeature({
  isBlocked: (a, b) => privacyService.isBlocked(a, b),
  isHidden: (userId, messageId) => hiddenMessages.isHidden(userId, messageId),
  app,
  db,
  auth,
  rateLimit,
});

app.get('/api/push/delivery-policy', (req, res) => {
  const verified = sessionService.verifyRequestCookie(req)
    || sessionService.verifyAccessToken(sessionService.bearerToken(req), { req });
  if (!verified) return res.status(401).json({ allowed: false });
  res.setHeader('Cache-Control', 'no-store');
  if (req.query.type === 'billiards' && !billiards.deliver(verified.userId, String(req.query.gameId || ''), req.query.event)) {
    return res.json({allowed:false,silent:true});
  }
  if (req.query.type === 'calls' && Number(req.query.callId) > 0) {
    const call = db.prepare(`SELECT cs.id FROM call_sessions cs JOIN call_participants cp ON cp.call_id=cs.id
      WHERE cs.id=? AND cs.status='active' AND cp.user_id=?`).get(Number(req.query.callId), verified.userId);
    if (!call) return res.json({allowed:false,silent:true});
  }
  res.json(pushFeature.deliveryPolicy(verified.userId, String(req.query.type || ''), {
    chatId: Number(req.query.chatId) || null, sentAt: req.query.sentAt, messageId: Number(req.query.messageId) || 0, actorId: Number(req.query.actorId) || 0,
  }));
});

const pollFeature = createPollService({
  db,
  sendToUser,
});
const messageActions = createMessageActionsService({
  db,
  pollFeature,
  hydrateMessageById: (messageId, viewerUserId) => hydrateMessageById(messageId, viewerUserId),
  saveMessageMentions: (messageId, chatId, text) => saveMessageMentions(messageId, chatId, text),
  broadcastToChatAll,
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  notifyReaction: (payload) => pushFeature.notifyReaction(payload),
  notifyPinCreated: (payload) => pushFeature.notifyPinCreated(payload),
  onMessagePublished: (message) => handleChatListMessageCreated(message),
  recordPinEvent,
  broadcastPinsUpdated,
  getChatPinPayload,
  isChatMember,
  isNotesChatRow,
  normalizePollPayload,
  isValidReactionEmoji,
});

let aiBotFeature = null;
let aiInitiativeFeature = null;
let chatFoldersFeature = null;
let callFeature = null;
let videoNoteFeature = null;
let documentsFeature = null;
let mapFeature = null;
const videoNoteStorage = createVideoNoteStorage({
  db,
  uploadsDir: UPLOADS_DIR,
});

createBackupFeature({
  app,
  db,
  auth,
  adminOnly,
  uploadsDir: UPLOADS_DIR,
  rootDir: ROOT_DIR,
  server,
  clients,
});

callFeature = createCallFeature({
  canContact: (chatId, userId) => !personalBlocks.privateChatUnavailable(chatId, userId),
  app,
  db,
  auth,
  adminOnly,
  rateLimit,
  sendToUser,
  broadcastToChatAll,
  clients,
  secret: JWT_SECRET,
  hydrateMessageById: (messageId, viewerUserId) => hydrateMessageById(messageId, viewerUserId),
  onMessageCreated: (message) => handleChatListMessageCreated(message),
  notifyCallInvite: (userId, payload) => pushFeature.notifyCallInvite(userId, payload),
  getAiBotFeature: () => aiBotFeature,
});

const voiceFeature = createVoiceFeature({
  app,
  db,
  auth,
  adminOnly,
  msgLimiter,
  upLimiter,
  uploadsDir: UPLOADS_DIR,
  broadcastToChatAll,
  clients,
  secret: JWT_SECRET,
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  onMessageCreated: (message) => handleChatListMessageCreated(message),
  onMessageTextAvailable: (message) => aiBotFeature?.handleMessageCreated(message),
  getAiBotFeature: () => aiBotFeature,
  getAdditionalPublicFeatures: () => ({
    ...(callFeature?.getPublicSettings?.() || {}),
    ...(videoNoteFeature?.getPublicSettings?.() || {}),
  }),
});

const messageCopyService = createMessageCopyService({
  db,
  uploadsDir: UPLOADS_DIR,
  voiceFeature,
  videoNoteStorage,
  extractUrls,
  fetchPreview,
  broadcastToChatAll,
  saveMessageMentions: (messageId, chatId, text) => saveMessageMentions(messageId, chatId, text),
});

videoNoteFeature = createVideoNoteFeature({
  app,
  db,
  auth,
  adminOnly,
  msgLimiter,
  upLimiter,
  uploadsDir: UPLOADS_DIR,
  hydrateMessageById: (messageId, viewerUserId) => hydrateMessageById(messageId, viewerUserId),
  broadcastToChatAll,
  clients,
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  onMessageCreated: (message) => handleChatListMessageCreated(message),
  voiceFeature,
});

createWeatherFeature({
  app,
  db,
  auth,
  rateLimit,
});

mapFeature = createMapFeature({
  app,
  db,
  auth,
  adminOnly,
  rateLimit,
});

createSoundSettingsFeature({
  app,
  db,
  auth,
});

createForwardingFeature({
  app,
  db,
  auth,
  msgLimiter,
  uploadsDir: UPLOADS_DIR,
  broadcastToChatAll,
  voiceFeature,
  hydrateMessageById: (messageId) => hydrateMessageById(messageId),
  extractUrls,
  fetchPreview,
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  onMessageCreated: (message, options) => handleUserMessageCreated(message, options),
  saveMessageMentions: (messageId, chatId, text) => saveMessageMentions(messageId, chatId, text),
  messageCopyService,
});

aiBotFeature = createAiBotFeature({
  liveServices: { personalBlocks, hiddenMessages, attachments: () => messageAttachments, msgLimiter, unpin: removeChatPin },
  app,
  db,
  auth,
  adminOnly,
  secret: JWT_SECRET,
  avatarUpload,
  upLimiter,
  avatarsDir: AVATARS_DIR,
  uploadsDir: UPLOADS_DIR,
  notifyUserUpdated,
  broadcastToChatAll,
  hydrateMessageById: (messageId) => hydrateMessageById(messageId),
  extractUrls,
  fetchPreview,
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  onMessagePublished: (message) => handleChatListMessageCreated(message),
  saveMessageMentions: (messageId, chatId, text) => saveMessageMentions(messageId, chatId, text),
  messageActions,
  canChat: (chatOrId, user, action, options) => canChat(chatOrId, user, action, options),
  onBotMembershipChanged: (event) => handleBotMembershipSystemEvent(event),
  getDocumentPlainText: (chatId) => documentsFeature?.getDocumentPlainText?.(chatId) || '',
});

createTelegramTranscriptionFeature({
  app,
  db,
  auth,
  adminOnly,
  secret: JWT_SECRET,
  server,
  uploadsDir: UPLOADS_DIR,
  getAiBotFeature: () => aiBotFeature,
});

aiInitiativeFeature = createAiInitiativeFeature({
  app,
  db,
  auth,
  adminOnly,
  aiBotFeature,
  hydrateMessageById: (messageId) => hydrateMessageById(messageId),
  onMessageCreated: (message) => handleChatListMessageCreated(message),
});

chatFoldersFeature = createChatFoldersFeature({
  app,
  db,
  auth,
  sendToUser,
});

const messageByIdStmt = db.prepare(`
  SELECT m.*, u.username, u.display_name, u.avatar_color, u.avatar_url,
    u.profile_status_key, u.profile_status_text,
    COALESCE(u.is_ai_bot, 0) as is_ai_bot, ab.mention as ai_bot_mention,
    ab.provider as ai_bot_provider, ab.kind as ai_bot_kind,
    ab.image_risk_filter_enabled as ai_bot_image_risk_filter_enabled,
    f.original_name as file_name, f.stored_name as file_stored,
    f.mime_type as file_mime, f.size as file_size, f.type as file_type,
    COALESCE(NULLIF(rm.text, ''), NULLIF(rvm.transcription_text, ''), CASE WHEN rvm.message_id IS NOT NULL THEN '\u0413\u043e\u043b\u043e\u0441\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435' END, CASE WHEN rloc.message_id IS NOT NULL THEN '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430' END) as reply_text,
    CASE WHEN rvm.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_voice_note,
    CASE WHEN rloc.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_location,
    COALESCE(rvm.note_kind, 'voice') as reply_note_kind,
    CASE
      WHEN NULLIF(rm.text, '') IS NULL AND NULLIF(rvm.transcription_text, '') IS NULL AND (rvm.message_id IS NOT NULL OR rloc.message_id IS NOT NULL)
      THEN 1
      ELSE 0
    END as reply_text_is_fallback,
    ru.display_name as reply_display_name, rm.id as reply_msg_id
  FROM messages m
  JOIN users u ON u.id=m.user_id
  LEFT JOIN ai_bots ab ON ab.user_id=u.id
  LEFT JOIN files f ON f.id=m.file_id
  LEFT JOIN messages rm ON rm.id=m.reply_to_id
  LEFT JOIN voice_messages rvm ON rvm.message_id=rm.id
  LEFT JOIN message_locations rloc ON rloc.message_id=rm.id
  LEFT JOIN users ru ON ru.id=rm.user_id
  WHERE m.id=?
`);
const messagePosterTargetStmt = db.prepare(`
  SELECT
    m.id,
    m.chat_id,
    m.is_deleted,
    f.stored_name as file_stored,
    f.original_name as file_name,
    f.type as file_type
  FROM messages m
  LEFT JOIN files f ON f.id=m.file_id
  WHERE m.id=?
`);
const messagePreviewsStmt = db.prepare('SELECT * FROM link_previews WHERE message_id=?');
const messageReactionsStmt = db.prepare('SELECT user_id, emoji FROM reactions WHERE message_id=?');
const messageLocationStmt = db.prepare(`
  SELECT message_id, latitude, longitude, zoom, title, address, provider, created_at
  FROM message_locations
  WHERE message_id=?
`);
const insertMessageLocationStmt = db.prepare(`
  INSERT INTO message_locations(message_id, latitude, longitude, zoom, title, address, provider)
  VALUES(?,?,?,?,?,?,?)
`);
const deleteMessageLocationStmt = db.prepare('DELETE FROM message_locations WHERE message_id=?');
const messageMentionsStmt = db.prepare(`
  SELECT
    mm.mentioned_user_id as user_id,
    mm.token,
    u.username,
    u.display_name,
    u.avatar_color,
    u.avatar_url,
    u.profile_status_key,
    u.profile_status_text,
    COALESCE(u.is_ai_bot, 0) as is_ai_bot,
    ab.mention as bot_mention
  FROM message_mentions mm
  JOIN users u ON u.id=mm.mentioned_user_id
  LEFT JOIN ai_bots ab ON ab.user_id=u.id
  WHERE mm.message_id=?
  ORDER BY mm.created_at ASC, mm.mentioned_user_id ASC
`);
const mentionTargetsStmt = db.prepare(`
  SELECT
    u.id as user_id,
    u.username,
    u.display_name,
    u.avatar_color,
    u.avatar_url,
    u.profile_status_key,
    u.profile_status_text,
    COALESCE(u.is_ai_bot, 0) as is_ai_bot,
    ab.id as bot_id,
    ab.mention as bot_mention,
    ab.provider as bot_provider,
    ab.kind as bot_kind,
    ab.allow_text as bot_allow_text,
    ab.allow_image_generate as bot_allow_image_generate,
    ab.allow_image_edit as bot_allow_image_edit,
    ab.allow_document as bot_allow_document,
    ab.allow_poll_create as bot_allow_poll_create,
    ab.allow_poll_vote as bot_allow_poll_vote,
    ab.allow_react as bot_allow_react,
    ab.allow_pin as bot_allow_pin,
    ab.image_risk_filter_enabled as bot_image_risk_filter_enabled,
    ab.document_default_format as bot_document_default_format
  FROM chat_members cm
  JOIN users u ON u.id=cm.user_id
  LEFT JOIN ai_bots ab ON ab.user_id=u.id
  WHERE cm.chat_id=?
  ORDER BY COALESCE(u.is_ai_bot, 0) ASC, u.display_name COLLATE NOCASE ASC
`);
const privatePeerStmt = db.prepare(`
  SELECT
    u.id,
    u.username,
    u.display_name,
    u.avatar_color,
    u.avatar_url,
    u.profile_status_key,
    u.profile_status_text,
    COALESCE(u.is_ai_bot, 0) as is_ai_bot,
    ab.id as ai_bot_id,
    ab.provider as ai_bot_provider,
    ab.kind as ai_bot_kind,
    ab.mention as ai_bot_mention,
    ab.image_risk_filter_enabled as ai_bot_image_risk_filter_enabled,
    CASE
      WHEN COALESCE(ab.kind, 'text')='image' THEN ab.image_model
      ELSE ab.response_model
    END as ai_bot_model
  FROM users u
  JOIN chat_members cm ON cm.user_id=u.id
  LEFT JOIN ai_bots ab ON ab.user_id=u.id
  WHERE cm.chat_id=? AND u.id!=?
  ORDER BY COALESCE(u.is_ai_bot,0), u.id ASC
  LIMIT 1
`);
const deleteMentionsStmt = db.prepare('DELETE FROM message_mentions WHERE message_id=?');
const insertMentionStmt = db.prepare(`
  INSERT OR IGNORE INTO message_mentions(message_id, chat_id, mentioned_user_id, token)
  VALUES(?,?,?,?)
`);
const chatMemberPreferencesStmt = db.prepare(`
  SELECT
    chat_id,
    user_id,
    notify_enabled,
    sounds_enabled, mute_until, notification_cutoff_at,
    COALESCE(chat_list_pin_order, NULL) as chat_list_pin_order,
    hidden_at,
    hidden_after_message_id
  FROM chat_members
  WHERE chat_id=? AND user_id=?
`);
const chatPinSettingsStmt = db.prepare('SELECT * FROM chats WHERE id=?');
const chatContextTransformSettingsStmt = db.prepare('SELECT * FROM chats WHERE id=?');
const editableMessageForUpdateStmt = db.prepare(`
  SELECT
    m.*,
    vm.message_id as voice_message_id,
    vm.note_kind as voice_note_kind,
    vm.transcription_text,
    p.message_id as poll_message_id,
    cm.call_id as call_message_id,
    COALESCE(u.is_ai_bot, 0) as is_ai_author
  FROM messages m
  JOIN users u ON u.id=m.user_id
  LEFT JOIN voice_messages vm ON vm.message_id=m.id
  LEFT JOIN polls p ON p.message_id=m.id
  LEFT JOIN call_messages cm ON cm.message_id=m.id
  WHERE m.id=? AND m.is_deleted=0
`);
const messageContextTransformOriginalAvailableStmt = db.prepare(`
  SELECT 1
  FROM message_context_transform_originals
  WHERE message_id=? AND restored_at IS NULL
`);
const messageContextTransformOriginalForRestoreStmt = db.prepare(`
  SELECT original_text
  FROM message_context_transform_originals
  WHERE message_id=? AND restored_at IS NULL
`);
const upsertMessageContextTransformOriginalStmt = db.prepare(`
  INSERT INTO message_context_transform_originals(
    message_id,
    original_text,
    created_by,
    last_transform_at,
    transform_count,
    restored_at,
    restored_by
  ) VALUES(?,?,?,datetime('now'),1,NULL,NULL)
  ON CONFLICT(message_id) DO UPDATE SET
    last_transform_at=datetime('now'),
    transform_count=COALESCE(transform_count, 0) + 1,
    restored_at=NULL,
    restored_by=NULL
`);
const markMessageContextTransformOriginalRestoredStmt = db.prepare(`
  UPDATE message_context_transform_originals
  SET restored_at=datetime('now'), restored_by=?
  WHERE message_id=?
`);
const messagePinExistsStmt = db.prepare('SELECT 1 FROM message_pins WHERE message_id=?');
const deleteLinkPreviewsByMessageStmt = db.prepare('DELETE FROM link_previews WHERE message_id=?');
const insertLinkPreviewStmt = db.prepare('INSERT INTO link_previews(message_id,url,title,description,image,hostname) VALUES(?,?,?,?,?,?)');
const recentEmojiListStmt = db.prepare(`
  SELECT emoji
  FROM user_recent_emojis
  WHERE user_id=?
  ORDER BY last_used_at DESC, emoji ASC
  LIMIT ?
`);
const upsertRecentEmojiStmt = db.prepare(`
  INSERT INTO user_recent_emojis(user_id, emoji, last_used_at)
  VALUES(?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(user_id, emoji) DO UPDATE SET last_used_at=excluded.last_used_at
`);
const trimRecentEmojiStmt = db.prepare(`
  DELETE FROM user_recent_emojis
  WHERE user_id=?
    AND emoji NOT IN (
      SELECT emoji
      FROM user_recent_emojis
      WHERE user_id=?
      ORDER BY last_used_at DESC, emoji ASC
      LIMIT ?
    )
`);
const chatPinsStmt = db.prepare(`
  SELECT
    p.id,
    p.chat_id,
    p.message_id,
    p.pinned_by,
    p.created_at,
    pu.display_name as pinned_by_name,
    m.user_id as message_user_id,
    m.text,
    u.display_name as message_author_name,
    f.original_name as file_name,
    f.type as file_type,
    vm.message_id as voice_message_id,
    vm.transcription_text,
    vm.note_kind as voice_note_kind,
    ml.message_id as location_message_id
  FROM message_pins p
  JOIN messages m ON m.id=p.message_id
  JOIN users u ON u.id=m.user_id
  JOIN users pu ON pu.id=p.pinned_by
  LEFT JOIN files f ON f.id=m.file_id
  LEFT JOIN voice_messages vm ON vm.message_id=m.id
  LEFT JOIN message_locations ml ON ml.message_id=m.id
  WHERE p.chat_id=? AND m.is_deleted=0
  ORDER BY p.id ASC
`);
const pinEventMessageStmt = db.prepare(`
  SELECT
    m.id,
    m.chat_id,
    m.user_id as message_author_id,
    m.text,
    u.display_name as message_author_name,
    f.original_name as file_name,
    f.type as file_type,
    vm.message_id as voice_message_id,
    vm.transcription_text,
    vm.note_kind as voice_note_kind,
    ml.message_id as location_message_id
  FROM messages m
  JOIN users u ON u.id=m.user_id
  LEFT JOIN files f ON f.id=m.file_id
  LEFT JOIN voice_messages vm ON vm.message_id=m.id
  LEFT JOIN message_locations ml ON ml.message_id=m.id
  WHERE m.id=?
`);
const insertPinEventStmt = db.prepare(`
  INSERT INTO message_pin_events(
    chat_id,
    message_id,
    action,
    actor_id,
    actor_name,
    message_author_id,
    message_author_name,
    message_preview,
    created_at
  ) VALUES(?,?,?,?,?,?,?,?,COALESCE(?, datetime('now')))
`);
const pinEventByIdStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    message_id,
    action,
    actor_id,
    actor_name,
    message_author_id,
    message_author_name,
    message_preview,
    created_at
  FROM message_pin_events
  WHERE id=?
`);
const pinEventsFromStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    message_id,
    action,
    actor_id,
    actor_name,
    message_author_id,
    message_author_name,
    message_preview,
    created_at
  FROM message_pin_events
  WHERE chat_id=? AND action='pinned' AND created_at>=?
  ORDER BY created_at ASC, id ASC
  LIMIT 200
`);
const pinEventsBetweenStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    message_id,
    action,
    actor_id,
    actor_name,
    message_author_id,
    message_author_name,
    message_preview,
    created_at
  FROM message_pin_events
  WHERE chat_id=? AND action='pinned' AND created_at>=? AND created_at<=?
  ORDER BY created_at ASC, id ASC
  LIMIT 200
`);
const systemUserSnapshotStmt = db.prepare(`
  SELECT id, username, display_name, COALESCE(is_ai_bot,0) as is_ai_bot
  FROM users
  WHERE id=?
`);
const chatCreatedAtStmt = db.prepare('SELECT created_at FROM chats WHERE id=?');
const messageCreatedAtStmt = db.prepare('SELECT created_at FROM messages WHERE chat_id=? AND id=?');
const insertChatSystemEventStmt = db.prepare(`
  INSERT INTO chat_system_events(
    chat_id,
    event_type,
    actor_id,
    actor_name,
    target_user_id,
    target_user_name,
    target_is_ai_bot,
    metadata_json,
    created_at
  ) VALUES(?,?,?,?,?,?,?,?,COALESCE(?, datetime('now')))
`);
const chatSystemEventByIdStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    event_type,
    actor_id,
    actor_name,
    target_user_id,
    target_user_name,
    target_is_ai_bot,
    metadata_json,
    created_at
  FROM chat_system_events
  WHERE id=?
`);
const chatSystemEventsFromStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    event_type,
    actor_id,
    actor_name,
    target_user_id,
    target_user_name,
    target_is_ai_bot,
    metadata_json,
    created_at
  FROM chat_system_events
  WHERE chat_id=? AND created_at>=?
  ORDER BY created_at ASC, id ASC
  LIMIT 300
`);
const chatSystemEventsBetweenStmt = db.prepare(`
  SELECT
    id,
    chat_id,
    event_type,
    actor_id,
    actor_name,
    target_user_id,
    target_user_name,
    target_is_ai_bot,
    metadata_json,
    created_at
  FROM chat_system_events
  WHERE chat_id=? AND created_at>=? AND created_at<=?
  ORDER BY created_at ASC, id ASC
  LIMIT 300
`);

function applyReplyTextFallback(row) {
  if (!row || Number(row.reply_text_is_fallback || 0) !== 1) return row;
  if (Number(row.reply_is_location || 0) !== 0) {
    row.reply_text = '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430';
    return row;
  }
  const noteKind = String(row.reply_note_kind || 'voice');
  row.reply_text = noteKind === 'video_note' ? '\u0412\u0438\u0434\u0435\u043e-\u0437\u0430\u043c\u0435\u0442\u043a\u0430' : '\u0413\u043e\u043b\u043e\u0441\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435';
  return row;
}

function mentionPayload(row) {
  const isAiBot = Number(row.is_ai_bot) !== 0;
  const token = (isAiBot ? row.bot_mention : row.username) || row.token || '';
  return {
    user_id: row.user_id,
    display_name: row.display_name,
    username: row.username,
    mention: token,
    token: row.token || token,
    is_ai_bot: isAiBot,
    bot_id: Number(row.bot_id) || 0,
    bot_provider: row.bot_provider || '',
    bot_kind: row.bot_kind || '',
    allow_text: isAiBot ? Number(row.bot_allow_text) !== 0 : false,
    allow_image_generate: isAiBot ? Number(row.bot_allow_image_generate) !== 0 : false,
    allow_image_edit: isAiBot ? Number(row.bot_allow_image_edit) !== 0 : false,
    allow_document: isAiBot ? Number(row.bot_allow_document) !== 0 : false,
    allow_poll_create: isAiBot ? Number(row.bot_allow_poll_create) !== 0 : false,
    allow_poll_vote: isAiBot ? Number(row.bot_allow_poll_vote) !== 0 : false,
    allow_react: isAiBot ? Number(row.bot_allow_react) !== 0 : false,
    allow_pin: isAiBot ? Number(row.bot_allow_pin) !== 0 : false,
    image_risk_filter_enabled: isAiBot ? Number(row.bot_image_risk_filter_enabled) !== 0 : true,
    document_default_format: row.bot_document_default_format || '',
    avatar_color: row.avatar_color,
    avatar_url: row.avatar_url,
    profile_status_key: isAiBot ? '' : (row.profile_status_key || ''),
    profile_status_text: isAiBot ? '' : (row.profile_status_text || ''),
  };
}

function getMentionTargets(chatId) {
  const seen = new Set();
  return mentionTargetsStmt.all(chatId)
    .map((row) => mentionPayload(row))
    .filter((row) => {
      const token = String(row.mention || row.token || '').trim();
      if (!token) return false;
      const key = token.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      row.token = token;
      row.mention = token;
      return true;
    });
}

function privatePeerPayload(chatId, viewerUserId) {
  const peer = privatePeerStmt.get(chatId, viewerUserId);
  if (!peer) return null;
  return {
    id: Number(peer.id || 0),
    username: peer.username || '',
    display_name: peer.display_name || '',
    avatar_color: peer.avatar_color || '#65aadd',
    avatar_url: peer.avatar_url || null,
    profile_status_key: Number(peer.is_ai_bot) ? '' : (peer.profile_status_key || ''),
    profile_status_text: Number(peer.is_ai_bot) ? '' : (peer.profile_status_text || ''),
    is_ai_bot: Number(peer.is_ai_bot) || 0,
    ai_bot_id: Number(peer.ai_bot_id) || 0,
    ai_bot_provider: peer.ai_bot_provider || '',
    ai_bot_kind: peer.ai_bot_kind || '',
    ai_bot_mention: peer.ai_bot_mention || '',
    ai_bot_model: peer.ai_bot_model || '',
    ai_bot_image_risk_filter_enabled: Number(peer.ai_bot_image_risk_filter_enabled) !== 0,
  };
}

function resolveMessageMentions(chatId, text) {
  const wanted = new Set(extractMentionTokens(text));
  if (wanted.size === 0) return [];
  const targets = getMentionTargets(chatId);
  const byToken = new Map();
  for (const target of targets) {
    const token = String(target.token || target.mention || '').toLowerCase();
    if (token && !byToken.has(token)) byToken.set(token, target);
  }
  return [...wanted].map(token => byToken.get(token)).filter(Boolean);
}

function saveMessageMentions(messageId, chatId, text) {
  deleteMentionsStmt.run(messageId);
  const mentions = resolveMessageMentions(chatId, text);
  const insert = db.transaction((rows) => {
    rows.forEach((mention) => {
      insertMentionStmt.run(messageId, chatId, mention.user_id, mention.token || mention.mention);
    });
  });
  insert(mentions);
  return mentions;
}

function attachMessageMentions(row) {
  row.mentions = messageMentionsStmt.all(row.id).map(mentionPayload);
  return row;
}

function attachMessageLocation(row) {
  if (!row?.id || row.is_deleted) {
    if (row) {
      row.location = null;
      row.is_location = 0;
    }
    return row;
  }
  const payload = locationPayload(messageLocationStmt.get(row.id));
  row.location = payload;
  row.is_location = payload ? 1 : 0;
  return row;
}

function attachContextTransformOriginalAvailability(row) {
  if (!row?.id) return row;
  row.context_transform_original_available = messageContextTransformOriginalAvailableStmt.get(row.id) ? 1 : 0;
  return row;
}

function getEditableMessageCurrentText(messageRow) {
  if (!messageRow) return '';
  return String(
    messageRow.voice_message_id
      ? (messageRow.transcription_text || '')
      : (messageRow.text || '')
  ).trim();
}

function rememberContextTransformOriginal(messageRow, actorUserId, sourceText) {
  const messageId = Number(messageRow?.id || 0);
  const cleanSource = String(sourceText || '').trim();
  if (!messageId || !cleanSource) return;
  upsertMessageContextTransformOriginalStmt.run(messageId, cleanSource, actorUserId || null);
}

const messageAttachments = require('./messageAttachments').createMessageAttachments(db, UPLOADS_DIR);

function decorateMessageFilePayload(row) {
  if (!row) return row;
  messageAttachments.attach(row);
  row.file_poster_available = Boolean(
    row.file_type === 'video'
    && row.file_stored
    && hasVideoPoster(UPLOADS_DIR, row.file_stored)
  );
  return row;
}

function hydrateMessageById(messageId, viewerUserId = null) {
  const row = applyReplyTextFallback(messageByIdStmt.get(messageId));
  if (!row || hiddenMessages.isHidden(viewerUserId, messageId)) return null;
  row.previews = messagePreviewsStmt.all(row.id);
  row.reactions = messageReactionsStmt.all(row.id);
  attachMessageMentions(row);
  const readInfo = db.prepare(
    `SELECT MIN(cm.last_read_id) as min_read
     FROM chat_members cm
     JOIN users u ON u.id=cm.user_id
     WHERE cm.chat_id=? AND cm.user_id!=? AND COALESCE(u.is_ai_bot,0)=0`
  ).get(row.chat_id, row.user_id);
  const minRead = readInfo && readInfo.min_read != null ? readInfo.min_read : row.id;
  row.is_read = row.id <= minRead;
  const withVoice = voiceFeature.attachVoiceMetadata([row])[0];
  const withPoll = pollFeature.attachPollMetadata([withVoice], viewerUserId, { ensureClosed: false, broadcastOnClose: false })[0];
  const withCall = callFeature?.attachCallMetadata?.([withPoll])?.[0] || withPoll;
  return hiddenMessages.sanitizeMessage(viewerUserId, attachContextTransformOriginalAvailability(decorateMessageFilePayload(attachMessageLocation(withCall))));
}

function isChatMember(chatId, userId) {
  return !!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, userId);
}

const chatRoles = createChatRoles({ db });
// Member permissions for newly created groups: edit info off, add members on, pin on.
const NEW_GROUP_MEMBER_PERMISSIONS = [0, 1, 1];
const chatAccessUserStmt = db.prepare('SELECT id, is_admin FROM users WHERE id=?');
const setMemberRoleStmt = db.prepare('UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?');
const ownerCandidateStmt = db.prepare(`
  SELECT cm.user_id, cm.role
  FROM chat_members cm
  JOIN users u ON u.id=cm.user_id
  WHERE cm.chat_id=? AND COALESCE(u.is_ai_bot,0)=0 AND COALESCE(u.is_blocked,0)=0
  ORDER BY CASE cm.role WHEN 'admin' THEN 0 ELSE 1 END, cm.joined_at ASC, cm.user_id ASC
  LIMIT 1
`);

function chatAccessPayloadForUser(chat, userOrId) {
  const user = userOrId && typeof userOrId === 'object' ? userOrId : chatAccessUserStmt.get(Number(userOrId || 0));
  if (!chat || !user) return {};
  return chatRoles.accessPayload(chat, user);
}

// Per-viewer role/capabilities differ, so they go to each user separately.
function sendChatAccessUpdated(chatId, userIds) {
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(Number(chatId || 0));
  if (!chat) return;
  for (const userId of new Set((userIds || []).map(Number).filter(Boolean))) {
    sendToUser(userId, { type: 'chat_access_updated', chatId: chat.id, ...chatAccessPayloadForUser(chat, userId) });
  }
}

function chatMemberUserIds(chatId) {
  return db.prepare('SELECT user_id FROM chat_members WHERE chat_id=?').all(Number(chatId || 0)).map((row) => Number(row.user_id));
}

// Gives an ownerless group a new owner: the longest-standing admin, else the longest-standing member.
function ensureGroupOwner(chatId, { actor = null, reason = null } = {}) {
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(Number(chatId || 0));
  if (!chat || chat.type !== 'group' || isNotesChatRow(chat) || isDocumentChatRow(chat)) return null;
  if (chatRoles.getOwnerId(chat.id)) return null;
  const candidate = ownerCandidateStmt.get(chat.id);
  if (!candidate) return null;
  const ownerId = Number(candidate.user_id);
  setMemberRoleStmt.run('owner', chat.id, ownerId);
  recordChatSystemEvent({
    chatId: chat.id,
    eventType: 'chat_owner_changed',
    actor,
    targetUserId: ownerId,
    metadata: reason ? { source: 'auto', reason } : { source: 'auto' },
  });
  broadcastToChatAll(chat.id, { type: 'chat_owner_changed', chatId: chat.id, ownerId, previousOwnerId: null });
  sendChatAccessUpdated(chat.id, [ownerId]);
  return ownerId;
}

// A blocked user cannot manage groups, so every group they own gets a new owner.
// The blocked user stays a plain member; groups with no other eligible member keep them as owner.
function handOverGroupsOwnedByBlockedUser(userId, { actor = null } = {}) {
  const owned = db.prepare(`
    SELECT c.id
    FROM chat_members cm
    JOIN chats c ON c.id=cm.chat_id
    WHERE cm.user_id=? AND cm.role='owner' AND c.type='group'
  `).all(Number(userId || 0));
  const handedOver = [];
  for (const { id: chatId } of owned) {
    if (!ownerCandidateStmt.get(chatId)) continue;
    db.transaction(() => {
      setMemberRoleStmt.run('member', chatId, userId);
      ensureGroupOwner(chatId, { actor, reason: 'owner_blocked' });
    })();
    broadcastToChatAll(chatId, { type: 'chat_member_role_updated', chatId, userId: Number(userId), role: 'member' });
    handedOver.push(chatId);
  }
  return handedOver;
}

function parseMemberPermissionsInput(body) {
  const input = body && typeof body === 'object' ? body : {};
  const result = {};
  for (const [key, column] of Object.entries(MEMBER_PERMISSION_COLUMNS)) {
    const raw = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : input[column];
    if (raw === undefined) continue;
    if (typeof raw === 'boolean') result[key] = raw;
    else if (raw === 0 || raw === 1 || raw === '0' || raw === '1') result[key] = String(raw) === '1';
    else return { error: `Invalid value for ${key}` };
  }
  return { values: result };
}

function canChat(chatOrId, user, action, options) {
  return chatRoles.can(chatOrId, user, action, options);
}

function scheduleEditedMessagePreview(messageRow, text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const urls = extractUrls(clean);
  if (!urls.length) return;
  fetchPreview(urls[0]).then((preview) => {
    if (!preview) return;
    insertLinkPreviewStmt.run(
      messageRow.id,
      preview.url,
      preview.title,
      preview.description,
      preview.image,
      preview.hostname
    );
    broadcastToChatAll(messageRow.chat_id, {
      type: 'link_preview',
      chatId: messageRow.chat_id,
      messageId: messageRow.id,
      preview,
    });
  }).catch(() => {});
}

function applyEditableMessageText(messageRow, { actorUserId, viewerUserId = null, text, fileIds, beforeHydrate = null } = {}) {
  const messageId = Number(messageRow?.id || 0);
  if (!messageId) {
    const error = new Error('Message not found');
    error.status = 404;
    throw error;
  }
  const clean = typeof text === 'string' ? text.trim() : '';
  db.transaction(() => {
  if (fileIds !== undefined) {
    db.prepare('DELETE FROM message_attachments WHERE message_id=?').run(messageId);
    messageAttachments.save(messageId, fileIds);
    db.prepare('UPDATE messages SET file_id=? WHERE id=?').run(fileIds[0] || null, messageId);
    messageRow = { ...messageRow, file_id: fileIds[0] || null };
  }
  if (messageRow.voice_message_id) {
    if (!clean) {
      const error = new Error('Voice text cannot be empty');
      error.status = 400;
      throw error;
    }
    db.prepare(`
      UPDATE voice_messages
      SET transcription_status='completed',
          transcription_text=?,
          transcription_provider='manual',
          transcription_model=NULL,
          transcription_error=NULL,
          transcribed_at=datetime('now'),
          requested_by=?
      WHERE message_id=?
    `).run(clean, actorUserId, messageId);
    db.prepare('UPDATE messages SET edited_at=datetime(\'now\'), edited_by=? WHERE id=?').run(actorUserId, messageId);
  } else {
    if (!clean && !messageRow.file_id) {
      const error = new Error('Message text cannot be empty');
      error.status = 400;
      throw error;
    }
    db.prepare('UPDATE messages SET text=?, edited_at=datetime(\'now\'), edited_by=? WHERE id=?')
      .run(clean || null, actorUserId, messageId);
  }

  deleteLinkPreviewsByMessageStmt.run(messageId);
  saveMessageMentions(messageId, messageRow.chat_id, clean);
  if (typeof beforeHydrate === 'function') {
    beforeHydrate({ messageId, cleanText: clean });
  }
  })();

  const updated = hydrateMessageById(messageId, viewerUserId);
  if (!updated) {
    const error = new Error('Message could not be loaded');
    error.status = 500;
    throw error;
  }

  broadcastToChatAll(messageRow.chat_id, { type: 'message_updated', message: updated });
  if (messagePinExistsStmt.get(messageId)) {
    broadcastPinsUpdated(messageRow.chat_id, { action: 'updated', actorId: actorUserId, messageId });
  }
  aiBotFeature.handleMessageUpdated(updated).catch((error) => {
    console.warn('[ai-bot] update hook failed:', error.message);
  });
  scheduleEditedMessagePreview(messageRow, clean);
  return updated;
}

function pinPreviewText(row) {
  const text = String(row?.text || row?.transcription_text || '').trim();
  if (text) return text.substring(0, 160);
  if (row?.voice_message_id) return row?.voice_note_kind === 'video_note' ? '\u0412\u0438\u0434\u0435\u043e-\u0437\u0430\u043c\u0435\u0442\u043a\u0430' : '\u0413\u043e\u043b\u043e\u0441\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435';
  if (row?.location_message_id || row?.is_location || row?.location) return '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430';
  const files = row?.attachments || (row?.message_id || row?.id ? messageAttachments.get(row.message_id || row.id) : []);
  if (files.length > 1) return files.map(file => file.file_name).join(', ').substring(0, 160);
  if (row?.file_name) return String(row.file_name).substring(0, 160);
  return 'Attachment';
}

function pinEventPayload(row) {
  if (!row) return null;
  return {
    id: Number(row.id) || 0,
    chat_id: Number(row.chat_id) || 0,
    message_id: Number(row.message_id) || 0,
    action: row.action || 'pinned',
    actor_id: row.actor_id == null ? null : Number(row.actor_id),
    actor_name: row.actor_name || '',
    message_author_id: row.message_author_id == null ? null : Number(row.message_author_id),
    message_author_name: row.message_author_name || '',
    message_preview: row.message_preview || '',
    created_at: row.created_at,
  };
}

function recordPinEvent({ chatId, messageId, action, actor, createdAt = null } = {}) {
  const normalizedAction = action === 'unpinned' ? 'unpinned' : 'pinned';
  const message = pinEventMessageStmt.get(messageId) || {};
  const resolvedChatId = Number(chatId || message.chat_id || 0);
  if (!resolvedChatId || !messageId) return null;
  const info = insertPinEventStmt.run(
    resolvedChatId,
    messageId,
    normalizedAction,
    actor?.id || null,
    actor?.display_name || actor?.username || null,
    message.message_author_id || null,
    message.message_author_name || null,
    pinPreviewText(message).substring(0, 500),
    createdAt || null
  );
  return pinEventPayload(pinEventByIdStmt.get(info.lastInsertRowid));
}

function getPinEventsForWindow(chatId, messages = [], { openEnded = false } = {}) {
  const times = (Array.isArray(messages) ? messages : [])
    .map((msg) => msg?.created_at)
    .filter(Boolean)
    .sort();
  if (!times.length) return [];
  const from = times[0];
  const to = times[times.length - 1];
  const rows = openEnded
    ? pinEventsFromStmt.all(chatId, from)
    : pinEventsBetweenStmt.all(chatId, from, to);
  return rows.map(pinEventPayload).filter(Boolean);
}

const CHAT_SYSTEM_EVENT_TYPES = new Set([
  'chat_created',
  'member_added',
  'member_left',
  'member_removed',
  'chat_renamed',
  'chat_avatar_updated',
  'chat_avatar_removed',
  'chat_background_updated',
  'chat_background_removed',
  'chat_background_style_updated',
  'chat_history_cleared',
  'member_role_changed',
  'chat_owner_changed',
  'chat_permissions_updated',
  'billiards_result',
]);

function systemActorPayload(actor) {
  if (!actor) return { id: null, name: null };
  const id = Number(actor.id || actor.user_id || 0) || null;
  const name = String(actor.display_name || actor.username || actor.name || '').trim() || null;
  return { id, name };
}

function systemTargetPayload(target) {
  if (!target) return { id: null, name: null, isAiBot: 0 };
  const id = Number(target.id || target.user_id || 0) || null;
  const name = String(target.display_name || target.name || target.username || '').trim() || null;
  const isAiBot = Number(target.is_ai_bot || target.target_is_ai_bot || 0) !== 0 ? 1 : 0;
  return { id, name, isAiBot };
}

function userSystemSnapshot(userId) {
  const id = Number(userId || 0);
  return id ? systemUserSnapshotStmt.get(id) || null : null;
}

function chatSystemEventMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const clean = {};
  Object.keys(value).forEach((key) => {
    const normalizedKey = String(key || '').trim();
    if (!normalizedKey) return;
    const item = value[key];
    if (item == null) return;
    if (typeof item === 'string') clean[normalizedKey] = item.substring(0, 500);
    else if (typeof item === 'number' || typeof item === 'boolean') clean[normalizedKey] = item;
  });
  if (!Object.keys(clean).length) return null;
  try {
    return JSON.stringify(clean);
  } catch {
    return null;
  }
}

function parseChatSystemEventMetadata(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function chatSystemEventPayload(row) {
  if (!row) return null;
  return {
    id: Number(row.id) || 0,
    chat_id: Number(row.chat_id) || 0,
    event_type: row.event_type || '',
    actor_id: row.actor_id == null ? null : Number(row.actor_id),
    actor_name: row.actor_name || '',
    target_user_id: row.target_user_id == null ? null : Number(row.target_user_id),
    target_user_name: row.target_user_name || '',
    target_is_ai_bot: Number(row.target_is_ai_bot) || 0,
    metadata: row.metadata && typeof row.metadata === 'object'
      ? row.metadata
      : parseChatSystemEventMetadata(row.metadata_json),
    created_at: row.created_at,
  };
}

function broadcastChatSystemEvent(chatId, event) {
  const payload = chatSystemEventPayload(event);
  if (!payload || !payload.id) return null;
  broadcastToChatAll(chatId, {
    type: 'chat_system_event',
    chatId,
    event: payload,
  });
  return payload;
}

function recordChatSystemEvent({
  chatId,
  eventType,
  actor = null,
  actorId = null,
  target = null,
  targetUserId = null,
  targetUserName = null,
  targetIsAiBot = 0,
  metadata = null,
  createdAt = null,
  broadcast = true,
} = {}) {
  const normalizedChatId = Number(chatId || 0);
  const normalizedType = String(eventType || '').trim();
  if (!normalizedChatId || !CHAT_SYSTEM_EVENT_TYPES.has(normalizedType)) return null;
  const actorSnapshot = actor || userSystemSnapshot(actorId);
  const targetSnapshot = target || userSystemSnapshot(targetUserId) || (
    targetUserId || targetUserName
      ? { id: targetUserId, display_name: targetUserName, is_ai_bot: targetIsAiBot }
      : null
  );
  const actorPayload = systemActorPayload(actorSnapshot);
  const targetPayload = systemTargetPayload(targetSnapshot);
  const info = insertChatSystemEventStmt.run(
    normalizedChatId,
    normalizedType,
    actorPayload.id,
    actorPayload.name,
    targetPayload.id,
    targetPayload.name,
    targetPayload.isAiBot,
    chatSystemEventMetadata(metadata),
    createdAt || null
  );
  const payload = chatSystemEventPayload(chatSystemEventByIdStmt.get(info.lastInsertRowid));
  if (broadcast && payload) broadcastChatSystemEvent(normalizedChatId, payload);
  return payload;
}

function messageCursorCreatedAt(chatId, messageId) {
  const cid = Number(chatId || 0);
  const mid = Number(messageId || 0);
  if (!cid || !mid) return null;
  return messageCreatedAtStmt.get(cid, mid)?.created_at || null;
}

function getSystemEventsForWindow(chatId, messages = [], {
  openEnded = false,
  before = null,
  after = null,
  anchor = null,
  fallbackStart = null,
} = {}) {
  const times = (Array.isArray(messages) ? messages : [])
    .map((msg) => msg?.created_at)
    .filter(Boolean)
    .sort();
  let from = times[0] || null;
  let to = times[times.length - 1] || null;
  const afterCreatedAt = after ? messageCursorCreatedAt(chatId, after) : null;
  const beforeCreatedAt = before ? messageCursorCreatedAt(chatId, before) : null;
  const anchorCreatedAt = anchor ? messageCursorCreatedAt(chatId, anchor) : null;
  if (afterCreatedAt) from = afterCreatedAt;
  if (beforeCreatedAt) to = beforeCreatedAt;
  if (anchorCreatedAt && !from) from = anchorCreatedAt;
  if (anchorCreatedAt && !to) to = anchorCreatedAt;
  if (!from) from = fallbackStart || chatCreatedAtStmt.get(chatId)?.created_at || null;
  if (!from) return [];
  const rows = openEnded || !to
    ? chatSystemEventsFromStmt.all(chatId, from)
    : chatSystemEventsBetweenStmt.all(chatId, from, to);
  return rows.map(chatSystemEventPayload).filter(Boolean);
}

function handleBotMembershipSystemEvent({ chatId, bot, action, actorUserId = null, source = '' } = {}) {
  const normalizedChatId = Number(chatId || 0);
  const normalizedAction = action === 'removed' ? 'removed' : action === 'added' ? 'added' : '';
  if (!normalizedChatId || !normalizedAction || !bot?.user_id) return null;
  return recordChatSystemEvent({
    chatId: normalizedChatId,
    eventType: normalizedAction === 'removed' ? 'member_removed' : 'member_added',
    actorId: actorUserId || null,
    targetUserId: bot.user_id,
    targetUserName: bot.name || bot.display_name || '',
    targetIsAiBot: 1,
    metadata: {
      source: String(source || '').trim() || 'bot_membership',
      bot_id: Number(bot.id || 0),
      bot_provider: bot.provider || 'openai',
      bot_kind: bot.kind || 'text',
    },
    broadcast: !String(source || '').endsWith('_chat_create'),
  });
}

function getChatPins(chatId) {
  return chatPinsStmt.all(chatId).map((row) => ({
    id: row.id,
    chat_id: row.chat_id,
    message_id: row.message_id,
    pinned_by: row.pinned_by,
    pinned_by_name: row.pinned_by_name,
    created_at: row.created_at,
    message_user_id: row.message_user_id,
    message_author_name: row.message_author_name,
    preview_text: pinPreviewText(row),
    attachments: messageAttachments.get(row.message_id),
    file_name: row.file_name || null,
    file_type: row.file_type || null,
    is_voice_note: !!row.voice_message_id,
    is_video_note: row.voice_note_kind === 'video_note',
    is_location: !!row.location_message_id,
  }));
}

function getChatPinPayload(chatId) {
  const chat = chatPinSettingsStmt.get(chatId);
  return {
    pins: getChatPins(chatId),
    allow_unpin_any_pin: chat ? chat.allow_unpin_any_pin !== 0 : false,
  };
}

function broadcastPinsUpdated(chatId, { action = 'updated', actorId = null, messageId = null, pinEvent = null } = {}) {
  const payload = getChatPinPayload(chatId);
  broadcastToChatAll(chatId, {
    type: 'pins_updated',
    chatId,
    pins: payload.pins,
    allow_unpin_any_pin: payload.allow_unpin_any_pin,
    action,
    actorId,
    messageId,
    pin_event: pinEvent || null,
  });
  return {
    ...payload,
    chatId,
    action,
    actorId,
    messageId,
    pin_event: pinEvent || null,
  };
}

function normalizeClientId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (!id || id.length > 128) return null;
  return id;
}

const NOTES_CHAT_NAME = '\u0417\u0430\u043c\u0435\u0442\u043a\u0438';
const NOTES_CHAT_EMOJI = '\uD83D\uDCDD';

function isNotesChatRow(chat) {
  return Number(chat?.is_notes) === 1;
}

function isDocumentChatRow(chat) {
  return Number(chat?.is_document) === 1;
}

function notesChatPayload(chat) {
  if (!chat) return null;
  return {
    ...chat,
    name: NOTES_CHAT_NAME,
    type: 'notes',
    avatar_url: null,
    avatar_emoji: NOTES_CHAT_EMOJI,
    private_user: null,
  };
}

function ensureNotesChatForUser(userId) {
  const ownerId = Number(userId);
  if (!Number.isInteger(ownerId) || ownerId <= 0) return null;

  let chat = db.prepare('SELECT * FROM chats WHERE is_notes=1 AND created_by=? ORDER BY id ASC LIMIT 1')
    .get(ownerId);
  if (!chat) {
    const inserted = db.prepare('INSERT INTO chats(name,type,created_by,is_notes) VALUES(?,?,?,1)')
      .run(NOTES_CHAT_NAME, 'private', ownerId);
    chat = db.prepare('SELECT * FROM chats WHERE id=?').get(inserted.lastInsertRowid);
  }

  db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)').run(chat.id, ownerId);
  db.prepare('DELETE FROM chat_members WHERE chat_id=? AND user_id<>?').run(chat.id, ownerId);
  return chat;
}

// AUTH ROUTES

app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { username, password, displayName } = req.body;
    if (!username || !password || typeof username !== 'string' || typeof password !== 'string')
      return res.status(400).json({ error: 'Username and password required' });
    if (username.length < 3 || username.length > 20)
      return res.status(400).json({ error: 'Username: 3-20 characters' });
    if (!/^[a-zA-Z0-9_]+$/.test(username))
      return res.status(400).json({ error: 'Username: letters, numbers, underscores only' });
    if (password.length < 6 || password.length > 100)
      return res.status(400).json({ error: 'Password: 6-100 characters' });

    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username.toLowerCase()))
      return res.status(409).json({ error: 'Username taken' });

    const hash = await bcrypt.hash(password, 10);
    const isAdmin = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0 ? 1 : 0;
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const name = (displayName && typeof displayName === 'string')
      ? displayName.trim().substring(0, 30) || username : username;
    const language = normalizeUiLanguage(req.body?.language);

    const r = db.prepare('INSERT INTO users(username,password,display_name,is_admin,avatar_color,ui_language) VALUES(?,?,?,?,?,?)')
      .run(username.toLowerCase(), hash, name, isAdmin, color, language);
    const userId = r.lastInsertRowid;

    const gen = db.prepare("SELECT id FROM chats WHERE type='general'").get();
    if (gen) db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)').run(gen.id, userId);
    ensureNotesChatForUser(userId);

    const token = startUserSession(req, res, { id: userId, username: username.toLowerCase() });
    res.json({ token, user: publicUser({ id: userId, username: username.toLowerCase(), display_name: name, is_admin: isAdmin, is_blocked: 0, avatar_color: color, avatar_url: null, ui_theme: 'bananza', ui_visual_mode: 'classic', ui_modal_animation: 'soft', ui_modal_animation_speed: UI_MODAL_ANIMATION_SPEED_DEFAULT, ui_mobile_font_size: UI_MOBILE_FONT_SIZE_DEFAULT, ui_language: language, ui_show_chat_folder_strip_in_all_chats: 0 }) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password || typeof username !== 'string' || typeof password !== 'string')
      return res.status(400).json({ error: 'Username and password required' });

    const u = db.prepare('SELECT * FROM users WHERE username=?').get(username.toLowerCase());
    if (!u) return res.status(401).json({ error: 'Invalid credentials' });
    if (u.is_blocked) return res.status(403).json({ error: 'Account blocked' });

    if (!(await bcrypt.compare(password, u.password)))
      return res.status(401).json({ error: 'Invalid credentials' });

    ensureNotesChatForUser(u.id);
    const token = startUserSession(req, res, u);
    try { db.prepare("UPDATE users SET last_activity = datetime('now') WHERE id = ?").run(u.id); } catch (e) {}
    res.json({ token, user: publicUser(u) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.post('/api/auth/tokens', auth, (req, res) => {
  try {
    const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS}, COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?`).get(req.user.id);
    if (!user) return res.status(404).json({ error: 'Not found' });
    if (user.is_ai_bot) return res.status(400).json({ error: 'API tokens are available for human users only' });
    const lifetime = normalizeApiTokenLifetime(req.body || {});
    res.json(issueApiTokenForUser(user, lifetime, { req, label: apiTokenLabel(req.body?.label) }));
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message || 'Server error' });
  }
});

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: req.user });
});

const bindPushEndpointToSessionStmt = db.prepare(`
  UPDATE push_subscriptions SET session_id=?, updated_at=datetime('now')
  WHERE user_id=? AND endpoint=?
`);

// Called by clients on boot: upgrades a legacy (pre-session) token to a
// revocable session, refreshes the media cookie and binds this device's push
// subscription to the session.
app.post('/api/auth/session', auth, (req, res) => {
  let token = null;
  let sessionId = req.authSessionId;
  let ttlSeconds;
  if (!sessionId) {
    const created = sessionService.createSession(req.user, {
      kind: sessionService.detectClientKind(req),
      req,
    });
    token = created.token;
    sessionId = created.sessionId;
    ttlSeconds = created.ttlSeconds;
    sessionService.setSessionCookie(req, res, token, ttlSeconds);
  } else {
    const session = sessionService.getSession(sessionId);
    const expiresAtMs = session?.expires_at ? Date.parse(`${session.expires_at.replace(' ', 'T')}Z`) : null;
    ttlSeconds = expiresAtMs ? Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000)) : null;
    sessionService.setSessionCookie(req, res, sessionService.bearerToken(req), ttlSeconds);
  }
  const pushEndpoint = typeof req.body?.pushEndpoint === 'string' ? req.body.pushEndpoint.trim() : '';
  if (pushEndpoint) bindPushEndpointToSessionStmt.run(sessionId, req.user.id, pushEndpoint.slice(0, 2048));
  res.json({ ok: true, token, upgraded: Boolean(token), session_id: sessionId });
});

app.get('/api/auth/sessions', auth, (req, res) => {
  const all = sessionService.listSessions(req.user.id, { currentSessionId: req.authSessionId });
  res.json({
    current_session_id: req.authSessionId || null,
    sessions: all.filter((session) => session.kind !== 'api'),
    api_tokens: all.filter((session) => session.kind === 'api'),
  });
});

app.delete('/api/auth/sessions/:id', auth, (req, res) => {
  const sessionId = String(req.params.id || '');
  const revoked = sessionService.revokeSession(req.user.id, sessionId, 'user');
  if (!revoked) return res.status(404).json({ error: 'Session not found' });
  const current = sessionId === req.authSessionId;
  if (current) sessionService.clearSessionCookie(req, res);
  res.json({ ok: true, current });
});

app.post('/api/auth/sessions/revoke-others', auth, (req, res) => {
  const revoked = sessionService.revokeAllForUser(req.user.id, {
    exceptSessionId: req.authSessionId,
    reason: 'user_revoke_others',
  });
  const currentRevoked = !req.authSessionId;
  if (currentRevoked) sessionService.clearSessionCookie(req, res);
  res.json({ ok: true, revoked, current_revoked: currentRevoked });
});

app.post('/api/auth/logout', (req, res) => {
  const verified = sessionService.verifyAccessToken(sessionService.bearerToken(req), { req, touchSession: false })
    || sessionService.verifyRequestCookie(req);
  if (verified?.sessionId) sessionService.revokeSession(verified.userId, verified.sessionId, 'logout');
  sessionService.clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Presence is personalized for every HTTP and WebSocket viewer.
personalBlocks.registerRoutes(app, auth);
hiddenMessages.registerRoutes(app, auth, { sendToUser, changed: userId => sendChatListUpdated(userId, { reason: 'messages_hidden' }) });
privacyService.registerRoutes(app, auth, { changed: broadcastOnlineUsers, sendToUser });
app.use('/api/chats', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    res.once('finish', () => { if (req.user && res.statusCode < 400) broadcastOnlineUsers(); });
  }
  next();
});

// USER ROUTES

app.get('/api/users', auth, (req, res) => {
  const users = db.prepare('SELECT id,username,display_name,avatar_color,avatar_url,profile_status_key,profile_status_text,is_blocked,0 as is_ai_bot FROM users WHERE id!=? AND COALESCE(is_ai_bot,0)=0').all(req.user.id);
  const botUsers = aiBotFeature?.listSelectableBotUsersForViewer(req.user) || [];
  res.json([
    ...users.map((u) => ({ ...u, ...privacyService.present(req.user.id, u.id) })),
    ...botUsers,
  ]);
});

// CHAT ROUTES

function boolPreferenceValue(value, fallback = true) {
  if (typeof value === 'boolean') return value;
  if (value === 0 || value === 1) return !!value;
  if (value === '0' || value === '1') return value === '1';
  return fallback;
}

function chatPreferencesPayload(row) {
  return {
    notify_enabled: row ? row.notify_enabled !== 0 : true,
    sounds_enabled: row ? row.sounds_enabled !== 0 : true,
    mute_until: row?.mute_until || null,
    notification_cutoff_at: row?.notification_cutoff_at || null,
    muted: isMuted(row),
  };
}

function chatSidebarPinPayload(row) {
  const order = row?.chat_list_pin_order == null ? null : Number(row.chat_list_pin_order);
  const normalizedOrder = Number.isFinite(order) && order > 0 ? Math.floor(order) : null;
  return {
    is_pinned: normalizedOrder != null,
    chat_list_pin_order: normalizedOrder,
  };
}

function sendChatListUpdated(userId, data = {}) {
  const id = Number(userId || 0);
  if (!id) return;
  sendToUser(id, {
    type: 'chat_list_updated',
    ...data,
  });
}

function isGeneralChatRow(chat) {
  return String(chat?.type || '') === 'general';
}

function isGroupOrPrivateChatRow(chat) {
  const type = String(chat?.type || '');
  return type === 'group' || type === 'private';
}

const CHAT_INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

function publicChatPayload(chat) {
  if (!chat || typeof chat !== 'object') return chat;
  const payload = { ...chat };
  delete payload.invite_token;
  delete payload.invite_token_created_at;
  return payload;
}

function publicChatPayloadForViewer(chat, viewerUserId) {
  const payload = publicChatPayload(chat);
  if (!payload) return payload;
  if (viewerUserId) Object.assign(payload, chatAccessPayloadForUser(payload, viewerUserId));
  if (isNotesChatRow(payload)) return notesChatPayload(payload);
  if (payload.type === 'private') {
    const other = privatePeerPayload(payload.id, viewerUserId);
    if (other) {
      payload.private_user = other;
      if (Number(other.is_ai_bot) === 0 || !String(payload.name || '').trim()) {
        payload.name = other.display_name;
      }
    }
  }
  if (payload.type === 'group') payload.avatar_url = payload.avatar_url || null;
  return payload;
}

function generateChatInviteToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function chatInvitePath(token) {
  return `/join/${encodeURIComponent(String(token || ''))}`;
}

function chatInvitePayload(req, token) {
  const pathValue = chatInvitePath(token);
  const origin = `${req.protocol}://${req.get('host') || 'localhost'}`;
  return {
    path: pathValue,
    url: new URL(pathValue, origin).href,
    token,
  };
}

function inviteLinksSupportedForChat(chat) {
  return Boolean(chat && chat.type === 'group' && !isNotesChatRow(chat) && !isDocumentChatRow(chat) && !isGeneralChatRow(chat));
}

function canManageChatInviteLink(chat, user) {
  if (!chat || !user || !inviteLinksSupportedForChat(chat)) return false;
  return canChat(chat, user, 'manage_invite');
}

function ensureChatInviteToken(chatId) {
  const id = Number(chatId || 0);
  if (!id) return null;
  const existing = db.prepare('SELECT invite_token FROM chats WHERE id=?').get(id);
  if (existing?.invite_token) return existing.invite_token;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const token = generateChatInviteToken();
    try {
      db.prepare("UPDATE chats SET invite_token=?, invite_token_created_at=datetime('now') WHERE id=?")
        .run(token, id);
      return token;
    } catch (error) {
      if (!String(error?.code || error?.message || '').includes('CONSTRAINT')) throw error;
    }
  }
  throw new Error('Could not create invite link');
}

function rotateChatInviteToken(chatId) {
  const id = Number(chatId || 0);
  if (!id) return null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const token = generateChatInviteToken();
    try {
      db.prepare("UPDATE chats SET invite_token=?, invite_token_created_at=datetime('now') WHERE id=?")
        .run(token, id);
      return token;
    } catch (error) {
      if (!String(error?.code || error?.message || '').includes('CONSTRAINT')) throw error;
    }
  }
  throw new Error('Could not refresh invite link');
}

documentsFeature = createDocumentsFeature({
  app,
  server,
  db,
  auth,
  verifyToken: (token, req) => sessionService.verifyAccessToken(token, { req, reportBlocked: true }),
  onGuestSession: (req, res, token) => fileAccess.rememberDocumentGuest(req, res, token),
  sendToUser,
  broadcastToChatAll,
  publicChatPayload,
  publicChatPayloadForViewer,
  recordChatSystemEvent,
  pushFeature,
  aiBotFeature,
  uploadsDir: UPLOADS_DIR,
  uploadLimiter: upLimiter,
  ensureNotesChatForUser,
  hydrateMessageById: (messageId, viewerUserId) => hydrateMessageById(messageId, viewerUserId),
  notifyMessageCreated: (message) => pushFeature.notifyMessageCreated(message),
  onMessagePublished: (message) => handleChatListMessageCreated(message),
});

function canManageDestructiveChat(chat, user, action) {
  if (!chat || !user) return false;
  if (isNotesChatRow(chat) || isGeneralChatRow(chat) || !isGroupOrPrivateChatRow(chat)) return false;
  return canChat(chat, user, action);
}

function getChatLastAnyMessageId(chatId) {
  const row = db.prepare('SELECT COALESCE(MAX(id),0) as last_id FROM messages WHERE chat_id=?').get(chatId);
  return Number(row?.last_id || 0);
}

function revealHiddenChatForUser(chatId, userId, data = {}) {
  const cid = Number(chatId || 0);
  const uid = Number(userId || 0);
  if (!cid || !uid) return false;
  const result = db.prepare(`
    UPDATE chat_members
    SET hidden_at=NULL, hidden_after_message_id=NULL
    WHERE chat_id=? AND user_id=? AND hidden_after_message_id IS NOT NULL
  `).run(cid, uid);
  if (result.changes > 0) {
    sendChatListUpdated(uid, {
      chatId: cid,
      reason: data.reason || 'chat_revealed',
      messageId: data.messageId || null,
    });
    return true;
  }
  return false;
}

function revealHiddenChatForMembers(chatId, data = {}) {
  const cid = Number(chatId || 0);
  if (!cid) return 0;
  const hidden = db.prepare(`
    SELECT user_id
    FROM chat_members
    WHERE chat_id=? AND hidden_after_message_id IS NOT NULL
  `).all(cid);
  if (!hidden.length) return 0;
  db.prepare(`
    UPDATE chat_members
    SET hidden_at=NULL, hidden_after_message_id=NULL
    WHERE chat_id=? AND hidden_after_message_id IS NOT NULL
  `).run(cid);
  hidden.forEach(({ user_id }) => {
    sendChatListUpdated(user_id, {
      chatId: cid,
      reason: data.reason || 'new_message',
      messageId: data.messageId || null,
    });
  });
  return hidden.length;
}

function handleChatListMessageCreated(message) {
  const chatId = Number(message?.chat_id || message?.chatId || 0);
  const messageId = Number(message?.id || 0);
  if (!chatId || !messageId) return;
  revealHiddenChatForMembers(chatId, { reason: 'new_message', messageId });
}

async function handleUserMessageCreated(message, options = {}) {
  handleChatListMessageCreated(message);
  if (!options.skipBotTrigger && aiInitiativeFeature?.handleMessageCreated) {
    const handled = await aiInitiativeFeature.handleMessageCreated(message).catch((error) => {
      console.warn('[ai-initiative] message hook failed:', error.message);
      return false;
    });
    if (handled) {
      return aiBotFeature?.handleMessageCreated(message, { ...options, skipBotTrigger: true });
    }
  }
  return aiBotFeature?.handleMessageCreated(message, options);
}

function getChatMemberPreferences(chatId, userId) {
  return chatMemberPreferencesStmt.get(chatId, userId) || null;
}

const pinChatForUserTx = db.transaction((chatId, userId) => {
  const member = getChatMemberPreferences(chatId, userId);
  if (!member) return null;
  const currentOrder = member.chat_list_pin_order == null ? null : Number(member.chat_list_pin_order);
  if (Number.isFinite(currentOrder) && currentOrder > 0) {
    return { ...member, ...chatSidebarPinPayload(member) };
  }
  const maxRow = db.prepare('SELECT MAX(chat_list_pin_order) as max_order FROM chat_members WHERE user_id=?').get(userId);
  const nextOrder = Math.max(0, Number(maxRow?.max_order || 0)) + 1;
  db.prepare('UPDATE chat_members SET chat_list_pin_order=? WHERE chat_id=? AND user_id=?')
    .run(nextOrder, chatId, userId);
  return {
    ...member,
    chat_list_pin_order: nextOrder,
    is_pinned: true,
  };
});

const unpinChatForUserTx = db.transaction((chatId, userId) => {
  const member = getChatMemberPreferences(chatId, userId);
  if (!member) return null;
  const currentOrder = member.chat_list_pin_order == null ? null : Number(member.chat_list_pin_order);
  if (!Number.isFinite(currentOrder) || currentOrder <= 0) {
    return { ...member, ...chatSidebarPinPayload(member) };
  }
  db.prepare('UPDATE chat_members SET chat_list_pin_order=NULL WHERE chat_id=? AND user_id=?')
    .run(chatId, userId);
  db.prepare('UPDATE chat_members SET chat_list_pin_order=chat_list_pin_order-1 WHERE user_id=? AND chat_list_pin_order>?')
    .run(userId, currentOrder);
  return {
    ...member,
    chat_list_pin_order: null,
    is_pinned: false,
  };
});

const movePinnedChatForUserTx = db.transaction((chatId, userId, direction) => {
  const member = getChatMemberPreferences(chatId, userId);
  if (!member) return { error: 'not_member' };
  const currentOrder = member.chat_list_pin_order == null ? null : Number(member.chat_list_pin_order);
  if (!Number.isFinite(currentOrder) || currentOrder <= 0) return { error: 'not_pinned' };
  const isUp = direction === 'up';
  const adjacent = isUp
    ? db.prepare(`
        SELECT chat_id, chat_list_pin_order
        FROM chat_members
        WHERE user_id=? AND chat_list_pin_order IS NOT NULL AND chat_list_pin_order<?
        ORDER BY chat_list_pin_order DESC
        LIMIT 1
      `).get(userId, currentOrder)
    : db.prepare(`
        SELECT chat_id, chat_list_pin_order
        FROM chat_members
        WHERE user_id=? AND chat_list_pin_order IS NOT NULL AND chat_list_pin_order>?
        ORDER BY chat_list_pin_order ASC
        LIMIT 1
      `).get(userId, currentOrder);
  if (!adjacent) {
    return {
      moved: false,
      sidebar_pin: {
        ...member,
        ...chatSidebarPinPayload(member),
      },
    };
  }
  db.prepare('UPDATE chat_members SET chat_list_pin_order=? WHERE chat_id=? AND user_id=?')
    .run(Number(adjacent.chat_list_pin_order), chatId, userId);
  db.prepare('UPDATE chat_members SET chat_list_pin_order=? WHERE chat_id=? AND user_id=?')
    .run(currentOrder, adjacent.chat_id, userId);
  return {
    moved: true,
    sidebar_pin: {
      ...member,
      chat_list_pin_order: Number(adjacent.chat_list_pin_order),
      is_pinned: true,
    },
  };
});

function safeUploadPath(storedName, baseDir = UPLOADS_DIR) {
  const name = path.basename(String(storedName || ''));
  return name ? path.join(baseDir, name) : '';
}

function sanitizeAttachmentFilename(filename) {
  const value = String(filename || 'Attachment')
    .replace(/[\/\\?%*:|"<>]/g, '_')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  return value || 'Attachment';
}

function buildContentDisposition(dispositionType, filename) {
  const safeFilename = sanitizeAttachmentFilename(filename);
  const normalized = typeof safeFilename.normalize === 'function'
    ? safeFilename.normalize('NFKD')
    : safeFilename;
  const asciiFallback = normalized
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '_')
    .trim() || 'attachment';
  const encodedFilename = encodeURIComponent(safeFilename)
    .replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, '%2A');
  return `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`;
}

function applyStoredFileHeaders(res, file, { dispositionType = 'attachment' } = {}) {
  const mimeType = normalizeMimeType(file?.mime_type) || 'application/octet-stream';
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Disposition', buildContentDisposition(dispositionType, file?.original_name));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', fileAccess.cacheControl());
}

function applyVideoPosterHeaders(res, filename = 'video-poster.jpg') {
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Content-Disposition', buildContentDisposition('inline', filename));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', fileAccess.cacheControl());
}

function applySvgPreviewSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox");
}

function unlinkIfPresent(filePath) {
  if (!filePath) return;
  fs.unlink(filePath, () => {});
}

function getUploadedField(reqFiles, fieldName) {
  return Array.isArray(reqFiles?.[fieldName]) ? reqFiles[fieldName][0] || null : null;
}

function flattenUploadedFiles(reqFiles = {}) {
  return Object.values(reqFiles || {}).flat().filter(Boolean);
}

function cleanupUploadedFileEntries(entries = []) {
  for (const file of entries) {
    if (file?.path) fs.unlink(file.path, () => {});
  }
}

function chatAssetPathFromUrl(url, baseDir) {
  if (!url) return '';
  return safeUploadPath(path.basename(String(url)), baseDir);
}

function collectChatFileRows(chatId) {
  return db.prepare(`
    SELECT id, stored_name
    FROM files
    WHERE id IN (
      SELECT m.file_id
      FROM messages m
      WHERE m.chat_id=? AND m.file_id IS NOT NULL
      UNION
      SELECT a.file_id FROM message_attachments a JOIN messages m ON m.id=a.message_id WHERE m.chat_id=?
      UNION
      SELECT vm.transcription_file_id
      FROM voice_messages vm
      JOIN messages m ON m.id=vm.message_id
      WHERE m.chat_id=? AND vm.transcription_file_id IS NOT NULL
    )
  `).all(chatId, chatId, chatId);
}

function deleteAiMemoryForChat(chatId) {
  [
    'message_embeddings',
    'memory_chunks',
    'room_summaries',
    'memory_facts',
    'ai_memory_jobs',
    'yandex_message_embeddings',
    'yandex_memory_chunks',
    'yandex_room_summaries',
    'yandex_memory_facts',
    'yandex_memory_jobs',
    'grok_message_embeddings',
    'grok_memory_chunks',
    'grok_room_summaries',
    'grok_memory_facts',
    'grok_memory_jobs',
  ].forEach((table) => {
    db.prepare(`DELETE FROM ${table} WHERE chat_id=?`).run(chatId);
  });
}

const deleteChatMessageDataTx = db.transaction((chatId, { deleteChat = false } = {}) => {
  if (deleteChat) {
    db.prepare('UPDATE messages SET saved_from_chat_id=NULL WHERE saved_from_chat_id=?').run(chatId);
  }
  db.prepare(`
    UPDATE messages
    SET reply_to_id=NULL
    WHERE reply_to_id IN (SELECT id FROM messages WHERE chat_id=?)
  `).run(chatId);
  db.prepare(`
    UPDATE messages
    SET forwarded_from_message_id=NULL
    WHERE forwarded_from_message_id IN (SELECT id FROM messages WHERE chat_id=?)
  `).run(chatId);
  db.prepare(`
    UPDATE messages
    SET saved_from_message_id=NULL
    WHERE saved_from_message_id IN (SELECT id FROM messages WHERE chat_id=?)
  `).run(chatId);

  db.prepare('DELETE FROM message_pin_events WHERE chat_id=?').run(chatId);
  db.prepare('DELETE FROM chat_system_events WHERE chat_id=?').run(chatId);
  db.prepare('DELETE FROM message_pins WHERE chat_id=?').run(chatId);
  db.prepare('DELETE FROM message_mentions WHERE chat_id=?').run(chatId);
  deleteAiMemoryForChat(chatId);
  db.prepare('DELETE FROM messages WHERE chat_id=?').run(chatId);
  db.prepare('UPDATE chat_members SET last_read_id=0 WHERE chat_id=?').run(chatId);
  if (deleteChat) db.prepare('DELETE FROM chats WHERE id=?').run(chatId);
});

function deleteChatMessageData(chatId, options = {}) {
  const cid = Number(chatId || 0);
  if (!cid) return { fileRows: [] };
  let fileRows = collectChatFileRows(cid);
  deleteChatMessageDataTx(cid, options);
  fileRows = fileRows.filter(file => !messageAttachments.isReferenced(file.id));
  for (const file of fileRows) {
    db.prepare('DELETE FROM files WHERE id=?').run(file.id);
  }
  fileRows.forEach((file) => {
    unlinkIfPresent(safeUploadPath(file.stored_name));
    deleteVideoPoster(UPLOADS_DIR, file.stored_name);
  });
  return { fileRows };
}

function decorateChatListRows(rows, viewerUserId) {
  const uid = Number(viewerUserId || 0);
  const viewer = uid ? chatAccessUserStmt.get(uid) : null;
  for (const chat of rows) {
    if (viewer) Object.assign(chat, chatRoles.accessPayload(chat, viewer));
    chat.last_attachment_count = chat.last_message_id ? messageAttachments.get(chat.last_message_id).length : 0;
    delete chat.invite_token;
    delete chat.invite_token_created_at;
    Object.assign(chat, chatPreferencesPayload(chat));
    chat.contact_unavailable = personalBlocks.privateChatUnavailable(chat.id, uid);
    Object.assign(chat, chatSidebarPinPayload(chat));
    if (isDocumentChatRow(chat)) {
      chat.is_document = 1;
      chat.document_title = chat.document_title || chat.name;
      chat.last_time = chat.document_updated_at || chat.last_time || chat.created_at || null;
      chat.last_message_id = 0;
      chat.first_unread_id = null;
      chat.unread_count = 0;
    } else if (isNotesChatRow(chat)) {
      Object.assign(chat, notesChatPayload(chat));
    } else if (chat.type === 'private') {
      const other = privatePeerPayload(chat.id, uid);
      if (other) {
        chat.private_user = other;
        if (Number(other.is_ai_bot) === 0 || !String(chat.name || '').trim()) {
          chat.name = other.display_name;
        }
      }
    }
    if (chat.type === 'group') {
      chat.avatar_url = chat.avatar_url || null;
    }
    if (!isDocumentChatRow(chat)) {
      const lastRead = chat.last_read_id || 0;
      const unread = db.prepare(`SELECT COUNT(*) as c FROM messages m WHERE chat_id=? AND id>? AND is_deleted=0 AND user_id!=? AND ${hiddenMessages.visible('m', uid)}`).get(chat.id, lastRead, uid);
      chat.unread_count = unread ? unread.c : 0;
    }
    if (!String(chat.last_text || '').trim() && Number(chat.last_voice_message_id || 0) > 0) {
      chat.last_text = chat.last_note_kind === 'video_note' ? 'Видео-заметка' : 'Голосовое сообщение';
    }
    if (!String(chat.last_text || '').trim() && Number(chat.last_location || 0) > 0) {
      chat.last_text = '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430';
    }
  }
  return rows;
}

app.get('/api/chats', auth, (req, res) => {
  ensureNotesChatForUser(req.user.id);
  const rows = db.prepare(`
    SELECT c.*,
      d.title as document_title,
      d.updated_at as document_updated_at,
      cm.notify_enabled,
      cm.sounds_enabled, cm.mute_until, cm.notification_cutoff_at,
      cm.chat_list_pin_order,
      cm.hidden_at,
      cm.hidden_after_message_id,
      CASE WHEN cm.chat_list_pin_order IS NULL THEN 0 ELSE 1 END as is_pinned,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT COALESCE(NULLIF(m.text, ''), NULLIF(vm.transcription_text, ''))
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_text,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT vm.message_id
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_voice_message_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT COALESCE(vm.note_kind, 'voice')
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_note_kind,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN d.updated_at ELSE (SELECT m.created_at FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_time,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT u.display_name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_user,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT m.file_id FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_file_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN 0 ELSE (SELECT CASE WHEN ml.message_id IS NOT NULL THEN 1 ELSE 0 END
        FROM messages m
        LEFT JOIN message_locations ml ON ml.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_location,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN 0 ELSE (SELECT MAX(m.id) FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)) END as last_message_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT MIN(m.id) FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) AND m.id>COALESCE(cm.last_read_id,0) AND m.user_id!=cm.user_id) END as first_unread_id,
      cm.last_read_id
    FROM chats c
    JOIN chat_members cm ON cm.chat_id=c.id
    LEFT JOIN documents d ON d.chat_id=c.id
    WHERE cm.user_id=?
      AND (
        cm.hidden_after_message_id IS NULL
        OR (
          SELECT COALESCE(MAX(mh.id),0)
          FROM messages mh
          WHERE mh.chat_id=c.id
        ) > COALESCE(cm.hidden_after_message_id,0)
      )
    ORDER BY
      CASE WHEN cm.chat_list_pin_order IS NULL THEN 1 ELSE 0 END ASC,
      cm.chat_list_pin_order ASC,
      last_time DESC NULLS LAST,
      c.created_at DESC
  `).all(req.user.id);

  res.json(decorateChatListRows(rows, req.user.id));
});

app.get('/api/chats/hidden', auth, (req, res) => {
  const query = String(req.query.q || '').trim().toLowerCase();
  if (query.length > 80) return res.status(400).json({ error: 'Search query is too long' });
  const rows = db.prepare(`
    SELECT c.*,
      d.title as document_title,
      d.updated_at as document_updated_at,
      cm.notify_enabled,
      cm.sounds_enabled, cm.mute_until, cm.notification_cutoff_at,
      cm.chat_list_pin_order,
      cm.hidden_at,
      cm.hidden_after_message_id,
      CASE WHEN cm.chat_list_pin_order IS NULL THEN 0 ELSE 1 END as is_pinned,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT COALESCE(NULLIF(m.text, ''), NULLIF(vm.transcription_text, ''))
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_text,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT vm.message_id
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_voice_message_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT COALESCE(vm.note_kind, 'voice')
        FROM messages m
        LEFT JOIN voice_messages vm ON vm.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_note_kind,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN d.updated_at ELSE (SELECT m.created_at FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_time,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT u.display_name FROM messages m JOIN users u ON u.id=m.user_id WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_user,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT m.file_id FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) ORDER BY m.id DESC LIMIT 1) END as last_file_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN 0 ELSE (SELECT CASE WHEN ml.message_id IS NOT NULL THEN 1 ELSE 0 END
        FROM messages m
        LEFT JOIN message_locations ml ON ml.message_id=m.id
        WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)
        ORDER BY m.id DESC LIMIT 1) END as last_location,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN 0 ELSE (SELECT MAX(m.id) FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id)) END as last_message_id,
      CASE WHEN COALESCE(c.is_document,0)=1 THEN NULL ELSE (SELECT MIN(m.id) FROM messages m WHERE m.chat_id=c.id AND m.is_deleted=0 AND NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=cm.user_id AND uh.message_id=m.id) AND m.id>COALESCE(cm.last_read_id,0) AND m.user_id!=cm.user_id) END as first_unread_id,
      cm.last_read_id
    FROM chats c
    JOIN chat_members cm ON cm.chat_id=c.id
    LEFT JOIN documents d ON d.chat_id=c.id
    WHERE cm.user_id=?
      AND cm.hidden_after_message_id IS NOT NULL
    ORDER BY
      last_time DESC NULLS LAST,
      c.created_at DESC
    LIMIT 50
  `).all(req.user.id);
  const decorated = decorateChatListRows(rows, req.user.id)
    .map((chat) => ({ ...chat, is_hidden: true }))
    .filter((chat) => {
      if (!query) return true;
      return [
        chat.name || '',
        chat.document_title || '',
        chat.private_user?.display_name || '',
        chat.private_user?.username || '',
        chat.private_user?.ai_bot_mention || '',
        chat.private_user?.ai_bot_model || '',
      ].join(' ').toLowerCase().includes(query);
    })
    .slice(0, 20);
  res.json({ chats: decorated });
});

app.post('/api/chats', auth, (req, res) => {
  const { name, type, memberIds } = req.body;
  if (!name || typeof name !== 'string' || name.length > 50) return res.status(400).json({ error: 'Invalid name' });
  if (type !== 'group') return res.status(400).json({ error: 'Invalid type' });

  const requestedIds = [...new Set(
    (Array.isArray(memberIds) ? memberIds : [])
      .filter((value) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value !== req.user.id)
  )];
  const unavailableError = { error: 'Selected users are unavailable' };
  const fetchedUsers = requestedIds.length
    ? db.prepare(`SELECT id, display_name, COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id IN (${requestedIds.map(() => '?').join(',')})`)
      .all(...requestedIds)
    : [];
  if (fetchedUsers.length !== requestedIds.length) {
    return res.status(400).json(unavailableError);
  }
  const humanTargets = fetchedUsers.filter((row) => Number(row.is_ai_bot) === 0);
  const botTargets = fetchedUsers.filter((row) => Number(row.is_ai_bot) !== 0);
  const selectableBots = botTargets.map((row) => aiBotFeature?.getSelectableBotByUserId(row.id, req.user)).filter(Boolean);
  if (selectableBots.length !== botTargets.length) {
    return res.status(400).json(unavailableError);
  }

  const groupCreateResult = db.transaction(() => {
    const created = db.prepare('INSERT INTO chats(name,type,created_by,members_can_edit_info,members_can_add_members,members_can_pin) VALUES(?,?,?,?,?,?)').run(name.trim(), 'group', req.user.id, ...NEW_GROUP_MEMBER_PERMISSIONS);
    const createdChatId = Number(created.lastInsertRowid || 0);
    const addMemberStmt = db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)');
    db.prepare("INSERT OR IGNORE INTO chat_members(chat_id,user_id,role) VALUES(?,?,'owner')").run(createdChatId, req.user.id);
    humanTargets.forEach((user) => addMemberStmt.run(createdChatId, user.id));
    const createdChat = db.prepare('SELECT * FROM chats WHERE id=?').get(createdChatId);
    recordChatSystemEvent({
      chatId: createdChatId,
      eventType: 'chat_created',
      actor: req.user,
      metadata: { chat_name: createdChat.name },
      broadcast: false,
    });
    humanTargets.forEach((user) => {
      recordChatSystemEvent({
        chatId: createdChatId,
        eventType: 'member_added',
        actor: req.user,
        target: user,
        metadata: { source: 'group_chat_create' },
        broadcast: false,
      });
    });
    selectableBots.forEach((bot) => {
      aiBotFeature?.attachBotToChatWithDefaults(createdChatId, bot, {
        actorUserId: req.user.id,
        source: 'group_chat_create',
        chatRow: createdChat,
      });
    });
    return {
      createdChat,
      humanMemberIds: [...new Set([req.user.id, ...humanTargets.map((user) => Number(user.id))])],
    };
  })();

  groupCreateResult.humanMemberIds.forEach((userId) => {
    sendToUser(userId, {
      type: 'chat_created',
      chat: publicChatPayload(groupCreateResult.createdChat),
      actorId: req.user.id,
      actorName: req.user.display_name,
      is_invite: userId !== req.user.id,
    });
    if (userId !== req.user.id) {
      pushFeature.notifyChatInvite(userId, {
      actorId: req.user.id,
        chat: publicChatPayload(groupCreateResult.createdChat),
        actorName: req.user.display_name,
      });
    }
  });
  return res.json(publicChatPayload(groupCreateResult.createdChat));

  const r = db.prepare('INSERT INTO chats(name,type,created_by,members_can_edit_info,members_can_add_members,members_can_pin) VALUES(?,?,?,?,?,?)').run(name.trim(), 'group', req.user.id, ...NEW_GROUP_MEMBER_PERMISSIONS);
  const chatId = r.lastInsertRowid;
  db.prepare("INSERT INTO chat_members(chat_id,user_id,role) VALUES(?,?,'owner')").run(chatId, req.user.id);

  if (Array.isArray(memberIds)) {
    const stmt = db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)');
    for (const mid of memberIds) {
      if (typeof mid === 'number' && mid !== req.user.id) stmt.run(chatId, mid);
    }
  }

  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id=?').all(chatId);
  members.forEach(({ user_id }) => {
    sendToUser(user_id, {
      type: 'chat_created',
      chat: publicChatPayload(chat),
      actorId: req.user.id,
      actorName: req.user.display_name,
      is_invite: user_id !== req.user.id,
    });
    if (user_id !== req.user.id) {
      pushFeature.notifyChatInvite(user_id, {
      actorId: req.user.id,
        chat: publicChatPayload(chat),
        actorName: req.user.display_name,
      });
    }
  });
  res.json(publicChatPayload(chat));
});

app.post('/api/chats/private', auth, (req, res) => {
  const { targetUserId } = req.body;
  if (!targetUserId || typeof targetUserId !== 'number') return res.status(400).json({ error: 'Target user required' });
  if (Number(targetUserId) === Number(req.user.id)) return res.status(400).json({ error: 'Target user required' });

  const requestedTarget = db.prepare('SELECT id,display_name,COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(targetUserId);
  if (!requestedTarget) return res.status(404).json({ error: 'User not found' });

  const isBotTarget = Number(requestedTarget.is_ai_bot) !== 0;
  const botTarget = isBotTarget
    ? (aiBotFeature?.getSelectableBotByUserId(targetUserId, req.user) || null)
    : null;
  if (isBotTarget && !botTarget) {
    return res.status(404).json({ error: 'User not found' });
  }

  if (!isBotTarget) {
    const existingPrivateChat = db.prepare(`
      SELECT c.id FROM chats c
      JOIN chat_members cm1 ON cm1.chat_id=c.id AND cm1.user_id=?
      JOIN chat_members cm2 ON cm2.chat_id=c.id AND cm2.user_id=?
      WHERE c.type='private' AND COALESCE(c.is_notes,0)=0
    `).get(req.user.id, targetUserId);

    if (existingPrivateChat) {
      revealHiddenChatForUser(existingPrivateChat.id, req.user.id, { reason: 'private_search' });
      const existingChat = db.prepare('SELECT * FROM chats WHERE id=?').get(existingPrivateChat.id);
      return res.json(publicChatPayload(existingChat));
    }
  }

  const createdPrivateChat = db.transaction(() => {
    const initialName = botTarget
      ? String(botTarget.name || requestedTarget.display_name || 'AI bot').trim() || 'AI bot'
      : 'Private';
    const result = db.prepare('INSERT INTO chats(name,type,created_by) VALUES(?,?,?)').run(initialName, 'private', req.user.id);
    const createdChatId = Number(result.lastInsertRowid || 0);
    db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,?)').run(createdChatId, req.user.id);
    if (botTarget) {
      const chatRow = db.prepare('SELECT * FROM chats WHERE id=?').get(createdChatId);
      recordChatSystemEvent({
        chatId: createdChatId,
        eventType: 'chat_created',
        actor: req.user,
        metadata: { chat_name: chatRow.name },
        broadcast: false,
      });
      aiBotFeature?.attachBotToChatWithDefaults(createdChatId, botTarget, {
        actorUserId: req.user.id,
        source: 'private_chat_create',
        chatRow,
      });
      return chatRow;
    }
    db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,?)').run(createdChatId, targetUserId);
    return db.prepare('SELECT * FROM chats WHERE id=?').get(createdChatId);
  })();

  if (!botTarget) {
    sendToUser(targetUserId, {
      type: 'chat_created',
      chat: { ...publicChatPayload(createdPrivateChat), name: req.user.display_name },
      actorId: req.user.id,
      actorName: req.user.display_name,
      is_invite: true,
    });
    pushFeature.notifyChatInvite(targetUserId, {
      actorId: req.user.id,
      chat: { ...publicChatPayload(createdPrivateChat), name: req.user.display_name },
      actorName: req.user.display_name,
      title: req.user.display_name,
    });
  }
  return res.json(publicChatPayload(createdPrivateChat));

  const target = db.prepare('SELECT id,display_name FROM users WHERE id=?').get(targetUserId);
  if (!target) return res.status(404).json({ error: 'User not found' });

  const existing = db.prepare(`
    SELECT c.id FROM chats c
    JOIN chat_members cm1 ON cm1.chat_id=c.id AND cm1.user_id=?
    JOIN chat_members cm2 ON cm2.chat_id=c.id AND cm2.user_id=?
    WHERE c.type='private' AND COALESCE(c.is_notes,0)=0
  `).get(req.user.id, targetUserId);

  if (existing) {
    revealHiddenChatForUser(existing.id, req.user.id, { reason: 'private_search' });
    const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(existing.id);
    return res.json(publicChatPayload(chat));
  }

  const r = db.prepare("INSERT INTO chats(name,type,created_by) VALUES('Private','private',?)").run(req.user.id);
  const chatId = r.lastInsertRowid;
  db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,?)').run(chatId, req.user.id);
  db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,?)').run(chatId, targetUserId);

  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  sendToUser(targetUserId, {
    type: 'chat_created',
    chat: { ...publicChatPayload(chat), name: req.user.display_name },
    actorId: req.user.id,
    actorName: req.user.display_name,
    is_invite: true,
  });
  pushFeature.notifyChatInvite(targetUserId, {
      actorId: req.user.id,
    chat: { ...publicChatPayload(chat), name: req.user.display_name },
    actorName: req.user.display_name,
    title: req.user.display_name,
  });
  res.json(publicChatPayload(chat));
});

app.get('/api/chats/:chatId/members', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  res.json(db.prepare(`
    SELECT
      u.id,
      u.username,
      u.display_name,
      u.avatar_color,
      u.avatar_url,
      u.profile_status_key,
      u.profile_status_text,
      COALESCE(u.is_ai_bot, 0) as is_ai_bot,
      COALESCE(ab.id, 0) as ai_bot_id,
      COALESCE(ab.provider, '') as ai_bot_provider,
      COALESCE(ab.kind, '') as ai_bot_kind,
      COALESCE(ab.mention, '') as ai_bot_mention,
      COALESCE(ab.image_risk_filter_enabled, 1) as ai_bot_image_risk_filter_enabled,
      CASE
        WHEN COALESCE(ab.kind, 'text')='image' THEN COALESCE(ab.image_model, '')
        ELSE COALESCE(ab.response_model, '')
      END as ai_bot_model,
      COALESCE(cm.role, 'member') as role
    FROM users u
    JOIN chat_members cm ON cm.user_id=u.id
    LEFT JOIN ai_bots ab ON ab.user_id=u.id
    WHERE cm.chat_id=?
  `).all(chatId));
});

app.get('/api/chats/:chatId/mention-targets', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  res.json({ targets: getMentionTargets(chatId) });
});

app.get('/api/chats/:chatId/preferences', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const row = db.prepare('SELECT notify_enabled,sounds_enabled,mute_until,notification_cutoff_at FROM chat_members WHERE chat_id=? AND user_id=?')
    .get(chatId, req.user.id);
  if (!row) return res.status(403).json({ error: 'Not a member' });
  res.json({ preferences: chatPreferencesPayload(row) });
});

app.put('/api/chats/:chatId/preferences', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const row = db.prepare('SELECT notify_enabled,sounds_enabled,mute_until,notification_cutoff_at FROM chat_members WHERE chat_id=? AND user_id=?')
    .get(chatId, req.user.id);
  if (!row) return res.status(403).json({ error: 'Not a member' });
  const next = {
    notify_enabled: boolPreferenceValue(req.body?.notify_enabled, row.notify_enabled !== 0),
    sounds_enabled: boolPreferenceValue(req.body?.sounds_enabled, row.sounds_enabled !== 0),
  };
  try { Object.assign(next, computeMute(req.body || {}, row)); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  db.prepare('UPDATE chat_members SET notify_enabled=?, sounds_enabled=?,mute_until=?,notification_cutoff_at=? WHERE chat_id=? AND user_id=?')
    .run(next.notify_enabled ? 1 : 0, next.sounds_enabled ? 1 : 0, next.mute_until, next.notification_cutoff_at, chatId, req.user.id);
  next.muted = isMuted(next);
  sendToUser(req.user.id, { type: 'chat_preferences_updated', chatId, preferences: next });
  sendChatListUpdated(req.user.id, { chatId, reason: 'preferences' });
  res.json({ preferences: next });
});

app.post('/api/chats/:chatId/hide', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (isNotesChatRow(chat) || isGeneralChatRow(chat) || !isGroupOrPrivateChatRow(chat)) {
    return res.status(400).json({ error: 'This chat cannot be hidden' });
  }
  const member = getChatMemberPreferences(chatId, req.user.id);
  if (!member) return res.status(403).json({ error: 'Not a member' });
  const hiddenAfterMessageId = getChatLastAnyMessageId(chatId);
  db.prepare(`
    UPDATE chat_members
    SET hidden_at=datetime('now'), hidden_after_message_id=?
    WHERE chat_id=? AND user_id=?
  `).run(hiddenAfterMessageId, chatId, req.user.id);
  sendChatListUpdated(req.user.id, { chatId, reason: 'chat_hidden' });
  res.json({ ok: true, chatId, hidden_after_message_id: hiddenAfterMessageId });
});

app.post('/api/chats/:chatId/unhide', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id)) {
    return res.status(403).json({ error: 'Not a member' });
  }
  revealHiddenChatForUser(chatId, req.user.id, { reason: 'chat_unhidden' });
  res.json({ ok: true, chatId });
});

app.delete('/api/chats/:chatId/history', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!canManageDestructiveChat(chat, req.user, 'clear_history')) {
    return res.status(403).json({ error: 'Only chat owner or admin can clear history' });
  }
  deleteChatMessageData(chatId, { deleteChat: false });
  broadcastToChatAll(chatId, {
    type: 'chat_history_cleared',
    chatId,
    actorId: req.user.id,
  });
  recordChatSystemEvent({
    chatId,
    eventType: 'chat_history_cleared',
    actor: req.user,
    metadata: { source: 'history_clear' },
  });
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id=?').all(chatId);
  members.forEach(({ user_id }) => sendChatListUpdated(user_id, { chatId, reason: 'history_cleared' }));
  res.json({ ok: true });
});

app.delete('/api/chats/:chatId', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!canManageDestructiveChat(chat, req.user, 'delete_chat')) {
    return res.status(403).json({ error: 'Only chat owner or admin can delete chat' });
  }
  const members = db.prepare('SELECT user_id FROM chat_members WHERE chat_id=?').all(chatId);
  const avatarPath = chatAssetPathFromUrl(chat.avatar_url, AVATARS_DIR);
  const backgroundPath = chatAssetPathFromUrl(chat.background_url, BACKGROUNDS_DIR);
  if (isDocumentChatRow(chat)) {
    documentsFeature?.cleanupDocumentRoom?.(chatId);
  }
  deleteChatMessageData(chatId, { deleteChat: true });
  unlinkIfPresent(avatarPath);
  unlinkIfPresent(backgroundPath);
  members.forEach(({ user_id }) => {
    chatFoldersFeature?.removeChatFromUserFolders(user_id, chatId);
    sendToUser(user_id, { type: 'chat_removed', chatId, reason: 'deleted' });
  });
  res.json({ ok: true });
});

app.put('/api/chats/:chatId/sidebar-pin', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  const member = getChatMemberPreferences(chatId, req.user.id);
  if (!member) return res.status(403).json({ error: 'Not a member' });
  const nextPinned = boolPreferenceValue(req.body?.pinned, member.chat_list_pin_order != null);
  const sidebarPin = nextPinned
    ? pinChatForUserTx(chatId, req.user.id)
    : unpinChatForUserTx(chatId, req.user.id);
  sendChatListUpdated(req.user.id, {
    chatId,
    reason: nextPinned ? 'sidebar_pin' : 'sidebar_unpin',
  });
  res.json({
    chatId,
    sidebar_pin: sidebarPin ? chatSidebarPinPayload(sidebarPin) : { is_pinned: nextPinned, chat_list_pin_order: null },
  });
});

app.post('/api/chats/:chatId/sidebar-pin/move', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  const direction = String(req.body?.direction || '').trim().toLowerCase();
  if (direction !== 'up' && direction !== 'down') {
    return res.status(400).json({ error: 'Direction must be up or down' });
  }
  const result = movePinnedChatForUserTx(chatId, req.user.id, direction);
  if (!result || result.error === 'not_member') return res.status(403).json({ error: 'Not a member' });
  if (result.error === 'not_pinned') return res.status(400).json({ error: 'Chat is not pinned' });
  sendChatListUpdated(req.user.id, {
    chatId,
    direction,
    reason: 'sidebar_pin_move',
  });
  res.json({
    chatId,
    moved: !!result.moved,
    sidebar_pin: result.sidebar_pin ? chatSidebarPinPayload(result.sidebar_pin) : { is_pinned: true, chat_list_pin_order: null },
  });
});

app.get('/api/chats/:chatId/pins', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  if (!isChatMember(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  res.json(getChatPinPayload(chatId));
});

app.put('/api/chats/:chatId/pin-settings', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  const chat = chatPinSettingsStmt.get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });

  if (!req.user.is_admin && !isChatMember(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'manage_pin_settings'))
    return res.status(403).json({ error: 'Only chat owner or admin can change pin settings' });

  const allowUnpinAnyPin = boolPreferenceValue(
    req.body?.allow_unpin_any_pin,
    chat.allow_unpin_any_pin !== 0
  );
  db.prepare('UPDATE chats SET allow_unpin_any_pin=? WHERE id=?')
    .run(allowUnpinAnyPin ? 1 : 0, chatId);

  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  res.json(updated);
});

app.put('/api/chats/:chatId/context-transform-settings', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  const chat = chatContextTransformSettingsStmt.get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!canChat(chat, req.user, 'manage_context_transform')) {
    return res.status(403).json({ error: 'Only chat owner or admin can change context transform settings' });
  }

  const enabled = boolPreferenceValue(
    req.body?.context_transform_enabled,
    chat.context_transform_enabled !== 0
  );
  db.prepare('UPDATE chats SET context_transform_enabled=? WHERE id=?')
    .run(enabled ? 1 : 0, chatId);

  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  res.json(updated);
});

app.get('/api/chats/:chatId/invite-link', auth, (req, res) => {
  try {
    const chatId = +req.params.chatId;
    if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
    const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
    if (!chat) return res.status(404).json({ error: 'Chat not found' });
    if (!inviteLinksSupportedForChat(chat)) return res.status(400).json({ error: 'Invite links are only available for group chats' });
    if (!canManageChatInviteLink(chat, req.user)) return res.status(403).json({ error: 'Only chat owner or admin can copy invite link' });
    const token = ensureChatInviteToken(chatId);
    res.json(chatInvitePayload(req, token));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Could not create invite link' });
  }
});

app.post('/api/chats/:chatId/invite-link/rotate', auth, (req, res) => {
  try {
    const chatId = +req.params.chatId;
    if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
    const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
    if (!chat) return res.status(404).json({ error: 'Chat not found' });
    if (!inviteLinksSupportedForChat(chat)) return res.status(400).json({ error: 'Invite links are only available for group chats' });
    if (!canManageChatInviteLink(chat, req.user)) return res.status(403).json({ error: 'Only chat owner or admin can refresh invite link' });
    const token = rotateChatInviteToken(chatId);
    res.json(chatInvitePayload(req, token));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Could not refresh invite link' });
  }
});

app.post('/api/chat-invites/:token/join', auth, (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!CHAT_INVITE_TOKEN_RE.test(token)) return res.status(404).json({ error: 'Invite link is invalid' });
    const chat = db.prepare("SELECT * FROM chats WHERE invite_token=? AND type='group' AND COALESCE(is_notes,0)=0").get(token);
    if (!chat || !inviteLinksSupportedForChat(chat)) return res.status(404).json({ error: 'Invite link is invalid' });

    const chatId = Number(chat.id || 0);
    const alreadyMember = isChatMember(chatId, req.user.id);
    let joined = false;
    if (alreadyMember) {
      revealHiddenChatForUser(chatId, req.user.id, { reason: 'invite_link' });
    } else {
      const added = db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)').run(chatId, req.user.id);
      joined = added.changes > 0;
      if (joined) {
        recordChatSystemEvent({
          chatId,
          eventType: 'member_added',
          actor: req.user,
          target: req.user,
          metadata: { source: 'invite_link' },
        });
        sendToUser(req.user.id, {
          type: 'chat_created',
          chat: publicChatPayloadForViewer(chat, req.user.id),
          actorId: req.user.id,
          actorName: req.user.display_name,
          is_invite: false,
          source: 'invite_link',
        });
      }
    }
    sendChatListUpdated(req.user.id, { chatId, reason: 'invite_link' });
    res.json({
      ok: true,
      chatId,
      chat: publicChatPayloadForViewer(chat, req.user.id),
      joined,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Could not join chat by link' });
  }
});

app.post('/api/chats/:chatId/members', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const { userId } = req.body;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type === 'private') return res.status(400).json({ error: 'Cannot add to private chat' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'add_members'))
    return res.status(403).json({ error: 'Not allowed to add members' });
  const targetUser = db.prepare('SELECT id,username,display_name,COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(userId);
  if (!targetUser) return res.status(404).json({ error: 'User not found' });
  if (Number(targetUser.is_ai_bot) !== 0) {
    if (isDocumentChatRow(chat)) {
      return res.status(400).json({ error: 'Bots cannot be added to documents' });
    }
    const existingBotMember = db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, userId);
    const selectableBot = existingBotMember
      ? (aiBotFeature?.getSelectableBotByUserId(userId, { ...req.user, is_admin: true }) || aiBotFeature?.getSelectableBotByUserId(userId, req.user))
      : (aiBotFeature?.getSelectableBotByUserId(userId, req.user) || null);
    if (!selectableBot && !existingBotMember) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (selectableBot) {
      aiBotFeature?.attachBotToChatWithDefaults(chatId, selectableBot, {
        actorUserId: req.user.id,
        source: 'group_member_add',
        chatRow: chat,
      });
    }
    chatFoldersFeature?.notifyChatMembersChatFoldersUpdated(chatId, { reason: 'bot_attached' });
    return res.json({ ok: true });
  }
  const added = db.prepare('INSERT OR IGNORE INTO chat_members(chat_id,user_id) VALUES(?,?)').run(chatId, userId);
  if (added.changes > 0) {
    recordChatSystemEvent({
      chatId,
      eventType: 'member_added',
      actor: req.user,
      target: targetUser,
      metadata: { source: 'group_member_add' },
    });
  }
  sendToUser(userId, {
    type: 'chat_created',
    chat: publicChatPayload(chat),
    actorId: req.user.id,
    actorName: req.user.display_name,
    is_invite: added.changes > 0 && userId !== req.user.id,
  });
  if (added.changes > 0 && userId !== req.user.id) {
    pushFeature.notifyChatInvite(userId, {
      actorId: req.user.id,
      chat: publicChatPayload(chat),
      actorName: req.user.display_name,
    });
  }
  res.json({ ok: true });
});

// MESSAGE ROUTES

app.delete('/api/chats/:chatId/members/me', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type !== 'group' || isNotesChatRow(chat) || isGeneralChatRow(chat)) {
    return res.status(400).json({ error: 'Cannot leave this chat' });
  }
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id)) {
    return res.status(403).json({ error: 'Not a member' });
  }
  if (!canChat(chat, req.user, 'leave')) {
    return res.status(403).json({ error: 'Chat owner cannot leave this chat' });
  }

  db.prepare('DELETE FROM chat_members WHERE chat_id=? AND user_id=?').run(chatId, req.user.id);
  db.prepare(`
    UPDATE ai_chat_bots
    SET enabled=0, updated_at=datetime('now')
    WHERE chat_id=? AND bot_id IN (SELECT id FROM ai_bots WHERE user_id=?)
  `).run(chatId, req.user.id);
  chatFoldersFeature?.removeChatFromUserFolders(req.user.id, chatId);
  recordChatSystemEvent({
    chatId,
    eventType: 'member_left',
    actor: req.user,
    target: req.user,
    metadata: { source: 'member_leave' },
  });
  sendToUser(req.user.id, { type: 'chat_removed', chatId, reason: 'left' });
  res.json({ ok: true });
});

app.get('/api/chats/:chatId/media', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const before = req.query.before ? +req.query.before : null;
  const after = req.query.after ? +req.query.after : null;
  const rawLimit = Number(req.query.limit || 3);
  const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 3, 1), 20);

  if (!chatId) return res.status(400).json({ error: 'Invalid chat' });
  if (before && after) return res.status(400).json({ error: 'Use either before or after' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });

  const mediaWhere = `
    FROM messages m
    LEFT JOIN voice_messages vm ON vm.message_id=m.id
    WHERE m.chat_id=? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} AND EXISTS (
      SELECT 1 FROM files f WHERE f.type IN ('image','video') AND (f.id=m.file_id OR f.id IN
        (SELECT file_id FROM message_attachments WHERE message_id=m.id)))
      AND (vm.message_id IS NULL OR COALESCE(vm.note_kind, 'voice')!='video_note')
  `;
  let rows;
  if (after) {
    rows = db.prepare(`SELECT m.id ${mediaWhere} AND m.id>? ORDER BY m.id ASC LIMIT ?`)
      .all(chatId, after, limit);
  } else {
    rows = before
      ? db.prepare(`SELECT m.id ${mediaWhere} AND m.id<? ORDER BY m.id DESC LIMIT ?`).all(chatId, before, limit)
      : db.prepare(`SELECT m.id ${mediaWhere} ORDER BY m.id DESC LIMIT ?`).all(chatId, limit);
    rows = rows.reverse();
  }

  const media = rows
    .map(row => hydrateMessageById(row.id, req.user.id))
    .filter(row => row && row.attachments.some(f => f.file_type === 'image' || f.file_type === 'video'));
  const firstId = media.reduce((min, msg) => {
    const id = Number(msg.id) || 0;
    return id > 0 ? Math.min(min, id) : min;
  }, Number.MAX_SAFE_INTEGER);
  const lastId = media.reduce((max, msg) => Math.max(max, Number(msg.id) || 0), 0);
  const hasMoreBefore = firstId !== Number.MAX_SAFE_INTEGER
    ? !!db.prepare(`SELECT 1 ${mediaWhere} AND m.id<? LIMIT 1`).get(chatId, firstId)
    : false;
  const hasMoreAfter = lastId
    ? !!db.prepare(`SELECT 1 ${mediaWhere} AND m.id>? LIMIT 1`).get(chatId, lastId)
    : false;

  res.json({ media, has_more_before: hasMoreBefore, has_more_after: hasMoreAfter });
});

app.get('/api/chats/:chatId/export', auth, (req, res) => {
  const chatId = Number(req.params.chatId);
  if (!isChatMember(chatId, req.user.id)) return res.status(403).json({ error: 'Not a member' });
  const ids = db.prepare(`SELECT id FROM messages m WHERE chat_id=? AND is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY id`).all(chatId);
  res.setHeader('Content-Disposition', `attachment; filename="chat-${chatId}.json"`);
  res.json({ chatId, messages: ids.map(row => hydrateMessageById(row.id, req.user.id)).filter(Boolean) });
});

app.get('/api/chats/:chatId/messages', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const before = req.query.before ? +req.query.before : null;
  const after = req.query.after ? +req.query.after : null;
  const anchor = req.query.anchor ? +req.query.anchor : null;
  const limit = Math.min(+req.query.limit || 50, 100);
  const includeMeta = req.query.meta === '1';

  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  const chat = db.prepare('SELECT id, created_at, is_document FROM chats WHERE id=?').get(chatId);
  if (isDocumentChatRow(chat)) return res.status(400).json({ error: 'Documents do not have chat messages' });

  const selectSql = `
    SELECT m.*, u.username, u.display_name, u.avatar_color, u.avatar_url,
      u.profile_status_key, u.profile_status_text,
      COALESCE(u.is_ai_bot, 0) as is_ai_bot, ab.mention as ai_bot_mention,
      ab.provider as ai_bot_provider, ab.kind as ai_bot_kind,
      ab.image_risk_filter_enabled as ai_bot_image_risk_filter_enabled,
      f.original_name as file_name, f.stored_name as file_stored,
      f.mime_type as file_mime, f.size as file_size, f.type as file_type,
      COALESCE(NULLIF(rm.text, ''), NULLIF(rvm.transcription_text, ''), CASE WHEN rvm.message_id IS NOT NULL THEN '\u0413\u043e\u043b\u043e\u0441\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435' END, CASE WHEN rloc.message_id IS NOT NULL THEN '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430' END) as reply_text,
      CASE WHEN rvm.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_voice_note,
      CASE WHEN rloc.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_location,
      COALESCE(rvm.note_kind, 'voice') as reply_note_kind,
      CASE
        WHEN NULLIF(rm.text, '') IS NULL AND NULLIF(rvm.transcription_text, '') IS NULL AND (rvm.message_id IS NOT NULL OR rloc.message_id IS NOT NULL)
        THEN 1
        ELSE 0
      END as reply_text_is_fallback,
      ru.display_name as reply_display_name, rm.id as reply_msg_id
    FROM messages m JOIN users u ON u.id=m.user_id
    LEFT JOIN ai_bots ab ON ab.user_id=u.id
    LEFT JOIN files f ON f.id=m.file_id
    LEFT JOIN messages rm ON rm.id=m.reply_to_id
    LEFT JOIN voice_messages rvm ON rvm.message_id=rm.id
    LEFT JOIN message_locations rloc ON rloc.message_id=rm.id
    LEFT JOIN users ru ON ru.id=rm.user_id
  `;

  let msgs;
  if (anchor) {
    let anchorMsg = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id=? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)}`).get(chatId, anchor);
    if (!anchorMsg) {
      anchorMsg = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id<? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id DESC LIMIT 1`)
        .get(chatId, anchor);
    }
    if (!anchorMsg) {
      anchorMsg = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id>? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id ASC LIMIT 1`)
        .get(chatId, anchor);
    }
    if (anchorMsg) {
      anchorMsg = applyReplyTextFallback(anchorMsg);
      const anchorId = anchorMsg.id;
      const olderLimit = Math.floor((limit - 1) / 2);
      const newerLimit = Math.max(0, limit - olderLimit - 1);
      const older = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id<? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id DESC LIMIT ?`)
        .all(chatId, anchorId, olderLimit)
        .map((row) => applyReplyTextFallback(row))
        .reverse();
      const newer = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id>? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id ASC LIMIT ?`)
        .all(chatId, anchorId, newerLimit)
        .map((row) => applyReplyTextFallback(row));
      msgs = [...older, anchorMsg, ...newer];
    }
  }

  if (!msgs) {
    if (after) {
      msgs = db.prepare(`${selectSql} WHERE m.chat_id=? AND m.id>? AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id ASC LIMIT ?`)
        .all(chatId, after, limit)
        .map((row) => applyReplyTextFallback(row));
    } else {
      const q = `${selectSql} WHERE m.chat_id=? ${before ? 'AND m.id<?' : ''} AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} ORDER BY m.id DESC LIMIT ?`;
      msgs = before
        ? db.prepare(q).all(chatId, before, limit)
        : db.prepare(q).all(chatId, limit);
      msgs = msgs.map((row) => applyReplyTextFallback(row));
      msgs = msgs.reverse();
    }
  }


  const prevStmt = db.prepare('SELECT * FROM link_previews WHERE message_id=?');
  const reactStmt = db.prepare('SELECT user_id, emoji FROM reactions WHERE message_id=?');

  // Get min last_read_id of OTHER members to determine read status for own messages
  const readInfo = db.prepare(
    `SELECT MIN(cm.last_read_id) as min_read
     FROM chat_members cm
     JOIN users u ON u.id=cm.user_id
     WHERE cm.chat_id=? AND cm.user_id!=? AND COALESCE(u.is_ai_bot,0)=0`
  ).get(chatId, req.user.id);
  const minRead = readInfo && readInfo.min_read != null ? readInfo.min_read : Number.MAX_SAFE_INTEGER;

  const decoratedMessages = pollFeature.attachPollMetadata(
    voiceFeature.attachVoiceMetadata(
      msgs.map(m => attachMessageMentions({ ...m, previews: prevStmt.all(m.id), reactions: reactStmt.all(m.id), is_read: m.id <= minRead }))
    ),
    req.user.id,
    { ensureClosed: true, broadcastOnClose: true }
  );
  const result = (callFeature?.attachCallMetadata?.(decoratedMessages) || decoratedMessages)
    .map(attachMessageLocation)
    .map(decorateMessageFilePayload)
    .map(attachContextTransformOriginalAvailability);
  const pinEvents = getPinEventsForWindow(chatId, result, {
    openEnded: !before && !after && !anchor,
  });
  const systemEvents = getSystemEventsForWindow(chatId, result, {
    openEnded: !before && !after && !anchor,
    before,
    after,
    anchor,
    fallbackStart: chat?.created_at || null,
  });
  // Build per-member last-read map so clients can atomically reconcile local cache/UI.
  const members = db.prepare(`
    SELECT cm.user_id, COALESCE(cm.last_read_id,0) as last_read_id
    FROM chat_members cm
    JOIN users u ON u.id=cm.user_id
    WHERE cm.chat_id = ? AND COALESCE(u.is_ai_bot,0)=0
  `).all(chatId);
  const member_last_reads = {};
  members.forEach(m => { member_last_reads[Number(m.user_id) || 0] = Number(m.last_read_id) || 0; });

  if (includeMeta) {
    const firstId = result.reduce((min, msg) => {
      const id = Number(msg.id) || 0;
      return id > 0 ? Math.min(min, id) : min;
    }, Number.MAX_SAFE_INTEGER);
    const hasMoreBefore = firstId !== Number.MAX_SAFE_INTEGER
      ? !!db.prepare(`SELECT 1 FROM messages m WHERE chat_id=? AND id<? AND is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} LIMIT 1`).get(chatId, firstId)
      : false;
    const lastId = result.reduce((max, msg) => Math.max(max, Number(msg.id) || 0), 0);
    const hasMoreAfter = lastId
      ? !!db.prepare(`SELECT 1 FROM messages m WHERE chat_id=? AND id>? AND is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)} LIMIT 1`).get(chatId, lastId)
      : false;
    return res.json({
      messages: result,
      pin_events: pinEvents,
      system_events: systemEvents,
      has_more_before: hasMoreBefore,
      has_more_after: hasMoreAfter,
      member_last_reads,
    });
  }

  return res.json({ messages: result, pin_events: pinEvents, system_events: systemEvents, member_last_reads });
});

app.post('/api/chats/:chatId/messages', auth, msgLimiter, (req, res) => {
  const chatId = +req.params.chatId;
  const {
    text,
    replyToId,
    client_id,
    poll: rawPoll,
    location: rawLocation,
    aiImageRiskAccepted,
    ai_response_mode_hint,
    ai_document_format_hint,
  } = req.body;
  const clientId = normalizeClientId(client_id);
  const riskAccepted = aiImageRiskAccepted === true || aiImageRiskAccepted === 1 || aiImageRiskAccepted === '1';
  const aiResponseModeHint = normalizeAiResponseModeHint(ai_response_mode_hint);
  const aiDocumentFormatHint = normalizeAiDocumentFormatHint(ai_document_format_hint);
  const chat = db.prepare('SELECT id,is_notes,is_document FROM chats WHERE id=?').get(chatId);

  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (isDocumentChatRow(chat)) return res.status(400).json({ error: 'Documents do not have chat messages' });
  if (clientId) {
    const existing = db.prepare('SELECT id FROM messages WHERE chat_id=? AND user_id=? AND client_id=?').get(chatId, req.user.id, clientId);
    if (existing) return res.json(hydrateMessageById(existing.id, req.user.id));
  }
  const cleanText = text ? text.trim() : null;
  if (text && (typeof text !== 'string' || text.length > 5000))
    return res.status(400).json({ error: 'Message too long' });
  let fileIds;
  try { fileIds = messageAttachments.validate(req.body, req.user.id); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  const fileId = fileIds[0] || null;
  const hasPoll = rawPoll != null;
  const hasLocation = rawLocation != null;
  let cleanLocation = null;
  if (hasLocation) {
    if (!mapFeature?.isEnabled?.()) return res.status(403).json({ error: 'Maps are disabled' });
    try {
      cleanLocation = normalizeMessageLocation(rawLocation);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message || 'Invalid location payload' });
    }
  }
  if (!cleanText && !fileId && !hasPoll && !cleanLocation) return res.status(400).json({ error: 'Empty message' });
  if (hasPoll && fileId) return res.status(400).json({ error: 'Poll message cannot include files' });
  if (hasPoll && cleanLocation) return res.status(400).json({ error: 'Poll message cannot include location' });
  if (fileId && cleanLocation) return res.status(400).json({ error: 'Location message cannot include files' });

  if (hasPoll) {
    try {
      const result = messageActions.createPollMessage({
        actor: req.user,
        chatId,
        text: cleanText,
        replyToId,
        clientId,
        poll: rawPoll,
      });
      try { db.prepare("UPDATE users SET last_activity = datetime('now') WHERE id = ?").run(req.user.id); } catch (e) {}
      handleUserMessageCreated(result.message, { skipBotTrigger: true }).catch((error) => {
        console.warn('[ai-bot] message hook failed:', error.message);
      });
      return res.json(result.message);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message || 'Invalid poll payload' });
    }
  }

  // Validate reply
  let validReplyId = null;
  if (replyToId) {
    const replyMsg = db.prepare('SELECT id FROM messages WHERE id=? AND chat_id=?').get(replyToId, chatId);
    if (replyMsg) validReplyId = replyMsg.id;
  }

  const createMessageTx = db.transaction(() => {
    const inserted = db.prepare(`
      INSERT INTO messages(
        chat_id,
        user_id,
        text,
        file_id,
        reply_to_id,
        client_id,
        ai_image_risk_confirmed,
        ai_response_mode_hint,
        ai_document_format_hint
      ) VALUES(?,?,?,?,?,?,?,?,?)
    `).run(
      chatId,
      req.user.id,
      cleanText,
      fileId || null,
      validReplyId,
      clientId,
      riskAccepted ? 1 : 0,
      aiResponseModeHint,
      aiDocumentFormatHint
    );
    const messageId = Number(inserted.lastInsertRowid);
    messageAttachments.save(messageId, fileIds);
    if (cleanLocation) {
      insertMessageLocationStmt.run(
        messageId,
        cleanLocation.latitude,
        cleanLocation.longitude,
        cleanLocation.zoom,
        cleanLocation.title,
        cleanLocation.address,
        cleanLocation.provider
      );
    }
    return messageId;
  });
  const messageId = createMessageTx();
  try { db.prepare("UPDATE users SET last_activity = datetime('now') WHERE id = ?").run(req.user.id); } catch (e) {}
  if (cleanText) saveMessageMentions(messageId, chatId, cleanText);

  const msg = db.prepare(`
    SELECT m.*, u.username, u.display_name, u.avatar_color, u.avatar_url,
      u.profile_status_key, u.profile_status_text,
      COALESCE(u.is_ai_bot, 0) as is_ai_bot, ab.mention as ai_bot_mention,
      ab.provider as ai_bot_provider, ab.kind as ai_bot_kind,
      ab.image_risk_filter_enabled as ai_bot_image_risk_filter_enabled,
      f.original_name as file_name, f.stored_name as file_stored,
      f.mime_type as file_mime, f.size as file_size, f.type as file_type,
      COALESCE(NULLIF(rm.text, ''), NULLIF(rvm.transcription_text, ''), CASE WHEN rvm.message_id IS NOT NULL THEN '\u0413\u043e\u043b\u043e\u0441\u043e\u0432\u043e\u0435 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0435' END, CASE WHEN rloc.message_id IS NOT NULL THEN '\u0413\u0435\u043e\u043c\u0435\u0442\u043a\u0430' END) as reply_text,
      CASE WHEN rvm.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_voice_note,
      CASE WHEN rloc.message_id IS NOT NULL THEN 1 ELSE 0 END as reply_is_location,
      COALESCE(rvm.note_kind, 'voice') as reply_note_kind,
      CASE
        WHEN NULLIF(rm.text, '') IS NULL AND NULLIF(rvm.transcription_text, '') IS NULL AND (rvm.message_id IS NOT NULL OR rloc.message_id IS NOT NULL)
        THEN 1
        ELSE 0
      END as reply_text_is_fallback,
      ru.display_name as reply_display_name, rm.id as reply_msg_id
    FROM messages m JOIN users u ON u.id=m.user_id
    LEFT JOIN ai_bots ab ON ab.user_id=u.id
    LEFT JOIN files f ON f.id=m.file_id
    LEFT JOIN messages rm ON rm.id=m.reply_to_id
    LEFT JOIN voice_messages rvm ON rvm.message_id=rm.id
    LEFT JOIN message_locations rloc ON rloc.message_id=rm.id
    LEFT JOIN users ru ON ru.id=rm.user_id
    WHERE m.id=?
  `).get(messageId);
  applyReplyTextFallback(msg);
  msg.previews = [];
  msg.reactions = [];
  attachMessageMentions(msg);
  const hydratedMsg = pollFeature.attachPollMetadata(
    voiceFeature.attachVoiceMetadata([msg]),
    req.user.id,
    { ensureClosed: false, broadcastOnClose: false }
  ).map(attachMessageLocation)
    .map(decorateMessageFilePayload)
    .map(attachContextTransformOriginalAvailability)[0];
  // Echo client_id back to clients so optimistic messages can be matched
  if (clientId) hydratedMsg.client_id = clientId;

  handleChatListMessageCreated(hydratedMsg);
  broadcastToChatAll(chatId, { type: 'message', message: hydratedMsg });
  pushFeature.notifyMessageCreated(hydratedMsg);
  handleUserMessageCreated(hydratedMsg, { skipBotTrigger: Boolean(hydratedMsg.poll) }).catch((error) => {
    console.warn('[ai-bot] message hook failed:', error.message);
  });

  // Async link previews
  if (cleanText) {
    const urls = extractUrls(cleanText);
    if (urls.length > 0) {
      fetchPreview(urls[0]).then(preview => {
        if (!preview) return;
        db.prepare('INSERT INTO link_previews(message_id,url,title,description,image,hostname) VALUES(?,?,?,?,?,?)')
          .run(msg.id, preview.url, preview.title, preview.description, preview.image, preview.hostname);
        broadcastToChatAll(chatId, { type: 'link_preview', chatId, messageId: msg.id, preview });
      }).catch(() => {});
    }
  }

  res.json(hydratedMsg);
});

app.post('/api/messages/:id/grok-image-risk-retry', auth, msgLimiter, (req, res) => {
  const noticeId = Number(req.params.id);
  if (!Number.isInteger(noticeId) || noticeId <= 0) {
    return res.status(400).json({ error: 'Invalid notice message id' });
  }

  const notice = db.prepare(`
    SELECT m.*
    FROM messages m
    WHERE m.id=? AND m.is_deleted=0
  `).get(noticeId);
  if (!notice || notice.ai_notice_type !== 'grok_image_risk' || !notice.reply_to_id) {
    return res.status(404).json({ error: 'Retry notice not found' });
  }
  if (!isChatMember(notice.chat_id, req.user.id)) {
    return res.status(403).json({ error: 'Not a member' });
  }

  const source = db.prepare(`
    SELECT *
    FROM messages
    WHERE id=? AND chat_id=? AND is_deleted=0
  `).get(notice.reply_to_id, notice.chat_id);
  if (!source) return res.status(404).json({ error: 'Original message not found' });
  if (Number(source.user_id) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Only the original sender can retry this prompt' });
  }

  const cleanText = source.text ? String(source.text).trim() : null;
  const fileId = Number(source.file_id || 0) || null;
  if (!cleanText && !fileId) return res.status(400).json({ error: 'Original message is empty' });

  const createRetryMessageTx = db.transaction(() => {
    const inserted = db.prepare(`
      INSERT INTO messages(
        chat_id,
        user_id,
        text,
        file_id,
        reply_to_id,
        ai_image_risk_confirmed,
        ai_response_mode_hint,
        ai_document_format_hint
      ) VALUES(?,?,?,?,?,?,?,?)
    `).run(
      notice.chat_id,
      req.user.id,
      cleanText,
      fileId,
      source.reply_to_id || null,
      1,
      source.ai_response_mode_hint || null,
      source.ai_document_format_hint || null
    );
    messageAttachments.save(Number(inserted.lastInsertRowid), messageAttachments.get(source.id).map(f => f.file_id));
    return Number(inserted.lastInsertRowid);
  });

  const messageId = createRetryMessageTx();
  try { db.prepare("UPDATE users SET last_activity = datetime('now') WHERE id = ?").run(req.user.id); } catch (e) {}
  if (cleanText) saveMessageMentions(messageId, notice.chat_id, cleanText);

  const hydratedMsg = hydrateMessageById(messageId, req.user.id);
  if (!hydratedMsg) return res.status(500).json({ error: 'Message could not be loaded' });

  handleChatListMessageCreated(hydratedMsg);
  broadcastToChatAll(notice.chat_id, { type: 'message', message: hydratedMsg });
  pushFeature.notifyMessageCreated(hydratedMsg);
  handleUserMessageCreated(hydratedMsg).catch((error) => {
    console.warn('[ai-bot] message hook failed:', error.message);
  });

  if (cleanText) {
    const urls = extractUrls(cleanText);
    if (urls.length > 0) {
      fetchPreview(urls[0]).then(preview => {
        if (!preview) return;
        db.prepare('INSERT INTO link_previews(message_id,url,title,description,image,hostname) VALUES(?,?,?,?,?,?)')
          .run(hydratedMsg.id, preview.url, preview.title, preview.description, preview.image, preview.hostname);
        broadcastToChatAll(notice.chat_id, { type: 'link_preview', chatId: notice.chat_id, messageId: hydratedMsg.id, preview });
      }).catch(() => {});
    }
  }

  res.json(hydratedMsg);
});

app.post('/api/messages/:id/save-to-notes', auth, msgLimiter, (req, res) => {
  const sourceMessageId = Number(req.params.id);
  if (!Number.isInteger(sourceMessageId) || sourceMessageId <= 0) {
    return res.status(400).json({ error: 'Invalid source message id' });
  }

  const source = messageCopyService.getSourceMessage(sourceMessageId);
  if (!source) return res.status(404).json({ error: 'Message not found' });
  if (Number(source.is_poll_message) !== 0) {
    return res.status(400).json({ error: 'Poll messages cannot be saved to notes' });
  }
  if (Number(source.is_call_message) !== 0) {
    return res.status(400).json({ error: 'Call messages cannot be saved to notes' });
  }
  if (!isChatMember(source.chat_id, req.user.id)) {
    return res.status(403).json({ error: 'Not a member of source chat' });
  }

  const sourceChat = db.prepare('SELECT id,is_notes FROM chats WHERE id=?').get(source.chat_id);
  if (isNotesChatRow(sourceChat)) {
    return res.status(400).json({ error: 'Message is already in notes' });
  }
  if (!source.text && !source.file_id && !source.voice_message_id && !source.location_message_id) {
    return res.status(400).json({ error: 'Nothing to save' });
  }
  if (source.voice_message_id && !source.file_id) {
    return res.status(409).json({ error: 'Voice source file is missing' });
  }

  const notesChat = ensureNotesChatForUser(req.user.id);
  if (!notesChat) return res.status(500).json({ error: 'Notes chat could not be created' });

  const sourcePreviews = messageCopyService.getSourcePreviews(source.id);
  const voiceSettings = voiceFeature.getPublicSettings ? voiceFeature.getPublicSettings() : {};
  const isPlainVoiceNote = String(source.voice_note_kind || 'voice') === 'voice';
  const shouldAutoTranscribe = Boolean(
    source.voice_message_id &&
    isPlainVoiceNote &&
    voiceSettings.voice_notes_enabled &&
    voiceSettings.auto_transcribe_on_send &&
    source.voice_transcription_status !== 'completed'
  );
  const forwardedFrom = source.forwarded_from_message_id
    ? {
        messageId: source.forwarded_from_message_id,
        userId: source.forwarded_from_user_id,
        displayName: source.forwarded_from_display_name,
      }
    : null;
  const savedFrom = {
    messageId: source.id,
    chatId: source.chat_id,
    userId: source.user_id,
    displayName: (source.display_name || '').trim() || 'Unknown',
    createdAt: source.created_at,
  };

  let savedMessageId = null;
  try {
    savedMessageId = messageCopyService.copyMessageToChat({
      source,
      sourcePreviews,
      targetChatId: notesChat.id,
      actorUserId: req.user.id,
      forwardedFrom,
      savedFrom,
      shouldAutoTranscribe,
    }).messageId;
  } catch (error) {
    return res.status(500).json({ error: error.message || 'Save to notes failed' });
  }

  const message = hydrateMessageById(savedMessageId, req.user.id);
  if (!message) return res.status(500).json({ error: 'Saved note could not be loaded' });

  broadcastToChatAll(notesChat.id, { type: 'message', message });

  if (shouldAutoTranscribe && typeof voiceFeature.scheduleTranscription === 'function') {
    voiceFeature.scheduleTranscription({
      messageId: savedMessageId,
      chatId: notesChat.id,
      requestedBy: req.user.id,
      autoRequested: true,
    });
  }

  if (sourcePreviews.length === 0 && source.text) {
    messageCopyService.schedulePreviewFetch(savedMessageId, notesChat.id, source.text);
  }

  return res.json(message);
});

app.post('/api/messages/:id/poster', auth, upLimiter, (req, res) => {
  videoPosterUpload.single('poster')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Poster image is too large' });
      }
      return res.status(400).json({ error: err.message || 'Poster upload failed' });
    }

    const messageId = Number(req.params.id);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: 'Invalid message id' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Poster image is required' });
    }
    if (!isSupportedVideoPosterMime(req.file.mimetype)) {
      return res.status(400).json({ error: 'Poster must be a JPEG image' });
    }

    const target = messagePosterTargetStmt.get(messageId);
    if (!target || Number(target.is_deleted) !== 0) {
      return res.status(404).json({ error: 'Message not found' });
    }
    if (!isChatMember(target.chat_id, req.user.id)) {
      return res.status(403).json({ error: 'Not a member' });
    }
    if (req.body.fileId) {
      const file = messageAttachments.get(messageId).find(file => file.file_id === Number(req.body.fileId));
      if (!file) return res.status(400).json({ error: 'Attachment not found' });
      Object.assign(target, file);
    }
    if (target.file_type !== 'video' || !target.file_stored) {
      return res.status(400).json({ error: 'Video poster can only be attached to a video message' });
    }

    if (!hasVideoPoster(UPLOADS_DIR, target.file_stored)) {
      try {
        const saved = saveVideoPosterFromBuffer({
          uploadsDir: UPLOADS_DIR,
          storedName: target.file_stored,
          buffer: req.file.buffer,
        });
        if (!saved) {
          return res.status(500).json({ error: 'Poster could not be saved' });
        }
      } catch (error) {
        return res.status(500).json({ error: error.message || 'Poster could not be saved' });
      }
    }

    const message = hydrateMessageById(messageId, req.user.id);
    if (!message) return res.status(404).json({ error: 'Message not found' });
    broadcastToChatAll(target.chat_id, { type: 'message_updated', message });
    return res.json({ ok: true, message });
  });
});

app.get('/api/messages/:id/jump-target', auth, (req, res) => {
  const messageId = Number(req.params.id);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    return res.status(400).json({ error: 'Invalid message id' });
  }

  const message = db.prepare('SELECT id,chat_id,is_deleted FROM messages WHERE id=?').get(messageId);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  if (message.is_deleted) return res.status(410).json({ error: 'Original message deleted' });
  if (!isChatMember(message.chat_id, req.user.id)) {
    return res.status(403).json({ error: 'Original message unavailable' });
  }

  return res.json({ chatId: message.chat_id, messageId: message.id });
});

app.post('/api/messages/:id/poll-vote', auth, msgLimiter, (req, res) => {
  const messageId = Number(req.params.id);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    return res.status(400).json({ error: 'Invalid message id' });
  }

  try {
    const result = messageActions.votePoll({
      actor: req.user,
      messageId,
      optionIds: req.body?.optionIds || [],
    });
    return res.json({ ok: true, poll: result.poll });
  } catch (error) {
    if (error.code === 'not_found') return res.status(404).json({ error: error.message });
    if (error.code === 'closed') {
      const poll = pollFeature.getPollPayload(messageId, req.user.id, { ensureClosed: false });
      return res.status(409).json({ error: error.message, poll });
    }
    if (error.status === 403) return res.status(403).json({ error: error.message });
    return res.status(400).json({ error: error.message || 'Could not update poll vote' });
  }
});

app.post('/api/messages/:id/poll-close', auth, msgLimiter, (req, res) => {
  const messageId = Number(req.params.id);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    return res.status(400).json({ error: 'Invalid message id' });
  }

  const state = pollFeature.pollStateForMessage(messageId);
  if (!state) return res.status(404).json({ error: 'Poll not found' });
  const canClose = req.user.is_admin ||
    Number(state.created_by) === Number(req.user.id) ||
    canChat(Number(state.chat_id), req.user, 'close_any_poll');
  if (!canClose) return res.status(403).json({ error: 'Not allowed to close this poll' });

  try {
    const result = pollFeature.closePoll(messageId, req.user.id);
    pollFeature.broadcastPollUpdated(result.chatId, messageId);
    const poll = pollFeature.getPollPayload(messageId, req.user.id, { ensureClosed: false });
    return res.json({ ok: true, poll });
  } catch (error) {
    return res.status(error.code === 'not_found' ? 404 : 400).json({ error: error.message || 'Could not close poll' });
  }
});

app.get('/api/messages/:id/poll-voters', auth, (req, res) => {
  const messageId = Number(req.params.id);
  const optionId = Number(req.query?.optionId);
  if (!Number.isInteger(messageId) || messageId <= 0) {
    return res.status(400).json({ error: 'Invalid message id' });
  }
  if (!Number.isInteger(optionId) || optionId <= 0) {
    return res.status(400).json({ error: 'Invalid poll option' });
  }

  const state = pollFeature.pollStateForMessage(messageId);
  if (!state) return res.status(404).json({ error: 'Poll not found' });
  if (!req.user.is_admin && !isChatMember(state.chat_id, req.user.id)) {
    return res.status(403).json({ error: 'Not a member of chat' });
  }

  const poll = pollFeature.getPollPayload(messageId, req.user.id, { ensureClosed: true, broadcastOnClose: true });
  if (!poll) return res.status(404).json({ error: 'Poll not found' });
  if (!poll.show_voters) return res.status(403).json({ error: 'This poll hides voters' });
  const option = (poll.options || []).find((item) => Number(item.id) === optionId);
  if (!option) return res.status(404).json({ error: 'Poll option not found' });

  return res.json({
    option,
    voters: pollFeature.getVoters(messageId, optionId),
  });
});

app.post('/api/messages/:id/pin', auth, msgLimiter, (req, res) => {
  const mid = +req.params.id;
  const pinTarget = mid > 0 ? db.prepare('SELECT chat_id FROM messages WHERE id=?').get(mid) : null;
  if (pinTarget && isChatMember(pinTarget.chat_id, req.user.id)
    && !canChat(Number(pinTarget.chat_id), req.user, 'pin')) {
    return res.status(403).json({ error: 'Not allowed to pin messages in this chat' });
  }
  try {
    const payload = messageActions.pinMessage({ actor: req.user, messageId: mid });
    res.json(payload);
  } catch (error) {
    if (error.status === 403) return res.status(403).json({ error: error.message });
    if (error.status === 404) return res.status(404).json({ error: error.message });
    res.status(error.status || 400).json({ error: error.message || 'Could not pin message' });
  }
});

function removeChatPin(user, mid) {
  if (!mid) throw Object.assign(new Error('Invalid message'), {status: 400});

  const pin = db.prepare(`
    SELECT p.*, c.allow_unpin_any_pin, c.created_by
    FROM message_pins p
    JOIN chats c ON c.id=p.chat_id
    WHERE p.message_id=?
  `).get(mid);
  if (!pin) throw Object.assign(new Error('Pin not found'), {status: 404});

  const member = isChatMember(pin.chat_id, user.id);
  if (!user.is_admin && !member)
    throw Object.assign(new Error('Not a member'), {status: 403});

  const canUnpin = user.is_admin ||
    Number(pin.pinned_by) === Number(user.id) ||
    ['owner', 'admin'].includes(chatRoles.getMemberRole(pin.chat_id, user.id)) ||
    (member && pin.allow_unpin_any_pin !== 0);
  if (!canUnpin) throw Object.assign(new Error('Not allowed to unpin this message'), {status: 403});

  db.prepare('DELETE FROM message_pins WHERE id=?').run(pin.id);
  const pinEvent = recordPinEvent({
    chatId: pin.chat_id,
    messageId: mid,
    action: 'unpinned',
    actor: user,
  });
  const payload = broadcastPinsUpdated(pin.chat_id, { action: 'unpinned', actorId: user.id, messageId: mid, pinEvent });
  return { ok: true, ...payload };
}

app.delete('/api/messages/:id/pin', auth, (req, res) => {
  try { res.json(removeChatPin(req.user, +req.params.id)); }
  catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
});

app.patch('/api/messages/:id', auth, msgLimiter, (req, res) => {
  const mid = +req.params.id;
  const { text } = req.body || {};
  if (typeof text !== 'string') return res.status(400).json({ error: 'Text is required' });
  if (text.length > 5000) return res.status(400).json({ error: 'Message too long' });

  const m = editableMessageForUpdateStmt.get(mid);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (m.user_id !== req.user.id)
    return res.status(403).json({ error: 'Not allowed' });
  if (!req.user.is_admin && !db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(m.chat_id, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (m.poll_message_id) return res.status(400).json({ error: 'Poll messages cannot be edited' });
  if (m.call_message_id) return res.status(400).json({ error: 'Call messages cannot be edited' });

  try {
    const previousFiles = messageAttachments.get(mid);
    let fileIds;
    if (Object.hasOwn(req.body, 'fileIds') || Object.hasOwn(req.body, 'fileId')) {
      if (m.voice_message_id || db.prepare('SELECT 1 FROM message_locations WHERE message_id=?').get(mid)) {
        return res.status(400).json({ error: 'Attachments cannot be changed for this message' });
      }
      fileIds = messageAttachments.validate(req.body, req.user.id, { existingIds: previousFiles.map(file => file.file_id) });
    }
    const updated = applyEditableMessageText(m, {
      actorUserId: req.user.id,
      viewerUserId: req.user.id,
      text,
      fileIds,
    });
    for (const file of previousFiles) {
      if (fileIds === undefined || fileIds.includes(file.file_id) || messageAttachments.isReferenced(file.file_id)) continue;
      db.prepare('DELETE FROM files WHERE id=?').run(file.file_id);
      unlinkIfPresent(safeUploadPath(file.file_stored));
      deleteVideoPoster(UPLOADS_DIR, file.file_stored);
    }
    res.json(updated);
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message || 'Could not edit message' });
  }
});

app.post('/api/messages/:id/context-convert', auth, msgLimiter, async (req, res) => {
  const mid = +req.params.id;
  const m = editableMessageForUpdateStmt.get(mid);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (!req.user.is_admin && m.user_id !== req.user.id)
    return res.status(403).json({ error: 'Not allowed' });
  if (!req.user.is_admin && !db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(m.chat_id, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (m.poll_message_id) return res.status(400).json({ error: 'Poll messages cannot be transformed' });
  if (m.call_message_id) return res.status(400).json({ error: 'Call messages cannot be transformed' });
  if (m.ai_generated || Number(m.is_ai_author || 0) === 1) {
    return res.status(400).json({ error: 'AI messages cannot be transformed' });
  }

  const sourceText = getEditableMessageCurrentText(m);
  if (!sourceText) {
    return res.status(400).json({ error: 'Message has no editable text to transform' });
  }

  try {
    const result = await aiBotFeature.transformText({
      chatId: m.chat_id,
      botId: req.body?.botId,
      text: sourceText,
    });
    const transformedText = String(result?.text || '').trim();
    if (transformedText && transformedText !== sourceText) {
      rememberContextTransformOriginal(m, req.user.id, sourceText);
    }
    const updated = applyEditableMessageText(m, {
      actorUserId: req.user.id,
      viewerUserId: req.user.id,
      text: transformedText || result.text,
    });
    res.json({
      ok: true,
      message: updated,
      bot: result?.bot
        ? {
            id: Number(result.bot.id || 0),
            name: result.bot.name || '',
            provider: result.bot.provider || 'openai',
          }
        : null,
    });
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message || 'Context transform failed' });
  }
});

app.post('/api/messages/:id/context-convert/restore-original', auth, msgLimiter, (req, res) => {
  const mid = +req.params.id;
  const m = editableMessageForUpdateStmt.get(mid);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (!req.user.is_admin && m.user_id !== req.user.id)
    return res.status(403).json({ error: 'Not allowed' });
  if (!req.user.is_admin && !db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(m.chat_id, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (m.poll_message_id) return res.status(400).json({ error: 'Poll messages cannot be restored' });
  if (m.call_message_id) return res.status(400).json({ error: 'Call messages cannot be restored' });
  if (m.ai_generated || Number(m.is_ai_author || 0) === 1) {
    return res.status(400).json({ error: 'AI messages cannot be restored' });
  }

  const original = messageContextTransformOriginalForRestoreStmt.get(mid);
  const originalText = String(original?.original_text || '').trim();
  if (!originalText) {
    return res.status(400).json({ error: 'Message has no context transform original' });
  }

  try {
    const updated = applyEditableMessageText(m, {
      actorUserId: req.user.id,
      viewerUserId: req.user.id,
      text: originalText,
      beforeHydrate: ({ messageId }) => {
        markMessageContextTransformOriginalRestoredStmt.run(req.user.id, messageId);
      },
    });
    res.json({ ok: true, message: updated });
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message || 'Could not restore original message' });
  }
});

// USER PROFILE ROUTES

app.put('/api/profile', auth, (req, res) => {
  const { displayName, avatarColor } = req.body;
  const updates = [];
  const params = [];

  if (displayName && typeof displayName === 'string') {
    const name = displayName.trim().substring(0, 30);
    if (name.length < 1) return res.status(400).json({ error: 'Name too short' });
    updates.push('display_name=?');
    params.push(name);
  }
  if (avatarColor && typeof avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(avatarColor)) {
    updates.push('avatar_color=?');
    params.push(avatarColor);
  }
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'profileStatusKey') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'profileStatusText')
  ) {
    try {
      const status = normalizeProfileStatusInput(req.body.profileStatusKey, req.body.profileStatusText, { strict: true });
      updates.push('profile_status_key=?', 'profile_status_text=?');
      params.push(status.key, status.text);
    } catch (error) {
      return res.status(error.status || 400).json({ error: error.message || 'Invalid profile status' });
    }
  }

  if (updates.length === 0) return res.status(400).json({ error: 'Nothing to update' });
  params.push(req.user.id);

  db.prepare(`UPDATE users SET ${updates.join(',')} WHERE id=?`).run(...params);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/theme', auth, (req, res) => {
  const theme = typeof req.body?.theme === 'string' ? req.body.theme : '';
  if (!UI_THEMES.has(theme)) return res.status(400).json({ error: 'Unknown theme' });
  db.prepare('UPDATE users SET ui_theme=? WHERE id=?').run(theme, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/visual-mode', auth, (req, res) => {
  const mode = typeof req.body?.mode === 'string' ? req.body.mode : '';
  if (!UI_VISUAL_MODES.has(mode)) return res.status(400).json({ error: 'Unknown visual mode' });
  db.prepare('UPDATE users SET ui_visual_mode=? WHERE id=?').run(mode, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/modal-animation', auth, (req, res) => {
  const hasStyle = Object.prototype.hasOwnProperty.call(req.body || {}, 'style');
  const hasSpeed = Object.prototype.hasOwnProperty.call(req.body || {}, 'speed');
  if (!hasStyle && !hasSpeed) return res.status(400).json({ error: 'No modal animation changes provided' });

  const updates = [];
  const params = [];

  if (hasStyle) {
    const style = typeof req.body?.style === 'string' ? req.body.style : '';
    if (!UI_MODAL_ANIMATIONS.has(style)) return res.status(400).json({ error: 'Unknown modal animation style' });
    updates.push('ui_modal_animation=?');
    params.push(style);
  }

  if (hasSpeed) {
    const rawSpeed = req.body?.speed;
    const speed = Math.round(Number(rawSpeed));
    if (!Number.isFinite(speed) || speed < UI_MODAL_ANIMATION_SPEED_MIN || speed > UI_MODAL_ANIMATION_SPEED_MAX) {
      return res.status(400).json({ error: 'Unknown modal animation speed' });
    }
    updates.push('ui_modal_animation_speed=?');
    params.push(speed);
  }

  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id=?`).run(...params, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/mobile-font-size', auth, (req, res) => {
  const rawSize = req.body?.size;
  const size = Math.round(Number(rawSize));
  if (!Number.isFinite(size) || size < UI_MOBILE_FONT_SIZE_MIN || size > UI_MOBILE_FONT_SIZE_MAX) {
    return res.status(400).json({ error: 'Unknown mobile font size' });
  }

  db.prepare('UPDATE users SET ui_mobile_font_size=? WHERE id=?').run(size, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/language', auth, (req, res) => {
  const rawLanguage = String(req.body?.language || '').trim().toLowerCase();
  if (!UI_LANGUAGES.has(rawLanguage)) return res.status(400).json({ error: 'Unknown interface language' });
  db.prepare('UPDATE users SET ui_language=? WHERE id=?').run(rawLanguage, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.patch('/api/user/chat-folder-strip-visibility', auth, (req, res) => {
  const hasValue = Object.prototype.hasOwnProperty.call(req.body || {}, 'show_in_all_chats');
  if (!hasValue) return res.status(400).json({ error: 'No visibility change provided' });
  const showInAllChats = boolValue(req.body?.show_in_all_chats, false) ? 1 : 0;
  db.prepare('UPDATE users SET ui_show_chat_folder_strip_in_all_chats=? WHERE id=?').run(showInAllChats, req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  notifyUserUpdated(req.user.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/profile/avatar', auth, upLimiter, (req, res) => {
  avatarUpload.single('avatar')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ error: 'No file' });

    // Remove old avatar file
    const old = db.prepare('SELECT avatar_url FROM users WHERE id=?').get(req.user.id);
    if (old && old.avatar_url) {
      const oldFile = path.join(AVATARS_DIR, path.basename(old.avatar_url));
      if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
    }

    const avatarUrl = '/uploads/avatars/' + req.file.filename;
    db.prepare('UPDATE users SET avatar_url=? WHERE id=?').run(avatarUrl, req.user.id);
    const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
    notifyUserUpdated(req.user.id);
    res.json({ user: publicUser(user) });
  });
});

app.delete('/api/profile/avatar', auth, (req, res) => {
  const old = db.prepare('SELECT avatar_url FROM users WHERE id=?').get(req.user.id);
  if (old && old.avatar_url) {
    const oldFile = path.join(AVATARS_DIR, path.basename(old.avatar_url));
    if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
  }
  db.prepare('UPDATE users SET avatar_url=NULL WHERE id=?').run(req.user.id);
  notifyUserUpdated(req.user.id);
  const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id=?`).get(req.user.id);
  res.json({ ok: true, user: publicUser(user) });
});

// GROUP EDIT ROUTES

app.put('/api/chats/:chatId', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type === 'private') return res.status(400).json({ error: 'Cannot edit private chat' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  const { name } = req.body;
  if (!name || typeof name !== 'string' || name.trim().length < 1 || name.length > 50)
    return res.status(400).json({ error: 'Invalid name (1-50 chars)' });

  const nextName = name.trim();
  const nameChanged = nextName !== String(chat.name || '');
  db.prepare('UPDATE chats SET name=? WHERE id=?').run(nextName, chatId);
  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  if (nameChanged) {
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_renamed',
      actor: req.user,
      metadata: { old_name: chat.name || '', new_name: nextName },
    });
  }
  res.json(updated);
});

app.post('/api/chats/:chatId/avatar', auth, upLimiter, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (chat.type === 'private') return res.status(400).json({ error: 'Cannot edit private chat' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  avatarUpload.single('avatar')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ error: 'No file' });

    // Remove old
    if (chat.avatar_url) {
      const oldFile = path.join(AVATARS_DIR, path.basename(chat.avatar_url));
      if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
    }

    const avatarUrl = '/uploads/avatars/' + req.file.filename;
    db.prepare('UPDATE chats SET avatar_url=? WHERE id=?').run(avatarUrl, chatId);
    const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
    broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_avatar_updated',
      actor: req.user,
      metadata: { had_avatar: Boolean(chat.avatar_url) },
    });
    res.json(updated);
  });
});

app.delete('/api/chats/:chatId/avatar', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  if (chat.avatar_url) {
    const oldFile = path.join(AVATARS_DIR, path.basename(chat.avatar_url));
    if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
  }
  db.prepare('UPDATE chats SET avatar_url=NULL WHERE id=?').run(chatId);
  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  if (chat.avatar_url) {
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_avatar_removed',
      actor: req.user,
      metadata: { had_avatar: true },
    });
  }
  res.json(updated);
});

app.delete('/api/chats/:chatId/members/:userId', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const userId = +req.params.userId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  const targetUser = db.prepare('SELECT id, username, display_name, COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(userId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!targetUser) return res.status(404).json({ error: 'User not found' });
  if (chat.type !== 'group') return res.status(400).json({ error: 'Cannot remove from this chat' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (userId === req.user.id) {
    if (!canChat(chat, req.user, 'leave'))
      return res.status(403).json({ error: 'Chat owner cannot leave this chat' });
  } else {
    if (!chatRoles.getMemberRole(chatId, userId))
      return res.status(404).json({ error: 'User is not a member' });
    if (!canChat(chat, req.user, 'remove_member', { targetUserId: userId }))
      return res.status(403).json({ error: 'Not allowed to remove this member' });
  }

  const removedRole = chatRoles.getMemberRole(chatId, userId);
  const removed = db.prepare('DELETE FROM chat_members WHERE chat_id=? AND user_id=?').run(chatId, userId);
  db.prepare(`
    UPDATE ai_chat_bots
    SET enabled=0, updated_at=datetime('now')
    WHERE chat_id=? AND bot_id IN (SELECT id FROM ai_bots WHERE user_id=?)
  `).run(chatId, userId);
  chatFoldersFeature?.removeChatFromUserFolders(userId, chatId);
  if (Number(targetUser.is_ai_bot) !== 0) {
    chatFoldersFeature?.notifyChatMembersChatFoldersUpdated(chatId, { reason: 'bot_detached' });
  }
  if (removed.changes > 0) {
    recordChatSystemEvent({
      chatId,
      eventType: userId === req.user.id ? 'member_left' : 'member_removed',
      actor: req.user,
      target: targetUser,
      metadata: { source: userId === req.user.id ? 'member_leave' : 'member_remove' },
    });
    if (removedRole === 'owner') ensureGroupOwner(chatId, { actor: req.user });
  }
  sendToUser(userId, { type: 'chat_removed', chatId });
  res.json({ ok: true });
});

// GROUP ROLE ROUTES

function loadGroupForRoleChange(req, res) {
  const chatId = +req.params.chatId;
  const chat = chatId ? db.prepare('SELECT * FROM chats WHERE id=?').get(chatId) : null;
  if (!chat) { res.status(404).json({ error: 'Chat not found' }); return null; }
  if (chat.type !== 'group' || isNotesChatRow(chat) || isDocumentChatRow(chat)) {
    res.status(400).json({ error: 'Roles are only available in group chats' });
    return null;
  }
  return chat;
}

function loadRoleTarget(chat, rawUserId, res) {
  const userId = Number(rawUserId || 0);
  const target = userId ? db.prepare('SELECT id, username, display_name, COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(userId) : null;
  const role = target ? chatRoles.getMemberRole(chat.id, target.id) : null;
  if (!target || !role) { res.status(404).json({ error: 'User is not a member' }); return null; }
  if (Number(target.is_ai_bot) !== 0) { res.status(400).json({ error: 'Bots cannot have group roles' }); return null; }
  return { target, role };
}

app.put('/api/chats/:chatId/members/:userId/role', auth, (req, res) => {
  const chat = loadGroupForRoleChange(req, res);
  if (!chat) return;
  const nextRole = String(req.body?.role || '').trim();
  if (nextRole !== 'admin' && nextRole !== 'member') return res.status(400).json({ error: 'Role must be admin or member' });
  const loaded = loadRoleTarget(chat, req.params.userId, res);
  if (!loaded) return;
  const { target, role: previousRole } = loaded;
  if (!canChat(chat, req.user, 'manage_admins', { targetUserId: target.id })) {
    return res.status(403).json({ error: 'Only the chat owner can change admins' });
  }
  if (previousRole === nextRole) return res.json({ ok: true, chatId: chat.id, userId: target.id, role: nextRole, changed: false });

  setMemberRoleStmt.run(nextRole, chat.id, target.id);
  recordChatSystemEvent({
    chatId: chat.id,
    eventType: 'member_role_changed',
    actor: req.user,
    target,
    metadata: { role: nextRole, previous_role: previousRole },
  });
  broadcastToChatAll(chat.id, { type: 'chat_member_role_updated', chatId: chat.id, userId: target.id, role: nextRole });
  sendChatAccessUpdated(chat.id, [target.id]);
  res.json({ ok: true, chatId: chat.id, userId: target.id, role: nextRole, changed: true });
});

app.post('/api/chats/:chatId/transfer-ownership', auth, (req, res) => {
  const chat = loadGroupForRoleChange(req, res);
  if (!chat) return;
  const loaded = loadRoleTarget(chat, req.body?.userId, res);
  if (!loaded) return;
  const { target } = loaded;
  if (!canChat(chat, req.user, 'transfer_ownership', { targetUserId: target.id })) {
    return res.status(403).json({ error: 'Only the chat owner can transfer ownership' });
  }
  const previousOwnerId = chatRoles.getOwnerId(chat.id);
  db.transaction(() => {
    if (previousOwnerId) setMemberRoleStmt.run('admin', chat.id, previousOwnerId);
    setMemberRoleStmt.run('owner', chat.id, target.id);
  })();
  recordChatSystemEvent({
    chatId: chat.id,
    eventType: 'chat_owner_changed',
    actor: req.user,
    target,
    metadata: { source: 'transfer', previous_owner_id: previousOwnerId || null },
  });
  broadcastToChatAll(chat.id, { type: 'chat_owner_changed', chatId: chat.id, ownerId: target.id, previousOwnerId: previousOwnerId || null });
  sendChatAccessUpdated(chat.id, [target.id, previousOwnerId]);
  res.json({ ok: true, chatId: chat.id, ownerId: target.id, previousOwnerId: previousOwnerId || null });
});

app.put('/api/chats/:chatId/permissions', auth, (req, res) => {
  const chat = loadGroupForRoleChange(req, res);
  if (!chat) return;
  if (!canChat(chat, req.user, 'manage_permissions')) {
    return res.status(403).json({ error: 'Only chat owner or admin can change member permissions' });
  }
  const parsed = parseMemberPermissionsInput(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const current = chatRoles.memberPermissionsFromChat(chat);
  const changes = {};
  for (const [key, value] of Object.entries(parsed.values)) {
    if (current[key] !== value) changes[key] = value;
  }
  const changed = Object.keys(changes).length > 0;
  if (changed) {
    const assignments = Object.keys(changes).map((key) => `${MEMBER_PERMISSION_COLUMNS[key]}=?`).join(', ');
    db.prepare(`UPDATE chats SET ${assignments} WHERE id=?`).run(...Object.values(changes).map((value) => (value ? 1 : 0)), chat.id);
    recordChatSystemEvent({
      chatId: chat.id,
      eventType: 'chat_permissions_updated',
      actor: req.user,
      metadata: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value ? 1 : 0])),
    });
  }
  const updated = db.prepare('SELECT * FROM chats WHERE id=?').get(chat.id);
  const memberPermissions = chatRoles.memberPermissionsFromChat(updated);
  if (changed) {
    broadcastToChatAll(chat.id, { type: 'chat_permissions_updated', chatId: chat.id, member_permissions: memberPermissions });
    sendChatAccessUpdated(chat.id, chatMemberUserIds(chat.id));
  }
  res.json({ ok: true, chatId: chat.id, member_permissions: memberPermissions, changed });
});

// FILE ROUTES

app.post('/api/upload', auth, upLimiter, (req, res) => {
  upload.fields([
    { name: 'file', maxCount: 1 },
    { name: 'poster', maxCount: 1 },
  ])(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `File too large (max ${GENERAL_UPLOAD_LIMIT_LABEL})` });
      }
      return res.status(400).json({ error: err.message || 'Upload failed' });
    }
    const uploadedFiles = flattenUploadedFiles(req.files);
    const mainFile = getUploadedField(req.files, 'file');
    const posterFile = getUploadedField(req.files, 'poster');
    if (!mainFile) {
      cleanupUploadedFileEntries(uploadedFiles);
      return res.status(400).json({ error: 'No file' });
    }

    // Fix multer latin1 encoding for non-ASCII filenames
    const originalName = Buffer.from(mainFile.originalname, 'latin1').toString('utf8');
    const mimeType = normalizeMimeType(mainFile.mimetype) || 'application/octet-stream';
    const fileType = classifyUpload({ mimeType, originalName });
    if (posterFile && fileType !== 'video') {
      cleanupUploadedFileEntries(uploadedFiles);
      return res.status(400).json({ error: 'Poster is only supported for video uploads' });
    }
    if (posterFile && !isSupportedVideoPosterMime(posterFile.mimetype)) {
      cleanupUploadedFileEntries(uploadedFiles);
      return res.status(400).json({ error: 'Poster must be a JPEG image' });
    }

    const r = db.prepare('INSERT INTO files(original_name,stored_name,mime_type,size,type,uploaded_by) VALUES(?,?,?,?,?,?)')
      .run(originalName, mainFile.filename, mimeType, mainFile.size, fileType, req.user.id);

    let posterAvailable = false;
    if (posterFile && fileType === 'video') {
      try {
        posterAvailable = saveVideoPosterFromPath({
          uploadsDir: UPLOADS_DIR,
          storedName: mainFile.filename,
          sourcePath: posterFile.path,
        });
      } catch (error) {
        posterAvailable = false;
      }
    }
    if (posterFile?.path) fs.unlink(posterFile.path, () => {});

    res.json({
      id: r.lastInsertRowid, original_name: originalName,
      stored_name: mainFile.filename, mime_type: mimeType,
      size: mainFile.size, type: fileType,
      poster_available: posterAvailable,
    });
  });
});

app.get('/uploads/avatars/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(AVATARS_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
  const ext = path.extname(filename).toLowerCase();
  const mimes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
  res.setHeader('Content-Type', mimes[ext] || 'image/jpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

app.get('/uploads/backgrounds/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(BACKGROUNDS_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
  if (!fileAccess.authorizeBackground(req, res, '/uploads/backgrounds/' + filename)) return;
  const ext = path.extname(filename).toLowerCase();
  const mimes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
  res.setHeader('Content-Type', mimes[ext] || 'image/jpeg');
  res.setHeader('Cache-Control', fileAccess.mode === 'off' ? 'public, max-age=86400' : 'private, max-age=86400');
  res.sendFile(filePath);
});

// Background upload (allowed for any chat member, including private chats)
app.post('/api/chats/:chatId/background', auth, upLimiter, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  backgroundUpload.single('background')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
    if (!req.file) return res.status(400).json({ error: 'No file' });

    // Remove old background file
    if (chat.background_url) {
      const oldFile = path.join(BACKGROUNDS_DIR, path.basename(chat.background_url));
      if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
    }

    const style = (req.body && typeof req.body.style === 'string') ? req.body.style : 'cover';
    const bgUrl = '/uploads/backgrounds/' + req.file.filename;
    db.prepare('UPDATE chats SET background_url=?, background_style=? WHERE id=?').run(bgUrl, style, chatId);
    const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
    broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_background_updated',
      actor: req.user,
      metadata: {
        had_background: Boolean(chat.background_url),
        style,
      },
    });
    res.json(updated);
  });
});

app.delete('/api/chats/:chatId/background', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  if (chat.background_url) {
    const oldFile = path.join(BACKGROUNDS_DIR, path.basename(chat.background_url));
    if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
  }
  db.prepare('UPDATE chats SET background_url=NULL WHERE id=?').run(chatId);
  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  if (chat.background_url) {
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_background_removed',
      actor: req.user,
      metadata: { had_background: true },
    });
  }
  res.json(updated);
});

app.put('/api/chats/:chatId/background-style', auth, (req, res) => {
  const chatId = +req.params.chatId;
  const { style } = req.body || {};
  const allowed = new Set(['cover','contain','100%','tile','center']);
  if (!style || typeof style !== 'string' || !allowed.has(style)) return res.status(400).json({ error: 'Invalid style' });
  const chat = db.prepare('SELECT * FROM chats WHERE id=?').get(chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });
  if (!canChat(chat, req.user, 'edit_info'))
    return res.status(403).json({ error: 'Not allowed to change chat info' });

  const oldStyle = chat.background_style || 'cover';
  const styleChanged = style !== oldStyle;
  db.prepare('UPDATE chats SET background_style=? WHERE id=?').run(style, chatId);
  const updated = publicChatPayload(db.prepare('SELECT * FROM chats WHERE id=?').get(chatId));
  broadcastToChatAll(chatId, { type: 'chat_updated', chat: updated });
  if (styleChanged) {
    recordChatSystemEvent({
      chatId,
      eventType: 'chat_background_style_updated',
      actor: req.user,
      metadata: { old_style: oldStyle, new_style: style },
    });
  }
  res.json(updated);
});

app.get('/uploads/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });

  const file = db.prepare('SELECT * FROM files WHERE stored_name=?').get(filename);
  if (!file) return res.status(404).json({ error: 'Not found' });
  if (!fileAccess.authorizeFile(req, res, file)) return;

  applyStoredFileHeaders(res, file, { dispositionType: 'attachment' });
  res.sendFile(filePath);
});

app.get('/uploads/:filename/preview', (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });

  const file = db.prepare('SELECT * FROM files WHERE stored_name=?').get(filename);
  if (!file) return res.status(404).json({ error: 'Not found' });
  if (!fileAccess.authorizeFile(req, res, file)) return;
  if (!isPreviewableFileType(file.type)) {
    return res.status(404).json({ error: 'Preview not available' });
  }

  applyStoredFileHeaders(res, file, { dispositionType: 'inline' });
  if (normalizeMimeType(file.mime_type) === 'image/svg+xml') {
    applySvgPreviewSecurityHeaders(res);
  }
  res.sendFile(filePath);
});

app.get('/uploads/:filename/poster', (req, res) => {
  const filename = path.basename(req.params.filename);
  const file = db.prepare('SELECT * FROM files WHERE stored_name=?').get(filename);
  if (!file) return res.status(404).json({ error: 'Not found' });
  if (!fileAccess.authorizeFile(req, res, file)) return;
  if (file.type !== 'video') {
    return res.status(404).json({ error: 'Poster not available' });
  }

  const posterPath = getVideoPosterPath(UPLOADS_DIR, filename);
  if (!posterPath || !fs.existsSync(posterPath)) {
    return res.status(404).json({ error: 'Poster not available' });
  }

  const baseName = path.parse(file.original_name || filename).name || 'video';
  applyVideoPosterHeaders(res, `${baseName}-poster.jpg`);
  res.sendFile(posterPath);
});

// ADMIN ROUTES

app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  res.json(db.prepare(`
    SELECT id,username,display_name,is_admin,is_blocked,can_add_bots_to_chats,avatar_color,avatar_url,created_at,last_activity
    FROM users
    WHERE COALESCE(is_ai_bot,0)=0
  `).all().map(user => ({ ...user, ...privacyService.present(req.user.id, user.id), last_activity: privacyService.present(req.user.id, user.id).last_seen_at })));
});

app.post('/api/admin/users/:id/tokens', auth, adminOnly, (req, res) => {
  try {
    const uid = +req.params.id;
    const user = db.prepare(`SELECT ${USER_PUBLIC_FIELDS}, COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?`).get(uid);
    if (!user) return res.status(404).json({ error: 'Not found' });
    if (user.is_ai_bot) return res.status(400).json({ error: 'AI bots are managed from the AI bot settings' });
    const lifetime = normalizeApiTokenLifetime(req.body || {});
    res.json(issueApiTokenForUser(user, lifetime, {
      req,
      label: apiTokenLabel(req.body?.label) || `API token (admin: ${req.user.username})`,
    }));
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message || 'Server error' });
  }
});

app.put('/api/admin/users/:id/bot-access', auth, adminOnly, (req, res) => {
  const uid = +req.params.id;
  const u = db.prepare('SELECT id, COALESCE(is_ai_bot,0) as is_ai_bot, is_admin, can_add_bots_to_chats FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.is_ai_bot) return res.status(400).json({ error: 'AI bots are managed from the AI bot settings' });
  if (u.is_admin) return res.status(400).json({ error: 'Bot access is always enabled for admins' });
  const enabled = boolValue(req.body?.can_add_bots_to_chats, u.can_add_bots_to_chats !== 0);
  db.prepare('UPDATE users SET can_add_bots_to_chats=? WHERE id=?').run(enabled ? 1 : 0, uid);
  notifyUserDirectoryChanged(uid);
  res.json({ ok: true, can_add_bots_to_chats: enabled ? 1 : 0 });
});

app.post('/api/admin/users/:id/block', auth, adminOnly, (req, res) => {
  const uid = +req.params.id;
  if (uid === req.user.id) return res.status(400).json({ error: 'Cannot block yourself' });
  const u = db.prepare('SELECT is_blocked,COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.is_ai_bot) return res.status(400).json({ error: 'AI bots are managed from the AI bot settings' });

  const next = u.is_blocked ? 0 : 1;
  db.prepare('UPDATE users SET is_blocked=? WHERE id=?').run(next, uid);
  if (next) {
    billiards.reconcile();
    const c = clients.get(uid);
    if (c) c.forEach(ws => ws.close(4003, 'Blocked'));
    sessionService.revokeAllForUser(uid, { reason: 'admin_block' });
    handOverGroupsOwnedByBlockedUser(uid, { actor: req.user });
  }
  res.json({ is_blocked: next });
});

app.post('/api/admin/users/:id/reset-password', auth, adminOnly, async (req, res) => {
  const uid = +req.params.id;
  if (uid === req.user.id) return res.status(400).json({ error: 'Cannot reset your own password' });
  const u = db.prepare('SELECT id,COALESCE(is_ai_bot,0) as is_ai_bot FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.is_ai_bot) return res.status(400).json({ error: 'AI bots are managed from the AI bot settings' });
  const hash = await bcrypt.hash('123456', 10);
  db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, uid);
  sessionService.revokeAllForUser(uid, { reason: 'admin_password_reset' });
  res.json({ ok: true });
});

app.post('/api/profile/change-password', auth, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword || typeof oldPassword !== 'string' || typeof newPassword !== 'string')
    return res.status(400).json({ error: 'Both old and new passwords required' });
  if (newPassword.length < 6 || newPassword.length > 100)
    return res.status(400).json({ error: 'New password: 6-100 characters' });
  const u = db.prepare('SELECT password FROM users WHERE id=?').get(req.user.id);
  if (!(await bcrypt.compare(oldPassword, u.password)))
    return res.status(400).json({ error: 'Current password is incorrect' });
  const hash = await bcrypt.hash(newPassword, 10);
  db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, req.user.id);
  const revokedSessions = sessionService.revokeAllForUser(req.user.id, {
    exceptSessionId: req.authSessionId,
    reason: 'password_change',
  });
  res.json({ ok: true, revoked_sessions: revokedSessions, current_revoked: !req.authSessionId });
});

app.delete('/api/messages/:id', auth, (req, res) => {
  const mid = +req.params.id;
  const m = db.prepare('SELECT * FROM messages WHERE id=?').get(mid);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (m.user_id !== req.user.id && !canChat(Number(m.chat_id), req.user, 'delete_any_message'))
    return res.status(403).json({ error: 'Not allowed' });
  if (db.prepare('SELECT 1 FROM call_messages WHERE message_id=?').get(mid)) {
    return res.status(400).json({ error: 'Call messages cannot be deleted' });
  }

  const attachedFiles = messageAttachments.get(mid);

  const wasPinned = db.prepare('SELECT 1 FROM message_pins WHERE message_id=?').get(mid);
  let pinEvent = null;
  if (wasPinned) {
    pinEvent = recordPinEvent({
      chatId: m.chat_id,
      messageId: mid,
      action: 'unpinned',
      actor: req.user,
    });
  }

  // Soft-delete message (keep record for reply_to_id foreign keys)
  db.prepare('UPDATE messages SET is_deleted=1, text=NULL, file_id=NULL WHERE id=?').run(mid);
  deleteMentionsStmt.run(mid);
  const removedPins = db.prepare('DELETE FROM message_pins WHERE message_id=?').run(mid);
  // Clean up related file and previews
  db.prepare('DELETE FROM message_attachments WHERE message_id=?').run(mid);
  for (const file of attachedFiles) {
    if (messageAttachments.isReferenced(file.file_id)) continue;
    db.prepare('DELETE FROM files WHERE id=?').run(file.file_id);
    unlinkIfPresent(safeUploadPath(file.file_stored));
    deleteVideoPoster(UPLOADS_DIR, file.file_stored);
  }
  videoNoteStorage.deleteMessageAssets(mid);
  voiceFeature.deleteVoiceMetadata(mid);
  db.prepare('DELETE FROM link_previews WHERE message_id=?').run(mid);
  deleteMessageLocationStmt.run(mid);
  pollFeature.deletePollData(mid);
  broadcastToChatAll(m.chat_id, { type: 'message_deleted', messageId: mid, chatId: m.chat_id });
  if (removedPins.changes > 0) {
    broadcastPinsUpdated(m.chat_id, { action: 'unpinned', actorId: req.user.id, messageId: mid, pinEvent });
  }
  aiBotFeature.handleMessageDeleted(mid);
  res.json({ ok: true });
});

// SEARCH & READ

app.get('/api/messages/search', auth, (req, res) => {
  const { q, chatId } = req.query;
  if (!q || typeof q !== 'string' || q.trim().length < 2)
    return res.status(400).json({ error: 'Query too short (min 2 chars)' });

  const query = `%${q.trim()}%`;
  let msgs;

  if (chatId) {
    const cid = +chatId;
    if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(cid, req.user.id))
      return res.status(403).json({ error: 'Not a member' });
    msgs = db.prepare(`
      SELECT m.id, m.chat_id, m.text, m.created_at, u.display_name,
        c.name as chat_name, c.type as chat_type
      FROM messages m JOIN users u ON u.id=m.user_id JOIN chats c ON c.id=m.chat_id
      WHERE m.chat_id=? AND (m.text LIKE ? OR EXISTS (
        SELECT 1 FROM files f WHERE f.original_name LIKE ? AND
        (f.id=m.file_id OR f.id IN (SELECT file_id FROM message_attachments WHERE message_id=m.id)))
      ) AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)}
      ORDER BY m.id DESC LIMIT 50
    `).all(cid, query, query);
  } else {
    // Search across all user's chats
    msgs = db.prepare(`
      SELECT m.id, m.chat_id, m.text, m.created_at, u.display_name,
        c.name as chat_name, c.type as chat_type
      FROM messages m JOIN users u ON u.id=m.user_id JOIN chats c ON c.id=m.chat_id
      JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
      WHERE (m.text LIKE ? OR EXISTS (
        SELECT 1 FROM files f WHERE f.original_name LIKE ? AND
        (f.id=m.file_id OR f.id IN (SELECT file_id FROM message_attachments WHERE message_id=m.id)))
      ) AND m.is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)}
      ORDER BY m.id DESC LIMIT 50
    `).all(req.user.id, query, query);
  }

  res.json(msgs.map(messageAttachments.attach));
});

app.post('/api/chats/:chatId/read', auth, (req, res) => {
  const chatId = +req.params.chatId;
  if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, req.user.id))
    return res.status(403).json({ error: 'Not a member' });

  const last = db.prepare(`SELECT MAX(id) as mid FROM messages m WHERE chat_id=? AND is_deleted=0 AND ${hiddenMessages.visible('m', req.user.id)}`).get(chatId);
  if (last && last.mid) {
    let nextReadId = last.mid;
    const requestedReadId = Number(req.body?.lastReadId || 0);
    if (Number.isFinite(requestedReadId) && requestedReadId > 0) {
      const bounded = db.prepare(`SELECT MAX(id) as mid FROM messages m WHERE chat_id=? AND is_deleted=0 AND id<=? AND ${hiddenMessages.visible('m', req.user.id)}`)
        .get(chatId, Math.min(requestedReadId, last.mid));
      nextReadId = bounded?.mid || 0;
    }
    if (!nextReadId) return res.json({ ok: true });
    const changed = db.prepare('UPDATE chat_members SET last_read_id=? WHERE chat_id=? AND user_id=? AND last_read_id<?')
      .run(nextReadId, chatId, req.user.id, nextReadId);
    if (changed.changes > 0) {
      broadcastToChatAll(chatId, { type: 'messages_read', chatId, userId: req.user.id, lastReadId: nextReadId });
    }
  }
  res.json({ ok: true });
});

// REACTIONS
let reactionEmojiPattern = null;
const reactionGraphemeSegmenter = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function getReactionEmojiPattern() {
  if (reactionEmojiPattern !== null) return reactionEmojiPattern;
  try {
    reactionEmojiPattern = new RegExp(
      '^(?:' +
        '(?:\\p{Regional_Indicator}{2})|' +
        '(?:[0-9#*]\\uFE0F?\\u20E3)|' +
        '(?:\\p{Extended_Pictographic}(?:\\uFE0F|\\uFE0E)?(?:\\p{Emoji_Modifier})?(?:\\u200D\\p{Extended_Pictographic}(?:\\uFE0F|\\uFE0E)?(?:\\p{Emoji_Modifier})?)*)' +
      ')$',
      'u'
    );
  } catch {
    reactionEmojiPattern = false;
  }
  return reactionEmojiPattern;
}

function splitReactionGraphemes(value) {
  if (reactionGraphemeSegmenter) {
    return Array.from(reactionGraphemeSegmenter.segment(value), part => part.segment);
  }
  return Array.from(value);
}

function isValidReactionEmoji(value) {
  const emoji = String(value || '').trim();
  if (!emoji || emoji.length > 32) return false;
  const graphemes = splitReactionGraphemes(emoji);
  if (graphemes.length !== 1) return false;
  const pattern = getReactionEmojiPattern();
  if (pattern) return pattern.test(graphemes[0]);
  return /^(?:[\u00A9\u00AE]|[\u203C-\u3299]\uFE0F?|[\uD800-\uDBFF][\uDC00-\uDFFF])$/.test(graphemes[0]);
}

function isValidQipInfiumEmojiToken(value) {
  const match = String(value || '').trim().match(/^:qip-infium-(\d{3}):$/);
  if (!match) return false;
  const id = Number(match[1]);
  return Number.isInteger(id) && id >= 1 && id <= 281;
}

let qipHdEmojiTokenSet = null;

function addQipHdEmojiToken(target, token) {
  const value = typeof token === 'string' ? token.trim() : '';
  if (/^:qip-hd-[a-z0-9][a-z0-9-]{0,63}:$/.test(value)) target.add(value);
}

function addQipHdEmojiTokensFromAssetManifest(target) {
  const manifestPath = path.join(__dirname, 'public', 'assets', 'emoji', 'qip-hd', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(manifest?.items)) return;
  manifest.items.forEach((item) => addQipHdEmojiToken(target, item?.token));
}

function addQipHdEmojiTokensFromBrowserManifest(target) {
  const scriptPath = path.join(__dirname, 'public', 'js', 'qip-hd.js');
  const source = fs.readFileSync(scriptPath, 'utf8');
  const tokenRe = /token:\s*["'](:qip-hd-[a-z0-9][a-z0-9-]{0,63}:)["']/g;
  let match;
  while ((match = tokenRe.exec(source))) addQipHdEmojiToken(target, match[1]);
}

function getQipHdEmojiTokenSet({ forceReload = false } = {}) {
  if (qipHdEmojiTokenSet && !forceReload) return qipHdEmojiTokenSet;
  const tokens = new Set();
  try {
    addQipHdEmojiTokensFromAssetManifest(tokens);
  } catch {
    // QIP HD assets are optional in dev checkouts until the importer is run.
  }
  try {
    addQipHdEmojiTokensFromBrowserManifest(tokens);
  } catch {
    // The generated browser manifest is loaded separately when available.
  }
  qipHdEmojiTokenSet = tokens;
  return qipHdEmojiTokenSet;
}

function isValidQipHdEmojiToken(value) {
  const token = String(value || '').trim();
  if (!/^:qip-hd-[a-z0-9][a-z0-9-]{0,63}:$/.test(token)) return false;
  if (getQipHdEmojiTokenSet().has(token)) return true;
  return getQipHdEmojiTokenSet({ forceReload: true }).has(token);
}

function isValidRecentEmoji(value) {
  return isValidReactionEmoji(value) || isValidQipInfiumEmojiToken(value) || isValidQipHdEmojiToken(value);
}

function getRecentEmojisForUser(userId) {
  return recentEmojiListStmt.all(userId, RECENT_EMOJI_LIMIT).map((row) => row.emoji);
}

app.get('/api/user/recent-emojis', auth, (req, res) => {
  res.json({ emojis: getRecentEmojisForUser(req.user.id) });
});

app.post('/api/user/recent-emojis', auth, (req, res) => {
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  if (!isValidRecentEmoji(emoji)) return res.status(400).json({ error: 'Invalid emoji' });
  upsertRecentEmojiStmt.run(req.user.id, emoji);
  trimRecentEmojiStmt.run(req.user.id, req.user.id, RECENT_EMOJI_LIMIT);
  res.json({ emojis: getRecentEmojisForUser(req.user.id) });
});

app.post('/api/messages/:id/reactions', auth, (req, res) => {
  const mid = +req.params.id;
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  try {
    const result = messageActions.toggleReaction({ actor: req.user, messageId: mid, emoji });
    res.json({ ok: true, reactions: result.reactions });
  } catch (error) {
    if (error.status === 403) return res.status(403).json({ error: error.message });
    if (error.status === 404) return res.status(404).json({ error: error.message });
    res.status(error.status || 400).json({ error: error.message || 'Could not update reaction' });
  }
});

// SPA fallback
const billiards = require('./billiards')({
  app, db, auth, sendToUser, recordChatSystemEvent, broadcastChatSystemEvent,
  canContact: (chatId, userId) => !personalBlocks.privateChatUnavailable(chatId, userId),
  notify: pushFeature.notifyBilliards,
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.get('/call/:inviteToken', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'call.html'));
});

app.get('/join/:inviteToken', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/doc/:token', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'document.html'));
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/'))
    return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`\uD83C\uDF4C BananZa running on http://localhost:${PORT}`));
