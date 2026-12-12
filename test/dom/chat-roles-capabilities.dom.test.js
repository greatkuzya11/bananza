const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAppDom,
  loadBrowserScript,
} = require('../support/domHarness');

const plain = (value) => JSON.parse(JSON.stringify(value));

// Loads the real ui-runtime adapter with only the state the role checks read.
function createUiRuntime({ currentUser, chats = [], currentChatId = 0, pins = {} } = {}) {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/app/chat-list/presence.js');
  loadBrowserScript(dom, 'public/js/app/shell/ui-runtime.js');
  const byId = new Map(chats.map((chat) => [Number(chat.id), chat]));
  const chatPinsByChat = new Map(Object.entries(pins).map(([chatId, list]) => [Number(chatId), list]));
  const scope = {
    currentUser,
    currentChatId,
    chatPinsByChat,
    chatListService: { getChatById: (id) => byId.get(Number(id)) || null },
    onlineUsers: new Set(),
    t: (value) => value,
    $: (selector) => dom.window.document.querySelector(selector),
    esc: (value) => String(value ?? ''),
    avatarHtml: () => '<span class="avatar"></span>',
    profileStatusLabel: () => '',
    botChatMemberMetaText: () => 'bot',
  };
  const ui = dom.window.BananzaApp.shell.uiRuntimeAdapter.createUiRuntimeAdapter(stubScope(dom, scope));
  return { dom, ui, scope };
}

// The adapter's setup code touches many unrelated services; unknown names resolve to inert stubs.
function stubScope(dom, base) {
  const inert = new Proxy(function inertStub() {}, {
    get: (target, key) => (key === Symbol.toPrimitive ? () => '' : inert),
    apply: () => inert,
    construct: () => inert,
  });
  return new Proxy(base, {
    has: (target, key) => key in target || !(key in dom.window),
    get: (target, key) => {
      if (key === Symbol.unscopables) return undefined;
      return key in target ? target[key] : inert;
    },
  });
}

const groupChat = (id, capabilities, extra = {}) => ({ id, type: 'group', created_by: 1, capabilities, ...extra });

test('ui-runtime gates chat management controls by server capabilities', () => {
  const memberCaps = { manage_pin_settings: false, manage_context_transform: false, leave: true, clear_history: false, delete_chat: false, pin: true };
  const adminCaps = { manage_pin_settings: true, manage_context_transform: true, leave: true, clear_history: false, delete_chat: false, pin: true };
  const ownerCaps = { manage_pin_settings: true, manage_context_transform: true, leave: false, clear_history: true, delete_chat: true, pin: true };
  const chats = [groupChat(1, memberCaps), groupChat(2, adminCaps), groupChat(3, ownerCaps)];
  // The viewer is the creator of every chat: capabilities, not created_by, must decide.
  const { dom, ui } = createUiRuntime({ currentUser: { id: 1, is_admin: 0 }, chats, currentChatId: 1 });
  const doc = dom.window.document;

  assert.equal(ui.canManagePinSettings(chats[0]), false);
  assert.equal(ui.canManageContextTransformSettings(chats[0]), false);
  assert.equal(ui.canLeaveChat(chats[0]), true);
  assert.equal(ui.canManageDestructiveChat(chats[0], 'clear_history'), false);
  assert.equal(ui.canManageDestructiveChat(chats[0], 'delete_chat'), false);

  assert.equal(ui.canManagePinSettings(chats[1]), true);
  assert.equal(ui.canManageContextTransformSettings(chats[1]), true);
  assert.equal(ui.canManageDestructiveChat(chats[1]), false, 'admins never delete the group');

  assert.equal(ui.canLeaveChat(chats[2]), false, 'the owner must transfer ownership before leaving');
  assert.equal(ui.canManageDestructiveChat(chats[2], 'clear_history'), true);
  assert.equal(ui.canManageDestructiveChat(chats[2], 'delete_chat'), true);

  const hidden = (selector) => doc.querySelector(selector).classList.contains('hidden');
  ui.renderChatDangerControls(chats[0]);
  assert.equal(hidden('#chatDangerSection'), false);
  assert.deepEqual([hidden('#clearChatHistoryBtn'), hidden('#leaveChatBtn'), hidden('#deleteChatBtn')], [true, false, true]);
  ui.renderChatDangerControls(chats[2]);
  assert.deepEqual([hidden('#clearChatHistoryBtn'), hidden('#leaveChatBtn'), hidden('#deleteChatBtn')], [false, true, false]);

  ui.renderChatPinSettingsForm(chats[0]);
  assert.equal(hidden('#chatPinSettingsSection'), true);
  ui.renderChatPinSettingsForm(chats[1]);
  assert.equal(hidden('#chatPinSettingsSection'), false);
});

test('ui-runtime falls back to creator rules for chats cached without capabilities', () => {
  const chats = [{ id: 5, type: 'group', created_by: 1 }, { id: 6, type: 'group', created_by: 2 }];
  const { ui } = createUiRuntime({ currentUser: { id: 1, is_admin: 0 }, chats });
  assert.equal(ui.canManagePinSettings(chats[0]), true);
  assert.equal(ui.canManageDestructiveChat(chats[0]), true);
  assert.equal(ui.canLeaveChat(chats[0]), false);
  assert.equal(ui.canManagePinSettings(chats[1]), false);
  assert.equal(ui.canManageDestructiveChat(chats[1]), false);
  assert.equal(ui.canLeaveChat(chats[1]), true);
});

test('pin action hides without the pin capability and admins may unpin others', () => {
  const chats = [
    groupChat(7, { pin: false }, { my_role: 'member', allow_unpin_any_pin: 0 }),
    groupChat(8, { pin: true }, { my_role: 'admin', allow_unpin_any_pin: 0 }),
    groupChat(9, { pin: true }, { my_role: 'member', allow_unpin_any_pin: 0 }),
  ];
  const pins = {
    8: [{ id: 1, chat_id: 8, message_id: 80, pinned_by: 3, pinned_by_name: 'Mila' }],
    9: [{ id: 2, chat_id: 9, message_id: 90, pinned_by: 3, pinned_by_name: 'Mila' }],
  };
  const { ui } = createUiRuntime({ currentUser: { id: 2, is_admin: 0 }, chats, pins });

  assert.equal(ui.getPinActionState({ id: 70, chat_id: 7 }).show, false, 'members may not pin when the group disables it');
  assert.equal(ui.getPinActionState({ id: 81, chat_id: 8 }).show, true);

  const adminUnpin = ui.getPinActionState({ id: 80, chat_id: 8 });
  assert.equal(adminUnpin.isPinned, true);
  assert.equal(adminUnpin.disabled, false, 'admins unpin pins made by others');
  const memberUnpin = ui.getPinActionState({ id: 90, chat_id: 9 });
  assert.equal(memberUnpin.disabled, true, 'members cannot unpin others when "unpin any" is off');
});

test('member list items show role badges and only the allowed role actions', () => {
  const { dom, ui } = createUiRuntime({ currentUser: { id: 1, is_admin: 0 } });
  const render = (user, options) => {
    const host = dom.window.document.createElement('div');
    host.innerHTML = ui.renderChatMemberItem(user, options);
    return host;
  };

  const owner = render({ id: 1, role: 'owner', display_name: 'Olga' }, { canRemove: true, roleActions: null });
  assert.equal(owner.querySelector('.member-role-badge.is-owner').textContent, 'Owner');
  assert.equal(owner.querySelector('.member-remove'), null, 'nobody removes themselves');

  const admin = render({ id: 2, role: 'admin', display_name: 'Anton' }, { canRemove: true, roleActions: { toggleAdmin: true, transfer: true } });
  assert.equal(admin.querySelector('.member-role-badge.is-admin').textContent, 'Admin');
  assert.deepEqual([...admin.querySelectorAll('.member-role-action')].map((el) => el.dataset.roleAction), ['demote', 'transfer']);
  assert.ok(admin.querySelector('.member-remove'));

  const member = render({ id: 3, role: 'member', display_name: 'Mila' }, { canRemove: false, roleActions: { toggleAdmin: true, transfer: false } });
  assert.equal(member.querySelector('.member-role-badge'), null);
  assert.deepEqual([...member.querySelectorAll('.member-role-action')].map((el) => el.dataset.roleAction), ['promote']);
  assert.equal(member.querySelector('.member-remove'), null);
});

test('poll close button follows the close_any_poll capability', () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/app/messages/polls.js');
  const chats = {
    1: { id: 1, type: 'group', created_by: 2, capabilities: { close_any_poll: true } },
    2: { id: 2, type: 'group', created_by: 2, capabilities: { close_any_poll: false } },
    3: { id: 3, type: 'group', created_by: 2 },
  };
  let currentUser = { id: 5, is_admin: 0 };
  const renderer = dom.window.BananzaApp.messages.polls.createPollMessageRenderer({
    document: dom.window.document,
    state: {
      getCurrentUser: () => currentUser,
      getCurrentChatId: () => 1,
      getChatById: (id) => chats[id] || null,
    },
  });
  const pollMessage = (chatId, createdBy = 9) => ({
    id: 100 + chatId,
    chat_id: chatId,
    poll: { created_by: createdBy, is_closed: false, options: [{ id: 1, text: 'Yes' }, { id: 2, text: 'No' }] },
  });

  assert.equal(renderer.canClosePollMessage(pollMessage(1)), true, 'admins close any poll');
  assert.equal(renderer.canClosePollMessage(pollMessage(2)), false, 'members close only their own polls');
  assert.equal(renderer.canClosePollMessage(pollMessage(2, 5)), true, 'authors close their own polls');
  assert.equal(renderer.canClosePollMessage(pollMessage(3)), false, 'without capabilities only the creator closes');
  currentUser = { id: 2, is_admin: 0 };
  assert.equal(renderer.canClosePollMessage(pollMessage(3)), true);
  currentUser = { id: 7, is_admin: 1 };
  assert.equal(renderer.canClosePollMessage(pollMessage(2)), true, 'global admins close any poll');
});

test('ws dispatch hands role events to the roles UI module', async () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/app/boot/ws-dispatch.js');
  const received = [];
  dom.window.BananzaApp.shell = dom.window.BananzaApp.shell || {};
  dom.window.BananzaApp.shell.chatRolesUi = {
    handleRealtimeMessage: (msg, deps) => { received.push({ type: msg.type, currentChatId: deps.currentChatId, hasApply: typeof deps.applyChatUpdate === 'function' }); return true; },
  };
  const scope = {
    websocketService: { configure: () => {} },
    currentUser: { id: 1 },
    currentChatId: 42,
    applyChatUpdate: () => {},
    openChatInfoModal: () => {},
    chatMembersCache: new Map(),
    chatInfoModal: dom.window.document.querySelector('#chatInfoModal'),
  };
  const dispatch = dom.window.BananzaApp.boot.wsDispatch.createRuntimeWsDispatch(scope);
  for (const type of ['chat_access_updated', 'chat_member_role_updated', 'chat_owner_changed', 'chat_permissions_updated']) {
    await dispatch.handleWSMessage({ type, chatId: 42 });
  }
  assert.deepEqual(plain(received.map((entry) => entry.type)), ['chat_access_updated', 'chat_member_role_updated', 'chat_owner_changed', 'chat_permissions_updated']);
  assert.ok(received.every((entry) => entry.currentChatId === 42 && entry.hasApply));
});
