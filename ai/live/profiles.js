'use strict';
const { encryptText, decryptText } = require('../../voice/crypto');
const { validate, check } = require('./config');

// Called only by the admin handlers, inside the parent bot's save transaction.
module.exports = function profiles(db, secret) {
  const find = db.prepare('SELECT enabled, config, credentials FROM ai_voice_bot_settings WHERE bot_id=?');
  function read(id, exporting = false) {
    const row = find.get(id);
    if (!row) return undefined;
    const voice = { enabled: !!row.enabled, config: JSON.parse(row.config) };
    if (!exporting) voice.hasCredentials = !!row.credentials;
    return voice;
  }
  function save(id, data) {
    if (data === undefined) return;
    check(data && typeof data.enabled === 'boolean');
    const current = find.get(id);
    if (data.config === undefined && (current || !data.enabled)) {
      db.prepare('UPDATE ai_voice_bot_settings SET enabled=? WHERE bot_id=?').run(+data.enabled, id);
      return;
    }
    check(data.config === undefined || (data.config && typeof data.config === 'object' && !Array.isArray(data.config)));
    const config = validate(data.config);
    const credentials = Object.create(null);
    const old = current?.credentials ? JSON.parse(decryptText(current.credentials, secret)) : {};
    for (const t of config.extraTools.filter((x) => x.type === 'mcp')) {
      const token = data.tokens?.[t.server_label];
      if (typeof token === 'string' && token) {
        check(token.length < 10000 && !/[\r\n]/.test(token));
        credentials[t.server_label] = { url: t.server_url, token };
      } else if (token === undefined && old[t.server_label]?.url === t.server_url) {
        credentials[t.server_label] = old[t.server_label];
      }
    }
    const encrypted = Object.keys(credentials).length ? encryptText(JSON.stringify(credentials), secret) : '';
    db.prepare(`INSERT INTO ai_voice_bot_settings(bot_id,enabled,config,credentials) VALUES(?,?,?,?)
      ON CONFLICT(bot_id) DO UPDATE SET enabled=excluded.enabled,config=excluded.config,credentials=excluded.credentials`)
      .run(id, +data.enabled, JSON.stringify(config), encrypted);
  }
  return { read, save };
};
