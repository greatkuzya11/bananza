const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const path=require('node:path');
const {createSandbox}=require('../support/runtimeSandbox');
const {createBasicChatScenario}=require('../support/scenario');
const {createSession,waitForSocketMessage}=require('../support/api');
let sandbox,scenario;
test.before(async()=>{
  sandbox=await createSandbox({name:'personal-blocks',env:{LIVEKIT_WS_URL:'ws://127.0.0.1:7880',LIVEKIT_API_KEY:'devkey',LIVEKIT_API_SECRET:'devsecret'}});
  scenario=await createBasicChatScenario(sandbox.baseUrl);
});
test.after(async()=>await sandbox?.stop());

test('personal blocks reject all private send paths in both directions while history and groups remain available',async()=>{
  const {admin,bob,privateChat,groupChat}=scenario;
  const {data:message}=await admin.request(`/api/chats/${privateChat.id}/messages`,{method:'POST',json:{text:'Existing history'}});
  const {data:groupMessage}=await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Forward source'}});
  await createSession(sandbox.baseUrl).request(`/api/blocks/${admin.user.id}`,{method:'PUT',expectedStatus:401});
  await bob.request(`/api/blocks/${bob.user.id}`,{method:'PUT',expectedStatus:400});
  await bob.request(`/api/blocks/${admin.user.id}`,{method:'PUT'});
  try {
    assert.deepEqual((await bob.request('/api/blocks')).data.users.map(u=>u.id),[admin.user.id]);
    assert.equal((await admin.request('/api/blocks')).data.users.length,0);
    for (const sender of [admin,bob]) {
      for (const route of ['messages','voice-message','video-note','calls']) {
        const rejected=await sender.request(`/api/chats/${privateChat.id}/${route}`,{method:'POST',json:{text:'Do not deliver'},expectedStatus:403});
        assert.equal(rejected.data.code,'CONTACT_UNAVAILABLE');
        assert.equal(rejected.data.error,'Contact is unavailable');
      }
      const forward=await sender.request(`/api/messages/${groupMessage.id}/forward`,{method:'POST',json:{targetChatId:privateChat.id},expectedStatus:403});
      assert.equal(forward.data.code,'CONTACT_UNAVAILABLE');
      await sender.request(`/api/chats/${privateChat.id}/messages`);
      await sender.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Shared group content'}});
    }
    await admin.request(`/api/messages/${message.id}`,{method:'PATCH',json:{text:'Changed'},expectedStatus:403});
    await admin.request(`/api/messages/${message.id}/reactions`,{method:'POST',json:{emoji:'ok'},expectedStatus:403});
    await admin.request('/api/chats/private',{method:'POST',json:{targetUserId:bob.user.id},expectedStatus:403});
    const listed=(await admin.request('/api/chats')).data;
    assert.equal(listed.find(c=>c.id===privateChat.id).contact_unavailable,true);
    assert.equal(listed.find(c=>c.id===groupChat.id).contact_unavailable,false);
    await admin.request(`/api/messages/${message.id}`,{method:'DELETE'});
  } finally {await bob.request(`/api/blocks/${admin.user.id}`,{method:'DELETE'});}
  await admin.request(`/api/chats/${privateChat.id}/messages`,{method:'POST',json:{text:'Explicit new send'}});
});

test('blocking ends a private call and revokes its join path without ending a shared group call',async()=>{
  const {admin,bob,carol,privateChat,groupChat}=scenario;
  await admin.request('/api/admin/call-settings',{method:'PUT',json:{calls_enabled:true,allow_private_calls:true,allow_group_calls:true}});
  const {data:direct}=await admin.request(`/api/chats/${privateChat.id}/calls`,{method:'POST',json:{mediaKind:'voice'},expectedStatus:201});
  const {data:group}=await carol.request(`/api/chats/${groupChat.id}/calls`,{method:'POST',json:{mediaKind:'voice'},expectedStatus:201});
  const policyDb=new Database(path.join(sandbox.appDir,'bananza.db'));
  try {policyDb.prepare(`INSERT INTO user_notification_settings(user_id,push_enabled) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET push_enabled=1`).run(admin.user.id);} finally {policyDb.close();}
  const callPolicy=async()=>(await admin.request('/api/push/delivery-policy',{searchParams:{chatId:privateChat.id,callId:direct.call.id,type:'calls'}})).data;
  assert.equal((await callPolicy()).allowed,true);
  const ws=await admin.openWebSocket();
  try {
    const ended=waitForSocketMessage(ws,m=>m.type==='call_ended' && m.call?.id===direct.call.id);
    await bob.request(`/api/blocks/${admin.user.id}`,{method:'PUT'});
    assert.equal((await ended).reason,'contact_unavailable');
    assert.equal((await callPolicy()).allowed,false);
    const db=new Database(path.join(sandbox.appDir,'bananza.db'),{readonly:true});
    try {
      assert.equal(db.prepare('SELECT status FROM call_sessions WHERE id=?').get(direct.call.id).status,'ended');
      assert.equal(db.prepare('SELECT status FROM call_sessions WHERE id=?').get(group.call.id).status,'active');
    } finally {db.close();}
    await admin.request(`/api/calls/${direct.call.id}/token`,{method:'POST',expectedStatus:403});
    await bob.request(`/api/calls/${direct.call.id}/joined`,{method:'POST',expectedStatus:403});
  } finally {
    ws.close();await bob.request(`/api/blocks/${admin.user.id}`,{method:'DELETE'});
    await carol.request(`/api/calls/${group.call.id}/end`,{method:'POST'});
  }
});

test('block changes synchronize own devices, hide presence and suppress group alerts only for the blocked pair',async()=>{
  const {admin,bob,carol,groupChat}=scenario;
  const own=await bob.openWebSocket(),other=await carol.openWebSocket(),actor=await admin.openWebSocket();
  try {
    const changed=waitForSocketMessage(own,m=>m.type==='personal_blocks_updated');
    await bob.request(`/api/blocks/${admin.user.id}`,{method:'PUT'});await changed;
    for (const [viewer,subject] of [[bob,admin],[admin,bob]]) {
      const presence=(await viewer.request('/api/presence')).data.presence.find(p=>p.user_id===subject.user.id);
      assert.equal(presence.online,null);assert.equal(presence.last_seen_at,null);
    }
    const suppressed=waitForSocketMessage(own,m=>m.type==='message' && m.message?.text==='Visible without alert');
    const normal=waitForSocketMessage(other,m=>m.type==='message' && m.message?.text==='Visible without alert');
    await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Visible without alert'}});
    assert.equal((await suppressed).suppress_alerts,true);
    assert.equal((await normal).suppress_alerts,false);
    await admin.request(`/api/chats/${groupChat.id}/members`,{method:'POST',json:{userId:bob.user.id},expectedStatus:403});
    await admin.request('/api/chats',{method:'POST',json:{type:'group',name:'Unwanted invite',memberIds:[bob.user.id]},expectedStatus:403});
  } finally {
    own.close();other.close();actor.close();await bob.request(`/api/blocks/${admin.user.id}`,{method:'DELETE'});
  }
});


test('push policy suppresses every alert from a blocked actor with enabled notification settings',async()=>{
  const {admin,bob,carol,groupChat}=scenario;
  const db=new Database(path.join(sandbox.appDir,'bananza.db'));
  try {db.prepare(`INSERT INTO user_notification_settings(user_id,push_enabled) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET push_enabled=1`).run(bob.user.id);} finally {db.close();}
  await bob.request(`/api/blocks/${admin.user.id}`,{method:'PUT'});
  try {
    for(const type of ['messages','mentions','reactions','pins','calls']) {
      const policy=async actorId=>(await bob.request('/api/push/delivery-policy',{searchParams:{chatId:groupChat.id,type,actorId}})).data;
      assert.equal((await policy(admin.user.id)).allowed,false);
      assert.equal((await policy(carol.user.id)).allowed,true);
    }
  } finally {await bob.request(`/api/blocks/${admin.user.id}`,{method:'DELETE'});}
});
