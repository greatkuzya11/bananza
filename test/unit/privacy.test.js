const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { initPrivacySchema, createPrivacyService } = require('../../privacy');

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,is_ai_bot INTEGER DEFAULT 0,is_blocked INTEGER DEFAULT 0);
    CREATE TABLE chats(id INTEGER PRIMARY KEY,type TEXT,is_notes INTEGER DEFAULT 0,is_document INTEGER DEFAULT 0);
    CREATE TABLE chat_members(chat_id INTEGER,user_id INTEGER);
    INSERT INTO users(id) VALUES(1),(2),(3);
    INSERT INTO chats(id,type) VALUES(1,'general'),(2,'private'),(3,'group');
    INSERT INTO chat_members VALUES(1,1),(1,2),(1,3),(2,1),(2,2),(3,2),(3,3);`);
  initPrivacySchema(db);
  const online = new Set([1, 2, 3]);
  return { db, online, service: createPrivacyService(db, { isOnline: id => online.has(id), now: () => new Date('2026-12-06T14:00:00Z') }) };
}

test('default presence is limited to direct or regular group peers, not the general room', () => {
  const { db, service } = fixture();
  try {
    assert.equal(service.present(1,2).online,true);
    assert.equal(service.present(1,3).online,null);
    assert.equal(service.present(2,3).online,true);
    assert.deepEqual(service.snapshot(1).userIds,[1,2]);
    db.prepare('DELETE FROM chat_members WHERE chat_id=2 AND user_id=1').run();
    assert.equal(service.present(1,2).online,null,'membership loss revokes visibility');
  } finally { db.close(); }
});

test('online and last-seen permissions are independent and blocks override everyone', () => {
  const { db, online, service } = fixture();
  try {
    service.updateSettings(2,{ online_visibility:'nobody',last_seen_visibility:'everyone' });
    assert.deepEqual(service.present(1,2),{user_id:2,online:null,last_seen_at:null});
    online.delete(2); service.markOffline(2);
    assert.equal(service.present(1,2).last_seen_at,'2026-12-06T14:00:00.000Z');
    db.prepare('INSERT INTO user_blocks(user_id,blocked_user_id) VALUES(1,2)').run();
    assert.deepEqual(service.present(1,2),{user_id:2,online:null,last_seen_at:null});
    assert.equal(service.present(2,1).online,null);
    service.updateSettings(2,{online_visibility:'everyone'});
    assert.equal(service.present(1,2).online,null);
  } finally { db.close(); }
});

test('privacy settings validate input, migrate idempotently and survive SQLite backup', async () => {
  const { db, service } = fixture();
  try {
    assert.throws(() => service.updateSettings(1,{online_visibility:'invalid'}));
    service.updateSettings(1,{online_visibility:'nobody'});
    initPrivacySchema(db);
    assert.equal(service.getSettings(1).online_visibility,'nobody');
    assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
    const copy = new Database(db.serialize());
    try { assert.equal(createPrivacyService(copy).getSettings(1).online_visibility,'nobody'); }
    finally { copy.close(); }
  } finally { db.close(); }
});
