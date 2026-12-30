const {test,expect,getTestClientHeaders}=require('./fixtures');
const {installMediaMocks,makeUser,createApiSession,loginViaUi}=require('./helpers');

async function player(page,tag) {
  const api=createApiSession(),user=makeUser(tag);
  await api.register(user);
  await installMediaMocks(page);
  return {api,user};
}
const club=p=>p.frameLocator('.pool-frame');
const select=(p,id)=>p.locator('#chatList [data-chat-id="'+id+'"]').first().click();
const fullscreen=p=>p.evaluate(()=>!!document.fullscreenElement);
async function open(p){
  await p.locator('#chatInfoBtn').click();
  await p.locator('#poolAction').click();
  await p.locator('[data-game=billiards]').click();
  await expect(club(p).locator('.lobby-main')).toBeVisible();
  expect(await fullscreen(p)).toBe(false);
  await club(p).locator('.lobby-main').click();
}
test('pool invitation, synchronized stroke, collapse, chat and exit',async({page,browser},info)=>{
  const peer=await browser.newPage({viewport:page.viewportSize(),extraHTTPHeaders:getTestClientHeaders(info)});
  const a=await player(page,'poolA'),b=await player(peer,'poolB');
  const chat=(await a.api.request('/api/chats/private',{method:'POST',json:{targetUserId:b.api.user.id}})).data;
  await loginViaUi(page,a.user);await loginViaUi(peer,b.user);
  await select(page,chat.id);await select(peer,chat.id);
  await open(page);
  await expect(club(page).locator('.hero-roster')).toHaveCount(0);
  await club(page).locator('.pool-moves button').last().click();
  await club(page).locator('.dialog-body>.gold-button').click();
  await expect(peer.locator('.pool-card time')).toHaveText(/^[0-2]:[0-5][0-9]$/);
  const ball=p=>p.locator('#chatList [data-chat-id="'+chat.id+'"] .pool-icon').first();
  await expect(ball(page)).toHaveAttribute('data-pool-status','pending');
  await expect(ball(peer)).toHaveAttribute('data-pool-status','incoming');
  await expect(ball(peer)).toHaveCSS('animation-name','poolInvitePulse');
  await peer.locator('.pool-dismiss').click();
  await expect(ball(peer)).toHaveAttribute('data-pool-status','incoming');
  await expect(peer.locator('.pool-card')).toHaveCount(0);
  await peer.locator('#poolBar button').click();
  await peer.locator('.pool-special').selectOption('dron');
  await peer.locator('.pool-card .btn-primary').click();
  for(const p of [page,peer]){
    await expect(club(p).locator('canvas')).toBeVisible();
    expect(await fullscreen(p)).toBe(false);
  }
  for(const p of [page,peer]){
    await expect(ball(p)).toHaveAttribute('data-pool-status','active');
    await expect(ball(p)).toHaveCSS('animation-name','none');
  }
  await club(page).locator('.shoot-gold').click();
  await expect.poll(async()=>(await b.api.request('/api/billiards/state')).data.current.board.shots).toBe(1);
  await club(page).locator('.return-chat').click();
  await expect(page.locator('#poolBar')).toBeVisible();
  await expect.poll(async()=>(await page.locator('#poolBar .pool-copy').boundingBox())?.width??0).toBeGreaterThan(80);
  await page.locator('#msgInput').fill('pool chat');
  await page.locator('#sendBtn').click();
  await expect(club(peer).locator('.return-chat b')).toBeVisible();
  await page.reload();
  await expect(page.locator('#poolBar')).toBeVisible();
  await page.locator('#poolBar button').click();
  await expect(club(page).locator('canvas')).toBeVisible();
  await club(peer).locator('.menu-button').click();
  await club(peer).locator('.dialog-body>.line-btn.wide').last().click();
  await club(peer).locator('.dialog-body .gold-button').click();
  await expect(page.locator('.pool-frame')).toHaveCount(0);
  await expect(page.locator('[data-system-event-type=billiards_result]')).toHaveCount(1);
  for(const p of [page,peer])await expect(ball(p)).toHaveCount(0);
  await peer.close();
});
test('notes launches bot match and supports returning to chat',async({page})=>{
  const {api,user}=await player(page,'poolSolo');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await page.evaluate(()=>window.BananzaI18n.setLanguage('en'));
  await open(page);
  await expect(club(page).locator('.dialog-body>.gold-button')).toHaveText(/Start game/);
  await club(page).locator('.hero-card[data-hero=max]').click();
  await expect(club(page).locator('option[value=banana]')).toHaveText('Banana');
  await club(page).locator('select').selectOption('easy');
  await club(page).locator('.dialog-body>.gold-button').click();
  await expect(club(page).locator('canvas')).toBeVisible();
  const game=(await api.request('/api/billiards/state')).data.current;
  expect(game.bot).toBe('max');expect(game.level).toBe('easy');
  const power=club(page).locator('#strength');
  await power.focus();await power.press('ArrowRight');
  const strength=await power.inputValue();
  await club(page).locator('.return-chat').click();
  await page.locator('#poolBar button').click();
  await expect(club(page).locator('canvas')).toBeVisible();
  await expect(power).toHaveValue(strength);
  expect(await fullscreen(page)).toBe(false);
  await club(page).locator('.menu-button').click();
  await page.goBack();
  await expect(club(page).locator('[role=dialog]')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('.pool-frame')).toHaveCount(0);
  await expect(page.locator('#poolBar')).toBeVisible();
});

test('pool follows chat icon style and only expands on demand',async({page,isMobile})=>{
  const {api,user}=await player(page,'poolDisplay');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await page.locator('#chatInfoBtn').click();
  const action=page.locator('#poolAction'), glyph=action.locator('.ui-glyph');
  await expect(action).toBeVisible();
  await expect(glyph).toHaveAttribute('data-icon','games');
  for(const [mode,theme] of [['classic','bananza'],['glass','bananza'],['glass','pearl'],['rich','mint']]){
    await page.evaluate(value=>window.BananzaAppearance.apply(document,value,false),{mode,theme});
    if(mode==='glass'){
      await expect(glyph).toBeVisible();
      await expect(action.locator('.ui-icon-legacy')).toBeHidden();
      await expect(glyph).toHaveCSS('mask-image',/games\.svg/);
      await expect(glyph).toHaveCSS('color',await page.locator('#searchBtn .ui-glyph').evaluate(n=>getComputedStyle(n).color));
    }else{
      await expect(glyph).toBeHidden();
      await expect(action.locator('.ui-icon-legacy')).toHaveText('🎮');
    }
  }
  await action.click();
  await page.locator('[data-game=billiards]').click();
  const expand=club(page).locator('.quick-fullscreen');
  await expect(club(page).locator('.lobby-main')).toBeVisible();
  const header=club(page).locator('.lobby-nav');
  await expect(header.locator('.wordmark')).toBeVisible();
  await expect(header.locator('.lobby-profile')).toBeInViewport();
  expect(await header.evaluate(el=>el.querySelector('.wordmark').getBoundingClientRect().right <
    el.querySelector('.lobby-wallet').getBoundingClientRect().left)).toBe(true);
  expect(await fullscreen(page)).toBe(false);
  if(isMobile){
    await expect(expand).toBeHidden();
    await expect(page.locator('.pool-frame')).toHaveJSProperty('clientWidth',page.viewportSize().width);
  }else{
    await expand.click();
    await expect.poll(()=>fullscreen(page)).toBe(true);
    await expand.click();
    await expect.poll(()=>fullscreen(page)).toBe(false);
  }
  await club(page).locator('.lobby-main').click();
  await club(page).locator('.dialog-body>.gold-button').click();
  await expect(club(page).locator('canvas')).toBeVisible();
  expect(await fullscreen(page)).toBe(false);
  if(!isMobile){
    await expand.click();
    await expect.poll(()=>fullscreen(page)).toBe(true);
  }
  await club(page).locator('.return-chat').click();
  await expect(page.locator('#poolBar')).toBeVisible();
  await expect.poll(()=>fullscreen(page)).toBe(false);
});

test('another chat stays open when a game or invitation already exists',async({page})=>{
  const a=await player(page,'primary'),b=createApiSession(),c=createApiSession();
  await b.register(makeUser('rival'));
  await c.register(makeUser('friend'));
  const dm=async peer=>(await a.api.request('/api/chats/private',{method:'POST',json:{targetUserId:peer.user.id}})).data;
  const first=await dm(b),second=await dm(c);
  const game=(await a.api.request('/api/billiards/invites',{method:'POST',json:{
    chatId:first.id,rules:'classic',theme:'emerald'
  }})).data;
  await loginViaUi(page,a.user);
  await select(page,second.id);
  const status=page.locator('#chatList [data-chat-id="'+first.id+'"] .pool-icon').first();
  for(const state of ['pending','active']){
    await expect(status).toHaveAttribute('data-pool-status',state);
    await page.locator('#chatInfoBtn').click();
    await page.locator('#poolAction').click();
    await page.locator('[data-game=billiards]').click();
    await expect(page.locator('#centerToast.is-visible')).toContainText(b.user.display_name);
    await expect(page.locator('#chatTitle')).toContainText(c.user.display_name);
    await expect(page.locator('.pool-frame')).toHaveCount(0);
    if(state==='pending')await b.request('/api/billiards/invites/'+game.code+'/accept',{method:'POST',json:{}});
  }
  await expect(page.locator('#chatList [data-chat-id="'+second.id+'"] .pool-icon')).toHaveCount(0);
  expect((await a.api.request('/api/billiards/state')).data.current.code).toBe(game.code);
});

test('landscape pool header keeps branding, player scores and actions separate',async({page,isMobile})=>{
  const {api,user}=await player(page,'longName');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await open(page);
  await club(page).locator('.dialog-body>.gold-button').click();
  const hud=club(page).locator('.match-hud');
  await expect(hud).toBeVisible();
  const sizes=isMobile?[[844,390],[915,412]]:[[1920,947],[1366,720],[1920,880],[1024,680],[800,600]];
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await expect.poll(()=>hud.evaluate(el=>el.ownerDocument.documentElement.clientWidth)).toBe(width);
    const collisions=await hud.evaluate(el=>{
      const rect=node=>node.getBoundingClientRect();
      const bounds=rect(el);
      const items=Array.from(el.querySelectorAll('.brand,.arena-shortcut,.hud-actions button,.player,.match-score'))
        .filter(node=>rect(node).width>0);
      return items.filter((node,i)=>{
        const a=rect(node);
        return a.left<bounds.left||a.right>bounds.right||items.slice(i+1).some(other=>{
          const b=rect(other);
          return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        });
      }).map(node=>node.className);
    });
    expect(collisions, width+'x'+height).toEqual([]);
    await expect(hud.locator('.return-chat')).toBeInViewport();
    await expect(hud.locator('.menu-button')).toBeInViewport();
  }
});

test('arrow controls redraw the table and keep keyboard focus after returning from chat',async({page,isMobile})=>{
  const {api,user}=await player(page,'poolAim');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await open(page);
  await club(page).locator('.dialog-body>.gold-button').click();
  const canvas=club(page).locator('canvas');
  const arrows=club(page).locator('.fine-buttons button');
  const collapse=club(page).locator('.return-chat');
  await expect(arrows.first()).toBeEnabled();
  await collapse.click();
  await page.locator('#msgInput').fill('draft');
  await page.locator('#poolBar .pool-resume').click();
  await expect(arrows.first()).toBeEnabled();
  // Simulate a delayed focus request from the composer after the frame mounts.
  await page.locator('#msgInput').evaluate(input=>input.focus());
  await expect(page.locator('.pool-frame')).toBeFocused();
  await canvas.evaluate(c=>{ c.initialTable=c.toDataURL(); });
  const changed=()=>canvas.evaluate(c=>c.toDataURL()!==c.initialTable);
  await page.keyboard.press('ArrowRight');
  await expect.poll(changed).toBe(true);
  const press=button=>isMobile?button.tap():button.click();
  await press(arrows.first());
  await expect.poll(changed).toBe(false);
  await press(arrows.last());
  await expect.poll(changed).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(changed).toBe(false);
  await collapse.click();
  // Minimize arrives via postMessage. The chat is intentionally inert until the frame closes.
  await expect(page.locator('.pool-frame')).toHaveCount(0);
  await expect(page.locator('#app')).toHaveJSProperty('inert',false);
  await page.locator('#msgInput').focus();
  await expect(page.locator('#msgInput')).toBeFocused();
  await expect(page.locator('#msgInput')).toHaveValue('draft');
});

test('swiping the table preserves the original 180 screen pixels per radian after aiming with arrows',async({page,isMobile})=>{
  const {api,user}=await player(page,'poolDrag');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await open(page);
  await club(page).locator('.dialog-body>.gold-button').click();
  const canvas=club(page).locator('canvas');
  const arrow=club(page).locator('.fine-buttons button').last();
  await expect(arrow).toBeEnabled();
  await page.evaluate(()=>{
    window.addEventListener('message',e=>{
      if(e.data?.channel==='bz-pool'&&e.data.type==='minimize')window.savedPoolAngle=e.data.aim.controls.angle;
    });
  });
  const readAngle=async()=>{
    await club(page).locator('.return-chat').click();
    await expect(page.locator('#poolBar .pool-resume')).toBeVisible();
    const angle=await page.evaluate(()=>window.savedPoolAngle);
    await page.locator('#poolBar .pool-resume').click();
    await expect(arrow).toBeEnabled();
    return angle;
  };
  if(isMobile)await arrow.tap();else await arrow.click();
  const start=await readAngle();
  const cdp=isMobile?await page.context().newCDPSession(page):null;
  for(const dx of [36,-36]){
    if(isMobile&&dx<0)await page.setViewportSize({width:844,height:390});
    const box=await canvas.boundingBox();
    const x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
    if(cdp){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx,y:y+15}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }else{
      await page.mouse.move(x,y);await page.mouse.down();
      await page.mouse.move(x+dx,y+15,{steps:4});await page.mouse.up();
    }
    expect(await readAngle()).toBeCloseTo(dx>0?start-.2:start,5);
  }
  await cdp?.detach();
});

test('swipe sensitivity persists between the lobby and match and resets to 100%',async({page})=>{
  const {api,user}=await player(page,'poolSpeed');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await page.evaluate(()=>window.BananzaI18n.setLanguage('en'));
  await page.locator('#chatInfoBtn').click();
  await page.locator('#poolAction').click();
  await page.locator('[data-game=billiards]').click();
  const game=club(page),slider=game.getByRole('slider',{name:'Swipe sensitivity'});
  const saved=async()=>(await api.request('/api/billiards/profile')).data.prefs.swipeSensitivity;
  await game.locator('.lobby-gear').click();
  const guide=game.getByRole('switch',{name:'Aim line for cheaters'});
  await expect(guide).not.toBeChecked();
  await guide.click();
  await expect(guide).toBeChecked();
  await expect.poll(async()=>(await api.request('/api/billiards/profile')).data.prefs.guide).toBe(true);
  await expect(slider).toHaveValue('100');
  await slider.press('ArrowLeft');
  await expect(game.locator('.swipe-setting output')).toHaveText('99.5%');
  await expect.poll(saved).toBe(99.5);
  await slider.press('Home');
  await expect(game.locator('.swipe-setting output')).toHaveText('1%');
  await expect.poll(saved).toBe(1);
  await game.locator('.dialog-bar button').click();
  await game.locator('.lobby-main').click();
  await game.locator('.dialog-body>.gold-button').click();
  await game.locator('.return-chat').click();
  await page.locator('#poolBar .pool-resume').click();
  await game.locator('.menu-button').click();
  await game.locator('.more-settings > summary').click();
  await expect(guide).toBeChecked();
  await guide.click();
  await expect(guide).not.toBeChecked();
  await expect(slider).toHaveValue('1');
  await game.getByRole('button',{name:'Reset sensitivity to 100%'}).click();
  await expect(slider).toHaveValue('100');
  await expect.poll(saved).toBe(100);
});

test('school unlock, hints, demonstration, undo and resume from Notes',async({page})=>{
  const {api,user}=await player(page,'school');
  const notes=(await api.request('/api/chats')).data.find(row=>row.is_notes);
  await loginViaUi(page,user);await select(page,notes.id);
  await page.evaluate(()=>window.BananzaI18n.setLanguage('en'));
  const f=club(page),start=async()=>{
    await page.locator('#chatInfoBtn').click();
    await page.locator('#poolAction').click();
    await page.locator('[data-game=billiards]').click();
    await f.getByText(/^(Pool school|Школа бильярда)$/).click();
  };
  await start();
  await expect(f.locator('.chapter button')).toHaveCount(36);
  await expect(f.locator('.chapter button:disabled')).toHaveCount(35);
  await expect(f.locator('.level-lock')).toHaveCount(35);
  const covers=f.locator('.level-cover img');
  await expect.poll(()=>covers.first().evaluate(img=>[img.naturalWidth,img.naturalHeight])).toEqual([640,360]);
  expect(await covers.count()).toBeLessThan(36);
  await f.locator('.chapter').last().scrollIntoViewIfNeeded();
  const last=f.locator('.chapter').last().locator('img').last();
  await expect(last).toHaveAttribute('src','/billiards/art/school/36.webp');
  await last.scrollIntoViewIfNeeded();
  await expect.poll(()=>last.evaluate(img=>img.naturalWidth)).toBe(640);
  await last.evaluate(img=>{img.src='data:image/webp,broken';});
  await expect(last).toBeHidden();
  await expect(f.locator('.level-cover').last()).toBeVisible();
  await expect(f.locator('.cue-shelf button').last()).toBeDisabled();
  await f.locator('.map-top button').click();
  const intro=f.locator('[data-dialog=intro]');
  await expect(intro.locator('h2')).toHaveText('Straight shot');
  await expect(intro.locator('.level-number')).toHaveText('Table 1 / 36');
  await expect(intro.locator('img')).toHaveAttribute('src','/billiards/art/school/01.webp');
  await expect(intro.locator('.intro-limit')).toHaveText('Shot limit 1');
  await expect(intro.locator('p')).toContainText('yellow');
  await intro.getByRole('button',{name:'Start level'}).click();
  await f.locator('.tutor-toggle').click();
  for(const name of ['Tip','Aim guide','Show solution'])await f.getByRole('button',{name,exact:true}).click();
  await f.locator('.example .gold-button').click();
  await expect(f.locator('.shoot-gold')).toBeEnabled();
  const profile=async()=>(await api.request('/api/billiards/profile')).data;
  expect((await profile()).lessons).toEqual([]);
  await f.locator('#strength').press('Home');
  await f.locator('.return-chat').click();
  await page.locator('#poolBar button').click();
  await expect(f.locator('#strength')).toHaveValue('4');
  await expect(intro).toHaveCount(0);
  await f.locator('.shoot-gold').click();
  await f.getByRole('button',{name:'Undo shot'}).click();
  await f.locator('.shoot-gold').click();
  await expect(f.locator('.school-result strong')).toHaveText('★★☆');
  expect((await profile()).lessons).toEqual([0]);
  await f.locator('.school-result .gold-button').click();
  await expect(intro.locator('h2')).toHaveText('Cut shot');
  await expect(intro.locator('.level-number')).toHaveText('Table 2 / 36');
  await expect(intro.locator('img')).toHaveAttribute('src','/billiards/art/school/02.webp');
  await expect(intro.locator('button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(intro).toHaveCount(0);
  await expect(f.locator('.lesson-hud span')).toContainText('2 / 36');
  await page.reload();
  await expect(page.locator('#chatTitle')).toHaveText(/^(Notes|Заметки)$/);
  await start();
  await expect(f.locator('.chapter button:disabled')).toHaveCount(34);
  await expect(f.locator('.chapter button').first().locator('[data-earned=true]')).toHaveCount(2);
  await expect(f.locator('.chapter button').nth(1)).toHaveAttribute('aria-current','step');
  await f.locator('.map-top button').click();
  await expect(f.locator('.lesson-hud span')).toContainText('2 / 36');
  await expect(intro).toHaveCount(0);
});
