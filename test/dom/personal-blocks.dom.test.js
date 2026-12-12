const test=require('node:test');
const assert=require('node:assert/strict');
const {createAppDom,loadAppRuntimeScripts}=require('../support/domHarness');
const {waitFor}=require('../support/scenario');

test('contact controls block, show the blocked list, unblock and preserve state when saving fails',async t=>{
  const dom=createAppDom();t.after(()=>dom.window.close());loadAppRuntimeScripts(dom);
  const w=dom.window,d=w.document;let blocked=false,fail=false;
  const user={id:2,display_name:'Bob'},chat={id:1,private_user:user,contact_unavailable:false};
  const controller=w.BananzaApp.settings.modal.createSettingsModal({window:w,document:d,getCurrentUser:()=>({id:1}),
    modals:{open:id=>d.getElementById(id).classList.remove('hidden')},
    actions:{getCurrentChat:()=>chat,refreshChats:async()=>{chat.contact_unavailable=blocked;}},
    api:async(url,options={})=>{
      if(fail)throw Error('offline');
      if(url==='/api/blocks')return {users:blocked?[user]:[]};
      if(options.method==='PUT')blocked=true;
      if(options.method==='DELETE')blocked=false;
      return {blocked_by_me:blocked};
    }});
  controller.bindEvents();await controller.openPersonalContact(user);
  assert.equal(d.getElementById('personalContactAction').disabled,false);
  await controller.changePersonalContact();assert.equal(blocked,true);
  assert.equal(d.querySelector('.input-area').inert,true);
  assert.equal(d.getElementById('contactUnavailableNotice').classList.contains('hidden'),false);
  await controller.openBlockedUsers();
  const unblock=d.querySelector('[data-blocked-user-id="2"]');assert.ok(unblock);
  unblock.click();await waitFor(()=>assert.equal(d.querySelector('[data-blocked-user-id="2"]'),null));
  assert.equal(blocked,false);assert.equal(d.querySelector('.input-area').inert,false);
  await controller.openPersonalContact(user);fail=true;await controller.changePersonalContact();
  assert.equal(blocked,false);assert.equal(d.getElementById('personalContactAction').disabled,false);
  assert.match(d.getElementById('personalContactStatus').textContent,/offline/);
});
