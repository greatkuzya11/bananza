'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const path=require('node:path');
const {createSandbox}=require('../support/runtimeSandbox');
const {createBasicChatScenario}=require('../support/scenario');
const {randomUUID}=require('node:crypto');
let sb,a,b,c,chat,other,group,notes,db;
const opts={rules:'arcade',theme:'emerald',hero:'max'};
const request=async(u,p,json,expectedStatus=200)=>(await u.request('/api/billiards/'+p,{method:json?'POST':'GET',json,expectedStatus})).data;
const action=(u,g,action,extra={},status=200)=>request(u,'games/'+g.code+'/actions',{revision:g.revision,id:randomUUID(),action,...extra},status);
const solo=(bot='kuzy',level='club')=>({...opts,chatId:notes.id,level,bot});
const invite=()=>request(a,'invites',{...opts,chatId:chat.id});
const accept=g=>request(b,'invites/'+g.code+'/accept',{hero:'dron'});
const shot={angle:0,power:1,spinX:0,spinY:0};
before(async()=>{
  sb=await createSandbox({name:'billiards'});
  ({admin:a,bob:b,carol:c,privateChat:chat,groupChat:group}=await createBasicChatScenario(sb.baseUrl));
  notes=(await a.request('/api/chats')).data.find(r=>r.is_notes);
  other=(await c.request('/api/chats/private',{method:'POST',json:{targetUserId:b.user.id}})).data;
  db=new Database(path.join(sb.appDir,'bananza.db'));
});
after(async()=>{db?.close();await sb?.stop();});
test('membership, notes, competing invitations, seat ownership, legal shots and cancellation',async()=>{
  for(const chatId of [group.id,notes.id,other.id])await request(a,'invites',{...opts,chatId},403);
  await request(b,'solo',solo(),403);
  await request(a,'solo',{...solo(),chatId:chat.id},403);
  const g=await invite();
  await request(a,'solo',solo(),409);
  await request(c,'games/'+g.code,undefined,403);
  await request(a,'invites/'+g.code+'/accept',{},403);
  await request(c,'invites',{...opts,chatId:other.id});
  assert.equal((await request(b,'state')).incoming.length,2);
  const active=await accept(g);
  assert.deepEqual(active.heroes,['max','dron']);
  assert.equal((await request(c,'state')).current,null);
  await request(c,'invites',{...opts,chatId:other.id},409);
  await action(b,active,'shoot',{shot},409);
  await action(a,active,'shoot',{shot:{...shot,power:2}},400);
  const id=randomUUID();
  const next=await action(a,active,'shoot',{shot,id});
  assert.equal(next.board.shots,1);
  assert.deepEqual((await action(a,active,'shoot',{shot,id})).board,next.board);
  assert.deepEqual((await request(b,'state')).current.replay,next.replay);
  await action(a,active,'shoot',{shot},409);
  await action(b,next,'leave');
  assert.equal((await request(a,'state')).current,null);
  assert.deepEqual(await request(a,'stats'),[]);
  assert.equal(db.prepare("SELECT count(*) n FROM chat_system_events WHERE event_type='billiards_result'").get().n,1);
});
test('expiry, decline and cancel release the reservation',async()=>{
  let g=await invite();
  await request(b,'invites/'+g.code+'/decline',{});
  g=await invite();
  await request(a,'invites/'+g.code+'/cancel',{});
  g=await invite();
  db.prepare('UPDATE billiards_games SET expires=1 WHERE id=?').run(g.code);
  await request(b,'invites/'+g.code+'/accept',{hero:'kuzy'},409);
  assert.equal((await request(a,'state')).current,null);
});
test('three bots at each difficulty, server bot turn and no arbitrary profile credit',async()=>{
  for(const bot of ['max','dron','kuzy'])for(const level of ['easy','club','pro','banana']){
    const g=await request(a,'solo',solo(bot,level));
    assert.equal(g.bot,bot);assert.equal(g.level,level);
    await request(a,'solo',solo(),409);
    await action(a,g,'bot',{},409);
    g.board.turn=1;
    db.prepare('UPDATE billiards_games SET board=? WHERE id=?').run(JSON.stringify(g.board),g.code);
    const next=await action(a,g,'bot');
    assert.equal(next.board.shots,1);
    await action(a,next,'leave');
  }
  await request(a,'profile',{action:'equip',item:'banana',balance:99},400);
  assert.equal((await request(a,'profile')).balance,0);
});
test('finish and rematch with swapped breaker, one result per game',async()=>{
  for(const rules of ['classic','arcade']){
    const g=await accept(await request(a,'invites',{...opts,rules,chatId:chat.id}));
    const board=g.board;
    board.opening=false;board.groups=['solid','stripe'];
    for(const ball of board.balls)ball.pocketed=![0,8].includes(ball.id);
    Object.assign(board.balls[0],{x:500,y:160});
    Object.assign(board.balls[8],{x:500,y:65});
    db.prepare('UPDATE billiards_games SET board=? WHERE id=?').run(JSON.stringify(board),g.code);
    const after=await action(a,g,'shoot',{shot:{...shot,angle:-Math.PI/2,called:1,power:0.45}});
    assert.equal(after.status,'finished');
    assert.equal(after.board.winner,0);
    await action(b,after,'leave',{},409);
    const row=(await request(a,'stats')).find(x=>x.rules===rules);
    assert.equal(row.games,1);assert.equal(row.wins,1);
    db.prepare('UPDATE billiards_games SET ready=0 WHERE id=?').run(g.code);
    const again=await action(a,after,'rematch');
    const active=await accept(again);
    assert.equal(active.board.turn,1);assert.deepEqual(active.board.scores,[1,0]);
    await action(a,active,'leave');
  }
});

test('bot DMs, contact blocks and concurrent accept/solo never leave a stranded seat',async()=>{
  db.prepare('UPDATE users SET is_ai_bot=1 WHERE id=?').run(b.user.id);
  try{await request(a,'invites',{...opts,chatId:chat.id},403);}
  finally{db.prepare('UPDATE users SET is_ai_bot=0 WHERE id=?').run(b.user.id);}
  const initial=await accept(await invite());
  await b.request('/api/blocks/'+a.user.id,{method:'PUT'});
  assert.equal((await request(a,'state')).current,null);
  await action(a,initial,'shoot',{shot},403);
  await request(a,'invites',{...opts,chatId:chat.id},403);
  await b.request('/api/blocks/'+a.user.id,{method:'DELETE'});
  const g=await request(b,'invites',{...opts,chatId:chat.id});
  const answers=await Promise.all([
    a.request('/api/billiards/solo',{method:'POST',json:solo(),expectedStatus:[200,409]}),
    a.request('/api/billiards/invites/'+g.code+'/accept',{method:'POST',json:{hero:'kuzy'},expectedStatus:[200,409]})
  ]);
  assert.deepEqual(answers.map(x=>x.status).sort(),[200,409]);
  const active=(await request(a,'state')).current;
  assert.equal(active.status,'active');
  await action(a,active,'leave');
  assert.equal((await request(b,'state')).current,null);
});

test('both rules play from break to finish with authoritative replays and unchanged private aim',async()=>{
  const engine=require('../../billiards/engine.cjs');
  for(const rules of ['classic','arcade']){
    const seed=engine.seeded(101);
    let g=await accept(await request(a,'invites',{...opts,rules,chatId:chat.id}));
    for(let i=0;i<100 && g.status==='active';i++){
      // Skip only the animation delay. Both clients use the actual HTTP and simulation paths.
      db.prepare('UPDATE billiards_games SET ready=0 WHERE id=?').run(g.code);
      const seat=g.board.turn,uid=seat?b:a;
      const shot=engine.chooseShot(g.board,'pro',seed,g.heroes[seat]);
      if(shot.special || shot.bonusPocket!=null){
        g=await action(uid,g,'announce',{special:shot.special,pocket:shot.bonusPocket,setup:shot.setup});
      }
      const before=g.board;
      g=await action(uid,g,'shoot',{shot});
      const peer=(await request(seat?a:b,'games/'+g.code));
      assert.deepEqual(peer.board,g.board);
      assert.deepEqual(g.replay.before,before);
      assert.deepEqual(g.board,JSON.parse(JSON.stringify(engine.playShot(before,g.replay.shot).state)));
    }
    assert.equal(g.status,'finished');
    assert.equal((await request(a,'stats')).find(x=>x.rules===rules).games,2);
  }
});

test('daily challenges restore checkpoints and apply rewards from simulated scores only',async()=>{
  const day=new Date().toISOString().slice(0,10);
  const challenge={action:'challenge',kind:'lilac',day,shot,score:999};
  const p=await request(a,'profile',{...challenge,revision:0});
  assert.equal(p.challenges.lilac.shots,1);
  assert.deepEqual((await request(a,'profile')).challenges.lilac,p.challenges.lilac);
  await request(a,'profile',{...challenge,revision:0},409);
  await request(a,'profile',{...challenge,revision:1});
  const end=await request(a,'profile',{...challenge,revision:2});
  assert.equal(end.bests['lilac.'+day],end.challenges.lilac.challenge.score);
  assert.equal(end.balance-p.balance,Math.floor(end.bests['lilac.'+day]/3));
});

test('first invitation in a private chat with an attached assistant targets only the two humans',async()=>{
  // The assistant has a lower id than either player.
  db.prepare('INSERT INTO chat_members(chat_id,user_id) VALUES(?,?)').run(other.id,a.user.id);
  try{
    await request(b,'invites',{...opts,chatId:other.id},403);
    db.prepare('UPDATE users SET is_ai_bot=1 WHERE id=?').run(a.user.id);
    const game=await request(b,'invites',{...opts,hero:'dron',chatId:other.id});
    assert.deepEqual(game.players.map(p=>p.id),[b.user.id,c.user.id]);
    assert.deepEqual((await request(c,'state')).incoming.map(r=>r.code),[game.code]);
    assert.equal(db.prepare('SELECT count(*) n FROM billiards_seats WHERE user_id=?').get(a.user.id).n,0);
    for(const [viewer,peer] of [[b,c],[c,b]]){
      const chats=(await viewer.request('/api/chats')).data;
      assert.equal(chats.find(row=>row.id===other.id).private_user.id,peer.user.id);
    }
    const active=await request(c,'invites/'+game.code+'/accept',{hero:'max'});
    assert.equal((await request(b,'state')).current.code,active.code);
    await action(c,active,'leave');
  }finally{
    db.prepare('DELETE FROM chat_members WHERE chat_id=? AND user_id=?').run(other.id,a.user.id);
    db.prepare('UPDATE users SET is_ai_bot=0 WHERE id=?').run(a.user.id);
  }
});

test('swipe sensitivity is bounded and stored only for the current player',async()=>{
  const save=(value,status=200)=>request(a,'profile',{action:'prefs',prefs:{swipeSensitivity:value}},status);
  for(const value of [1,1.5,12.5,25,75,100,200])assert.equal((await save(value)).prefs.swipeSensitivity,value);
  for(const value of [0,0.5,1.25,200.5,'100',null])await save(value,400);
  assert.equal((await request(a,'profile')).prefs.swipeSensitivity,200);
  assert.equal((await request(b,'profile')).prefs.swipeSensitivity,undefined);
});

test('school progress is verified, versioned and separate from match results',async()=>{
  const stats=await request(a,'stats');
  let p=await request(a,'profile');
  const school=(op,index,extra={},status=200)=>request(a,'profile',{action:'school',op,index,version:p.schoolVersion,...extra},status);
  await request(a,'profile',{action:'lesson',index:35},400);
  await request(a,'profile',{action:'cue',item:'bottle'},400);
  await school('start',35,{},400);
  await school('shot',0,{shot},400);
  p=await school('start',0);
  await school('shot',0,{shot:{...shot,power:4}},400);
  const old=p.schoolVersion;
  p=await school('shot',0,{shot,stars:3,lessons:[35]});
  assert.equal(p.attempt.outcome.passed,false);
  assert.deepEqual(p.lessons,[]);
  await school('undo',0,{version:old},409);
  p=await school('undo',0);
  await school('undo',0,{},400);
  assert.deepEqual((await request(a,'profile')).attempt,p.attempt);
  p=await school('shot',0,{shot:{...shot,angle:-Math.PI/2,power:.36}});
  assert.equal(p.stars[0],2);
  assert.deepEqual(p.lessons,[0]);
  assert.deepEqual(await request(a,'stats'),stats);
  // Start one table short to exercise the real five-shot finale through HTTP.
  const save=db.prepare('UPDATE billiards_profiles SET data=? WHERE user_id=?');
  p.lessons=Array.from({length:35},(_,i)=>i);
  save.run(JSON.stringify(p),a.user.id);
  await request(a,'profile',{action:'cue',item:'bottle'},400);
  p=await school('start',35);
  for(const [x,y,power,special,setup,called] of [
    [810,95,.5,'jump'],
    [990,222.5,.56,'portal',{y:216}],
    [424,378.7,.18,'domino',{points:[{x:495,y:379},{x:500,y:255},{x:500,y:140}]}],
    [null,null,.31],
    [734.79664,188.61577,.52,undefined,undefined,5],
  ]){
    const [cue,,,three]=p.attempt.board.balls;
    const d=Math.hypot(three.x-1000,three.y-500);
    const angle=Math.atan2((y??three.y+25*(three.y-500)/d)-cue.y,(x??three.x+25*(three.x-1000)/d)-cue.x);
    p=await school('shot',35,{shot:{...shot,angle,power,special,setup,called}});
    assert.notEqual(p.attempt.outcome?.passed,false);
  }
  assert.equal(p.stars[35],3);
  assert.equal((await request(a,'profile',{action:'cue',item:'bottle'})).cue,'bottle');
  const g=await accept(await invite());
  const next=await action(a,g,'shoot',{shot:{...shot,cue:'banana'}});
  assert.equal((await request(b,'state')).current.replay.shot.cue,'bottle');
  await action(b,next,'leave');
  assert.equal((await request(a,'profile',{action:'cue',item:'banana'})).cue,'banana');
});
