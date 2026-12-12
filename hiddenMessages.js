function initHiddenMessagesSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS user_hidden_messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    hidden_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(user_id,message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_hidden_messages_user_seq ON user_hidden_messages(user_id,seq);
  CREATE INDEX IF NOT EXISTS idx_hidden_messages_chat ON user_hidden_messages(user_id,chat_id,message_id);`);
}

function createHiddenMessagesService(db) {
  const hidden = db.prepare('SELECT 1 FROM user_hidden_messages WHERE user_id=? AND message_id=?');
  const isHidden = (userId, messageId) => !!(userId && messageId && hidden.get(userId, messageId));
  // Only trusted aliases and numeric authenticated IDs are accepted here.
  function visible(alias, userId) {
    if (!/^[a-z_]+$/i.test(alias)) throw new Error('Invalid SQL alias');
    const user = Number(userId);
    if (!Number.isSafeInteger(user) || user <= 0) throw new Error('Invalid viewer');
    return `NOT EXISTS (SELECT 1 FROM user_hidden_messages uh WHERE uh.user_id=${user} AND uh.message_id=${alias}.id)`;
  }
  function sanitizeMessage(userId, message) {
    if (!message || isHidden(userId, message.id)) return null;
    const row = { ...message };
    if (isHidden(userId, row.reply_to_id || row.reply_msg_id)) {
      for (const key of Object.keys(row)) if (key.startsWith('reply_')) delete row[key];
      row.reply_hidden = true;
    }
    // Independent copies keep their content, but not navigation into a hidden original.
    for (const key of ['forwarded_from_message_id', 'saved_from_message_id']) {
      if (isHidden(userId, row[key])) row[key] = null;
    }
    return row;
  }
  function sanitizePayload(userId, value) {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => sanitizePayload(userId,v)).filter(v => v !== null);
    const messageId = value.messageId || value.message_id;
    if (isHidden(userId, messageId)) return null;
    if (value.id && value.chat_id && ('text' in value || 'file_id' in value)) return sanitizeMessage(userId,value);
    const result = { ...value };
    if (value.message) {
      result.message = sanitizeMessage(userId,value.message);
      if (!result.message) return null;
    }
    for (const key of ['messages','media','pins','pin_events','pinEvent']) {
      if (value[key]) result[key] = sanitizePayload(userId,value[key]);
    }
    return result;
  }
  function registerRoutes(app, auth, { sendToUser, changed }) {
    app.get('/api/messages/hidden', auth, (req,res) => {
      const after = Math.max(0,Number(req.query.after)||0);
      const rows = db.prepare('SELECT seq,message_id,chat_id,hidden_at FROM user_hidden_messages WHERE user_id=? AND seq>? ORDER BY seq LIMIT 1000').all(req.user.id,after);
      res.json({ hidden: rows, cursor: rows.at(-1)?.seq || after, has_more: rows.length === 1000 });
    });
    app.post('/api/chats/:chatId/messages/hide', auth, (req,res) => {
      const chatId=Number(req.params.chatId), ids=req.body?.messageIds;
      if (!Array.isArray(ids) || !ids.length || ids.length>500 || ids.some(id => !Number.isSafeInteger(id)||id<=0)) return res.status(400).json({error:'Invalid message selection'});
      if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId,req.user.id)) return res.status(403).json({error:'Not a member'});
      const unique=[...new Set(ids)];
      if (unique.some(id => !db.prepare('SELECT 1 FROM messages WHERE id=? AND chat_id=?').get(id,chatId))) return res.status(404).json({error:'Message not found'});
      const insert=db.prepare('INSERT OR IGNORE INTO user_hidden_messages(user_id,message_id,chat_id) VALUES(?,?,?)');
      db.transaction(() => unique.forEach(id=>insert.run(req.user.id,id,chatId)))();
      const payload={type:'messages_hidden',chatId,messageIds:unique};
      sendToUser(req.user.id,payload);
      changed(req.user.id,chatId);
      res.json({ok:true,...payload});
    });
  }
  return {isHidden,visible,sanitizeMessage,sanitizePayload,registerRoutes};
}
module.exports={initHiddenMessagesSchema,createHiddenMessagesService};
