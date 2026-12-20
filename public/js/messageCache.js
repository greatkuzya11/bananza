// User-scoped IndexedDB message cache and safe image asset cache helpers.
(function () {
  const DB_NAME = 'bananza-cache-v2';
  const DB_VERSION = 6;
  const STORE_MESSAGES = 'messages';
  const STORE_HIDDEN = 'hidden_messages';
  let hiddenIds = new Set();
  let hiddenCursor = 0;
  let hiddenSync = null;
  const STORE_PAGES = 'message_pages';
  const STORE_MEDIA_PAGES = 'media_pages';
  const STORE_OUTBOX = 'outbox';
  const STORE_CHAT_META = 'chat_meta';
  const INDEX_USER_CHAT_ID = 'by_user_chat_id';
  const INDEX_OUTBOX_USER_CHAT_CREATED = 'by_user_chat_created';
  const ASSET_CACHE = 'bananza-assets-v3';
  const OLD_ASSET_CACHES = ['bananza-assets-v1', 'bananza-assets-v2'];
  const OLD_DB_NAMES = ['bananza-cache-v1'];
  const DEFAULT_MESSAGE_LIMIT = 800;
  const MAX_PREFETCH_ASSETS = 4;
  const DB_OPEN_TIMEOUT_MS = 450;

  let currentUserId = null;
  let db = null;
  let dbPromise = null;
  let oldDbCleanupStarted = false;
  const memoryMessages = new Map();
  const memoryChatMeta = new Map();

  function normalizeId(value) {
    const id = Number(value || 0);
    return Number.isFinite(id) && id > 0 ? id : 0;
  }

  function clampLimit(limit, fallback = DEFAULT_MESSAGE_LIMIT) {
    const n = Number(limit || fallback);
    return Math.min(2000, Math.max(1, Number.isFinite(n) ? n : fallback));
  }

  function openDB() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (db) return Promise.resolve(db);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve(value);
      };
      const timeoutId = setTimeout(() => {
        dbPromise = null;
        settle(null);
      }, DB_OPEN_TIMEOUT_MS);
      req.onupgradeneeded = (event) => {
        const nextDb = event.target.result;
        if (!nextDb.objectStoreNames.contains(STORE_HIDDEN)) nextDb.createObjectStore(STORE_HIDDEN, { keyPath: ['userId', 'id'] });
        if (!nextDb.objectStoreNames.contains(STORE_MESSAGES)) {
          const store = nextDb.createObjectStore(STORE_MESSAGES, { keyPath: ['userId', 'chatId', 'id'] });
          store.createIndex(INDEX_USER_CHAT_ID, ['userId', 'chatId', 'id']);
        }
        if (!nextDb.objectStoreNames.contains(STORE_PAGES)) {
          nextDb.createObjectStore(STORE_PAGES, { keyPath: ['userId', 'chatId', 'direction', 'cursor'] });
        }
        if (!nextDb.objectStoreNames.contains(STORE_MEDIA_PAGES)) {
          nextDb.createObjectStore(STORE_MEDIA_PAGES, { keyPath: ['userId', 'chatId', 'direction', 'cursor'] });
        }
        if (!nextDb.objectStoreNames.contains(STORE_OUTBOX)) {
          const outbox = nextDb.createObjectStore(STORE_OUTBOX, { keyPath: ['userId', 'chatId', 'clientId'] });
          outbox.createIndex(INDEX_OUTBOX_USER_CHAT_CREATED, ['userId', 'chatId', 'createdAt']);
        }
        if (!nextDb.objectStoreNames.contains(STORE_CHAT_META)) {
          nextDb.createObjectStore(STORE_CHAT_META, { keyPath: ['userId', 'chatId'] });
        }
      };
      req.onsuccess = () => {
        db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch (e) {}
          db = null;
          dbPromise = null;
        };
        settle(db);
      };
      req.onerror = () => {
        dbPromise = null;
        settle(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        settle(null);
      };
    });

    return dbPromise;
  }

  async function withObjectStore(storeName, mode, fn) {
    const database = await openDB().catch(() => null);
    if (!database || !currentUserId) return null;
    return new Promise((resolve) => {
      try {
        const tx = database.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const result = fn(store, tx);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  function withStore(mode, fn) {
    return withObjectStore(STORE_MESSAGES, mode, fn);
  }

  function normalizeMessage(chatId, msg) {
    const id = normalizeId(msg?.id);
    const cid = normalizeId(chatId || msg?.chat_id || msg?.chatId);
    if (!id || !cid || !currentUserId || isHidden(id)) return null;
    return { ...sanitizeMessage(msg), userId: currentUserId, chatId: cid };
  }

  function normalizeClientId(value) {
    const id = String(value || '').trim();
    return id ? id : '';
  }

  function normalizePageDirection(value) {
    return value === 'after' ? 'after' : 'before';
  }

  function normalizePageCursor(value) {
    const cursor = Number(value || 0);
    return Number.isFinite(cursor) && cursor > 0 ? Math.floor(cursor) : 0;
  }

  function normalizeOutboxItem(item) {
    const cid = normalizeId(item?.chatId || item?.chat_id);
    const clientId = normalizeClientId(item?.clientId || item?.client_id);
    if (!currentUserId || !cid || !clientId) return null;
    return {
      ...item,
      userId: currentUserId,
      chatId: cid,
      clientId,
      status: item.status || 'failed',
      createdAt: item.createdAt || new Date().toISOString(),
    };
  }

  function rangeForChat(chatId, minId = 0, maxId = Number.MAX_SAFE_INTEGER) {
    return IDBKeyRange.bound([currentUserId, normalizeId(chatId), minId], [currentUserId, normalizeId(chatId), maxId]);
  }

  function rangeFromMessages(messages = []) {
    let minId = Number.MAX_SAFE_INTEGER;
    let maxId = 0;
    let count = 0;
    for (const msg of Array.isArray(messages) ? messages : []) {
      const id = normalizeId(msg?.id);
      if (!id) continue;
      minId = Math.min(minId, id);
      maxId = Math.max(maxId, id);
      count += 1;
    }
    return { minId: count ? minId : 0, maxId, count };
  }

  function booleanOrNull(value) {
    return typeof value === 'boolean' ? value : null;
  }

  function memoryChatKey(chatId) {
    const cid = normalizeId(chatId);
    return currentUserId && cid ? `${currentUserId}:${cid}` : '';
  }

  function memoryMessageMap(chatId, create = false) {
    const key = memoryChatKey(chatId);
    if (!key) return null;
    if (!memoryMessages.has(key) && create) memoryMessages.set(key, new Map());
    return memoryMessages.get(key) || null;
  }

  function sortMessagesAsc(rows = []) {
    return rows
      .map(sanitizeMessage).filter(Boolean)
      .sort((a, b) => normalizeId(a.id) - normalizeId(b.id));
  }

  function mergeMessageRows(...sources) {
    const merged = new Map();
    for (const rows of sources) {
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = normalizeId(row?.id);
        if (id) merged.set(id, { ...row, id });
      }
    }
    return sortMessagesAsc(Array.from(merged.values()));
  }

  function selectRowsAround(rows = [], anchorId = 0, limit = DEFAULT_MESSAGE_LIMIT) {
    const anchor = normalizeId(anchorId);
    const sorted = sortMessagesAsc(rows);
    const max = clampLimit(limit);
    if (!anchor) return sorted.slice(-max);
    const olderLimit = Math.floor((max - 1) / 2) + 1;
    const newerLimit = Math.max(0, max - olderLimit);
    const older = sorted.filter((row) => normalizeId(row.id) <= anchor).slice(-olderLimit);
    const newer = sorted.filter((row) => normalizeId(row.id) > anchor).slice(0, newerLimit);
    return mergeMessageRows(older, newer);
  }

  function readMemoryLatest(chatId, limit = DEFAULT_MESSAGE_LIMIT) {
    const map = memoryMessageMap(chatId);
    if (!map?.size) return [];
    return sortMessagesAsc(Array.from(map.values())).slice(-clampLimit(limit));
  }

  function readMemoryAround(chatId, anchorId, limit = DEFAULT_MESSAGE_LIMIT) {
    const anchor = normalizeId(anchorId);
    if (!anchor) return readMemoryLatest(chatId, limit);
    const rows = sortMessagesAsc(Array.from(memoryMessageMap(chatId)?.values() || []));
    if (!rows.length) return [];
    return selectRowsAround(rows, anchor, limit);
  }

  function getMemoryMeta(chatId) {
    const key = memoryChatKey(chatId);
    return key ? (memoryChatMeta.get(key) || null) : null;
  }

  function normalizeMediaPlaybackCompletedMeta(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const out = {};
    for (const [rawKey, rawUpdatedAt] of Object.entries(value)) {
      const key = String(rawKey || '').trim();
      if (!key) continue;
      const updatedAt = Number(rawUpdatedAt || 0);
      out[key] = Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 1;
    }
    return Object.keys(out).length ? out : null;
  }

  function getMemoryRange(chatId) {
    const rows = sortMessagesAsc(Array.from(memoryMessageMap(chatId)?.values() || []));
    const range = rangeFromMessages(rows);
    return {
      ...(getMemoryMeta(chatId) || {}),
      userId: currentUserId,
      chatId: normalizeId(chatId),
      minId: range.minId,
      maxId: range.maxId,
      hasMessages: range.count > 0,
      lastKnownServerId: Math.max(normalizeId(getMemoryMeta(chatId)?.lastKnownServerId), range.maxId),
    };
  }

  function mergeChatMeta(chatId, patch = {}) {
    const cid = normalizeId(chatId);
    const previousMeta = getMemoryMeta(cid);
    const previous = patch.replaceRange ? null : getMemoryMeta(cid);
    const patchMin = normalizeId(patch.minId);
    const patchMax = normalizeId(patch.maxId);
    const prevMin = normalizeId(previous?.minId);
    const prevMax = normalizeId(previous?.maxId);
    const prevKnown = normalizeId(previous?.lastKnownServerId);
    const patchKnown = normalizeId(patch.lastKnownServerId);
    const patchHasMediaPlaybackCompleted = Object.prototype.hasOwnProperty.call(patch, 'mediaPlaybackCompleted');
    return {
      userId: currentUserId,
      chatId: cid,
      minId: patch.replaceRange
        ? patchMin
        : (patchMin && prevMin ? Math.min(patchMin, prevMin) : (patchMin || prevMin || 0)),
      maxId: patch.replaceRange ? patchMax : Math.max(patchMax, prevMax),
      hasMoreBefore: booleanOrNull(patch.hasMoreBefore) ?? booleanOrNull(previous?.hasMoreBefore),
      hasMoreAfter: booleanOrNull(patch.hasMoreAfter) ?? booleanOrNull(previous?.hasMoreAfter),
      windowCached: Boolean(patch.windowCached || previous?.windowCached),
      lastKnownServerId: Math.max(patchKnown, prevKnown, patchMax, prevMax),
      mediaPlaybackCompleted: patchHasMediaPlaybackCompleted
        ? normalizeMediaPlaybackCompletedMeta(patch.mediaPlaybackCompleted)
        : normalizeMediaPlaybackCompletedMeta(previousMeta?.mediaPlaybackCompleted),
      savedAt: Date.now(),
    };
  }

  function writeMemoryChatMeta(chatId, patch = {}) {
    const key = memoryChatKey(chatId);
    if (!key) return null;
    const next = mergeChatMeta(chatId, patch);
    memoryChatMeta.set(key, next);
    return next;
  }

  function trimMemoryChat(chatId, limit = DEFAULT_MESSAGE_LIMIT) {
    const map = memoryMessageMap(chatId);
    if (!map?.size) return;
    const max = clampLimit(limit);
    const rows = sortMessagesAsc(Array.from(map.values()));
    const excess = rows.length - max;
    if (excess <= 0) return;
    for (const row of rows.slice(0, excess)) map.delete(normalizeId(row.id));
  }

  function writeMemoryMessages(chatId, messages = [], { limit = DEFAULT_MESSAGE_LIMIT } = {}) {
    const cid = normalizeId(chatId);
    const map = memoryMessageMap(cid, true);
    if (!map) return [];
    const rows = [];
    for (const msg of Array.isArray(messages) ? messages : []) {
      const row = normalizeMessage(cid, msg);
      if (!row) continue;
      const id = normalizeId(row.id);
      const previous = map.get(id);
      const next = { ...row, id };
      if (previous?.previewDimensions && previous.file_stored === next.file_stored && !next.is_deleted) {
        next.previewDimensions = previous.previewDimensions;
      }
      map.set(id, next);
      rows.push(next);
    }
    trimMemoryChat(cid, limit);
    return rows;
  }

  async function persistChatMetaToDB(meta) {
    if (!meta?.userId || !meta?.chatId) return null;
    const database = await openDB().catch(() => null);
    if (!database || !database.objectStoreNames.contains(STORE_CHAT_META)) return null;
    return await new Promise((resolve) => {
      try {
        const tx = database.transaction(STORE_CHAT_META, 'readwrite');
        tx.objectStore(STORE_CHAT_META).put(meta);
        tx.oncomplete = () => resolve(meta);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  function readCursor(index, range, direction, limit) {
    return new Promise((resolve) => {
      const out = [];
      const req = index.openCursor(range, direction);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || out.length >= limit) return resolve(out);
        out.push(cursor.value);
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    });
  }

  async function init(userId) {
    currentUserId = normalizeId(userId);
    hiddenIds = new Set(); hiddenCursor = 0; hiddenSync = null;
    if (!currentUserId) return false;
    try {
      const database = await openDB();
      if (!database) return true;
      await new Promise(resolve => {
        const req = database.transaction(STORE_HIDDEN, 'readonly').objectStore(STORE_HIDDEN).getAll(IDBKeyRange.bound([currentUserId,0],[currentUserId,Number.MAX_SAFE_INTEGER]));
        req.onsuccess = () => { for (const row of req.result || []) { if (row.id) hiddenIds.add(row.id); else hiddenCursor = row.cursor || 0; } resolve(); };
        req.onerror = () => resolve();
      });
      if (!oldDbCleanupStarted && 'indexedDB' in window) {
        oldDbCleanupStarted = true;
        OLD_DB_NAMES.forEach((name) => {
          try { indexedDB.deleteDatabase(name); } catch (e) {}
        });
      }
      return true;
    } catch {
      return true;
    }
  }

  async function readLatest(chatId, { limit = DEFAULT_MESSAGE_LIMIT } = {}) {
    const cid = normalizeId(chatId);
    const max = clampLimit(limit);
    if (!currentUserId || !cid) return [];
    const memoryRows = readMemoryLatest(cid, max);
    if (memoryRows.length) return memoryRows;
    const database = await openDB().catch(() => null);
    if (!database) return memoryRows;
    try {
      const tx = database.transaction(STORE_MESSAGES, 'readonly');
      const index = tx.objectStore(STORE_MESSAGES).index(INDEX_USER_CHAT_ID);
      const rows = await readCursor(index, rangeForChat(cid), 'prev', max);
      const idbRows = rows.reverse();
      if (idbRows.length) writeMemoryMessages(cid, idbRows, { limit: Math.max(max, DEFAULT_MESSAGE_LIMIT) });
      return mergeMessageRows(idbRows, memoryRows).slice(-max);
    } catch {
      return memoryRows;
    }
  }

  async function readChatMeta(chatId) {
    const cid = normalizeId(chatId);
    if (!currentUserId || !cid) return null;
    const memoryMeta = getMemoryMeta(cid);
    if (memoryMeta) return memoryMeta;
    const database = await openDB().catch(() => null);
    if (!database || !database.objectStoreNames.contains(STORE_CHAT_META)) return memoryMeta;
    try {
      const idbMeta = await new Promise((resolve) => {
        const tx = database.transaction(STORE_CHAT_META, 'readonly');
        const req = tx.objectStore(STORE_CHAT_META).get([currentUserId, cid]);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      if (!memoryMeta && idbMeta) memoryChatMeta.set(memoryChatKey(cid), idbMeta);
      return memoryMeta || idbMeta;
    } catch {
      return memoryMeta;
    }
  }

  async function writeChatMeta(chatId, patch = {}) {
    const cid = normalizeId(chatId);
    if (!currentUserId || !cid || !patch || typeof patch !== 'object') return null;
    const memoryMeta = writeMemoryChatMeta(cid, patch);
    persistChatMetaToDB(memoryMeta).catch(() => {});
    return memoryMeta;
  }

  async function getCachedRange(chatId) {
    const cid = normalizeId(chatId);
    if (!currentUserId || !cid) return null;
    const memoryRange = getMemoryRange(cid);
    if (memoryRange.hasMessages || memoryRange.windowCached) return memoryRange;
    const database = await openDB().catch(() => null);
    if (!database) return memoryRange;
    try {
      const tx = database.transaction(STORE_MESSAGES, 'readonly');
      const index = tx.objectStore(STORE_MESSAGES).index(INDEX_USER_CHAT_ID);
      const range = rangeForChat(cid);
      const readEdge = (direction) => new Promise((resolve) => {
        const req = index.openCursor(range, direction);
        req.onsuccess = () => resolve(req.result?.value || null);
        req.onerror = () => resolve(null);
      });
      const [first, last, meta] = await Promise.all([
        readEdge('next'),
        readEdge('prev'),
        readChatMeta(cid),
      ]);
      const minId = normalizeId(first?.id);
      const maxId = normalizeId(last?.id);
      const mergedMinId = minId && memoryRange.minId ? Math.min(minId, memoryRange.minId) : (minId || memoryRange.minId || 0);
      const mergedMaxId = Math.max(maxId, memoryRange.maxId || 0);
      const mergedMeta = memoryRange.savedAt && memoryRange.savedAt >= normalizeId(meta?.savedAt)
        ? memoryRange
        : (meta || memoryRange || {});
      const nextRange = {
        ...mergedMeta,
        userId: currentUserId,
        chatId: cid,
        minId: mergedMinId,
        maxId: mergedMaxId,
        hasMessages: Boolean(mergedMinId && mergedMaxId),
        lastKnownServerId: Math.max(normalizeId(mergedMeta?.lastKnownServerId), mergedMaxId),
      };
      if (nextRange.minId || nextRange.maxId || nextRange.savedAt) memoryChatMeta.set(memoryChatKey(cid), nextRange);
      return nextRange;
    } catch {
      return memoryRange || readChatMeta(cid);
    }
  }

  async function readAround(chatId, anchorId, { limit = DEFAULT_MESSAGE_LIMIT } = {}) {
    const cid = normalizeId(chatId);
    const anchor = normalizeId(anchorId);
    const max = clampLimit(limit);
    if (!anchor) return readLatest(cid, { limit: max });
    if (!currentUserId || !cid) return [];
    const memoryRows = readMemoryAround(cid, anchor, max);
    if (memoryRows.length) return memoryRows;
    const database = await openDB().catch(() => null);
    if (!database) return memoryRows;
    try {
      const tx = database.transaction(STORE_MESSAGES, 'readonly');
      const index = tx.objectStore(STORE_MESSAGES).index(INDEX_USER_CHAT_ID);
      const olderLimit = Math.floor((max - 1) / 2) + 1;
      const newerLimit = Math.max(0, max - olderLimit);
      const olderRange = rangeForChat(cid, 0, anchor);
      const newerRange = rangeForChat(cid, anchor + 1, Number.MAX_SAFE_INTEGER);
      const [older, newer] = await Promise.all([
        readCursor(index, olderRange, 'prev', olderLimit),
        readCursor(index, newerRange, 'next', newerLimit),
      ]);
      const rows = [...older.reverse(), ...newer];
      const seen = new Set();
      const idbRows = rows.filter((row) => {
        const key = row.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
      if (idbRows.length) writeMemoryMessages(cid, idbRows, { limit: Math.max(max, DEFAULT_MESSAGE_LIMIT) });
      return selectRowsAround(mergeMessageRows(idbRows, memoryRows), anchor, max);
    } catch {
      return memoryRows;
    }
  }

  async function readMessagesByIds(chatId, ids = []) {
    const cid = normalizeId(chatId);
    const messageIds = [...new Set((ids || []).map(normalizeId).filter(Boolean))];
    if (!currentUserId || !cid || !messageIds.length) return [];
    const memoryMap = memoryMessageMap(cid);
    const memoryRows = messageIds.map((id) => memoryMap?.get(id)).filter(Boolean);
    const database = await openDB().catch(() => null);
    if (!database) return sortMessagesAsc(memoryRows);
    try {
      const tx = database.transaction(STORE_MESSAGES, 'readonly');
      const store = tx.objectStore(STORE_MESSAGES);
      const rows = await Promise.all(messageIds.map((id) => new Promise((resolve) => {
        const req = store.get([currentUserId, cid, id]);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      })));
      const idbRows = rows.filter(Boolean);
      if (idbRows.length) writeMemoryMessages(cid, idbRows);
      return mergeMessageRows(idbRows, memoryRows);
    } catch {
      return sortMessagesAsc(memoryRows);
    }
  }

  async function trimChat(chatId, limit = DEFAULT_MESSAGE_LIMIT) {
    const cid = normalizeId(chatId);
    const max = clampLimit(limit);
    if (!currentUserId || !cid) return false;
    return !!(await withStore('readwrite', (store) => {
      const index = store.index(INDEX_USER_CHAT_ID);
      const req = index.openKeyCursor(rangeForChat(cid), 'prev');
      let seen = 0;
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (!seen) {
          seen = max;
          cursor.advance(max);
          return;
        }
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    }));
  }

  async function writeWindow(chatId, messages = [], { limit = DEFAULT_MESSAGE_LIMIT, hasMoreBefore = null, hasMoreAfter = null, lastKnownServerId = 0, replaceRange = false } = {}) {
    const cid = normalizeId(chatId);
    if (!Array.isArray(messages) || !cid || !currentUserId) return false;
    const rows = writeMemoryMessages(cid, messages, { limit });
    const messageRange = rangeFromMessages(rows);
    const nextMeta = writeMemoryChatMeta(cid, {
      ...messageRange,
      hasMoreBefore,
      hasMoreAfter,
      lastKnownServerId,
      windowCached: true,
      replaceRange,
    });
    withStore('readwrite', (store) => {
      for (const row of rows) if (row.userId === currentUserId && !isHidden(row.id)) store.put(row);
      return true;
    }).then(async (ok) => {
      if (!ok) return;
      await trimChat(cid, limit);
      if (nextMeta) await persistChatMetaToDB(nextMeta);
    }).catch(() => {});
    return Boolean(rows.length || nextMeta);
  }

  async function writePage(chatId, { direction = 'before', cursor = 0, messages = [], hasMoreBefore = null, hasMoreAfter = null, limit = DEFAULT_MESSAGE_LIMIT } = {}) {
    const cid = normalizeId(chatId);
    const pageCursor = normalizePageCursor(cursor);
    const pageDirection = normalizePageDirection(direction);
    if (!Array.isArray(messages) || !messages.length || !cid || !pageCursor || !currentUserId) return false;
    const messageIds = [...new Set(messages.map((msg) => normalizeId(msg?.id)).filter(Boolean))].sort((a, b) => a - b);
    if (!messageIds.length) return false;
    const wroteMessages = await writeWindow(cid, messages, {
      limit,
      hasMoreBefore,
      hasMoreAfter,
    });
    const wrotePage = await withObjectStore(STORE_PAGES, 'readwrite', (store) => {
      store.put({
        userId: currentUserId,
        chatId: cid,
        direction: pageDirection,
        cursor: pageCursor,
        messageIds,
        hasMoreBefore: typeof hasMoreBefore === 'boolean' ? hasMoreBefore : null,
        hasMoreAfter: typeof hasMoreAfter === 'boolean' ? hasMoreAfter : null,
        savedAt: Date.now(),
      });
      return true;
    });
    return !!(wroteMessages && wrotePage);
  }

  async function readPage(chatId, direction = 'before', cursor = 0) {
    const cid = normalizeId(chatId);
    const pageCursor = normalizePageCursor(cursor);
    const pageDirection = normalizePageDirection(direction);
    if (!currentUserId || !cid || !pageCursor) return null;
    const database = await openDB().catch(() => null);
    if (!database) return null;
    try {
      const page = await new Promise((resolve) => {
        const tx = database.transaction(STORE_PAGES, 'readonly');
        const req = tx.objectStore(STORE_PAGES).get([currentUserId, cid, pageDirection, pageCursor]);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      const messageIds = page && Array.isArray(page.messageIds) ? page.messageIds.map(normalizeId).filter(Boolean) : [];
      if (!messageIds.length) return null;
      const messages = await readMessagesByIds(cid, messageIds);
      const complete = messages.length === messageIds.length;
      return {
        messages,
        complete,
        hasMoreBefore: typeof page.hasMoreBefore === 'boolean' ? page.hasMoreBefore : null,
        hasMoreAfter: typeof page.hasMoreAfter === 'boolean' ? page.hasMoreAfter : null,
        savedAt: page.savedAt || 0,
      };
    } catch {
      return null;
    }
  }

  async function writeMediaPage(chatId, { direction = 'after', cursor = 0, media = [], hasMoreBefore = null, hasMoreAfter = null, limit = DEFAULT_MESSAGE_LIMIT } = {}) {
    const cid = normalizeId(chatId);
    const pageCursor = normalizePageCursor(cursor);
    const pageDirection = normalizePageDirection(direction);
    if (!Array.isArray(media) || !cid || !pageCursor || !currentUserId) return false;
    const rows = media
      .map((msg) => normalizeMessage(cid, msg))
      .filter((msg) => msg && (msg.file_type === 'image' || msg.file_type === 'video' || msg.attachments?.some(file => file.file_type === 'image' || file.file_type === 'video')))
      .sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
    const wroteMessages = rows.length ? await writeWindow(cid, rows, {
      limit,
      hasMoreBefore,
      hasMoreAfter,
    }) : true;
    const wrotePage = await withObjectStore(STORE_MEDIA_PAGES, 'readwrite', (store) => {
      store.put({
        userId: currentUserId,
        chatId: cid,
        direction: pageDirection,
        cursor: pageCursor,
        messageIds: rows.map((msg) => normalizeId(msg.id)).filter(Boolean),
        media: rows,
        hasMoreBefore: typeof hasMoreBefore === 'boolean' ? hasMoreBefore : null,
        hasMoreAfter: typeof hasMoreAfter === 'boolean' ? hasMoreAfter : null,
        savedAt: Date.now(),
      });
      return true;
    });
    return !!(wroteMessages && wrotePage);
  }

  async function readMediaPage(chatId, direction = 'after', cursor = 0) {
    const cid = normalizeId(chatId);
    const pageCursor = normalizePageCursor(cursor);
    const pageDirection = normalizePageDirection(direction);
    if (!currentUserId || !cid || !pageCursor) return null;
    const database = await openDB().catch(() => null);
    if (!database) return null;
    try {
      const page = await new Promise((resolve) => {
        const tx = database.transaction(STORE_MEDIA_PAGES, 'readonly');
        const req = tx.objectStore(STORE_MEDIA_PAGES).get([currentUserId, cid, pageDirection, pageCursor]);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      if (!page) return null;
      let media = Array.isArray(page.media) ? page.media : [];
      if (!media.length && Array.isArray(page.messageIds) && page.messageIds.length) {
        media = await readMessagesByIds(cid, page.messageIds);
      }
      media = media.map(sanitizeMessage).filter(Boolean)
        .filter((msg) => msg && (msg.file_type === 'image' || msg.file_type === 'video' || msg.attachments?.some(file => file.file_type === 'image' || file.file_type === 'video')))
        .sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
      return {
        media,
        complete: true,
        hasMoreBefore: typeof page.hasMoreBefore === 'boolean' ? page.hasMoreBefore : null,
        hasMoreAfter: typeof page.hasMoreAfter === 'boolean' ? page.hasMoreAfter : null,
        savedAt: page.savedAt || 0,
      };
    } catch {
      return null;
    }
  }

  async function upsertMessage(msg) {
    const cid = normalizeId(msg?.chat_id || msg?.chatId);
    if (!cid || !currentUserId) return false;
    const rows = writeMemoryMessages(cid, [msg]);
    const id = normalizeId(msg?.id);
    if (id) {
      writeMemoryChatMeta(cid, {
        minId: id,
        maxId: id,
        lastKnownServerId: id,
      });
    }
    const ok = await withStore('readwrite', (store) => {
      const row = normalizeMessage(cid, msg);
      if (!row) return false;
      store.put(row);
      return true;
    });
    if (ok) await trimChat(cid);
    if (ok) {
      await writeChatMeta(cid, {
        minId: id,
        maxId: id,
        lastKnownServerId: id,
      });
    }
    return Boolean(rows.length || ok);
  }

  async function patchMessage(chatId, id, patch = {}) {
    const cid = normalizeId(chatId);
    const mid = normalizeId(id);
    if (!cid || !mid || !currentUserId || isHidden(mid) || !patch || typeof patch !== 'object') return false;
    const memoryMap = memoryMessageMap(cid);
    let patchedMemory = false;
    if (memoryMap?.has(mid)) {
      const row = memoryMap.get(mid);
      memoryMap.set(mid, sanitizeMessage({ ...row, ...patch, userId: currentUserId, chatId: cid, id: mid }));
      patchedMemory = true;
    }
    const patchedDB = !!(await withStore('readwrite', (store) => {
      const req = store.get([currentUserId, cid, mid]);
      req.onsuccess = () => {
        const row = req.result;
        if (!row || isHidden(mid)) return;
        store.put(sanitizeMessage({ ...row, ...patch, userId: currentUserId, chatId: cid, id: mid }));
      };
      return true;
    }));
    return Boolean(patchedMemory || patchedDB);
  }

  async function deleteMessage(chatId, id) {
    const cid = normalizeId(chatId);
    const mid = normalizeId(id);
    if (!cid || !mid || !currentUserId) return false;
    const memoryMap = memoryMessageMap(cid);
    const deletedMemory = Boolean(memoryMap?.delete(mid));
    const ok = !!(await withStore('readwrite', (store) => {
      store.delete([currentUserId, cid, mid]);
      return true;
    }));
    if (ok || deletedMemory) {
      const range = await getCachedRange(cid);
      await writeChatMeta(cid, {
        minId: range?.minId || 0,
        maxId: range?.maxId || 0,
        lastKnownServerId: range?.maxId || 0,
        hasMoreBefore: range?.hasMoreBefore,
        hasMoreAfter: range?.hasMoreAfter,
        replaceRange: true,
      });
    }
    return Boolean(ok || deletedMemory);
  }

  async function upsertOutboxItem(item) {
    const row = normalizeOutboxItem(item);
    if (!row) return false;
    return !!(await withObjectStore(STORE_OUTBOX, 'readwrite', (store) => {
      store.put(row);
      return true;
    }));
  }

  async function getOutboxItem(chatId, clientId) {
    const cid = normalizeId(chatId);
    const key = normalizeClientId(clientId);
    if (!cid || !key || !currentUserId) return null;
    const database = await openDB().catch(() => null);
    if (!database) return null;
    try {
      return await new Promise((resolve) => {
        const tx = database.transaction(STORE_OUTBOX, 'readonly');
        const req = tx.objectStore(STORE_OUTBOX).get([currentUserId, cid, key]);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async function readOutbox(chatId) {
    const cid = normalizeId(chatId);
    if (!cid || !currentUserId) return [];
    const database = await openDB().catch(() => null);
    if (!database) return [];
    try {
      return await new Promise((resolve) => {
        const rows = [];
        const tx = database.transaction(STORE_OUTBOX, 'readonly');
        const index = tx.objectStore(STORE_OUTBOX).index(INDEX_OUTBOX_USER_CHAT_CREATED);
        const range = IDBKeyRange.bound([currentUserId, cid, ''], [currentUserId, cid, '\uffff']);
        const req = index.openCursor(range, 'next');
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return resolve(rows);
          rows.push(cursor.value);
          cursor.continue();
        };
        req.onerror = () => resolve(rows);
      });
    } catch {
      return [];
    }
  }

  async function deleteOutboxItem(chatId, clientId) {
    const cid = normalizeId(chatId);
    const key = normalizeClientId(clientId);
    if (!cid || !key || !currentUserId) return false;
    return !!(await withObjectStore(STORE_OUTBOX, 'readwrite', (store) => {
      store.delete([currentUserId, cid, key]);
      return true;
    }));
  }

  async function clearChat(chatId, { includeOutbox = true } = {}) {
    const cid = normalizeId(chatId);
    if (!currentUserId || !cid) return false;
    const uid = currentUserId;
    const key = memoryChatKey(cid);
    if (key) {
      memoryMessages.delete(key);
      memoryChatMeta.delete(key);
    }
    const clearMessages = await withStore('readwrite', (store) => {
      const index = store.index(INDEX_USER_CHAT_ID);
      const range = IDBKeyRange.bound([uid, cid, 0], [uid, cid, Number.MAX_SAFE_INTEGER]);
      const req = index.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearPages = await withObjectStore(STORE_PAGES, 'readwrite', (store) => {
      const range = IDBKeyRange.bound([uid, cid, '', 0], [uid, cid, '\uffff', Number.MAX_SAFE_INTEGER]);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearMediaPages = await withObjectStore(STORE_MEDIA_PAGES, 'readwrite', (store) => {
      const range = IDBKeyRange.bound([uid, cid, '', 0], [uid, cid, '\uffff', Number.MAX_SAFE_INTEGER]);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearChatMeta = await withObjectStore(STORE_CHAT_META, 'readwrite', (store) => {
      store.delete([uid, cid]);
      return true;
    });
    const clearOutbox = includeOutbox
      ? await withObjectStore(STORE_OUTBOX, 'readwrite', (store) => {
          const index = store.index(INDEX_OUTBOX_USER_CHAT_CREATED);
          const range = IDBKeyRange.bound([uid, cid, ''], [uid, cid, '\uffff']);
          const req = index.openCursor(range);
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            store.delete(cursor.primaryKey);
            cursor.continue();
          };
          return true;
        })
      : false;
    return !!(clearMessages || clearPages || clearMediaPages || clearChatMeta || clearOutbox);
  }

  async function clearUserCache() {
    if (!currentUserId) return false;
    const uid = currentUserId;
    const userPrefix = `${uid}:`;
    for (const key of Array.from(memoryMessages.keys())) {
      if (key.startsWith(userPrefix)) memoryMessages.delete(key);
    }
    for (const key of Array.from(memoryChatMeta.keys())) {
      if (key.startsWith(userPrefix)) memoryChatMeta.delete(key);
    }
    const clearMessages = await withStore('readwrite', (store) => {
      const index = store.index(INDEX_USER_CHAT_ID);
      const range = IDBKeyRange.bound([uid, 0, 0], [uid, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]);
      const req = index.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearOutbox = await withObjectStore(STORE_OUTBOX, 'readwrite', (store) => {
      const index = store.index(INDEX_OUTBOX_USER_CHAT_CREATED);
      const range = IDBKeyRange.bound([uid, 0, ''], [uid, Number.MAX_SAFE_INTEGER, '\uffff']);
      const req = index.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearPages = await withObjectStore(STORE_PAGES, 'readwrite', (store) => {
      const range = IDBKeyRange.bound([uid, 0, '', 0], [uid, Number.MAX_SAFE_INTEGER, '\uffff', Number.MAX_SAFE_INTEGER]);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearMediaPages = await withObjectStore(STORE_MEDIA_PAGES, 'readwrite', (store) => {
      const range = IDBKeyRange.bound([uid, 0, '', 0], [uid, Number.MAX_SAFE_INTEGER, '\uffff', Number.MAX_SAFE_INTEGER]);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    const clearChatMeta = await withObjectStore(STORE_CHAT_META, 'readwrite', (store) => {
      const range = IDBKeyRange.bound([uid, 0], [uid, Number.MAX_SAFE_INTEGER]);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return true;
    });
    return !!(clearMessages || clearOutbox || clearPages || clearMediaPages || clearChatMeta);
  }

  // Protected media belongs to the browser HTTP cache (Vary: Cookie).
  // CacheStorage does not partition requests by the HttpOnly session cookie.
  const failedAvatars = new Set();
  window.isUnavailableAvatar = url => failedAvatars.has(url);
  document.addEventListener('error', event => {
    const img = event.target;
    if (!img.matches?.('img.avatar-img') || navigator.onLine === false) return;
    const url = img.getAttribute('src');
    if (!url?.startsWith('/uploads/avatars/')) return;
    failedAvatars.add(url);
    if (img.dataset.fallback) img.replaceWith(document.createTextNode(img.dataset.fallback));
  }, true);
  window.addEventListener('online', () => failedAvatars.clear());

  const warming = new Map();
  async function cacheAssets(urls = []) {
    if (!navigator.serviceWorker?.controller || document.hidden) return;
    const visible = new Set(Array.from(document.images, img => img.src));
    for (const raw of new Set(urls.slice(0, MAX_PREFETCH_ASSETS))) {
      if (failedAvatars.has(raw)) continue;
      let url;
      try { url = new URL(raw, location.origin); } catch { continue; }
      if (url.origin !== location.origin || !url.pathname.startsWith('/uploads/avatars/') || visible.has(url.href)) continue;
      if (!warming.has(url.href)) {
        const job = fetch(url.href, { credentials: 'same-origin', priority: 'low' })
          .then(res => { if (res.status === 404) failedAvatars.add(raw); })
          .catch(() => {}).finally(() => warming.delete(url.href));
        warming.set(url.href, job);
      }
      await warming.get(url.href);
    }
  }

  async function clearAssetCache() {
    if (!('caches' in window)) return;
    try {
      await caches.delete(ASSET_CACHE);
      await Promise.all(OLD_ASSET_CACHES.map((name) => caches.delete(name)));
    } catch (e) {}
  }

  // Sync read state for the current user's own cached messages in a chat.
  // Own messages with id <= lastReadId become read, later own messages become unread.
  async function syncOwnMessageReadState(chatId, lastReadId) {
    const cid = normalizeId(chatId);
    const lid = Number.isFinite(Number(lastReadId)) ? Math.max(0, Math.floor(Number(lastReadId))) : 0;
    if (!currentUserId || !cid) return 0;
    let memoryUpdated = 0;
    const memoryMap = memoryMessageMap(cid);
    if (memoryMap?.size) {
      for (const [id, row] of memoryMap.entries()) {
        const msgAuthor = Number(row.user_id || row.userId || 0);
        const mid = Number(row.id || id || 0);
        if (msgAuthor !== currentUserId || !mid) continue;
        const nextReadValue = mid <= lid ? 1 : 0;
        const prevReadValue = Number(row.is_read) ? 1 : 0;
        if (prevReadValue !== nextReadValue) {
          memoryMap.set(id, { ...row, is_read: nextReadValue });
          memoryUpdated += 1;
        }
      }
    }
    const database = await openDB().catch(() => null);
    if (!database) return memoryUpdated;
    try {
      return await new Promise((resolve) => {
        let updated = 0;
        let settled = false;
        function finish(value) {
          if (settled) return;
          settled = true;
          resolve(value);
        }
        const tx = database.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        const index = store.index(INDEX_USER_CHAT_ID);
        const range = rangeForChat(cid);
        const req = index.openCursor(range, 'next');
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const row = cursor.value || {};
          const msgAuthor = Number(row.user_id || row.userId || 0);
          const mid = Number(row.id || 0);
          if (msgAuthor === currentUserId && mid) {
            const nextReadValue = mid <= lid ? 1 : 0;
            const prevReadValue = Number(row.is_read) ? 1 : 0;
            if (prevReadValue !== nextReadValue) {
              row.is_read = nextReadValue;
              try { cursor.update(row); updated += 1; } catch (e) {}
            }
          }
          cursor.continue();
        };
        req.onerror = () => finish(memoryUpdated);
        tx.oncomplete = () => finish(Math.max(updated, memoryUpdated));
        tx.onerror = () => finish(memoryUpdated);
        tx.onabort = () => finish(memoryUpdated);
      });
    } catch (e) {
      return memoryUpdated;
    }
  }

  async function updateMessagesByUser(user) {
    const targetId = normalizeId(user?.id || user?.user_id);
    if (!currentUserId || !targetId) return 0;
    let memoryUpdated = 0;
    for (const map of memoryMessages.values()) {
      for (const [id, row] of map.entries()) {
        if (normalizeId(row.user_id || row.userId) !== targetId) continue;
        let next = row;
        if (typeof user.display_name === 'string' && next.display_name !== user.display_name) {
          next = { ...next, display_name: user.display_name };
        }
        if (typeof user.avatar_color === 'string' && next.avatar_color !== user.avatar_color) {
          next = { ...next, avatar_color: user.avatar_color };
        }
        if ((user.avatar_url || null) !== (next.avatar_url || null)) {
          next = { ...next, avatar_url: user.avatar_url || null };
        }
        if (typeof user.username === 'string' && next.username !== user.username) {
          next = { ...next, username: user.username };
        }
        if (next !== row) {
          map.set(id, next);
          memoryUpdated += 1;
        }
      }
    }
    const database = await openDB().catch(() => null);
    if (!database) return memoryUpdated;
    try {
      return await new Promise((resolve) => {
        let updated = 0;
        let settled = false;
        function finish(value) {
          if (settled) return;
          settled = true;
          resolve(value);
        }
        const tx = database.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        const index = store.index(INDEX_USER_CHAT_ID);
        const range = IDBKeyRange.bound(
          [currentUserId, 0, 0],
          [currentUserId, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
        );
        const req = index.openCursor(range, 'next');
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const row = cursor.value || {};
          if (normalizeId(row.user_id || row.userId) === targetId) {
            let changed = false;
            if (typeof user.display_name === 'string' && row.display_name !== user.display_name) {
              row.display_name = user.display_name;
              changed = true;
            }
            if (typeof user.avatar_color === 'string' && row.avatar_color !== user.avatar_color) {
              row.avatar_color = user.avatar_color;
              changed = true;
            }
            if ((user.avatar_url || null) !== (row.avatar_url || null)) {
              row.avatar_url = user.avatar_url || null;
              changed = true;
            }
            if (typeof user.username === 'string' && row.username !== user.username) {
              row.username = user.username;
              changed = true;
            }
            if (changed) {
              try { cursor.update(row); updated += 1; } catch (e) {}
            }
          }
          cursor.continue();
        };
        req.onerror = () => finish(memoryUpdated);
        tx.oncomplete = () => finish(Math.max(updated, memoryUpdated));
        tx.onerror = () => finish(memoryUpdated);
        tx.onabort = () => finish(memoryUpdated);
      });
    } catch (e) {
      return memoryUpdated;
    }
  }

  function isHidden(id) { return hiddenIds.has(normalizeId(id)); }

  function sanitizeMessage(message) {
    if (!message || isHidden(message.id)) return null;
    const row = { ...message };
    if (isHidden(row.reply_to_id || row.reply_msg_id)) {
      for (const key of Object.keys(row)) if (key.startsWith('reply_')) delete row[key];
      row.reply_hidden = true;
    }
    for (const key of ['forwarded_from_message_id','saved_from_message_id']) if (isHidden(row[key])) row[key] = null;
    return row;
  }

  async function applyHiddenMessages(rows = [], cursor = null) {
    const uid = currentUserId;
    if (!uid) return false;
    const ids = rows.map(row => normalizeId(row.message_id || row.id)).filter(Boolean);
    // Gate all reads and late writes synchronously, before IndexedDB work yields.
    ids.forEach(id => hiddenIds.add(id));
    const nextCursor = cursor == null ? hiddenCursor : Math.max(hiddenCursor, Number(cursor) || 0);
    if (!ids.length && nextCursor === hiddenCursor) return true;
    await withObjectStore(STORE_HIDDEN, 'readwrite', store => {
      ids.forEach(id => store.put({userId:uid,id}));
      store.put({userId:uid,id:0,cursor:nextCursor});
      return true;
    });
    if (uid !== currentUserId) return false;
    hiddenCursor = nextCursor;
    if (!ids.length) return true;
    for (const [key,map] of memoryMessages) if (key.startsWith(`${uid}:`)) {
      for (const [id,row] of map) { const clean=sanitizeMessage(row); if(clean) map.set(id,clean); else map.delete(id); }
    }
    // Purge content and stale page copies, retaining outbox and independent forwarded messages.
    await withStore('readwrite', store => {
      const req=store.openCursor(IDBKeyRange.bound([uid,0,0],[uid,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER]));
      req.onsuccess=()=>{const c=req.result;if(!c)return;const clean=sanitizeMessage(c.value);if(clean)c.update(clean);else c.delete();c.continue();};
      return true;
    });
    if (ids.length) {
      for (const name of [STORE_PAGES,STORE_MEDIA_PAGES]) await withObjectStore(name,'readwrite',store=>{
        const req=store.openCursor(IDBKeyRange.bound([uid,0,'',0],[uid,Number.MAX_SAFE_INTEGER,'\uffff',Number.MAX_SAFE_INTEGER]));
        req.onsuccess=()=>{const c=req.result;if(!c)return;c.delete();c.continue();};return true;
      });
      await clearAssetCache();
      window.dispatchEvent(new CustomEvent('bananza:messages-hidden',{detail:{messageIds:ids,rows}}));
    }
    return true;
  }

  async function syncHiddenMessages(api) {
    if (hiddenSync) return hiddenSync;
    const uid=currentUserId;
    hiddenSync=(async()=>{
      let more=true;
      while(more && uid===currentUserId) {
        const page=await api(`/api/messages/hidden?after=${hiddenCursor}`);
        if(uid!==currentUserId)return;
        await applyHiddenMessages(page.hidden || [],page.cursor);
        more=page.has_more===true;
      }
    })();
    try { await hiddenSync; } finally { if(uid===currentUserId)hiddenSync=null; }
  }

  function sanitizePayload(value) {
    if(!value || typeof value!=='object')return value;
    if(Array.isArray(value))return value.map(sanitizePayload).filter(v=>v!==null);
    if(isHidden(value.messageId || value.message_id))return null;
    if(value.id && value.chat_id && ('text' in value || 'file_id' in value))return sanitizeMessage(value);
    const result={...value};
    if(value.message){result.message=sanitizeMessage(value.message);if(!result.message)return null;}
    for(const key of ['messages','media','pins','pin_events','pinEvent'])if(value[key])result[key]=sanitizePayload(value[key]);
    return result;
  }
  window.messageCache = {
    sanitizePayload,
    isHidden, sanitizeMessage, applyHiddenMessages, syncHiddenMessages,
    init,
    readLatest,
    readAround,
    readChatMeta,
    writeChatMeta,
    getCachedRange,
    writeWindow,
    writePage,
    readPage,
    writeMediaPage,
    readMediaPage,
    upsertMessage,
    patchMessage,
    deleteMessage,
    upsertOutboxItem,
    getOutboxItem,
    readOutbox,
    deleteOutboxItem,
    clearChat,
    clearUserCache,
    syncOwnMessageReadState,
    updateMessagesByUser,
  };
  window.cacheAssets = cacheAssets;
  window.clearAssetCache = clearAssetCache;
})();
