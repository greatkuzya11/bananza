const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppDom, loadAppRuntimeScripts } = require('../support/domHarness');

test('privacy controls load, save, report failure and receive changes from another device', async t => {
  const dom = createAppDom(); t.after(()=>dom.window.close());
  loadAppRuntimeScripts(dom);
  const w=dom.window,d=w.document;
  let prefs={online_visibility:'contacts',last_seen_visibility:'nobody'},fail=false;
  const modal=w.BananzaApp.settings.modal.createSettingsModal({
    window:w,document:d,modals:{open:id=>d.getElementById(id).classList.remove('hidden')},
    api:async (url,options={})=>{
      assert.equal(url,'/api/privacy');
      if(fail) throw new Error('offline');
      if(options.method==='PUT') prefs=options.body;
      return prefs;
    }
  });
  modal.bindEvents(); await modal.openPrivacyModal();
  assert.equal(d.getElementById('privacyOnline').value,'contacts');
  d.getElementById('privacyOnline').value='nobody';
  d.getElementById('privacySave').click();
  await new Promise(resolve=>w.setTimeout(resolve,0));
  assert.equal(prefs.online_visibility,'nobody');
  w.dispatchEvent(new w.CustomEvent('bananza:privacy-updated',{detail:{online_visibility:'everyone',last_seen_visibility:'contacts'}}));
  assert.equal(d.getElementById('privacyOnline').value,'everyone');
  fail=true; d.getElementById('privacySave').click();
  await new Promise(resolve=>w.setTimeout(resolve,0));
  assert.ok(d.getElementById('privacyStatus').textContent);
  assert.equal(d.getElementById('privacySave').disabled,false);
});

test('a complete presence snapshot revokes cached visibility and distinguishes hidden from offline', t => {
  const dom=createAppDom();t.after(()=>dom.window.close());loadAppRuntimeScripts(dom);
  const root=dom.window.BananzaApp;
  const store=root.chatList.store.createChatListStore();
  store.setOnlineUsers([2]);store.setPresenceSnapshot([{user_id:2,online:true,last_seen_at:null}]);
  assert.equal(store.getPresence(2).online,true);
  store.setPresenceSnapshot([{user_id:2,online:null,last_seen_at:null}]);store.setOnlineUsers([]);
  assert.equal(store.getPresence(2).online,null);
  const describe=root.chatList.presence.describePresence;
  assert.notEqual(describe(store.getPresence(2)),describe({online:false}));
  store.clearPresence();assert.equal(store.getPresence(2).last_seen_at,null);
});
