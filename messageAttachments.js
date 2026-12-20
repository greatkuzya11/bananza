const { hasVideoPoster } = require('./videoPosters');

function initMessageAttachmentsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS message_attachments (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL REFERENCES files(id),
    position INTEGER NOT NULL CHECK(position >= 0),
    PRIMARY KEY(message_id, position),
    UNIQUE(message_id, file_id)
  );
  CREATE INDEX IF NOT EXISTS idx_message_attachments_file ON message_attachments(file_id);`);
}

function createMessageAttachments(db, uploadsDir) {
  const list = db.prepare(`SELECT f.id AS file_id, f.original_name AS file_name,
    f.stored_name AS file_stored, f.mime_type AS file_mime, f.size AS file_size,
    f.type AS file_type FROM message_attachments a JOIN files f ON f.id=a.file_id
    WHERE a.message_id=? ORDER BY a.position`);
  const legacy = db.prepare(`SELECT f.id AS file_id, f.original_name AS file_name,
    f.stored_name AS file_stored, f.mime_type AS file_mime, f.size AS file_size,
    f.type AS file_type FROM messages m JOIN files f ON f.id=m.file_id WHERE m.id=?`);
  const insert = db.prepare('INSERT INTO message_attachments(message_id,file_id,position) VALUES(?,?,?)');
  function get(messageId) {
    const rows = list.all(messageId);
    if (!rows.length) {
      const first = legacy.get(messageId);
      if (first) rows.push(first);
    }
    return rows.map(withPoster);
  }
  function withPoster(row) {
    return { ...row, file_poster_available: Boolean(
      uploadsDir && row.file_type === 'video' && hasVideoPoster(uploadsDir, row.file_stored)
    ) };
  }
  // Resolve the page and its same-chat reply targets in one read, preserving
  // legacy single-file messages that predate message_attachments.
  let pageFiles;
  function attachPage(rows) {
    if (!rows.length) return rows;
    pageFiles ??= db.prepare(`
    SELECT m.id AS mid, m.chat_id, f.id AS file_id, f.original_name AS file_name,
      f.stored_name AS file_stored, f.mime_type AS file_mime, f.size AS file_size,
      f.type AS file_type
    FROM messages m
    LEFT JOIN message_attachments a ON a.message_id=m.id
    JOIN files f ON f.id=COALESCE(a.file_id,m.file_id)
    WHERE m.id IN (SELECT value FROM json_each(?)) AND m.is_deleted=0
    ORDER BY m.id, a.position`);
    const ids = new Set(rows.flatMap(row => [row.id, row.reply_to_id]).filter(Boolean));
    const groups = new Map();
    for (const { mid, chat_id, ...file } of pageFiles.all(JSON.stringify([...ids]))) {
      if (!groups.has(mid)) groups.set(mid, { chat_id, files: [] });
      groups.get(mid).files.push(withPoster(file));
    }
    for (const row of rows) {
      const reply = groups.get(row.reply_to_id);
      row.attachments = row.is_deleted ? [] : groups.get(row.id)?.files || [];
      row.reply_attachments = !row.is_deleted && reply && reply.chat_id === row.chat_id ? reply.files : [];
    }
    return rows;
  }
  function attach(row) {
    if (row) {
      row.attachments = row.is_deleted ? [] : get(row.id);
      const reply = row.reply_to_id && db.prepare('SELECT id, chat_id, is_deleted FROM messages WHERE id=?').get(row.reply_to_id);
      row.reply_attachments = reply && !reply.is_deleted && !row.is_deleted
        && (!row.chat_id || reply.chat_id === row.chat_id) ? get(reply.id) : [];
    }
    return row;
  }
  function save(messageId, fileIds) {
    fileIds.forEach((id, position) => insert.run(messageId, id, position));
  }
  function validate(body, userId, { existingIds = [] } = {}) {
    if (Object.hasOwn(body, 'fileIds') && Object.hasOwn(body, 'fileId')) throw new Error('Use fileIds or fileId, not both');
    const ids = Object.hasOwn(body, 'fileIds') ? body.fileIds : (body.fileId ? [body.fileId] : []);
    if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)
      || new Set(ids).size !== ids.length) throw new Error('Invalid attachments (maximum 10 unique files)');
    for (const id of ids) {
      if (existingIds.includes(id)) continue;
      if (!db.prepare('SELECT 1 FROM files WHERE id=? AND uploaded_by=?').get(id, userId)) {
        throw new Error('File not found or not available');
      }
    }
    return ids;
  }
  function isReferenced(id) {
    return Boolean(db.prepare(`SELECT 1 FROM messages WHERE file_id=? UNION ALL
      SELECT 1 FROM message_attachments WHERE file_id=? UNION ALL
      SELECT 1 FROM document_assets WHERE file_id=? UNION ALL
      SELECT 1 FROM voice_messages WHERE transcription_file_id=? LIMIT 1`).get(id, id, id, id));
  }
  return { get, attach, attachPage, save, validate, isReferenced };
}

module.exports = { initMessageAttachmentsSchema, createMessageAttachments };
