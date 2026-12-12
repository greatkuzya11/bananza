import test from 'node:test';
import assert from 'node:assert/strict';
import { canUseMove, afterArcade, charges, intentError } from '../lib/arcade.ts';
import { playShot, startShot, step, STEP, shotGuide, shotProblem } from '../lib/pool.ts';
import { SUPER_ORDER, setupProblem } from '../lib/super-shots.ts';
import { superDrill, drillPassed } from '../lib/super-drills.ts';

for(const id of SUPER_ORDER)test('practice table, cue guide and replay: '+id,()=>{
  const {board,shot}=superDrill(id),before=JSON.stringify(board);
  assert.equal(shotProblem(board,shot),null);
  const {state,sim}=playShot(board,shot),guide=shotGuide(board,shot);
  assert.equal(state.inHand,false);assert.equal(drillPassed(id,sim),true);
  assert.equal(guide.ballId,sim.first);
  const control=playShot(board,{...shot,special:undefined,setup:undefined});
  if(['jump','portal','sign','giant'].includes(id))assert.notEqual(control.sim.first,sim.first);
  if(['ice','magnet','lightning','flush'].includes(id))assert.notDeepEqual(control.state.balls,sim.balls);
  if(id==='portal')assert.equal(guide.path.filter(p=>p.move).length,1);
  if(id==='jump')assert.ok(sim.super.cleared.has(9));
  if(id==='slam')assert.deepEqual([...sim.super.hits].sort(),[3,9]);
  if(id==='save')assert.equal(control.state.note,'Биток в лузе');
  if(id==='flush')assert.equal(sim.super.launched,5);
  const remote=playShot(JSON.parse(before),JSON.parse(JSON.stringify(shot)));
  assert.deepEqual(remote.state,state);assert.equal(JSON.stringify(board),before);
  assert.equal(state.arcade.spent[0],id!=='flush');
  assert.equal(state.arcade.flushed[0],id==='flush');
});

test('only clean own pots count, and flush is a separate once-per-rack charge',()=>{
  const {board,shot}=superDrill('ice'),a=board.arcade;
  a.books=[3,0];a.spent=[true,false];
  const sim={potted:[{id:1,at:0},{id:2,at:1},{id:10,at:3}]};
  const ordinary={...shot,special:undefined};
  const clean=afterArcade(board,board,ordinary,sim,true);
  assert.deepEqual(clean.books,[4,0]);
  assert.deepEqual(afterArcade(board,board,ordinary,sim,false).books,[3,0]);
  const eligible={...board,arcade:clean};
  assert.ok(canUseMove(eligible,'flush'));assert.equal(canUseMove(eligible,'ice'),true); // the split also earned a second charge
  const used=afterArcade(eligible,eligible,{...ordinary,special:'flush'},sim,false);
  assert.equal(canUseMove({...eligible,arcade:used},'flush'),false);
  assert.equal(canUseMove({...eligible,opening:true},'flush'),false);
  assert.equal(canUseMove({...eligible,arcade:{...clean,books:undefined}},'flush'),false);
});

test('unconfirmed or invalid placements and incorrect pocket rescues cannot change the rules',()=>{
  const {board,shot}=superDrill('save');
  assert.ok(shotProblem(board,{...shot,setup:{pocket:7}}));
  assert.ok(shotProblem(board,{...shot,setup:{pocket:1,x:340}}));
  assert.ok(shotProblem(board,{...shot,special:'ice'}));
  assert.ok(shotProblem(board,{...shot,special:'sign',setup:{x:405,y:309,angle:0}}));
  assert.ok(setupProblem(board,'flush',{x:0,y:250,angle:Math.PI}));
  assert.ok(setupProblem(board,'portal',{y:30}));
  const wrong=playShot(board,{...shot,setup:{pocket:4}});
  assert.equal(wrong.sim.super.used,false);assert.equal(wrong.state.note,'Биток в лузе');
  const low=playShot(board,{...shot,power:.44});
  assert.equal(low.sim.super.used,true);assert.equal(low.state.note,'После касания не было борта');
  board.groups=['stripe','solid'];const f=playShot(board,shot);
  assert.equal(f.sim.super.used,true);assert.equal(f.state.note,'Первым задет чужой шар');
});

test('ice absorbs follow spin after the first legal touch and portal retains its incoming direction',()=>{
  const ice=superDrill('ice'),sim=startShot(ice.board,{...ice.shot,spinY:.85});
  while(sim.first===null&&!sim.done)step(sim);
  assert.equal(sim.first,3);assert.equal(sim.balls[0].vx,0);assert.equal(sim.balls[0].vy,0);
  const {board,shot}=superDrill('portal'),p=startShot(board,shot);
  while(!p.super.used&&!p.done){const {vx,vy}=p.balls[0];step(p);
    if(p.super.used){assert.ok(Math.abs(Math.atan2(p.balls[0].vy,p.balls[0].vx)-Math.atan2(vy,vx))<1e-8);
      assert.equal(p.super.pulses.length,2);assert.equal(p.super.pulses[0].y,p.super.pulses[1].y);}
  }
  assert.ok(p.super.used);
});

test('legacy arcade saves can start counting new deposits',()=>{
  const {board,shot}=superDrill('ice');
  delete board.arcade.books;delete board.arcade.flushed;
  const {state}=playShot(board,shot);
  assert.deepEqual(state.arcade.books,[1,0]);assert.deepEqual(state.arcade.flushed,[false,false]);
});

test('a single jump clears at most one obstacle',()=>{
  const {board,shot}=superDrill('jump');
  Object.assign(board.balls[10],{x:500,y:227,pocketed:false});
  const {sim,state}=playShot(board,shot);
  assert.deepEqual([...sim.super.cleared],[9]);assert.equal(sim.first,10);
  assert.equal(state.note,'Первым задет чужой шар');
});

test('the rope needs two separate eligible balls and stays slack if the leader moves toward its partner',()=>{
  const {board,shot}=superDrill('sausage');
  for(const ids of [[1],[1,1],[1,9],[1,8],[0,1],[1,5]])assert.ok(shotProblem(board,{...shot,setup:{ids}}));
  const swapped=playShot(board,{...shot,setup:{ids:[2,1]}});
  assert.equal(swapped.sim.super.used,false);
  board.groups=[null,null];assert.equal(shotProblem(board,shot),null);
  assert.ok(shotProblem(board,{...shot,setup:{ids:[1,9]}}));
  board.balls[2].pocketed=true;assert.equal(canUseMove(board,'sausage'),false);
});

test('the boot redirects the first crossing at different speeds, independent of the clock',()=>{
  const {board,shot}=superDrill('kick'),times=[];
  for(const power of [.20,.25,.45,.60,.87]){
    const {sim}=playShot(board,{...shot,power});
    assert.equal(sim.super.trick.phase,2);assert.deepEqual([...sim.super.hits],[3]);
    assert.ok(sim.potted.some(p=>p.id===3&&p.at===1));
    times.push(sim.super.pulses[0].at);
  }
  assert.ok(times.every((t,i)=>!i||t<times[i-1]));
  assert.equal(playShot(board,{...shot,power:.09}).sim.super.used,false);
  board.groups=['stripe','solid'];assert.equal(playShot(board,shot).sim.super.used,false);
  assert.ok(shotProblem(board,{...shot,setup:{...shot.setup,x:-100}}));
});

test('domino needs three ordered reachable marks and pushes only after the third falls',()=>{
  const {board,shot}=superDrill('domino'),[a,b,c]=shot.setup.points;
  for(const points of [[a,b],[a,a,c],[a,{x:910,y:450},c],[board.balls[6],b,c],[a,{x:NaN,y:10},c]])assert.ok(shotProblem(board,{...shot,setup:{points}}));
  const sim=startShot(board,shot),phases=new Set();
  while(!sim.done){step(sim);const f=sim.super;phases.add(f.trick.phase);if(f.trick.phase<4)assert.equal(f.hits.size,0);}
  assert.deepEqual([...phases],[0,1,2,3,4]);assert.deepEqual([...sim.super.hits],[2]);
  board.balls[2].pocketed=true;
  const noSecond=playShot(board,shot);assert.equal(noSecond.sim.super.trick.phase,4);assert.equal(noSecond.sim.super.hits.size,0);
});

test('herring slides along the selected rail and releases at its end; other rails behave normally',()=>{
  const {board,shot}=superDrill('herring'),sim=startShot(board,shot),edge=shot.setup.x+shot.setup.length/2;
  for(const bad of [{x:500,y:0,length:100},{x:600,y:0,length:450},{x:500,y:48,length:60}])assert.ok(shotProblem(board,{...shot,setup:bad}));
  let entered=false,left=false;
  while(!sim.done){
    const prev=sim.super.trick.phase;step(sim);const t=sim.super.trick;
    if(t.phase===1){entered=true;assert.equal(t.ball,5);assert.ok(Math.abs(sim.balls[5].y-12.53)<.005);assert.ok(Math.abs(sim.balls[5].vy)<1e-8);}
    if(prev===1&&t.phase===2){left=true;assert.ok(sim.balls[5].x>=edge-.1);assert.ok(sim.balls[5].vy>0);}
  }
  assert.ok(entered&&left);assert.equal(playShot(board,{...shot,setup:{...shot.setup,y:500}}).sim.super.used,false);
});

test('Prapor flees one ball diameter away from the cue, cannot cross another ball and never waives first-contact fouls',()=>{
  const {board,shot}=superDrill('prapor'),start=board.balls[9];
  const {sim}=playShot(board,shot),end=sim.balls[9],t=sim.super.trick;
  assert.equal(t.phase,2);assert.ok(Math.abs(Math.hypot(end.x-start.x,end.y-start.y)-25)<.02);
  const blocked=structuredClone(board);
  Object.assign(blocked.balls[11],{x:start.x+Math.cos(t.direction)*30,y:start.y+Math.sin(t.direction)*30,pocketed:false});
  const stop=playShot(blocked,shot);assert.ok(stop.sim.super.trick.travel<6);
  assert.ok(Math.hypot(stop.sim.balls[9].x-stop.sim.balls[11].x,stop.sim.balls[9].y-stop.sim.balls[11].y)>=24.99);
  assert.ok(shotProblem(board,{...shot,setup:{ids:[8]}}));
  const bank=playShot(board,{...shot,angle:Math.atan2(start.y-board.balls[0].y,start.x-board.balls[0].x)});
  assert.equal(bank.sim.super.used,true);assert.equal(bank.sim.first,6);assert.equal(bank.state.inHand,false);
});

test('computer candidates can activate all five new moves with legal setups through the normal physics engine',async()=>{
  const {bananaPlans}=await import('../lib/opponent-tricks.ts');
  for(const id of ['sausage','kick','domino','herring','prapor']){
    const {board,shot}=superDrill(id);
    const {special,setup,...regular}=shot,first=playShot(board,regular).sim.first;
    const choice=bananaPlans(board,regular,first).find(s=>s.special===id);
    assert.ok(choice,id);assert.equal(shotProblem(board,choice),null);assert.ok(playShot(board,choice).sim.super.used);
  }
});

test('Prapor sidesteps a blocker, but both blocked exits preserve a real foul',()=>{
  const {board,shot}=superDrill('jump');
  const dodge={...shot,special:'prapor',setup:{ids:[9]}};
  assert.equal(playShot(board,{...shot,special:undefined}).sim.first,9);
  const a=playShot(board,dodge);
  assert.equal(a.sim.first,4);assert.equal(a.state.inHand,false);assert.equal(shotGuide(board,dodge).ballId,4);
  for(const [id,x] of [[10,470],[11,530]])Object.assign(board.balls[id],{x,y:258,pocketed:false});
  const blocked=playShot(board,dodge);
  assert.equal(blocked.sim.first,9);assert.equal(blocked.state.note,'Первым задет чужой шар');
  assert.equal(blocked.state.arcade.spent[0],true);
});

test('one additional charge per seat, even if earned before spending, with no carry-over of wallet gold',()=>{
  const {board}=superDrill('slam');
  const award=(shot,clean=true)=>board.arcade=afterArcade(board,board,shot,{potted:[{id:1,at:0}]},clean);
  const call={bonusPocket:0};
  board.arcade.earned=[100,20];delete board.arcade.rackSlices;
  award(call,false);assert.equal(charges(board.arcade,0),1);
  award(call);assert.equal(charges(board.arcade,0),1);
  award(call);assert.equal(charges(board.arcade,0),2);
  assert.equal(charges(board.arcade,1),1);
  award({...call,special:'ice'});assert.equal(charges(board.arcade,0),1);
  assert.equal(intentError(board,'ice',null),null);
  award({...call,special:'ice'});award(call);
  assert.equal(charges(board.arcade,0),0);assert.ok(intentError(board,'ice',null));
  assert.equal(board.arcade.earned[0],105);
  assert.ok(canUseMove(board,'flush'));
});

test('unused placement is refunded once on clean play, without losing gold or refunding fouls',()=>{
  const {board,shot}=superDrill('ice');
  const miss={...shot,special:'magnet',setup:{pocket:4},bonusPocket:2};
  const first=playShot(board,miss).state.arcade;
  assert.ok(first.last.returned);assert.equal(first.earned[0],1);assert.equal(first.spent[0],false);
  const retry=playShot({...board,arcade:first},miss).state.arcade;
  assert.equal(retry.spent[0],true);assert.ok(!retry.last.returned);assert.equal(charges(retry,0),1);
  const foul=playShot(board,{...miss,angle:Math.PI}).state.arcade;
  assert.equal(foul.spent[0],true);assert.equal(foul.earned[0],0);
});

test('no wasteful domino with a single colour left and no direct jet impulse to the eight',()=>{
  const {board,shot}=superDrill('flush');
  assert.equal(canUseMove(board,'domino'),true);
  board.balls[1].pocketed=true;
  Object.assign(board.balls[8],{x:245,y:117.3,pocketed:false});
  assert.equal(canUseMove(board,'domino'),false);
  const {sim,state}=playShot(board,shot);
  assert.equal(sim.super.hits.size,0);assert.equal(sim.balls[8].x,245);
  assert.ok(state.arcade.last.returned);assert.equal(state.arcade.flushed[0],false);
});
