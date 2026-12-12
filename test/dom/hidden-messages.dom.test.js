const test=require('node:test');
const assert=require('node:assert/strict');
const {createAppDom,loadBrowserScript}=require('../support/domHarness');

test('hidden tombstones persist across reload, reject late writes and remove cached quotes and gallery pages per user',async()=>{
  const dom=createAppDom();loadBrowserScript(dom,'public/js/messageCache.js');
  let cache=dom.window.messageCache;await cache.init(8731);
  const secret={id:501,chat_id:91,text:'private needle',file_type:'image',file_stored:'secret.png'};
  const reply={id:502,chat_id:91,text:'Reply',reply_to_id:501,reply_text:'private needle',reply_attachments:[{file_stored:'secret.png'}]};
  const forwarded={id:503,chat_id:92,text:'Independent copy',forwarded_from_message_id:501};
  await cache.writeWindow(91,[secret,reply]);await cache.upsertMessage(forwarded);
  await cache.writeMediaPage(91,{direction:'before',cursor:600,media:[secret]});
  await cache.applyHiddenMessages([{message_id:501,chat_id:91}],17);
  await cache.upsertMessage({...secret,text:'Late update'});await cache.patchMessage(91,501,{text:'Late reaction'});
  assert.deepEqual(Array.from(await cache.readLatest(91),m=>m.id),[502]);
  const clean=(await cache.readLatest(91))[0];assert.equal(clean.reply_hidden,true);assert.equal(clean.reply_text,undefined);assert.equal(clean.reply_attachments,undefined);
  assert.equal(await cache.readMediaPage(91,'before',600),null);
  assert.equal((await cache.readLatest(92))[0].text,'Independent copy');
  loadBrowserScript(dom,'public/js/messageCache.js');cache=dom.window.messageCache;await cache.init(8731);
  assert.equal(cache.isHidden(501),true);assert.deepEqual(Array.from(await cache.readLatest(91),m=>m.id),[502]);
  const requests=[];await cache.syncHiddenMessages(async url=>{requests.push(url);return {hidden:[],cursor:17,has_more:false};});
  assert.equal(requests[0],'/api/messages/hidden?after=17');
  await cache.init(8732);assert.equal(cache.isHidden(501),false);await cache.upsertMessage(secret);
  assert.equal((await cache.readLatest(91))[0].id,501);dom.window.close();
});

test('delete-for-me selection retains failed items, rejects offline mutations and removes only selected rows on success',async()=>{
  const dom=createAppDom(),win=dom.window,doc=win.document;
  loadBrowserScript(dom,'public/js/messageCache.js');await win.messageCache.init(8733);
  loadBrowserScript(dom,'public/js/app/messages/updates.js');
  doc.getElementById('messages').innerHTML='<div class="msg-row" data-msg-id="601"><div class="msg-bubble">One</div></div><div class="msg-row" data-msg-id="602"><div class="msg-bubble">Two</div></div>';
  const alerts=[],requests=[];let fail=true;
  win.BananzaDialogs={confirm:async()=>true,alert:async text=>alerts.push(text)};
  const controller=win.BananzaApp.messages.updates.createMessageUpdates({window:win,document:doc,messageCache:win.messageCache,state:{getCurrentChatId:()=>93},api:async(url,options)=>{requests.push({url,options});if(fail)throw Error('offline');return {chatId:93,messageIds:options.body.messageIds};}});
  controller.toggleMessageSelection(601);controller.toggleMessageSelection(602);
  assert.equal(doc.querySelectorAll('.message-selected').length,2);
  assert.equal(await controller.hideMessages([601,602]),false);assert.equal(doc.querySelectorAll('.message-selected').length,2);
  Object.defineProperty(win.navigator,'onLine',{configurable:true,value:false});
  assert.equal(await controller.hideMessages([601]),false);assert.equal(requests.length,1);
  Object.defineProperty(win.navigator,'onLine',{configurable:true,value:true});fail=false;
  assert.equal(await controller.hideMessages([601]),true);
  assert.equal(doc.querySelector('[data-msg-id="601"]'),null);assert.ok(doc.querySelector('[data-msg-id="602"]'));
  assert.equal(win.messageCache.isHidden(601),true);assert.equal(win.messageCache.isHidden(602),false);assert.equal(alerts.length,2);
  dom.window.close();
});
