const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const path = require('node:path');
const { createSandbox } = require('../support/runtimeSandbox');
const { createBasicChatScenario } = require('../support/scenario');
const { createSession, waitForSocketMessage } = require('../support/api');
let sandbox, scenario;
test.before(async()=>{sandbox=await createSandbox({name:'mute-api'});scenario=await createBasicChatScenario(sandbox.baseUrl);});
test.after(async()=>await sandbox?.stop());

test('mute preferences are authenticated, isolated per member and synchronize other devices',async()=>{
  const {bob,admin,groupChat}=scenario;
  const url=`/api/chats/${groupChat.id}/preferences`;
  await createSession(sandbox.baseUrl).request(url,{method:'PUT',json:{mute_action:'hour'},expectedStatus:401});
  const ws=await bob.openWebSocket();
  try {
    const changed=waitForSocketMessage(ws,m=>m.type==='chat_preferences_updated');
    const response=await bob.request(url,{method:'PUT',json:{mute_action:'hour',notify_enabled:false,sounds_enabled:false}});
    const prefs=response.data.preferences;
    assert.ok(Date.parse(prefs.mute_until)>Date.now()+3590000);
    assert.equal(prefs.muted,true);
    assert.deepEqual((await changed).preferences,prefs);
    assert.equal((await admin.request(url)).data.preferences.mute_until,null);
    const chats=(await bob.request('/api/chats')).data;
    assert.equal(chats.find(c=>c.id===groupChat.id).mute_until,prefs.mute_until);
    const cleared=(await bob.request(url,{method:'PUT',json:{mute_action:'off'}})).data.preferences;
    assert.equal(cleared.mute_until,null);
    assert.equal(cleared.notify_enabled,false);
    assert.equal(cleared.sounds_enabled,false);
    await bob.request(url,{method:'PUT',json:{mute_action:'custom',until:'past'},expectedStatus:400});
  } finally {ws.close();}
});

test('delivery policy filters every chat alert, permits separately configured calls and rejects delayed alerts',async()=>{
  const {bob,groupChat}=scenario;
  const db=new Database(path.join(sandbox.appDir,'bananza.db'));
  try {
    db.prepare(`INSERT INTO user_notification_settings(user_id,push_enabled) VALUES(?,1)
      ON CONFLICT(user_id) DO UPDATE SET push_enabled=1`).run(bob.user.id);
    const url=`/api/chats/${groupChat.id}/preferences`;
    await bob.request(url,{method:'PUT',json:{notify_enabled:true,mute_action:'forever'}});
    const policy=async(type,extra={})=>(await bob.request('/api/push/delivery-policy',{searchParams:{chatId:groupChat.id,type,...extra}})).data;
    for (const type of ['messages','mentions','reactions','pins']) assert.equal((await policy(type)).allowed,false);
    assert.equal((await policy('calls')).allowed,true);
    await bob.request(url,{method:'PUT',json:{mute_action:'off'}});
    assert.equal((await policy('mentions')).allowed,true);
    assert.equal((await policy('messages')).silent,true,'disabled sound stays disabled');
    assert.equal((await policy('messages',{sentAt:'2020-01-01T00:00:00Z'})).allowed,false);
    const anonymous=createSession(sandbox.baseUrl);
    await anonymous.request('/api/push/delivery-policy',{expectedStatus:401});
    anonymous.headers.Cookie=`bz_sid=${bob.token}`;
    const cookieResult=await anonymous.request('/api/push/delivery-policy',{searchParams:{chatId:groupChat.id,type:'messages'}});
    assert.equal(cookieResult.data.allowed,true);
    assert.equal(cookieResult.headers['cache-control'],'no-store');
  } finally {db.close();}
});


test('live delivery remains visible but carries authoritative per-recipient suppression flags',async()=>{
  const {admin,bob,groupChat}=scenario;
  const ws=await bob.openWebSocket();
  try {
    await bob.request(`/api/chats/${groupChat.id}/preferences`,{method:'PUT',json:{mute_action:'forever'}});
    const received=waitForSocketMessage(ws,m=>m.type==='message' && m.message?.text==='Quiet live message');
    await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Quiet live message'}});
    const packet=await received;
    assert.equal(packet.suppress_alerts,true);
    assert.equal(packet.suppress_notifications,true);
    assert.equal(packet.suppress_sound,true);
    assert.equal(packet.message.text,'Quiet live message');
  } finally {ws.close();}
});
