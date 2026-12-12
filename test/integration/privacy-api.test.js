const test = require('node:test');
const assert = require('node:assert/strict');
const { before, after } = test;
const { createSandbox } = require('../support/runtimeSandbox');
const { createSession, makeUser, waitForSocketMessage } = require('../support/api');
const { createBasicChatScenario, waitFor } = require('../support/scenario');
let sandbox, scenario;
const sockets = [];
before(async () => {
  sandbox = await createSandbox({ name: 'privacy-api' });
  scenario = await createBasicChatScenario(sandbox.baseUrl);
});
after(async () => { sockets.forEach(s => s.close()); await sandbox?.stop(); });

test('presence API is authenticated and unrelated general-room members cannot see online status', async () => {
  const { admin, bob } = scenario;
  const stranger = createSession(sandbox.baseUrl);
  await stranger.register(makeUser('stranger'));
  const socket = await bob.openWebSocket(); sockets.push(socket);
  await createSession(sandbox.baseUrl).request('/api/presence',{expectedStatus:401});
  const known = (await admin.request('/api/presence')).data;
  assert.ok(known.userIds.includes(bob.user.id));
  const unknown = (await stranger.request('/api/presence')).data;
  assert.equal(unknown.presence.find(p=>p.user_id===bob.user.id).online,null);
  assert.ok(!unknown.userIds.includes(bob.user.id));
  const directory = (await stranger.request('/api/users')).data;
  assert.equal(directory.find(u=>u.id===bob.user.id).online,null);
  socket.close();
});

test('settings invalidate other devices and existing observers without a reconnect', async () => {
  const { admin, bob } = scenario;
  const observer = await admin.openWebSocket(); sockets.push(observer);
  const own = await bob.openWebSocket(); sockets.push(own);
  const update = waitForSocketMessage(observer,m=>m.type==='online' && m.presence?.find(p=>p.user_id===bob.user.id)?.online===null);
  const ownUpdate = waitForSocketMessage(own,m=>m.type==='privacy_updated');
  await bob.request('/api/privacy',{method:'PUT',json:{online_visibility:'nobody'}});
  await update; await ownUpdate;
  assert.equal((await admin.request('/api/users')).data.find(u=>u.id===bob.user.id).online,null);
  await bob.request('/api/privacy',{method:'PUT',json:{online_visibility:'bad'},expectedStatus:400});
  await bob.request('/api/privacy',{method:'PUT',json:{online_visibility:'contacts'}});
  observer.close(); own.close();
});

test('last seen is stored only after the final device disconnects and is permission filtered', async () => {
  const { admin, carol } = scenario;
  await carol.request('/api/privacy',{method:'PUT',json:{online_visibility:'contacts',last_seen_visibility:'contacts'}});
  const one = await carol.openWebSocket(), two = await carol.openWebSocket(); sockets.push(one,two);
  one.close();
  assert.equal((await admin.request('/api/presence')).data.presence.find(p=>p.user_id===carol.user.id).online,true);
  two.close();
  await waitFor(async () => {
    const p=(await admin.request('/api/presence')).data.presence.find(p=>p.user_id===carol.user.id);
    assert.equal(p.online,false); assert.ok(p.last_seen_at);
  });
  await carol.request('/api/privacy',{method:'PUT',json:{online_visibility:'nobody',last_seen_visibility:'nobody'}});
  const p=(await admin.request('/api/presence')).data.presence.find(p=>p.user_id===carol.user.id);
  assert.deepEqual(p,{user_id:carol.user.id,online:null,last_seen_at:null});
  const directory=(await admin.request('/api/admin/users')).data.find(user=>user.id===carol.user.id);
  assert.equal(directory.last_activity,null);assert.equal(directory.online,null);assert.equal(directory.last_seen_at,null);
});
