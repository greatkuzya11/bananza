import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {advanceSchool,schoolAction,schoolProfile,startTable,firstLocked} from '../lib/school.ts';
import {TABLES,solutionShot} from '../lib/school-tables.ts';
import {freshProfile} from '../lib/arcade-profile.ts';
import {shotGuide,shotProblem,playShot} from '../lib/pool.ts';
import {ClubGame} from '../lib/session.ts';

test('each school table has a distinct WebP cover within the combined 2 MB budget',()=>{
  let total=0;
  const hashes=new Set();
  for(let i=1;i<=TABLES.length;i++){
    const name=String(i).padStart(2,'0')+'.webp';
    const data=readFileSync(new URL('../../../public/billiards/art/school/'+name,import.meta.url));
    assert.equal(data.toString('ascii',8,12),'WEBP',name);
    total+=data.length;
    hashes.add(createHash('sha256').update(data).digest('hex'));
  }
  assert.equal(hashes.size,TABLES.length);
  assert.ok(total<=2_000_000,'School covers: '+total+' bytes');
});

test('36 tables, sequential unlocks and three stars through player controls',async t=>{
  assert.equal(TABLES.length,36);
  globalThis.document={hidden:false};
  t.after(()=>delete globalThis.document);
  const g=new ClubGame();
  g.audio.unlock=()=>{};
  g.audio.finish=()=>{};
  for(const [index,l] of TABLES.entries()){
    assert.equal(firstLocked(g.profile),index+1);
    assert.ok(l.steps.length<=5);
    g.startLesson(index);
    assert.equal(g.dialog,'intro');
    g.shoot();
    assert.equal(g.run,null);
    g.setDialog('');
    for(const [n,goal] of l.steps.entries()){
      const where='table '+(index+1)+' shot '+(n+1);
      const s=solutionShot(index,g.board),m=s.setup;
      assert.equal(shotProblem(g.board,s),null,where);
      if(s.special)g.selectMove(s.special);
      if(m){
        assert.ok(g.draft,where);
        if(m.length)g.setPatchLength(m.length);
        if(m.ids)for(const id of m.ids)g.markBall(id);
        else if(m.points)for(const p of m.points)g.point(p,true);
        else if(m.pocket!=null)g.callPocket(m.pocket);
        else g.point({x:m.x??1,y:m.y},true);
        if(m.angle!=null)g.rotateMark(Math.round(m.angle*180/Math.PI)*Math.PI/180);
        g.confirmMark();
      }
      if(s.called!=null)g.callPocket(s.called);
      const cue=g.board.balls[0];
      g.point({x:cue.x+30*Math.cos(s.angle),y:cue.y+30*Math.sin(s.angle)});
      g.setSpin(0,s.spinY);
      g.setPower(Math.round(s.power*100)/100);
      assert.equal(g.intent.special,s.special??null,where);
      assert.deepEqual(g.intent.setup,s.setup,where);
      assert.ok(Math.cos(g.angle-s.angle)>.99999999,where);
      g.shoot();
      assert.ok(g.run,where);
      g.settle(true);
      assert.equal(g.board.shots,n+1);
      assert.equal(g.school.outcome?.text&&g.school.outcome.passed===false?g.school.outcome.text:null,null,where);
      assert.equal(g.board.school.open,goal.open??g.school.previous.school.open,where);
      for(const [id] of goal.pots)assert.equal(g.board.balls[id].pocketed,true,where);
    }
    assert.equal(g.school.outcome.stars,3,'table '+(index+1));
    assert.equal(g.profile.stars[index],3);
  }
  assert.equal(Object.values(g.profile.stars).reduce((a,b)=>a+b),108);
  assert.deepEqual(g.profile.career.results,{});
});

test('each step tolerates small errors on both sides, no trick can be skipped or merely declared',()=>{
  for(const [i,l] of TABLES.entries()){
    let a=startTable(i);
    for(const goal of l.steps){
      const s=solutionShot(i,a.board),where='table '+(i+1)+' shot '+(a.board.shots+1);
      for(const direction of [1,-1]){
        const alt=advanceSchool(a,{...s,angle:s.angle+direction*.0001});
        assert.notEqual(alt.outcome?.passed,false,where);
        if(!goal.cap||direction===-1){
          const soft=advanceSchool(a,{...s,power:s.power+direction*.001});
          assert.notEqual(soft.outcome?.passed,false,where);
        }
      }
      if(goal.move){
        for(const offset of [0,.001,-.08,.5]){
          const fake=advanceSchool(a,{...s,angle:s.angle+offset,special:undefined,setup:undefined});
          assert.equal(fake.outcome?.passed,false,where);
        }
        const {sim}=playShot(a.board,s);
        sim.super.used=false;
        assert.equal(advanceSchool(a,s,sim).outcome.passed,false);
        if(goal.over){
          sim.super.used=true;sim.super.cleared.clear();
          assert.equal(advanceSchool(a,s,sim).outcome.passed,false);
        }
      }
      a=advanceSchool(a,s);
    }
    assert.equal(a.outcome.stars,3);
  }
});

test('legacy gaps, replay, undo after a miss, best stars and locked lessons',()=>{
  const p=schoolProfile({...freshProfile(),lessons:[0,2],stars:undefined});
  assert.deepEqual(p.stars,{0:1,2:1});
  assert.equal(firstLocked(p),2);
  assert.throws(()=>schoolAction(p,{index:35,op:'start'}));
  const cmd=(op,shot)=>schoolAction(p,{op,index:1,shot});
  const a=cmd('start'),s=solutionShot(1,a.board);
  assert.equal(cmd('shot',{...s,angle:0}).outcome.passed,false);
  assert.deepEqual(cmd('undo').board,a.board);
  assert.throws(()=>cmd('undo'));
  assert.equal(cmd('shot',s).outcome.stars,2);
  assert.equal(firstLocked(p),4);
  cmd('start');cmd('hint');cmd('hint');assert.equal(cmd('shot',s).outcome.stars,3);
  cmd('start');cmd('hint');cmd('hint');cmd('demo');assert.equal(cmd('shot',s).outcome.stars,2);
  assert.equal(p.stars[1],3);
});

test('demo uses a separate simulation, undo restores gates and inventory',async()=>{
  const g=new ClubGame();
  g.audio.unlock=()=>{};
  g.profile.lessons=Array.from({length:35},(_,i)=>i);
  g.startLesson(35);
  g.setDialog('');
  await g.schoolCommand('hint');await g.schoolCommand('hint');
  const board=structuredClone(g.board);
  await g.schoolCommand('shot',35,solutionShot(35,g.board));
  g.settle(true);
  assert.equal(g.board.school.open,1);
  assert.ok(!g.board.school.moves.includes('jump'));
  const saved=structuredClone(g.board);
  await g.schoolCommand('demo');
  for(let n=0;n<5;n++){g.playExample();g.settle(true);}
  assert.deepEqual(g.board,saved);
  assert.equal(g.profile.lessons.length,35);
  await g.schoolCommand('undo');
  assert.deepEqual(g.board,board);
  assert.ok(g.school.assisted);
});
test('walls reflect the cue identically in preview and play, gates open mid-shot',()=>{
  const b=startTable(19).board,s=solutionShot(19,b);
  const open=playShot(b,s).sim;
  assert.equal(open.school.open,1);
  assert.equal(open.potted[0].id,1);
  b.school.pads=[];
  const shut=playShot(b,s).sim;
  assert.ok(!shut.balls[1].pocketed);
  b.school.walls=[[400,100,400,480]];
  const left={...s,angle:Math.PI,power:.15};
  const guide=shotGuide(b,left);
  assert.ok(guide.path.some(p=>Math.abs(p.x-417.5)<.01));
  assert.ok(playShot(b,left).sim.balls[0].x>417.5);
});
