const test = require('node:test');
const assert = require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const { createAppDom, loadAppRuntimeScripts }=require('../support/domHarness');
const { repoRoot }=require('../support/paths');

test('mute dialog applies a batch, retains failures and validates custom dates',async t=>{
  const dom=createAppDom();t.after(()=>dom.window.close());loadAppRuntimeScripts(dom);
  const w=dom.window,d=w.document,patched=[],completed=[],requests=[];
  const controller=w.BananzaApp.settings.notifications.createNotificationSettings({window:w,document:d,
    api:async(url,options)=>{requests.push([url,options.body]);if(url.includes('/2/'))throw Error('offline');return {preferences:{mute_until:'forever'}};},
    actions:{openModal:id=>d.getElementById(id).classList.remove('hidden'),patchChat:(...args)=>patched.push(args)}});
  controller.bindEvents();controller.openChatMuteDialog([1,2],ids=>completed.push(...ids));
  d.getElementById('chatMuteDuration').value='forever';await controller.applyChatMute();
  assert.deepEqual(completed,[1]);assert.equal(patched.length,1);assert.equal(requests.length,2);
  await controller.applyChatMute();assert.equal(requests.length,3);assert.ok(requests[2][0].includes('/2/'));
  controller.openChatMuteDialog([1]);d.getElementById('chatMuteDuration').value='custom';
  await controller.applyChatMute();assert.equal(requests.length,3);assert.ok(d.getElementById('chatMuteStatus').textContent);
});

test('mute gates incoming, mention and pin sound without overriding sound switches',t=>{
  const dom=createAppDom();t.after(()=>dom.window.close());loadAppRuntimeScripts(dom);
  const w=dom.window;let chat={sounds_enabled:1,mute_until:'forever'};
  const controller=w.BananzaApp.settings.sound.createSoundSettings({window:w,document:w.document,actions:{getChatById:()=>chat}});
  for(const key of ['isChatIncomingSoundEnabled','isMentionSoundEnabled','isPinSoundEnabled'])assert.equal(controller[key](1),false);
  chat={sounds_enabled:1,mute_until:new Date(Date.now()-1).toISOString()};
  assert.equal(controller.isMentionSoundEnabled(1),true);
  chat.sounds_enabled=0;assert.equal(controller.isMentionSoundEnabled(1),false);
});

test('service worker rechecks delayed push and suppresses it after mute or when policy cannot be verified',async()=>{
  const listeners={},shown=[],requests=[];let policy={allowed:false,silent:false},offline=false;
  const context={URL,URLSearchParams,Date,fetch:async(url)=>{requests.push(url);if(offline)throw Error('offline');return {ok:true,json:async()=>policy};},
    self:{addEventListener:(type,fn)=>listeners[type]=fn,clients:{matchAll:async()=>[]},registration:{showNotification:async(...args)=>shown.push(args)}}};
  vm.runInNewContext(fs.readFileSync(path.join(repoRoot,'public/sw.js'),'utf8'),context);
  const push=()=>new Promise((resolve,reject)=>listeners.push({data:{json:()=>({chatId:1,notification_type:'mentions',sent_at:'2026-01-01T00:00:00Z',title:'New'})},waitUntil:p=>p.then(resolve,reject)}));
  await push();assert.equal(shown.length,0);assert.ok(requests[0].includes('/api/push/delivery-policy?'));
  policy={allowed:true,silent:true};await push();assert.equal(shown.length,1);assert.equal(shown[0][1].silent,true);
  offline=true;await push();assert.equal(shown.length,1);
});


test('one expiry timer removes the mute badge and stops when no deadline remains',t=>{
  const dom=createAppDom();t.after(()=>dom.window.close());loadAppRuntimeScripts(dom);
  const w=dom.window;let now=Date.now();w.Date.now=()=>now;
  const timers=[];w.setTimeout=(fn,delay)=>{timers.push({fn,delay});return timers.length;};w.clearTimeout=()=>{};
  const store=w.BananzaApp.chatList.store.createChatListStore();
  store.setChats([{id:1,type:'group',name:'Timed',mute_until:new Date(now+1000).toISOString()}]);
  const renderer=w.BananzaApp.chatList.render.createChatListRenderer({window:w,document:w.document,store});
  renderer.renderChatList();
  assert.ok(w.document.querySelector('.chat-item-muted-indicator'));
  assert.equal(timers.length,1);assert.equal(timers[0].delay,1001);
  now+=1001;timers[0].fn();
  assert.equal(w.document.querySelector('.chat-item-muted-indicator'),null);
  assert.equal(timers.length,1,'no recurring timer remains');
});


test('forced call notifications still verify current blocking and call lifecycle policy',async()=>{
  const listeners={},shown=[],requests=[];
  const context={URL,URLSearchParams,Date,fetch:async(url)=>{requests.push(url);return {ok:true,json:async()=>({allowed:false})};},
    self:{addEventListener:(type,fn)=>listeners[type]=fn,clients:{matchAll:async()=>[]},registration:{showNotification:async(...args)=>shown.push(args)}}};
  vm.runInNewContext(fs.readFileSync(path.join(repoRoot,'public/sw.js'),'utf8'),context);
  await new Promise((resolve,reject)=>listeners.push({data:{json:()=>({chatId:1,callId:4,type:'call_invite',actorId:7,notification_type:'calls',forceShow:true,title:'Call'})},waitUntil:p=>p.then(resolve,reject)}));
  assert.equal(shown.length,0);assert.ok(requests[0].includes('callId=4'));assert.ok(requests[0].includes('actorId=7'));
});
