const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAppDom,
  loadBrowserScript,
} = require('../support/domHarness');

function loadRolesUi(dom) {
  loadBrowserScript(dom, 'public/js/app/shell/events.js');
  return dom.window.BananzaApp.shell.chatRolesUi;
}

function createUi(dom, { currentUser, chats = {}, api = async () => ({}) } = {}) {
  const updates = [];
  const ui = loadRolesUi(dom).createChatRolesUi({
    $: (selector) => dom.window.document.querySelector(selector),
    t: (value) => value,
    api,
    getCurrentUser: () => currentUser,
    getChatById: (id) => chats[id] || null,
    applyChatUpdate: (patch) => { updates.push(patch); return patch; },
    isDocumentChat: (chat) => Number(chat?.is_document || 0) === 1,
    isNotesChat: (chat) => Number(chat?.is_notes || 0) === 1,
  });
  return { ui, updates };
}

const plain = (value) => JSON.parse(JSON.stringify(value));

const members = [
  { id: 1, role: 'owner', display_name: 'Olga' },
  { id: 2, role: 'admin', display_name: 'Anton' },
  { id: 3, role: 'member', display_name: 'Mila' },
  { id: 4, role: 'member', display_name: 'Bot', is_ai_bot: 1 },
];

test('member list context follows role hierarchy for owner and admin viewers', () => {
  const dom = createAppDom();
  const chat = { id: 10, type: 'group', my_role: 'owner', capabilities: { manage_members: true, manage_admins: true } };
  const owner = createUi(dom, { currentUser: { id: 1 } }).ui.memberListContext(chat, members);
  assert.equal(owner.ownerId, 1);
  assert.equal(owner.canRemoveUser(members[0]), false, 'never remove yourself');
  assert.equal(owner.canRemoveUser(members[1]), true);
  assert.deepEqual(plain(owner.roleActionsFor(members[1])), { toggleAdmin: true, transfer: true });
  assert.equal(owner.roleActionsFor(members[3]), null, 'bots have no roles');

  const adminChat = { id: 10, type: 'group', my_role: 'admin', capabilities: { manage_members: true, manage_admins: false } };
  const admin = createUi(dom, { currentUser: { id: 2 } }).ui.memberListContext(adminChat, members);
  assert.equal(admin.canRemoveUser(members[0]), false, 'admin cannot remove the owner');
  assert.equal(admin.canRemoveUser(members[2]), true);
  assert.equal(admin.roleActionsFor(members[2]), null, 'only the owner manages admins');

  const memberChat = { id: 10, type: 'group', my_role: 'member', capabilities: { manage_members: false, manage_admins: false } };
  const member = createUi(dom, { currentUser: { id: 3 } }).ui.memberListContext(memberChat, members);
  assert.equal(member.canRemoveUser(members[1]), false);
});

test('chats without capabilities keep the creator-based behavior', () => {
  const dom = createAppDom();
  const { ui } = createUi(dom, { currentUser: { id: 1 } });
  const chat = { id: 11, type: 'group', created_by: 1 };
  const plainMembers = [{ id: 1, display_name: 'Olga' }, { id: 3, display_name: 'Mila' }];
  const ctx = ui.memberListContext(chat, plainMembers);
  assert.equal(ctx.ownerId, 1);
  assert.equal(ctx.canRemoveUser(plainMembers[1]), true);
  assert.equal(ui.canEditChatInfo(chat), true);
  assert.equal(ui.canAddMembers(chat), true);
});

test('member permissions section renders for managers and saves toggles', async () => {
  const dom = createAppDom();
  const doc = dom.window.document;
  const calls = [];
  const chat = {
    id: 12,
    type: 'group',
    capabilities: { manage_permissions: true },
    member_permissions: { edit_info: false, add_members: true, pin: true },
  };
  const { ui, updates } = createUi(dom, {
    currentUser: { id: 1 },
    chats: { 12: chat },
    api: async (url, options) => {
      calls.push({ url, options });
      return { member_permissions: { edit_info: false, add_members: true, pin: false } };
    },
  });

  ui.renderPermissionsSection(chat);
  assert.equal(doc.querySelector('#chatMemberPermissionsSection').classList.contains('hidden'), false);
  assert.equal(doc.querySelector('#chatMemberPermEditInfoToggle').checked, false);
  assert.equal(doc.querySelector('#chatMemberPermPinToggle').checked, true);

  const pinToggle = doc.querySelector('#chatMemberPermPinToggle');
  pinToggle.checked = false;
  pinToggle.onchange();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(plain(calls[0]), { url: '/api/chats/12/permissions', options: { method: 'PUT', body: { pin: false } } });
  assert.deepEqual(plain(updates.at(-1)), { id: 12, member_permissions: { edit_info: false, add_members: true, pin: false } });
  const status = doc.querySelector('#chatMemberPermissionsStatus');
  assert.equal(status.textContent, 'Saved');
  ui.renderPermissionsSection({ ...chat, member_permissions: { edit_info: false, add_members: true, pin: false } });
  assert.equal(status.textContent, 'Saved', 'a realtime refresh of the same chat keeps the status');
  ui.renderPermissionsSection({ ...chat, id: 13 });
  assert.equal(status.textContent, '', 'switching chats clears the status');

  ui.renderPermissionsSection({ ...chat, capabilities: { manage_permissions: false } });
  assert.equal(doc.querySelector('#chatMemberPermissionsSection').classList.contains('hidden'), true);
});

test('realtime role events update chat access and refresh an open chat info modal', () => {
  const dom = createAppDom();
  const rolesUi = loadRolesUi(dom);
  const patches = [];
  const deleted = [];
  let refreshed = 0;
  const modal = dom.window.document.querySelector('#chatInfoModal');
  modal.classList.remove('hidden');
  const deps = {
    applyChatUpdate: (patch) => patches.push(patch),
    openChatInfoModal: () => { refreshed += 1; },
    chatMembersCache: { delete: (id) => deleted.push(id) },
    chatInfoModal: modal,
    currentChatId: 7,
  };

  assert.equal(rolesUi.handleRealtimeMessage({ type: 'chat_updated', chatId: 7 }, deps), false);
  assert.equal(rolesUi.handleRealtimeMessage({
    type: 'chat_access_updated', chatId: 7, my_role: 'admin', member_permissions: { pin: true }, capabilities: { edit_info: true },
  }, deps), true);
  assert.deepEqual(plain(patches[0]), { id: 7, my_role: 'admin', member_permissions: { pin: true }, capabilities: { edit_info: true } });
  assert.equal(refreshed, 1);

  rolesUi.handleRealtimeMessage({ type: 'chat_member_role_updated', chatId: 8, userId: 3, role: 'admin' }, deps);
  assert.deepEqual(deleted, [7, 8]);
  assert.equal(refreshed, 1, 'other chats do not refresh the modal');
});
