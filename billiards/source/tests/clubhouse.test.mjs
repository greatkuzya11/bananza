import assert from 'node:assert/strict';
import test from 'node:test';
import {ClubGame} from '../lib/session.ts';
import {arcadeBoard, playShot, POCKETS, rack} from '../lib/pool.ts';
import {screenPoint, tableView, worldPoint} from '../lib/table-view.ts';
import {LESSONS, lessonBoard, lessonContact, lessonOutcome} from '../lib/pool-school.ts';
import {PROFILE_KEY} from '../lib/arcade-profile.ts';

function browser(t,{saved={},url='https://club.test/'}={}) {
  const data=new Map(Object.entries(saved).map(([k,v])=>[k,JSON.stringify(v)]));
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const page={href:url};
  for(const [k,v] of Object.entries({localStorage:storage,sessionStorage:storage,document:{hidden:false},location:page,history:{replaceState:(_a,_b,next)=>{page.href=String(next);}},navigator:{}})){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{value:v,configurable:true});
    t.after(()=>old?Object.defineProperty(globalThis,k,old):delete globalThis[k]);
  }
  function open(){const game=new ClubGame();game.audio.unlock=()=>{};game.mount();t.after(()=>game.stop());return game;}
  return {open,data,page};
}
function finishShot(game){
  assert.ok(game.run,'an actual stroke was accepted');game.frame(game.run.impactAt+45000);assert.equal(game.run,null);
}
test('horizontal swipes turn by screen displacement from either side of the cue in both orientations', t=>{
  const game=browser(t).open();
  game.playSolo('classic');
  const cue=game.board.balls[0],origin=.37;
  for(const [w,h] of [[393,675],[960,490]]){
    const view=tableView(w,h);
    game.tableScale=view.scale;
    for(const offset of [-120,0,180]){
      game.angle=origin;
      const world={x:cue.x+offset*Math.cos(origin),y:cue.y+offset*Math.sin(origin)};
      const start=screenPoint(view,world);
      const event=(method,dx,dy,pointer=4)=>{
        const p={x:start.x+dx,y:start.y+dy};
        return game[method](pointer,p,worldPoint(view,p.x,p.y));
      };
      assert.equal(event('startGesture',0,0),true);
      assert.equal(game.angle,origin);
      assert.equal(event('startGesture',-95,30,7),false);
      event('moveGesture',80,0,7);event('endGesture',80,0,7);
      event('moveGesture',0,45);
      assert.equal(game.angle,origin);
      event('moveGesture',36,-45);
      assert.ok(Math.abs(game.angle-(origin-.2))<1e-10);
      event('moveGesture',-36,75);
      assert.ok(Math.abs(game.angle-(origin+.2))<1e-10);
      event('endGesture',0,0);
      assert.equal(game.angle,origin);
      event('startGesture',0,0);
      event('endGesture',18,25); // A phone can deliver the final coordinates only on release.
      assert.ok(Math.abs(game.angle-(origin-.1))<1e-10);
    }
  }
});

test('swiping, tapping a turn button and pressing an arrow steer the cue handle to the same side',t=>{
  const game=browser(t).open();
  game.playSolo('classic');
  const ball=game.board.balls[0];
  for(const [w,h] of [[393,675],[960,490]]){
    const view=tableView(w,h);
    game.tableScale=view.scale;
    // Start behind the ball at the bottom of the screen in either orientation.
    const straightUp=view.upright ? 0 : -Math.PI/2;
    const handle=()=>{
      const {angle}=game.model().cue;
      return screenPoint(view,{x:ball.x-100*Math.cos(angle),y:ball.y-100*Math.sin(angle)});
    };
    for(const side of [-1,1]){
      for(const input of ['swipe','button','arrow']){
        game.angle=straightUp;
        const start=handle();
        if(input==='swipe'){
          const end={x:start.x+24*side,y:start.y};
          game.startGesture(1,start,worldPoint(view,start.x,start.y));
          game.endGesture(1,end,worldPoint(view,end.x,end.y));
        }else if(input==='button'){
          game.pressTurn(side,2);game.releaseTurn(2);
        }else{
          game.fine(side);
        }
        assert.ok((handle().x-start.x)*side>0,`${input} should move the on-screen handle ${side<0?'left':'right'} at ${w}×${h}`);
      }
    }
  }
});

test('tapping the shaft never flips the aim, detached pointers cannot steer, and placement stays positional',t=>{
  const g=browser(t).open();g.playSolo('classic');
  const cue=g.board.balls[0],shaft={x:cue.x-100,y:cue.y},target={x:cue.x+30,y:cue.y+80};
  g.angle=0;
  g.startGesture(1,shaft,shaft);g.endGesture(1,shaft,shaft);
  assert.equal(g.angle,0);
  const tiny={x:shaft.x+1,y:shaft.y};
  g.startGesture(1,shaft,shaft);g.endGesture(1,tiny,tiny);
  assert.ok(Math.abs(g.angle+1/180)<1e-10);
  g.startGesture(1,tiny,tiny);g.endGesture(1,shaft,shaft);
  assert.equal(g.angle,0);
  g.startGesture(2,shaft,shaft);g.cancelGesture(2);g.endGesture(2,target,target);
  assert.equal(g.angle,0);
  g.startGesture(3,target,target);assert.equal(g.angle,0);g.endGesture(3,target,target);
  assert.equal(g.angle,Math.atan2(80,30));
  g.placing=true;
  g.startGesture(4,shaft,shaft);g.endGesture(4,target,target);
  assert.deepEqual(g.placement,target);
  g.shoot();assert.equal(g.placing,false);assert.equal(g.run,null);
  g.goHome();{g.profile.lessons=[0,1];g.startLesson(2);g.setDialog('');}
  g.startGesture(5,POCKETS[3],POCKETS[3]);g.endGesture(5,POCKETS[3],POCKETS[3]);
  assert.equal(g.called,3);
  g.goHome();g.startDrill('kick');g.selectMove('kick');
  const end={x:520,y:238};
  g.startGesture(6,target,target);g.endGesture(6,end,end);
  assert.equal(g.draft.setup.x,end.x);assert.equal(g.draft.setup.y,end.y);
});

test('power hold cycles both ways and releasing between frames shoots exactly once at the sampled strength',t=>{
  const {open}=browser(t,{saved:{'luza.prefs.1':{guide:false}}});
  const g=open();g.playSolo('classic');g.setPower(.65);
  assert.equal(g.prefs.holdPower,false);assert.equal(g.startCharge(3,5000),false);
  g.setPref('holdPower',true);
  assert.equal(open().prefs.holdPower,true);
  assert.equal(g.startCharge('Space',5000),true);
  assert.equal(g.startCharge('Space',5500),false);
  assert.equal(g.startCharge(3,5500),false);
  assert.equal(g.releaseCharge(3,5600),false);
  assert.equal(g.shotPower,.04);
  for(const [elapsed,expected] of [[600,.52],[1200,1],[1800,.52],[2400,.04],[2700,.28]]){
    g.frame(5000+elapsed);assert.equal(g.shotPower,expected);assert.equal(g.run,null);
  }
  assert.equal(g.releaseCharge('Space',8000),true);
  assert.equal(g.run.shot.power,.52);
  assert.equal(g.releaseCharge('Space',8050),false);
  g.setPref('holdPower',false);assert.equal(g.shotPower,.65);
});

test('lost input, opening a menu, changing turns and placement cannot release a stray timed shot',t=>{
  const g=browser(t).open();{g.profile.lessons=[0,1];g.startLesson(2);g.setDialog('');}g.setPref('holdPower',true);
  assert.equal(g.startCharge(5,0),false);g.callPocket(3);
  const manual=g.shotPower;
  for(const cancel of [()=>g.cancelCharge(5),()=>g.resetControls(),()=>{g.setDialog('options');g.setDialog('');}]){
    assert.equal(g.startCharge(5,0),true);
    g.cancelCharge(6);assert.equal(g.charging,true);
    cancel();assert.equal(g.releaseCharge(5,700),false);assert.equal(g.run,null);assert.equal(g.shotPower,manual);
  }
  g.placing=true;assert.equal(g.startCharge(5,0),false);
  g.shoot();assert.equal(g.run,null);assert.equal(g.placing,false);
  assert.equal(g.startCharge(5,0),true);g.board.turn=1;
  g.releaseCharge(5,1200);assert.equal(g.run,null);assert.equal(g.charging,false);
});

test('a guest can charge across room polls and sends only the released power to the host',async t=>{
  const {open}=browser(t,{url:'https://club.test/?room=ABC234'});
  const board=rack(121,1,[0,0],1);
  const room={code:'ABC234',seat:1,revision:2,paired:true,departed:null,votes:0,theme:'emerald',names:['А','Б'],heroes:['kuzy','max'],now:Date.now(),ready:0,board,replay:null};
  const shots=[];
  t.mock.method(globalThis,'fetch',async (_url,opts)=>{
    if(opts.body){
      const body=JSON.parse(opts.body);
      if(body.action==='shoot')shots.push(body.shot);
    }
    return Response.json(room);
  });
  const g=open();
  await new Promise(resolve=>setImmediate(resolve));
  g.setPref('holdPower',true);assert.equal(g.startCharge(12,2000),true);
  g.applyRoom({...room,now:room.now+700});
  assert.equal(g.charging,true);assert.equal(shots.length,0);
  assert.equal(g.releaseCharge(12,3500),true);assert.equal(g.releaseCharge(12,3520),false);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(shots.length,1);assert.equal(shots[0].power,.76);
});

test('plain root waits for a choice; backing out of setup does not manufacture a saved match',t=>{
  const {open,data}=browser(t),g=open();
  assert.equal(g.home,true);assert.equal(g.hasResume,false);assert.equal(g.canAct,false);
  g.shoot();g.frame(performance.now()+90000);assert.equal(g.run,null);assert.equal(g.board.shots,0);
  g.setDialog('setup');g.setDialog('');assert.equal(data.has('bh.pool.solo.arcade.1'),false);
  g.playSolo('arcade');assert.equal(g.home,false);assert.equal(g.canAct,true);
  g.shoot();g.goHome();
  assert.equal(g.board.shots,1);assert.equal(g.hasResume,true);
  const reopened=open();assert.equal(reopened.home,true);assert.deepEqual(reopened.board,g.board);
  reopened.frame(performance.now()+90000);assert.equal(reopened.run,null);
  reopened.resumeTable();assert.equal(reopened.home,false);
});

test('music follows the visible club or arena across setup, play, training and a return to the menu',t=>{
  const {open}=browser(t),g=open();
  let scene=g.musicScene;
  t.mock.method(g.audio,'setScene',value=>{scene=value;});
  assert.equal(scene,'menu');
  g.setDialog('setup');g.themePick('midnight');assert.equal(scene,'menu');
  g.playSolo('classic');assert.equal(scene,'midnight');
  g.setDialog('options');g.setDialog('');assert.equal(scene,'midnight');
  g.themePick('garnet');assert.equal(scene,'garnet');
  g.goHome();assert.equal(scene,'menu');
  g.profile.lessons=[0];g.startLesson(1);assert.equal(scene,'garnet');
  g.goHome();g.themePick('emerald');g.startDrill('herring');assert.equal(scene,'emerald');
  g.goHome();assert.equal(scene,'menu');
});

test('legacy CPU turn cannot progress in the club and independent rule sets keep their position',t=>{
  const legacy=rack(330,2,[0,1],1);delete legacy.key;legacy.shots=4;
  const {open}=browser(t,{saved:{'luza.solo.2':legacy}});
  const g=open();assert.equal(g.prefs.rules,'classic');assert.equal(g.hasResume,true);
  g.frame(performance.now()+50000);assert.deepEqual(g.board,legacy);assert.equal(g.model().cue,null);
  g.playSolo('arcade');g.shoot();g.goHome();
  g.playSolo('classic');assert.deepEqual(g.board,legacy);
  g.goHome();g.playSolo('arcade');assert.equal(g.board.shots,1);
  g.goHome();g.playSolo('arcade',true);assert.equal(g.board.shots,0);
});

test('each lesson can be passed through the normal shot controls and a miss can be retried without changing the match',t=>{
  const s=arcadeBoard(212);s.shots=7;
  const {open,data}=browser(t,{saved:{'bh.pool.solo.arcade.1':s}}),g=open();
  const original=data.get('bh.pool.solo.arcade.1');
  const finish=t.mock.method(g.audio,'finish',()=>{});
  g.startLesson(0);g.setDialog('');g.point({x:850,y:400});g.shoot();finishShot(g);
  assert.equal(g.school.outcome.passed,false);assert.equal(g.canAct,false);assert.equal(g.profile.lessons.length,0);
  for(const [index,l] of LESSONS.entries()){
    g.startLesson(index);
    assert.equal(g.dialog,index===0?'':'intro');
    g.setDialog('');
    if(l.ball===8){g.shoot();assert.equal(g.run,null);g.callPocket(l.pocket);}
    g.point(lessonContact(l));g.shoot();finishShot(g);
    assert.equal(g.school.outcome.passed,true);
  }
  g.startLesson(0);g.setDialog('');g.shoot();g.goHome();
  assert.deepEqual(finish.mock.calls.map(c=>c.arguments[0]),[false,true,true,true]);
  assert.deepEqual(g.board,s);assert.equal(data.get('bh.pool.solo.arcade.1'),original);
  assert.deepEqual(g.profile.lessons,[0,1,2]);assert.equal(g.profile.balance,0);assert.deepEqual(g.profile.career.results,{});
  const reloaded=open();assert.deepEqual(reloaded.profile.lessons,[0,1,2]);
});

test('challenge links open their layout directly and each challenge survives switching tables',t=>{
  const day='2026-10-13', {open,page}=browser(t,{url:'https://club.test/?challenge=lilac&day='+day+'&target=6'});
  const g=open();assert.equal(g.home,false);assert.equal(g.board.challenge.bestTarget,6);
  g.shoot();finishShot(g);g.goHome();assert.equal(new URL(page.href).search,'');
  const fresh=open();assert.equal(fresh.home,true);assert.equal(fresh.hasResume,true);
  fresh.resumeTable();assert.equal(new URL(page.href).searchParams.get('target'),'6');fresh.goHome();
  fresh.startChallenge('goalie',day);fresh.shoot();finishShot(fresh);fresh.goHome();
  fresh.startChallenge('lilac',day,undefined,true);assert.equal(fresh.board.shots,1);assert.equal(fresh.board.challenge.bestTarget,6);
  fresh.goHome();fresh.playSolo('classic');fresh.goHome();fresh.startChallenge('goalie',day,undefined,true);assert.equal(fresh.board.shots,1);
});

test('completed matches, replays and a fresh rematch yield one career entry per rack',t=>{
  const b=lessonBoard(2);b.shots=8;const l=LESSONS[2];
  const {open,data}=browser(t,{saved:{'luza.solo.2':b}}),g=open();
  const finish=t.mock.method(g.audio,'finish',()=>{});
  g.resumeTable();g.callPocket(l.pocket);g.point(lessonContact(l));g.setPower(l.power);g.shoot();
  const persisted=JSON.parse(data.get('luza.solo.2'));assert.equal(persisted.winner,0);
  finishShot(g);g.goHome();assert.equal(g.profile.career.wins,1);
  assert.deepEqual(finish.mock.calls.map(c=>c.arguments),[[true]]);
  const again=open();assert.equal(again.profile.career.wins,1);
  again.playSolo('classic');assert.equal(again.board.winner,null);assert.equal(again.board.rack,b.rack+1);
  assert.equal(again.board.turn,1);assert.equal(again.board.scores[0],1);
  const {career}=JSON.parse(data.get(PROFILE_KEY));assert.equal(Object.keys(career.results).length,1);assert.equal(career.bestStreak,1);
});

test('wrong pocket and a cue-ball scratch cannot award a lesson',()=>{
  const index=2,l=LESSONS[index],ghost=lessonContact(l);
  const shot={angle:Math.atan2(ghost.y-l.cue.y,ghost.x-l.cue.x),power:l.power,spinX:0,spinY:0,called:0};
  const {sim}=playShot(lessonBoard(index),shot);
  assert.equal(lessonOutcome(index,shot,sim).passed,false);
  assert.equal(lessonOutcome(index,{...shot,called:l.pocket},{...sim,potted:[...sim.potted,{id:0,at:1}]}).passed,false);
});

test('an invitation joins directly and leaving an active room requires confirmation and restores the paused table',async t=>{
  const solo=arcadeBoard(99);solo.shots=5;
  const {open,page}=browser(t,{saved:{'bh.pool.solo.arcade.1':solo},url:'https://club.test/?room=ABC234'});
  const room={code:'ABC234',seat:1,revision:2,paired:true,departed:null,votes:0,theme:'garnet',names:['А','Б'],heroes:['kuzy','max'],now:Date.now(),ready:0,board:rack(126),replay:null};
  const calls=[];
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const body=JSON.parse(options.body);calls.push(body.action);
    const reply=body.action==='leave'?{...room,departed:1,board:{...room.board,winner:0,scores:[1,0]}}:room;
    return Response.json(reply);
  });
  const g=open(),scenes=[];
  const finish=t.mock.method(g.audio,'finish',()=>{});
  t.mock.method(g.audio,'setScene',scene=>scenes.push(scene));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(g.home,false);assert.equal(g.room.seat,1);assert.deepEqual(calls,['join']);
  assert.equal(scenes.at(-1),'garnet');
  g.applyRoom({...room,revision:3,theme:'midnight'});
  assert.equal(scenes.at(-1),'midnight');
  g.goHome();assert.equal(g.dialog,'leave');assert.equal(g.home,false);g.setDialog('');
  g.goHome();await g.action('leave');assert.equal(g.home,true);assert.equal(g.room,null);
  assert.equal(scenes.at(-1),'menu');
  assert.deepEqual(finish.mock.calls.map(c=>c.arguments),[[false]]);
  assert.deepEqual(g.board,solo);assert.equal(new URL(page.href).search,'');
  assert.equal(Object.keys(g.profile.career.results).length,1);assert.equal(g.profile.career.wins,0);
});

test('one finished room gives the winner and opponent their own sound once',t=>{
  const {open}=browser(t);
  const board=rack(126);
  const room={code:'ABC234',revision:2,paired:true,departed:null,votes:0,theme:'garnet',names:['А','Б'],heroes:['kuzy','max'],now:Date.now(),ready:0,board,replay:null};
  for(const seat of [0,1]){
    const g=open(), finish=t.mock.method(g.audio,'finish',()=>{});
    const start={...room,seat}, end={...start,revision:3,board:{...board,winner:1,scores:[0,1]}};
    g.applyRoom(start,true);g.applyRoom(end);g.applyRoom(end);
    assert.deepEqual(finish.mock.calls.map(c=>c.arguments),[[seat===1]]);
    const returning=open(), resumed=t.mock.method(returning.audio,'finish',()=>{});
    returning.applyRoom(end,true);returning.applyRoom(end);
    assert.equal(resumed.mock.callCount(),0);
  }
});

test('all super drills launch from the lab, accept the prepared shot and leave the saved match and wallet intact',async t=>{
  const {SUPER_ORDER}=await import('../lib/super-shots.ts');
  const table=arcadeBoard(194);table.shots=3;
  const {open,data,page}=browser(t,{url:'https://club.test/?practice=supers',saved:{'bh.pool.solo.arcade.1':table}});
  const g=open(),original=data.get('bh.pool.solo.arcade.1');assert.equal(g.dialog,'supers');
  const finish=t.mock.method(g.audio,'finish',()=>{});
  for(const id of SUPER_ORDER){
    g.startDrill(id);assert.equal(g.model().super.kind,id);
    g.shoot();finishShot(g);assert.equal(g.drill.outcome.passed,true,id);assert.equal(g.canAct,false);
  }
  g.startDrill('jump');g.setPower(.04);g.shoot();finishShot(g);
  assert.equal(g.drill.outcome.passed,false);
  assert.deepEqual(finish.mock.calls.map(c=>c.arguments[0]),[...SUPER_ORDER.map(()=>true),false]);
  g.goHome();assert.deepEqual(g.board,table);assert.equal(g.profile.balance,0);
  assert.deepEqual(g.profile.career.results,{});assert.equal(data.get('bh.pool.solo.arcade.1'),original);
  assert.equal(new URL(page.href).search,'');
});

test('setting a table effect, changing the cue angle and canceling a replacement preserve the announced setup',async t=>{
  const {superDrill}=await import('../lib/super-drills.ts');
  const {board}=superDrill('portal');board.shots=2;board.arcade.intent={special:null,pocket:null};
  const {open}=browser(t,{saved:{'bh.pool.solo.arcade.1':board}}),g=open();
  g.resumeTable();g.selectMove('portal');g.point({x:0,y:165},true);g.shoot();assert.equal(g.run,null);
  g.confirmMark();assert.deepEqual(g.intent.setup,{y:165});
  const angle=g.angle;assert.notEqual(g.fine(1),0);assert.notEqual(g.angle,angle);
  g.selectMove('magnet');g.callPocket(4);g.cancelMark();assert.equal(g.intent.special,'portal');
  g.selectMove('magnet');g.callPocket(2);g.confirmMark();assert.deepEqual(g.intent.setup,{pocket:2});
  g.selectMove(null);assert.equal(g.intent.special,null);assert.equal(g.intent.setup,undefined);
});

test('new lab links open the requested table directly and a drag moves only one domino',t=>{
  const {open,page}=browser(t,{url:'https://club.test/?practice=domino'}),g=open();
  assert.equal(g.drill.id,'domino');const original=structuredClone(g.intent.setup.points);
  g.selectMove('domino');g.setMarkSlot(0);g.point({x:390,y:274},true);g.point({x:390,y:280});
  g.confirmMark();assert.deepEqual(g.intent.setup.points,[{x:390,y:280},...original.slice(1)]);
  g.goHome();assert.equal(g.home,true);assert.equal(new URL(page.href).search,'');
});

test('the rope editor chooses both numbered balls, the kick rotates, and the fish patch can be resized on a rail',t=>{
  const {open}=browser(t,{url:'https://club.test/?practice=sausage'}),g=open();
  g.selectMove(null);g.selectMove('sausage');assert.deepEqual(g.draft.setup,{ids:[]});
  g.markBall(1);assert.equal(g.draft.slot,1);g.markBall(1);g.markBall(9);assert.deepEqual(g.draft.setup.ids,[1]);
  g.markBall(2);g.confirmMark();assert.deepEqual(g.intent.setup.ids,[1,2]);
  g.selectMove('kick');g.point({x:290,y:155},true);g.rotateMark(-1);g.confirmMark();
  assert.deepEqual(g.intent.setup,{x:290,y:155,angle:-1});
  g.selectMove('herring');g.point({x:610,y:1},true);g.setPatchLength(137);g.confirmMark();
  assert.deepEqual(g.intent.setup,{x:610,y:0,length:137});
  g.startDrill('prapor');g.selectMove('prapor');g.markBall(6);g.confirmMark();
  assert.deepEqual(g.intent.setup.ids,[6]);
});

test('visual contacts follow the same shot with sound off and effects can be disabled persistently',t=>{
  const {open}=browser(t);
  const g=open();
  g.setPref('sound',false);
  g.startLesson(0);
  g.setDialog('');
  g.point({x:950,y:345});
  g.setPower(.95);
  g.shoot();
  g.frame(g.run.impactAt+16);
  assert.equal(g.model().impacts[0].kind,'cue');
  for(let clock=32;g.run && clock<1400;clock+=16){
    g.frame(g.run.impactAt+clock);
    if(g.model().impacts?.some(hit=>hit.kind==='rail'))break;
  }
  const bank=g.model().impacts.find(hit=>hit.kind==='rail');
  assert.ok(bank && Math.abs(bank.x-1000)<.01 && Math.abs(bank.y-345)<.01);
  const {motion,shot}=g.model();
  assert.ok(motion.older[0].x < motion.previous[0].x);
  assert.ok(motion.previous[0].x <= 1000-12.5);
  assert.ok(shot.balls[0].vx < 0);
  assert.notEqual(motion.previous[0],shot.balls[0]);
  finishShot(g);
  assert.equal(g.model().impacts,undefined);
  g.startLesson(0);g.shoot();
  for(let clock=0;g.run && clock<1100;clock+=16){
    g.frame(g.run.impactAt+clock);
    if(g.model().impacts?.some(hit=>hit.kind==='collide'))break;
  }
  assert.ok(g.model().impacts.some(hit=>hit.kind==='collide' && hit.x===500));
  finishShot(g);
  assert.equal(g.school.outcome.passed,true);
  g.setPref('effects',false);
  const quiet=open();
  quiet.startLesson(0);quiet.setDialog('');quiet.shoot();
  quiet.frame(quiet.run.impactAt+16);
  assert.deepEqual(quiet.model().impacts,[]);
  assert.equal(quiet.model().motion,undefined);
  assert.equal(quiet.model().visuals,false);
  finishShot(quiet);assert.equal(quiet.school.outcome.passed,true);
});

test('swipe sensitivity scales horizontal travel without changing the arrow step', t=>{
  const {open}=browser(t,{saved:{'luza.prefs.1':{guide:false}}});
  const game=open();
  assert.equal(game.prefs.swipeSensitivity,100);
  game.playSolo('classic');
  const start={x:200,y:90},end={x:236,y:115};
  const angle=game.angle;
  const step=game.fine(1);
  for(const percent of [1,1.5,12.5,25,50,100,150,200]){
    game.setPref('swipeSensitivity',percent);
    game.angle=angle;
    assert.equal(game.fine(1),step);
    game.angle=angle;
    game.startGesture(1,start,start);
    game.endGesture(1,end,end);
    assert.ok(Math.abs(game.angle-(angle-.2*percent/100))<1e-10);
  }
  assert.equal(open().prefs.swipeSensitivity,200);
});
