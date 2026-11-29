'use strict';

// Group roles and permission policy.
//
// Roles live in chat_members.role ('owner' | 'admin' | 'member') and only mean something
// in regular groups. Member permissions live on chats.members_can_* columns.
// Global admins (users.is_admin) may do everything that applies to the chat kind.
//
// `evaluateChatAction` is pure so the whole policy table can be unit-tested;
// `createChatRoles(db)` adds the database lookups used by routes.

const ROLES = Object.freeze(['owner', 'admin', 'member']);
const ROLE_RANK = Object.freeze({ member: 0, admin: 1, owner: 2 });

const MEMBER_PERMISSION_COLUMNS = Object.freeze({
  edit_info: 'members_can_edit_info',
  add_members: 'members_can_add_members',
  pin: 'members_can_pin',
});

// Group policy. A value is either the list of roles allowed to perform the action, or
// { roles, memberPermission } where members are additionally allowed when the group
// permission is enabled.
const GROUP_POLICY = Object.freeze({
  edit_info: { roles: ['owner', 'admin'], memberPermission: 'edit_info' },
  add_members: { roles: ['owner', 'admin'], memberPermission: 'add_members' },
  pin: { roles: ['owner', 'admin'], memberPermission: 'pin' },
  remove_member: { roles: ['owner', 'admin'] },
  delete_any_message: { roles: ['owner', 'admin'] },
  close_any_poll: { roles: ['owner', 'admin'] },
  manage_invite: { roles: ['owner', 'admin'] },
  manage_pin_settings: { roles: ['owner', 'admin'] },
  manage_chatshot: { roles: ['owner', 'admin'] },
  manage_context_transform: { roles: ['owner', 'admin'] },
  manage_permissions: { roles: ['owner', 'admin'] },
  manage_admins: { roles: ['owner'] },
  transfer_ownership: { roles: ['owner'] },
  clear_history: { roles: ['owner'] },
  delete_chat: { roles: ['owner'] },
  leave: { roles: ['admin', 'member'] },
});

const CHAT_ACTIONS = Object.freeze(Object.keys(GROUP_POLICY));

// Actions whose outcome also depends on the target member.
const TARGETED_ACTIONS = new Set(['remove_member', 'manage_admins', 'transfer_ownership']);

function normalizeRole(value) {
  const role = String(value || '').trim().toLowerCase();
  return ROLES.includes(role) ? role : null;
}

function roleRank(role) {
  const normalized = normalizeRole(role);
  return normalized ? ROLE_RANK[normalized] : -1;
}

function flag(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return Number(value) !== 0;
}

function chatKind(chat) {
  if (!chat || typeof chat !== 'object') return null;
  if (flag(chat.is_notes, false)) return 'notes';
  if (flag(chat.is_document, false)) return 'document';
  const type = String(chat.type || '');
  if (type === 'group' || type === 'private' || type === 'general') return type;
  return null;
}

function memberPermissionsFromChat(chat) {
  const permissions = {};
  for (const [key, column] of Object.entries(MEMBER_PERMISSION_COLUMNS)) {
    permissions[key] = flag(chat?.[column], true);
  }
  return permissions;
}

// Pure policy check.
// input: {
//   chat,            // chats row (type, is_notes, is_document, created_by, members_can_*)
//   action,          // one of CHAT_ACTIONS
//   userId,          // acting user id
//   isGlobalAdmin,   // users.is_admin
//   role,            // acting user's chat_members.role, or null when not a member
//   targetUserId,    // for targeted actions
//   targetRole,      // target's chat_members.role, or null when not a member
// }
// Non-group chats (private, general, notes, document) have no roles. They keep the
// pre-roles rules: some actions are open to every member, some to the chat creator.
const NON_GROUP_MEMBER_ACTIONS = new Set(['pin', 'edit_info', 'add_members', 'manage_chatshot']);
const NON_GROUP_CREATOR_ACTIONS = new Set([
  'manage_pin_settings',
  'manage_context_transform',
  'close_any_poll',
  'clear_history',
  'delete_chat',
]);
const NON_GROUP_ADMIN_ONLY_ACTIONS = new Set(['delete_any_message']);

function evaluateNonGroupAction({ chat, kind, action, userId, isGlobalAdmin, isMember, targetUserId, targetRole }) {
  // The general chat is configured by global admins only; notes and general are never destroyed.
  if (kind === 'general' && action === 'edit_info') return isGlobalAdmin;
  if ((kind === 'general' || kind === 'notes') && (action === 'clear_history' || action === 'delete_chat')) return false;
  if (kind === 'private' && action === 'add_members') return false;
  const isCreator = Number(chat.created_by || 0) === userId;
  // Leaving / removing outside regular groups only applies to document chats; the creator stays.
  if (action === 'leave') return kind === 'document' && isMember && !isCreator;
  if (action === 'remove_member') {
    if (kind !== 'document' || !targetUserId || !targetRole || targetUserId === userId) return false;
    return isGlobalAdmin || (isMember && isCreator);
  }

  const known = NON_GROUP_MEMBER_ACTIONS.has(action)
    || NON_GROUP_CREATOR_ACTIONS.has(action)
    || NON_GROUP_ADMIN_ONLY_ACTIONS.has(action);
  if (!known) return false;
  if (isGlobalAdmin) return true;
  if (!isMember) return false;
  if (NON_GROUP_MEMBER_ACTIONS.has(action)) return true;
  if (NON_GROUP_CREATOR_ACTIONS.has(action)) return Number(chat.created_by || 0) === userId;
  return false;
}

function evaluateChatAction(input = {}) {
  const { chat, action } = input;
  if (!GROUP_POLICY[action]) return false;
  const kind = chatKind(chat);
  if (!kind) return false;

  const userId = Number(input.userId || 0);
  const isGlobalAdmin = Boolean(input.isGlobalAdmin);
  const role = normalizeRole(input.role);
  const isMember = Boolean(role);
  const targetUserId = Number(input.targetUserId || 0);
  const targetRole = normalizeRole(input.targetRole);

  if (kind !== 'group') {
    return evaluateNonGroupAction({ chat, kind, action, userId, isGlobalAdmin, isMember, targetUserId, targetRole });
  }

  // Regular group.
  if (TARGETED_ACTIONS.has(action)) {
    if (!targetUserId || !targetRole) return false;
    if (action === 'remove_member') {
      if (targetUserId === userId) return false; // leaving is the 'leave' action
      if (isGlobalAdmin) return true;
      if (!isMember || !GROUP_POLICY.remove_member.roles.includes(role)) return false;
      return roleRank(targetRole) < roleRank(role);
    }
    if (targetUserId === userId || targetRole === 'owner') return false;
    if (isGlobalAdmin) return true;
    return role === 'owner';
  }

  if (action === 'leave') {
    if (!isMember) return false;
    return role !== 'owner';
  }

  if (isGlobalAdmin) return true;
  if (!isMember) return false;

  const rule = GROUP_POLICY[action];
  if (rule.roles.includes(role)) return true;
  if (role === 'member' && rule.memberPermission) {
    return memberPermissionsFromChat(chat)[rule.memberPermission] === true;
  }
  return false;
}

function createChatRoles({ db }) {
  if (!db) throw new Error('createChatRoles requires db');

  const memberRoleStmt = db.prepare('SELECT role FROM chat_members WHERE chat_id=? AND user_id=?');
  const chatByIdStmt = db.prepare('SELECT * FROM chats WHERE id=?');
  const ownerStmt = db.prepare("SELECT user_id FROM chat_members WHERE chat_id=? AND role='owner' LIMIT 1");
  const membersWithRolesStmt = db.prepare('SELECT user_id, role FROM chat_members WHERE chat_id=?');

  function resolveChat(chatOrId) {
    if (chatOrId && typeof chatOrId === 'object') return chatOrId;
    const id = Number(chatOrId || 0);
    return id > 0 ? chatByIdStmt.get(id) || null : null;
  }

  function getMemberRole(chatId, userId) {
    const row = memberRoleStmt.get(Number(chatId || 0), Number(userId || 0));
    return row ? normalizeRole(row.role) || 'member' : null;
  }

  function getOwnerId(chatId) {
    const row = ownerStmt.get(Number(chatId || 0));
    return row ? Number(row.user_id) : null;
  }

  function getMemberRoles(chatId) {
    const roles = new Map();
    for (const row of membersWithRolesStmt.all(Number(chatId || 0))) {
      roles.set(Number(row.user_id), normalizeRole(row.role) || 'member');
    }
    return roles;
  }

  // can(chatOrId, user, action, { targetUserId })
  function can(chatOrId, user, action, options = {}) {
    const chat = resolveChat(chatOrId);
    if (!chat || !user) return false;
    const userId = Number(user.id || 0);
    if (!userId) return false;
    const targetUserId = Number(options.targetUserId || 0) || null;
    return evaluateChatAction({
      chat,
      action,
      userId,
      isGlobalAdmin: flag(user.is_admin, false),
      role: getMemberRole(chat.id, userId),
      targetUserId,
      targetRole: targetUserId ? getMemberRole(chat.id, targetUserId) : null,
    });
  }

  // Everything the viewer may do in the chat, for client payloads.
  function capabilitiesFor(chatOrId, user) {
    const chat = resolveChat(chatOrId);
    const result = {};
    const userId = Number(user?.id || 0);
    const role = chat && userId ? getMemberRole(chat.id, userId) : null;
    for (const action of CHAT_ACTIONS) {
      if (TARGETED_ACTIONS.has(action)) continue;
      result[action] = Boolean(chat && userId) && evaluateChatAction({
        chat,
        action,
        userId,
        isGlobalAdmin: flag(user.is_admin, false),
        role,
      });
    }
    // Whether the viewer may act on members at all (per-member checks still apply).
    result.manage_members = Boolean(chat && userId) && (
      flag(user.is_admin, false) || (chatKind(chat) === 'group' && (role === 'owner' || role === 'admin'))
    );
    result.manage_admins = Boolean(chat && userId) && chatKind(chat) === 'group'
      && (flag(user.is_admin, false) || role === 'owner');
    return result;
  }

  // Role, member permissions and capabilities for client payloads.
  function accessPayload(chatOrId, user) {
    const chat = resolveChat(chatOrId);
    if (!chat) return {};
    const userId = Number(user?.id || 0);
    return {
      my_role: chatKind(chat) === 'group' && userId ? getMemberRole(chat.id, userId) : null,
      member_permissions: memberPermissionsFromChat(chat),
      capabilities: capabilitiesFor(chat, user),
    };
  }

  return {
    accessPayload,
    can,
    capabilitiesFor,
    getMemberRole,
    getMemberRoles,
    getOwnerId,
    memberPermissionsFromChat,
  };
}

module.exports = {
  ROLES,
  ROLE_RANK,
  CHAT_ACTIONS,
  MEMBER_PERMISSION_COLUMNS,
  chatKind,
  createChatRoles,
  evaluateChatAction,
  memberPermissionsFromChat,
  normalizeRole,
  roleRank,
};
