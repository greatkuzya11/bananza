import test from 'node:test';
import assert from 'node:assert/strict';
import { activeArcade, canSpecial, curvature, curveSpan, GOLD_BALL } from '../lib/arcade.ts';
import { arcadeBoard, aimGuide, challengeBoard, playShot, rack, resolveShot, shotGuide, shotProblem, startShot, step, vortexGuide } from '../lib/pool.ts';
import { collectRack, equip, freshProfile, recordChallenge } from '../lib/arcade-profile.ts';
import { chooseShot } from '../lib/opponent.ts';

const base={angle:0,power:.63,spinX:0,spinY:0};
function placed(points){
  const s=arcadeBoard(42);s.opening=false;s.groups=['solid','stripe'];s.shots=2;
  for(const b of s.balls){
    const xy=points[b.id];b.pocketed=!xy;
    if(xy)[b.x,b.y]=xy;
  }
  return s;
}
function until(sim,predicate){while(!sim.done&&!predicate(sim))step(sim);return sim;}
test('arcade abilities require a legal phase and each seat gets one charge per rack',()=>{
  const s=placed({0:[220,250],1:[350,250],8:[850,100],9:[720,410]});
  assert.ok(shotProblem(rack(17),{...base,special:'kuzy'}));
  assert.ok(shotProblem({...s,opening:true},{...base,special:'kuzy'}));
  assert.ok(shotProblem(s,{...base,special:'bad'}));
  assert.ok(shotProblem(s,{...base,bonusPocket:6}));
  assert.equal(shotProblem(s,{...base,special:'kuzy',bonusPocket:3}),null);
  const r=playShot(s,{...base,special:'kuzy'});
  assert.deepEqual(s.arcade.spent,[false,false]);assert.deepEqual(r.state.arcade.spent,[true,false]);
  assert.ok(shotProblem({...r.state,turn:0},{...base,special:'kuzy'}));
  assert.ok(canSpecial({...r.state,turn:1}));
  s.balls[1].pocketed=true;assert.equal(activeArcade(s),false);
  assert.ok(shotProblem(s,{...base,special:'dron',called:4}));
});
test('the fountain opens only the forward cluster on a legal first hit',()=>{
  const s=placed({0:[200,250],1:[360,250],2:[405,286],3:[309,201]});
  const sim=until(startShot(s,{...base,special:'kuzy'}),q=>q.first!==null);
  assert.equal(sim.first,1);assert.ok(sim.balls[2].vy>70&&sim.balls[2].vx>70);
  assert.equal(sim.balls[3].vx,0);assert.equal(sim.balls[3].vy,0);
  const foul=placed({0:[200,250],9:[360,250],2:[405,286]});
  const other=until(startShot(foul,{...base,special:'kuzy'}),q=>q.first!==null);
  assert.equal(other.first,9);assert.equal(other.arc.triggered,false);assert.equal(other.balls[2].vy,0);
});
test('the two seeds can each reach one distant ball, then disappear without becoming balls',()=>{
  const s=placed({0:[200,250],1:[350,250],2:[515,294],3:[515,206],4:[650,330]});
  const sim=until(startShot(s,{...base,special:'max'}),q=>q.first!==null);
  assert.equal(sim.arc.seeds.length,2);until(sim,q=>!q.arc.seeds.length);
  assert.ok(sim.balls[2].vy>40&&sim.balls[3].vy< -40);
  assert.equal(sim.balls[4].vx,0);assert.equal(sim.balls.length,16);
});
test('vortex bends around a blocker as previewed, in both directions and on replay',()=>{
  for(const sign of [-1,1]){
    const side=sign*.75,k=curvature(side),arc=k*curveSpan;
    const tx=200+Math.sin(arc)/k+95*Math.cos(arc),ty=250+(1-Math.cos(arc))/k+95*Math.sin(arc);
    const s=placed({0:[200,250],1:[tx,ty],9:[200+(tx-200)*.48,250+(ty-250)*.48]});
    const cue=s.balls[0],straight=Math.atan2(ty-cue.y,tx-cue.x);
    assert.equal(aimGuide(s.balls,cue,straight).ballId,9);
    const guide=vortexGuide(s.balls,cue,0,side);assert.equal(guide.ballId,1);
    const shot={...base,special:'dron',spinX:side}, sim=until(startShot(s,shot),q=>q.first!==null);
    assert.equal(sim.first,1);assert.ok(Math.hypot(sim.balls[0].x-guide.x,sim.balls[0].y-guide.y)<6);
    assert.deepEqual(playShot(s,shot).state,playShot(structuredClone(s),shot).state);
  }
});
test('a declared own ball and a two-pocket split pay separately, never on a foul or break',()=>{
  const board=placed({0:[200,250],1:[350,250],2:[700,310],8:[650,50],9:[685,250]});
  const shot={...base,bonusPocket:2}, sim=startShot(board,shot);
  sim.first=1;sim.afterRail=true;sim.potted=[{id:9,at:3},{id:1,at:2},{id:2,at:5}];
  let a=resolveShot(board,shot,sim).arcade;
  assert.deepEqual(a.last,{seat:0,caught:1,split:[1,2],amount:3});assert.deepEqual(a.earned,[3,0]);assert.equal(board.arcade.earned[0],0);
  sim.potted[2].at=2;assert.equal(resolveShot(board,shot,sim).arcade.last.amount,1);
  sim.first=9;assert.equal(resolveShot(board,shot,sim).arcade.last.amount,0);
  sim.first=1;sim.potted.push({id:0,at:2});assert.equal(resolveShot(board,shot,sim).arcade.last.amount,0);
  assert.equal(resolveShot({...board,opening:true},shot,sim).arcade.last.amount,0);
});
test('daily racks are shared by date, their golden pot makes a physical wave, and stop after three shots',()=>{
  const day='2026-12-09', a=challengeBoard('lilac',day), b=challengeBoard('lilac',day,13);
  assert.deepEqual(a.balls,b.balls);assert.notDeepEqual(a.balls,challengeBoard('lilac','2026-12-10').balls);
  assert.equal(a.balls.length,20);const initial=structuredClone(a);
  for(const item of a.balls)item.pocketed=![0,1,GOLD_BALL].includes(item.id);
  Object.assign(a.balls[0],{x:500,y:150});Object.assign(a.balls[1],{x:628,y:96});Object.assign(a.balls[GOLD_BALL],{x:500,y:56});
  const r=playShot(a,{...base,angle:-Math.PI/2,power:.34});
  assert.ok(r.sim.potted.some(x=>x.id===GOLD_BALL));assert.ok(r.state.balls[1].x>650);
  let s=initial;
  for(let i=0;i<3;i++){assert.equal(s.winner,null);s=playShot(s,base).state;}
  assert.equal(s.shots,3);assert.equal(s.turn,0);assert.notEqual(s.winner,null);
});
test('keeper blocks physically, a timed goal can pass, and a hat trick ends the challenge',()=>{
  const s=challengeBoard('goalie','2026-12-09'),cue=s.balls[0],obj=s.balls[1];
  const dx=1000-obj.x,dy=-obj.y,len=Math.hypot(dx,dy);
  const angle=Math.atan2(obj.y-25*dy/len-cue.y,obj.x-25*dx/len-cue.x);
  const results=Array.from({length:24},(_,i)=>playShot(s,{...base,angle,power:.51,keeperTime:i/12}));
  const goal=results.find(r=>r.state.challenge.score===1);
  assert.ok(goal);assert.ok(results.some(r=>r.state.challenge.score===0));
  const end=resolveShot({...s,shots:3,challenge:{...s.challenge,score:2}},base,goal.sim);
  assert.equal(end.winner,0);assert.equal(end.challenge.score,3);
  const missed=results.find(r=>r.state.challenge.score===0);
  assert.equal(resolveShot({...s,shots:4},base,missed.sim).winner,1);
});
test('profile grants increases only once and bought equipment can be switched without paying again',()=>{
  const p=freshProfile();collectRack(p,'room-key',3);collectRack(p,'room-key',3);
  assert.equal(p.balance,3);assert.equal(equip(p,'lilac'),false);assert.equal(equip(p,'banana'),true);
  assert.equal(p.balance,0);equip(p,'none');assert.equal(equip(p,'banana'),true);assert.equal(p.trail,'banana');
  recordChallenge(p,{kind:'lilac',day:'2026-12-09',score:9});
  recordChallenge(p,{kind:'lilac',day:'2026-12-09',score:6});assert.equal(p.balance,3);
  recordChallenge(p,{kind:'lilac',day:'2026-12-09',score:12});assert.equal(p.balance,4);
  assert.ok(equip(p,'victoryMarimba'));assert.equal(p.balance,0);
});
test('the computer can announce its own charge and respects a spent one',()=>{
  const s=placed({0:[200,250],1:[350,250],2:[430,310],8:[820,100],9:[810,410]});s.shots=7;
  const shot=chooseShot(s,'club',()=>.5,'kuzy');
  // A clean pot without a second ball in the cone saves the charge.
  assert.equal(shot.special,undefined);assert.equal(shotProblem(s,shot),null);
  assert.deepEqual(playShot(s,shot).sim.potted.map(p=>p.id),[2]);
  s.balls[2].y=286;
  assert.equal(chooseShot(s,'club',()=>.5,'kuzy').special,'kuzy');
  // With a small aiming error the directional kick beats the fountain.
  const better=chooseShot(s,'club',()=>.65,'kuzy');
  assert.equal(better.special,'kick');assert.equal(shotProblem(s,better),null);
  assert.deepEqual(playShot(s,better).sim.potted.map(b=>b.id),[1]);
  s.arcade.spent=[true,false];assert.equal(chooseShot(s,'club',()=>.5,'kuzy').special,undefined);
});

test('volley previews both off-axis targets and its seeds ignore the eight and opposing balls',()=>{
  const board=placed({0:[200,250],1:[350,250],2:[580,388],3:[580,112],8:[465,319],9:[465,181]});
  const shot={...base,special:'max'},guide=shotGuide(board,shot);
  assert.equal(guide.seedRays.length,2);
  for(const [i,y] of [-138,138].entries()){
    assert.ok(Math.hypot(guide.seedRays[i].x-230,guide.seedRays[i].y-y)<.02);
  }
  const sim=startShot(board,shot);until(sim,q=>q.first!==null&&!q.arc.seeds.length);
  assert.ok(sim.balls[2].vy>90&&sim.balls[3].vy< -90);
  for(const id of [8,9])assert.equal(Math.hypot(sim.balls[id].vx,sim.balls[id].vy),0);
});
