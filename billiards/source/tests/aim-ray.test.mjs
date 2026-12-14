import assert from 'node:assert/strict';
import test from 'node:test';
import { beamLight, LIGHT_RANGE } from '../lib/aim-ray.ts';
import { POCKETS, R, playShot, rack, shotGuide, startShot, step } from '../lib/pool.ts';
import { samplePocketFall } from '../lib/pocket-fall.ts';
import { superDrill } from '../lib/super-drills.ts';
import { drawAimGuide } from '../lib/table-art.ts';

const stroke = {angle:-1.16, power:1, spinX:0, spinY:0};
const gap = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const length = path => path.slice(1).reduce((d,p,i) => d+(p.move?0:gap(path[i],p)),0);
function table(cue, targets = []) {
  const board = rack(48);
  for (const ball of board.balls) ball.pocketed = true;
  [cue,...targets].forEach(([x,y],id) => Object.assign(board.balls[id],{x,y,pocketed:false}));
  return board;
}
function near(a,b,tolerance = 1e-6) { assert.ok(Math.abs(a-b) < tolerance, `${a} vs ${b}`); }

function vertexDistance(path, point) {
  return Math.min(...path.map(vertex => gap(vertex,point)));
}
function pathDistance(path, point) {
  let nearest = Infinity;
  for (let i=1; i<path.length; i++) {
    const a=path[i-1], b=path[i];
    if (b.move) continue;
    const dx=b.x-a.x, dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
    nearest=Math.min(nearest,Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy));
  }
  return nearest;
}
const point = ball => ({x:ball.x,y:ball.y});

// Observe the playing engine like an ordinary replay, without enabling its aim probe.
function livePaths(board, shot) {
  const sim=startShot(board,shot), cue=[point(sim.balls[0])], object=[];
  let hit=null, normal=null, collisions=0;
  while (!sim.done) {
    step(sim, kind => {
      if(kind==='rail' && collisions<2)(hit?object:cue).push(point(sim.balls[sim.first??0]));
      if(kind!=='collide')return;
      collisions++;
      if (!hit && sim.first!==null) {
        hit=point(sim.balls[0]);
        cue.push(hit);
        const ball=sim.balls[sim.first], speed=Math.hypot(ball.vx,ball.vy);
        normal={x:ball.vx/speed,y:ball.vy/speed};
        object.push(point(ball));
      }else if(hit && collisions===2)object.push(point(sim.balls[sim.first]));
    });
    const tracked=sim.balls[sim.first ?? 0];
    if (!hit) cue.push(point(tracked));
    else if(collisions<2)object.push(point(tracked));
    if (collisions>=2 || tracked.pocketed || !(tracked.vx || tracked.vy)) break;
  }
  return {cue,object,hit,normal,collisions,sim};
}
function checkAgainstPlay(board,shot) {
  const before=JSON.stringify(board), guide=shotGuide(board,shot), live=livePaths(board,shot);
  assert.equal(guide.ballId,live.sim.first);
  for (const p of live.cue) near(pathDistance(guide.path,p),0,.005);
  if (live.hit) {
    near(gap(guide,live.hit),0,.005);
    near(gap({x:guide.nx,y:guide.ny},live.normal),0,1e-8);
    for (const p of live.object) near(pathDistance(guide.objectPath,p),0,.005);
  } else assert.deepEqual(guide.objectPath,[]);
  assert.equal(JSON.stringify(board),before);
  return {guide,live};
}

test('ordinary cuts keep their geometric contact and outgoing direction at every strength that reaches the ball', () => {
  const board=table([180,250],[[390,250]]);
  for (const power of [.28,.5,.75,1]) for (const side of [-1,1]) {
    for (const fraction of [0,.45,.65,.82,.92,.975,.993,.9999]) {
      const shot={...stroke,power,angle:Math.asin(side*fraction*2*R/210)};
      const {guide}=checkAgainstPlay(board,shot);
      const ux=Math.cos(shot.angle),uy=Math.sin(shot.angle);
      const travel=210*ux-2*R*Math.sqrt(1-fraction*fraction);
      const x=180+travel*ux,y=250+travel*uy;
      assert.equal(guide.ballId,1);
      near(guide.x,x);near(guide.y,y);
      near(guide.nx,(390-x)/(2*R));near(guide.ny,(250-y)/(2*R));
    }
  }
  const outside=checkAgainstPlay(board,{...stroke,power:.28,angle:Math.asin(1.001*2*R/210)}).guide;
  assert.equal(outside.ballId,null);
  const tooSoft=checkAgainstPlay(board,{...stroke,angle:0,power:.04}).guide;
  assert.ok(tooSoft.rollEnd<210-2*R); assert.equal(tooSoft.ballId,null);
});

test('changing strength preserves cushion vertices and a banked cut while the stopping distance grows',()=>{
  const empty=table([210,280]), target=table([210,280],[[411.5,174.5]]);
  const bankX=210+(R-280)/Math.tan(stroke.angle);
  const far=shotGuide(target,stroke);
  let distance=0;
  for(const power of [.35,.58,.82,1]){
    const shot={...stroke,power},line=shotGuide(empty,shot);
    near(vertexDistance(line.path,{x:bankX,y:R}),0);
    assert.ok(line.rollEnd>distance);distance=line.rollEnd;
    const {guide}=checkAgainstPlay(target,shot);
    assert.equal(guide.ballId,1);near(gap(guide,far),0);near(guide.nx,far.nx);near(guide.ny,far.ny);
  }
});

test('the first of two close contacts is determined by travel time, even at full power',()=>{
  const board=table([200,250],[[390,266],[389,234]]);
  for(const power of [.27,.5,.75,1]){
    const shot={...stroke,angle:0,power},sim=startShot(board,shot);
    while(!sim.done && sim.first===null)step(sim);
    assert.equal(sim.first,2);
    const guide=shotGuide(board,shot);
    assert.equal(guide.ballId,2);
    near(guide.x,389-Math.sqrt((2*R)**2-16**2));near(guide.y,250);
  }
});

test('each bank, the stop and the faint extension agree with the selected power and side spin', () => {
  const board=table([210,280]), second=[];
  for (const spinX of [-.75,0,.75]) {
    const shot={...stroke,spinX}, {guide}=checkAgainstPlay(board,shot), sim=startShot(board,shot), banks=[];
    while (!sim.done) step(sim, kind => { if (kind==='rail') banks.push(point(sim.balls[0])); });
    assert.ok(banks.length>=5); assert.equal(guide.ballId,null);
    for (const bank of banks) near(vertexDistance(guide.path,bank),0,.005);
    second.push(banks[1].x);
    near(vertexDistance(guide.path,sim.balls[0]),0,.005);
    near(length(guide.path),LIGHT_RANGE);
    assert.ok(guide.rollEnd>2000 && guide.rollEnd<LIGHT_RANGE);
  }
  assert.ok(second[0]>second[1]+R && second[1]>second[2]+R);
  const soft=checkAgainstPlay(board,{...stroke,power:.04});
  near(soft.guide.rollEnd,length(soft.live.cue)); near(length(soft.guide.path),LIGHT_RANGE);
  assert.ok(soft.guide.rollEnd<210);
  const beyond=soft.guide.rollEnd+300;
  assert.ok(beamLight(beyond,soft.guide.rollEnd)<.3*beamLight(beyond));
});

test('a banked cut previews the object through its own banks and stops at another ball', () => {
  const board=table([210,280],[[411.5,174.5]]);
  const {guide,live}=checkAgainstPlay(board,stroke);
  assert.equal(guide.ballId,1); near(gap(guide.objectPath[0],board.balls[1]),0);
  assert.ok(guide.path.some(p=>p.y<R+.01));
  assert.ok(live.object.some(p=>p.y>500-R-.01));
  const block=table([200,250],[[350,250],[650,250]]);
  const blocked=checkAgainstPlay(block,{...stroke,angle:0});
  assert.equal(blocked.live.collisions,2);
  near(gap(blocked.guide.objectPath.at(-1),blocked.live.object.at(-1)),0,.005);
  assert.equal(blocked.guide.rollEnd,undefined);
});

test('rounded jaws and all six pocket entrances follow the playable bounce or fall', () => {
  for (const p of POCKETS) {
    const board=table([p.x-120*p.nx,p.y-120*p.ny]);
    const {guide,live}=checkAgainstPlay(board,{...stroke,angle:Math.atan2(p.ny,p.nx)});
    assert.equal(live.sim.potted[0].at,POCKETS.indexOf(p));
    near(gap(guide.path.at(-1),p),0); near(length(guide.path),120);
  }
  const jaw=table([410,120]);
  for (const [aimX,bankFirst] of [[486,true],[487,false],[532,false],[533,true]]) {
    const shot={...stroke,angle:Math.atan2(-120,aimX-410)};
    const {guide}=checkAgainstPlay(jaw,shot), sim=startShot(jaw,shot);
    let bank=null;
    while (!sim.done && !sim.potted.length && !bank) step(sim,kind=>{if(kind==='rail')bank=point(sim.balls[0]);});
    assert.equal(!!bank,bankFirst);
    if (bank) near(vertexDistance(guide.path,bank),0,.005);
    else near(gap(guide.path.at(-1),sim.potted[0].throat),0,.005);
  }
  const drill=superDrill('herring'), g=shotGuide(drill.board,drill.shot);
  assert.ok(g.objectPath.filter(p=>Math.abs(p.y-12.53)<.05).length>=2);
  const fall=playShot(drill.board,drill.shot).sim.potted.find(p=>p.id===g.ballId);
  assert.equal(fall.at,5); near(gap(g.objectPath.at(-1),fall.throat),0,.005);
  near(pathDistance(g.objectPath,samplePocketFall(fall,fall.start+.65*fall.entryTime)),0,.1);
});

test('default guide keeps cue banks and only marks the first object direction until switched on', async () => {
  const { ClubGame } = await import('../lib/session.ts');
  const game=new ClubGame();
  game.resumeTable();
  game.board=table([210,280],[[411.5,174.5]]);
  Object.assign(game,{angle:stroke.angle,power:stroke.power});
  assert.equal(game.prefs.guide,false);
  const short=game.model().guide;
  assert.equal(short.ballId,1);
  assert.deepEqual(short.objectPath,[]);
  near(gap(short.arrowFrom,game.board.balls[1]),0);
  near(short.arrowFrom.x-short.x,2*R*short.nx);
  near(short.arrowFrom.y-short.y,2*R*short.ny);
  game.prefs.guide=true;
  const full=game.model().guide;
  assert.deepEqual(short.path,full.path);
  assert.ok(full.objectPath.length>1);
  assert.equal(full.arrowFrom,undefined);
  game.prefs.guide=false;
  game.board=table([210,280]);
  assert.equal(game.model().guide.arrowFrom,undefined);
});

test('the renderer uses continuously falling light over cushions, ball contact and portal gaps', () => {
  function inspect(guide,scale){
    const gradients=[], edges=[];
    const ctx={save(){},restore(){},beginPath(){},arc(){},stroke(){},moveTo(){},lineTo(x,y){edges.push([x,y]);},
      createLinearGradient(x,y,ex,ey){
        const stops=[]; gradients.push({a:{x,y},b:{x:ex,y:ey},stops});
        return {addColorStop(t,colour){stops.push({t,light:Number(colour.slice(colour.lastIndexOf(',')+1,-1))});}};
      }};
    drawAimGuide(ctx,guide,scale);
    let distance=0;
    for (const {a,b,stops} of gradients) {
      const span=gap(a,b);near(stops[0].light,beamLight(distance,guide.rollEnd));
      for(const stop of stops)near(stop.light,beamLight(distance+stop.t*span,guide.rollEnd));
      assert.ok(stops.at(-1).light < stops[0].light); distance+=span;
    }
    assert.equal(edges.length,gradients.length); // Only the measured segments can add lines to the cloth.
    near(distance,length(guide.path)+length(guide.objectPath));
    return gradients;
  }
  const clear=shotGuide(table([210,280]),stroke), target=shotGuide(table([210,280],[[411.5,174.5]]),stroke);
  for (const scale of [.52,1.3]) {
    near(inspect(clear,scale).at(-1).stops.at(-1).light,0); inspect(target,scale);
  }
  const {board,shot}=superDrill('portal'), portal=shotGuide(board,shot);
  assert.equal(portal.path.filter(p=>p.move).length,1);inspect(portal,.55);
});

test('fine rotation moves the banked aiming reference by a native pixel and Shift by a quarter pixel', async () => {
  const { ClubGame } = await import('../lib/session.ts');
  const { AIM_REFERENCE, aimReference } = await import('../lib/aim-ray.ts');
  for (const balls of [[],[[411.5,174.5]]]) {
    const game = new ClubGame(); game.resumeTable(); game.board = table([210,280],balls);
    Object.assign(game,{angle:stroke.angle,power:stroke.power,tableScale:.56});
    const point = g => g.ballId === null ? aimReference(g.path,g) : {x:g.nx*AIM_REFERENCE,y:g.ny*AIM_REFERENCE};
    const start = point(game.model().guide);
    game.fine(1); const next = point(game.model().guide);
    near(gap(start,next)*game.tableScale,1,.0002);
    game.fine(-1,true); near(gap(next,point(game.model().guide))*game.tableScale,.25,.0002);
  }
});
