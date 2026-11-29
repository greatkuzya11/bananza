const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const {
  CHAT_ACTIONS,
  createChatRoles,
  evaluateChatAction,
  roleRank,
} = require('../../chatRoles');

const OWNER = 1;
const ADMIN = 2;
const MEMBER = 3;
const OUTSIDER = 4;
const ADMIN2 = 5;

function group(overrides = {}) {
  return {
    id: 10,
    type: 'group',
    created_by: OWNER,
    is_notes: 0,
    is_document: 0,
    members_can_edit_info: 1,
    members_can_add_members: 1,
    members_can_pin: 1,
    ...overrides,
  };
}

function check(action, role, extra = {}) {
  return evaluateChatAction({
    chat: extra.chat || group(),
    action,
    userId: extra.userId || 99,
    role,
    isGlobalAdmin: extra.isGlobalAdmin || false,
    targetUserId: extra.targetUserId,
    targetRole: extra.targetRole,
  });
}

test('role rank orders owner > admin > member', () => {
  assert.ok(roleRank('owner') > roleRank('admin'));
  assert.ok(roleRank('admin') > roleRank('member'));
  assert.equal(roleRank('bogus'), -1);
});

test('group: untargeted action matrix by role', () => {
  const expected = {
    edit_info: ['owner', 'admin', 'member'],
    add_members: ['owner', 'admin', 'member'],
    pin: ['owner', 'admin', 'member'],
    delete_any_message: ['owner', 'admin'],
    close_any_poll: ['owner', 'admin'],
    manage_invite: ['owner', 'admin'],
    manage_pin_settings: ['owner', 'admin'],
    manage_chatshot: ['owner', 'admin'],
    manage_context_transform: ['owner', 'admin'],
    manage_permissions: ['owner', 'admin'],
    clear_history: ['owner'],
    delete_chat: ['owner'],
    leave: ['admin', 'member'],
  };
  for (const [action, allowed] of Object.entries(expected)) {
    for (const role of ['owner', 'admin', 'member']) {
      assert.equal(check(action, role), allowed.includes(role), `${action} as ${role}`);
    }
    assert.equal(check(action, null), false, `${action} as non-member`);
  }
});

test('group: member permissions gate members only', () => {
  const locked = group({ members_can_edit_info: 0, members_can_add_members: 0, members_can_pin: 0 });
  for (const action of ['edit_info', 'add_members', 'pin']) {
    assert.equal(check(action, 'member', { chat: locked }), false, `${action} locked for member`);
    assert.equal(check(action, 'admin', { chat: locked }), true, `${action} still allowed for admin`);
    assert.equal(check(action, 'owner', { chat: locked }), true, `${action} still allowed for owner`);
  }
});

test('group: remove_member respects hierarchy', () => {
  const remove = (role, targetRole, opts = {}) => check('remove_member', role, {
    userId: opts.userId || OWNER,
    targetUserId: opts.targetUserId || MEMBER,
    targetRole,
    isGlobalAdmin: opts.isGlobalAdmin,
  });
  assert.equal(remove('owner', 'admin'), true);
  assert.equal(remove('owner', 'member'), true);
  assert.equal(remove('admin', 'member', { userId: ADMIN }), true);
  assert.equal(remove('admin', 'admin', { userId: ADMIN, targetUserId: ADMIN2 }), false);
  assert.equal(remove('admin', 'owner', { userId: ADMIN, targetUserId: OWNER }), false);
  assert.equal(remove('member', 'member', { userId: MEMBER, targetUserId: OUTSIDER }), false);
  assert.equal(remove('owner', null), false, 'target must be a member');
  assert.equal(remove('owner', 'owner', { userId: OWNER, targetUserId: OWNER }), false, 'self removal is leave');
  assert.equal(remove(null, 'owner', { userId: 77, targetUserId: OWNER, isGlobalAdmin: true }), true);
});

test('group: manage_admins and transfer_ownership are owner-only and never target the owner', () => {
  for (const action of ['manage_admins', 'transfer_ownership']) {
    assert.equal(check(action, 'owner', { userId: OWNER, targetUserId: MEMBER, targetRole: 'member' }), true);
    assert.equal(check(action, 'owner', { userId: OWNER, targetUserId: ADMIN, targetRole: 'admin' }), true);
    assert.equal(check(action, 'admin', { userId: ADMIN, targetUserId: MEMBER, targetRole: 'member' }), false);
    assert.equal(check(action, 'owner', { userId: OWNER, targetUserId: OWNER, targetRole: 'owner' }), false);
    assert.equal(check(action, 'owner', { userId: OWNER, targetUserId: OUTSIDER, targetRole: null }), false);
    assert.equal(check(action, null, { userId: 77, isGlobalAdmin: true, targetUserId: MEMBER, targetRole: 'member' }), true);
    assert.equal(check(action, null, { userId: 77, isGlobalAdmin: true, targetUserId: OWNER, targetRole: 'owner' }), false);
  }
});

test('group: global admin may do every untargeted action except leaving without membership', () => {
  for (const action of CHAT_ACTIONS) {
    if (['remove_member', 'manage_admins', 'transfer_ownership'].includes(action)) continue;
    assert.equal(check(action, null, { isGlobalAdmin: true }), action !== 'leave', action);
  }
});

test('private chats have no roles: pin for members, destructive actions for creator', () => {
  const chat = { id: 20, type: 'private', created_by: OWNER };
  assert.equal(check('pin', 'member', { chat, userId: MEMBER }), true);
  assert.equal(check('clear_history', 'member', { chat, userId: OWNER }), true);
  assert.equal(check('clear_history', 'member', { chat, userId: MEMBER }), false);
  assert.equal(check('delete_chat', 'member', { chat, userId: OWNER }), true);
  for (const action of ['edit_info', 'add_members', 'leave', 'manage_invite', 'delete_any_message']) {
    assert.equal(check(action, 'member', { chat, userId: OWNER }), false, action);
  }
  assert.equal(check('delete_chat', null, { chat, isGlobalAdmin: true }), true);
});

test('general chat is managed by global admins only', () => {
  const chat = { id: 1, type: 'general', created_by: null };
  assert.equal(check('pin', 'member', { chat }), true);
  for (const action of ['edit_info', 'add_members', 'manage_invite', 'leave', 'delete_chat', 'clear_history']) {
    assert.equal(check(action, 'member', { chat }), false, action);
  }
  assert.equal(check('edit_info', null, { chat, isGlobalAdmin: true }), true);
  assert.equal(check('delete_chat', null, { chat, isGlobalAdmin: true }), false);
});

test('notes and document chats are outside the role policy', () => {
  for (const chat of [group({ is_notes: 1 }), group({ is_document: 1 })]) {
    for (const action of CHAT_ACTIONS) {
      assert.equal(check(action, 'owner', { chat }), false);
      assert.equal(check(action, null, { chat, isGlobalAdmin: true }), false);
    }
  }
});

test('unknown action is denied', () => {
  assert.equal(check('launch_rockets', 'owner'), false);
  assert.equal(check('launch_rockets', null, { isGlobalAdmin: true }), false);
});

test('createChatRoles reads roles and permissions from the database', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE chats (
      id INTEGER PRIMARY KEY,
      name TEXT,
      type TEXT,
      created_by INTEGER,
      is_notes INTEGER DEFAULT 0,
      is_document INTEGER DEFAULT 0,
      members_can_edit_info INTEGER NOT NULL DEFAULT 1,
      members_can_add_members INTEGER NOT NULL DEFAULT 1,
      members_can_pin INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE chat_members (
      chat_id INTEGER,
      user_id INTEGER,
      role TEXT NOT NULL DEFAULT 'member',
      PRIMARY KEY (chat_id, user_id)
    );
  `);
  db.prepare("INSERT INTO chats(id,name,type,created_by,members_can_edit_info) VALUES(10,'G','group',?,0)").run(OWNER);
  const add = db.prepare('INSERT INTO chat_members(chat_id,user_id,role) VALUES(10,?,?)');
  add.run(OWNER, 'owner');
  add.run(ADMIN, 'admin');
  add.run(MEMBER, 'member');

  const roles = createChatRoles({ db });
  assert.equal(roles.getMemberRole(10, OWNER), 'owner');
  assert.equal(roles.getMemberRole(10, OUTSIDER), null);
  assert.equal(roles.getOwnerId(10), OWNER);
  assert.deepEqual([...roles.getMemberRoles(10).entries()].sort(), [[OWNER, 'owner'], [ADMIN, 'admin'], [MEMBER, 'member']].sort());

  assert.equal(roles.can(10, { id: MEMBER }, 'edit_info'), false);
  assert.equal(roles.can(10, { id: MEMBER }, 'pin'), true);
  assert.equal(roles.can(10, { id: ADMIN }, 'edit_info'), true);
  assert.equal(roles.can(10, { id: ADMIN }, 'remove_member', { targetUserId: MEMBER }), true);
  assert.equal(roles.can(10, { id: ADMIN }, 'remove_member', { targetUserId: OWNER }), false);
  assert.equal(roles.can(10, { id: OUTSIDER }, 'pin'), false);
  assert.equal(roles.can(10, { id: OUTSIDER, is_admin: 1 }, 'delete_chat'), true);
  assert.equal(roles.can(999, { id: OWNER }, 'pin'), false);

  const caps = roles.capabilitiesFor(10, { id: MEMBER });
  assert.equal(caps.edit_info, false);
  assert.equal(caps.pin, true);
  assert.equal(caps.leave, true);
  assert.equal('remove_member' in caps, false);
  db.close();
});
