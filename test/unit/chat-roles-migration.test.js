const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const { repoRoot, runtimeRoot } = require('../support/paths');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeSchemaStub(appDir, relativePath, exportName) {
  const filePath = path.join(appDir, relativePath);
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, `exports.${exportName} = () => {};\n`);
}

function prepareAppDir() {
  ensureDir(runtimeRoot);
  const appDir = fs.mkdtempSync(path.join(runtimeRoot, 'chat-roles-migration-'));
  fs.copyFileSync(path.join(repoRoot, 'db.js'), path.join(appDir, 'db.js'));
  fs.copyFileSync(path.join(repoRoot, 'privacy.js'), path.join(appDir, 'privacy.js'));
  fs.copyFileSync(path.join(repoRoot, 'hiddenMessages.js'), path.join(appDir, 'hiddenMessages.js'));
  for (const file of ['messageAttachments.js', 'videoPosters.js']) fs.copyFileSync(path.join(repoRoot, file), path.join(appDir, file));
  fs.mkdirSync(path.join(appDir, 'public/js'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'public/js/appearance.js'), path.join(appDir, 'public/js/appearance.js'));
  writeSchemaStub(appDir, path.join('voice', 'schema.js'), 'initVoiceSchema');
  writeSchemaStub(appDir, path.join('videoNotes', 'schema.js'), 'initVideoNoteSchema');
  writeSchemaStub(appDir, path.join('calls', 'schema.js'), 'initCallSchema');
  fs.mkdirSync(path.join(appDir, 'billiards'), { recursive: true });
  fs.mkdirSync(path.join(appDir, 'foosball'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'billiards', 'schema.js'), path.join(appDir, 'billiards', 'schema.js'));
  fs.copyFileSync(path.join(repoRoot, 'foosball', 'schema.js'), path.join(appDir, 'foosball', 'schema.js'));
  writeSchemaStub(appDir, path.join('ai', 'schema.js'), 'initAiSchema');
  writeSchemaStub(appDir, path.join('telegramTranscription', 'schema.js'), 'initTelegramTranscriptionSchema');
  return appDir;
}

function openDbSnapshot(appDir) {
  const child = spawnSync(process.execPath, ['-e', `
    const db = require('./db');
    const payload = {
      roles: db.prepare('SELECT chat_id, user_id, role FROM chat_members WHERE chat_id >= 900 ORDER BY chat_id, user_id').all(),
      perms: db.prepare('SELECT id, members_can_edit_info, members_can_add_members, members_can_pin FROM chats WHERE id >= 900 ORDER BY id').all(),
      events: db.prepare("SELECT id, event_type, actor_name, metadata_json FROM chat_system_events WHERE chat_id >= 900 AND event_type='chat_renamed' ORDER BY id").all(),
      newTypeInsert: (() => {
        const info = db.prepare("INSERT INTO chat_system_events(chat_id, event_type, actor_id) VALUES(911, 'member_role_changed', 901)").run();
        db.prepare('DELETE FROM chat_system_events WHERE id=?').run(info.lastInsertRowid);
        return Number(info.lastInsertRowid) > 9301;
      })(),
      integrity: db.prepare('PRAGMA integrity_check').get().integrity_check,
    };
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    console.log('ROLES_RESULT ' + JSON.stringify(payload));
  `], { cwd: appDir, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const line = child.stdout.split(/\r?\n/).find((entry) => entry.startsWith('ROLES_RESULT '));
  assert.ok(line, child.stdout);
  return JSON.parse(line.slice('ROLES_RESULT '.length));
}

test('db startup adds roles to a pre-roles database and backfills group owners', () => {
  const appDir = prepareAppDir();
  try {
    // A pre-roles database, as an old backup would contain it.
    const legacy = new Database(path.join(appDir, 'bananza.db'));
    legacy.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        password TEXT NOT NULL,
        display_name TEXT NOT NULL,
        is_admin INTEGER DEFAULT 0,
        is_blocked INTEGER DEFAULT 0,
        avatar_color TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('general','group','private')),
        created_by INTEGER REFERENCES users(id),
        created_at TEXT DEFAULT (datetime('now'))
      );
      CREATE TABLE chat_members (
        chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        joined_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (chat_id, user_id)
      );
      INSERT INTO users(id, username, password, display_name, avatar_color) VALUES
        (901, 'creator', 'x', 'Creator', '#111'),
        (902, 'member', 'x', 'Member', '#222'),
        (903, 'other', 'x', 'Other', '#333');
      INSERT INTO chats(id, name, type, created_by) VALUES
        (911, 'Group', 'group', 901),
        (912, 'Private', 'private', 901),
        (913, 'Creator left', 'group', 903);
      INSERT INTO chat_members(chat_id, user_id) VALUES
        (911, 901), (911, 902),
        (912, 901), (912, 902),
        (913, 901), (913, 902);
      CREATE TABLE chat_system_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL CHECK(event_type IN ('chat_created','member_added','member_left','member_removed','chat_renamed','chat_avatar_updated','chat_avatar_removed','chat_background_updated','chat_background_removed','chat_background_style_updated','chat_history_cleared')),
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_name TEXT DEFAULT NULL,
        target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        target_user_name TEXT DEFAULT NULL,
        target_is_ai_bot INTEGER DEFAULT 0,
        metadata_json TEXT DEFAULT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      );
      INSERT INTO chat_system_events(id, chat_id, event_type, actor_id, actor_name, metadata_json, created_at)
        VALUES (9301, 911, 'chat_renamed', 901, 'Creator', '{"new_name":"Group"}', '2026-06-01 10:00:00');
    `);
    legacy.close();

    const first = openDbSnapshot(appDir);
    assert.equal(first.integrity, 'ok');
    // chat_system_events was rebuilt with the wider CHECK, keeping rows and the id sequence.
    assert.deepEqual(first.events, [
      { id: 9301, event_type: 'chat_renamed', actor_name: 'Creator', metadata_json: '{"new_name":"Group"}' },
    ]);
    assert.equal(first.newTypeInsert, true);
    assert.deepEqual(first.roles, [
      { chat_id: 911, user_id: 901, role: 'owner' },
      { chat_id: 911, user_id: 902, role: 'member' },
      { chat_id: 912, user_id: 901, role: 'member' },
      { chat_id: 912, user_id: 902, role: 'member' },
      { chat_id: 913, user_id: 901, role: 'member' },
      { chat_id: 913, user_id: 902, role: 'member' },
    ]);
    // Existing groups keep the permissive pre-roles behavior.
    for (const row of first.perms) {
      assert.equal(row.members_can_edit_info, 1);
      assert.equal(row.members_can_add_members, 1);
      assert.equal(row.members_can_pin, 1);
    }

    // Ownership changed later must survive restarts: the backfill never adds a second owner.
    const db = new Database(path.join(appDir, 'bananza.db'));
    db.prepare("UPDATE chat_members SET role='admin' WHERE chat_id=911 AND user_id=901").run();
    db.prepare("UPDATE chat_members SET role='owner' WHERE chat_id=911 AND user_id=902").run();
    db.close();

    const second = openDbSnapshot(appDir);
    assert.deepEqual(second.roles.filter((row) => row.chat_id === 911), [
      { chat_id: 911, user_id: 901, role: 'admin' },
      { chat_id: 911, user_id: 902, role: 'owner' },
    ]);
    assert.equal(second.integrity, 'ok');
  } finally {
    fs.rmSync(appDir, { recursive: true, force: true });
  }
});
