const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const path=require('node:path');
const {createSandbox}=require('../support/runtimeSandbox');
const {createBasicChatScenario}=require('../support/scenario');
const {createSession,waitForSocketMessage}=require('../support/api');
let sandbox,scenario;
test.before(async()=>{sandbox=await createSandbox({name:'hidden-messages'});scenario=await createBasicChatScenario(sandbox.baseUrl);});
test.after(async()=>await sandbox?.stop());

test('delete for me filters paginated history, quotes, pins, search, gallery, previews, unread and export without deleting shared content',async()=>{
  const {admin,bob,groupChat,privateChat}=scenario;
  const send=async(text,extra={})=>(await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text,...extra}})).data;
  const image=await admin.uploadPngFile('hide-needle.png');
  const older=await send('Visible older');
  const secret=await send('hide-needle',{fileId:image.id});
  const reply=await send('Visible reply',{replyToId:secret.id});
  const latest=await send('hide-needle latest');
  await admin.request(`/api/messages/${secret.id}/pin`,{method:'POST'});
  const copy=(await bob.request(`/api/messages/${secret.id}/forward`,{method:'POST',json:{targetChatId:privateChat.id}})).data;
  const db=new Database(path.join(sandbox.appDir,'bananza.db'),{readonly:true});
  const beforeRead=db.prepare('SELECT last_read_id FROM chat_members WHERE chat_id=? AND user_id=?').get(groupChat.id,bob.user.id).last_read_id;
  await bob.request(`/api/chats/${groupChat.id}/messages/hide`,{method:'POST',json:{messageIds:[secret.id,latest.id]}});
  assert.equal(db.prepare('SELECT last_read_id FROM chat_members WHERE chat_id=? AND user_id=?').get(groupChat.id,bob.user.id).last_read_id,beforeRead);
  assert.equal(db.prepare('SELECT is_deleted FROM messages WHERE id=?').get(secret.id).is_deleted,0);
  assert.ok(db.prepare('SELECT 1 FROM files WHERE id=?').get(image.id));db.close();
  for (const suffix of ['',`?before=${latest.id+1}`,`?after=${older.id-1}`,`?anchor=${secret.id}`]) {
    const data=(await bob.request(`/api/chats/${groupChat.id}/messages${suffix}`)).data;
    assert.ok(!data.messages.some(m=>[secret.id,latest.id].includes(m.id)));
    const quoted=data.messages.find(m=>m.id===reply.id);
    if(quoted){assert.equal(quoted.reply_hidden,true);assert.equal(quoted.reply_text,undefined);}
  }
  const page=(await bob.request(`/api/chats/${groupChat.id}/messages?before=${latest.id+1}&limit=1&meta=1`)).data;
  assert.equal(page.messages[0].id,reply.id);assert.equal(page.has_more_after,false);
  const first=(await bob.request(`/api/chats/${groupChat.id}/messages?after=${older.id}&limit=1&meta=1`)).data;
  assert.equal(first.messages[0].id,reply.id);
  for(const scope of [`&chatId=${groupChat.id}`,'']) {
    const results=(await bob.request(`/api/messages/search?q=hide-needle${scope}`)).data;
    assert.ok(!results.some(m=>m.id===secret.id||m.id===latest.id));
  }
  assert.equal((await bob.request(`/api/chats/${groupChat.id}/media`)).data.media.length,0);
  assert.ok(!(await bob.request(`/api/chats/${groupChat.id}/pins`)).data.pins.some(p=>p.message_id===secret.id));
  const chat=(await bob.request('/api/chats')).data.find(c=>c.id===groupChat.id);
  assert.equal(chat.last_message_id,reply.id);assert.equal(chat.last_text,'Visible reply');
  const allVisible=(await bob.request(`/api/chats/${groupChat.id}/messages`)).data.messages;
  assert.equal(chat.unread_count,allVisible.filter(m=>m.user_id!==bob.user.id&&m.id>beforeRead).length);
  const exported=(await bob.request(`/api/chats/${groupChat.id}/export`)).data.messages;
  assert.ok(!JSON.stringify(exported).includes('hide-needle'));
  const other=(await admin.request(`/api/chats/${groupChat.id}/messages`)).data.messages;
  assert.ok(other.some(m=>m.id===secret.id));assert.equal(other.find(m=>m.id===reply.id).reply_text,'hide-needle');
  const copies=(await bob.request(`/api/chats/${privateChat.id}/messages`)).data.messages;
  assert.ok(copies.some(m=>m.text==='hide-needle'&&m.attachments.length>0));
  for(const route of ['jump-target','poll-voters']) await bob.request(`/api/messages/${secret.id}/${route}`,{expectedStatus:404});
  await bob.request(`/api/messages/${secret.id}/forward`,{method:'POST',json:{targetChatId:privateChat.id},expectedStatus:404});
  assert.ok(copy);
});

test('hiding is authenticated, atomic, idempotent and only synchronized to the deleting user; later updates stay hidden',async()=>{
  const {admin,bob,carol,groupChat,privateChat}=scenario;
  const message=(await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Realtime hidden'}})).data;
  const outside=(await admin.request(`/api/chats/${privateChat.id}/messages`,{method:'POST',json:{text:'Wrong chat'}})).data;
  const url=`/api/chats/${groupChat.id}/messages/hide`;
  await createSession(sandbox.baseUrl).request(url,{method:'POST',json:{messageIds:[message.id]},expectedStatus:401});
  await carol.request(`/api/chats/${privateChat.id}/messages/hide`,{method:'POST',json:{messageIds:[outside.id]},expectedStatus:403});
  await bob.request(url,{method:'POST',json:{messageIds:[message.id,outside.id]},expectedStatus:404});
  assert.ok((await bob.request(`/api/chats/${groupChat.id}/messages`)).data.messages.some(m=>m.id===message.id));
  const own=await bob.openWebSocket(),other=await carol.openWebSocket();
  const ownEvents=[],otherEvents=[];own.on('message',raw=>ownEvents.push(JSON.parse(raw)));other.on('message',raw=>otherEvents.push(JSON.parse(raw)));
  try {
    const changed=waitForSocketMessage(own,m=>m.type==='messages_hidden');
    await bob.request(url,{method:'POST',json:{messageIds:[message.id]}});
    assert.deepEqual((await changed).messageIds,[message.id]);
    const feed=(await bob.request('/api/messages/hidden')).data;
    assert.ok(feed.hidden.some(m=>m.message_id===message.id));
    await bob.request(url,{method:'POST',json:{messageIds:[message.id]}});
    assert.equal((await bob.request(`/api/messages/hidden?after=${feed.cursor}`)).data.hidden.length,0);
    const edited=waitForSocketMessage(other,m=>m.type==='message_updated'&&m.message?.id===message.id);
    await admin.request(`/api/messages/${message.id}`,{method:'PATCH',json:{text:'Late edit'}});await edited;
    await admin.request(`/api/messages/${message.id}/reactions`,{method:'POST',json:{emoji:'👍'}});
    // A following delivered message is a barrier for previous websocket sends.
    const barrier=waitForSocketMessage(own,m=>m.type==='message'&&m.message?.text==='Barrier');
    await admin.request(`/api/chats/${groupChat.id}/messages`,{method:'POST',json:{text:'Barrier'}});await barrier;
    assert.ok(!otherEvents.some(m=>m.type==='messages_hidden'));
    assert.ok(!ownEvents.some(m=>m.message?.id===message.id||m.messageId===message.id));
    const policy=(await bob.request(`/api/push/delivery-policy?chatId=${groupChat.id}&type=message&messageId=${message.id}`)).data;
    assert.equal(policy.allowed,false);
  } finally {own.close();other.close();}
});

