import { checkSwitch,schoolContact,type Geometry,type SchoolFlight } from './school-geometry';
import { interruptGlide } from './banana-trick-physics';
import { afterArcade, arcadeRack, arcadeStep, beginFlight, curvature, curveSpan, daySeed, GOAL_POCKET, GOLD_BALL, goalieStart, intentError, keeperBounce, onCapture, onFirstHit, shotLimit, stopCurve, type ArcadeFlight, type ArcadeRack, type Challenge, type Trail } from './arcade';
import type { Special } from './arcade';
import { segmentPoint, type SuperSetup } from './super-shots';
import { beginSuper, firstSuper, moveSuperBall, saveCue, superRail, superStep, type SuperFlight } from './super-physics';
import { orientationOf, rackedOrientation, rollOnCloth, type AngularVelocity, type Orientation } from './ball-rotation';
import { beginPocketFall, POCKETS, samplePocketFall, type PocketFall } from './pocket-fall';

import { W, H, R, cushions, cushionVelocity, discEntry, firstCushion, pocketCaptureRadius } from './table-geometry';
import { aimReference, LIGHT_RANGE, traceRay, type AimGuide, type Contact, type GuidePoint } from './aim-ray';
export { W, H, R };
export const STEP = 1 / 144;
export const CONTACT_TRANSFER = .975, CUE_ROLL = .44;
export { POCKETS };
export type Seat = 0 | 1;
export type Group = 'solid' | 'stripe';
export type Theme = 'emerald' | 'midnight' | 'garnet';
export type Level = 'easy' | 'club' | 'pro' | 'banana';
export type Point = { x: number; y: number };
export type Ball = Point & { id: number; vx: number; vy: number; pocketed: boolean; orientation?: Orientation };
type RollingBall = Ball & { orientation: Orientation };
export type Match = {
  school?:Geometry; balls: Ball[]; turn: Seat; groups: [Group | null, Group | null];
  opening: boolean; inHand: boolean; winner: Seat | null; note: string;
  shots: number; rack: number; scores: [number, number]; key?:string; arcade?:ArcadeRack; challenge?:Challenge;
};
export type Shot = { cue?:'banana'|'bottle'; angle: number; power: number; spinX: number; spinY: number; place?: Point; called?: number | null; special?:Special; setup?:SuperSetup; bonusPocket?:number|null; keeperTime?:number; trail?:Trail };
export type Sound = (kind: 'collide' | 'rail' | 'pocket', strength: number, x: number, ballId?:number) => void;
export type Simulation = {
  school?:SchoolFlight; onImpact?: (kind: 'rail' | 'collide', x: number, y: number, angle: number, strength: number) => void;
  balls: RollingBall[]; angular: AngularVelocity[]; first: number | null; rails: Set<number>; afterRail: boolean;
  potted: PocketFall[]; spinX: number; spinY: number;
  elapsed: number; steps: number; done: boolean; arc?:ArcadeFlight; super?:SuperFlight;
  preview?:{contact?:Contact;blocked?:boolean;point:(id:number,p:Point,move?:boolean)=>void;hit:(contact:Contact,target:Ball)=>void};
};
export const other = (seat: Seat): Seat => seat === 0 ? 1 : 0;
export const groupOf = (id: number): Group | null => id > 0 && id < 8 ? 'solid' : id > 8 ? 'stripe' : null;
export const remaining = (state: Match, group: Group | null) => state.balls.filter(b => !b.pocketed && group !== null && groupOf(b.id) === group).length;
export function targets(state: Match, seat = state.turn) {
  if(state.challenge)return state.balls.filter(b=>b.id>0&&!b.pocketed);
  const group = state.groups[seat];
  if (!group) return state.balls.filter(b => !b.pocketed && b.id !== 0 && b.id !== 8);
  const own = state.balls.filter(b => !b.pocketed && groupOf(b.id) === group);
  return own.length ? own : state.balls.filter(b => !b.pocketed && b.id === 8);
}
export const onBlack = (s: Match) => !!s.groups[s.turn] && remaining(s, s.groups[s.turn]) === 0;
export function seeded(seed: number) {
  let n = seed >>> 0;
  return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; };
}
function shuffle<T>(arr: T[], rand: () => number) {
  for (let i=arr.length-1;i>0;i--) { const j=Math.floor(rand()*(i+1)); [arr[i],arr[j]]=[arr[j],arr[i]]; }
  return arr;
}
function newBall(id: number, x: number, y: number, seed: number): Ball {
  return { id, x, y, vx: 0, vy: 0, pocketed: false, orientation: rackedOrientation(id, seed) };
}
export function rack(seed: number, number = 1, scores: [number,number] = [0,0], first: Seat = 0): Match {
  const random = seeded(seed);
  const solid = 2+Math.floor(random()*6), stripe = 9+Math.floor(random()*7);
  const corners = random() < .5 ? [solid,stripe] : [stripe,solid];
  const rest = shuffle(Array.from({length:15},(_,i)=>i+1).filter(n => ![1,8,solid,stripe].includes(n)),random);
  const balls = [newBall(0,245,264,seed)];
  for (let col=0;col<5;col++) for(let row=0;row<=col;row++) {
    const id = col===0 ? 1 : col===2 && row===1 ? 8 : col===4 && row===0 ? corners[0] : col===4 && row===4 ? corners[1] : rest.pop()!;
    balls.push(newBall(id,702+col*(Math.sqrt(3)*R+.027),250+(row-col/2)*(2*R+.03),seed));
  }
  balls.sort((a,b)=>a.id-b.id);
  return { balls, turn:first, groups:[null,null], opening:true, inHand:false, winner:null, note:'Разбой', shots:0, rack:number, scores:[...scores], key:seed.toString(36)+'-'+number };
}
export function arcadeBoard(seed:number, number=1, scores:[number,number]=[0,0], first:Seat=0) {
  const state=rack(seed,number,scores,first);
  state.arcade=arcadeRack(seed.toString(36)+'-'+number);
  return state;
}
export function challengeBoard(kind:Challenge['kind'], day:string, target?:number):Match {
  const seed=daySeed(day), state=arcadeBoard(seed);
  state.challenge={kind,day,score:0,...(target!==undefined?{bestTarget:target}:{})};
  state.opening=false;state.note=kind==='goalie'?'Три гола за пять ударов':'18 цветов за три удара';
  if(kind==='goalie'){
    state.balls=goalieStart(0).map((p,i)=>newBall(i,p.x,p.y,seed));
  }else{
    const rand=seeded(seed);
    state.balls=[newBall(0,190,250,seed)];
    // A seeded shuffle of grid cells guarantees clearance on every day's table.
    const cells=shuffle(Array.from({length:28},(_,i)=>i),rand);
    for(let id=1;id<=GOLD_BALL;id++){
      const cell=cells[id-1],x=330+(cell%7)*94+(rand()-.5)*37,y=68+Math.floor(cell/7)*119+(rand()-.5)*42;
      state.balls.push(newBall(id,x,y,seed));
    }
  }
  return state;
}
export function canPlace(balls: Ball[], pos: Point, ignore = 0) {
  return Number.isFinite(pos.x) && Number.isFinite(pos.y) && pos.x >= R+1 && pos.x <= W-R-1 &&
    pos.y >= R+1 && pos.y <= H-R-1 && POCKETS.every(p => Math.hypot(pos.x-p.x,pos.y-p.y)>30) &&
    balls.every(b => b.pocketed || b.id===ignore || Math.hypot(pos.x-b.x,pos.y-b.y)>=2*R+.15);
}
function freePlace(balls: Ball[], preferred: Point, ignore = 0): Point {
  if (canPlace(balls,preferred,ignore)) return preferred;
  for(let dist=6;dist<1140;dist+=8) {
    for(let i=0;i<32;i++) {
      const t=i*Math.PI/16, p={x:preferred.x+dist*Math.cos(t),y:preferred.y+dist*Math.sin(t)};
      if(canPlace(balls,p,ignore)) return p;
    }
  }
  return {x:250,y:250};
}
export function shotProblem(state: Match, shot: Shot): string | null {
  if (state.winner!==null) return 'Партия уже завершена.';
  if (![shot.angle,shot.power,shot.spinX,shot.spinY].every(Number.isFinite) || Math.abs(shot.angle)>1e7 || shot.power<.04 || shot.power>1 || Math.hypot(shot.spinX,shot.spinY)>1.0001) return 'Проверьте параметры удара.';
  if (shot.place && (!state.inHand || !canPlace(state.balls,shot.place))) return 'Здесь нельзя поставить биток.';
  const issue=intentError(state,shot.special,shot.bonusPocket,undefined,shot.setup);
  if(issue)return issue;
  if(shot.special==='sign'&&shot.place&&shot.setup){
    const edge=segmentPoint(shot.place,shot.setup);
    if(Math.hypot(edge.x-shot.place.x,edge.y-shot.place.y)<18)return 'Поставьте биток дальше от таблички.';
  }
  if(shot.special==='domino'&&shot.place&&shot.setup?.points?.some(p=>Math.hypot(p.x-shot.place!.x,p.y-shot.place!.y)<17))return 'Поставьте биток рядом с бананом.';
  if(shot.keeperTime!==undefined && (state.challenge?.kind!=='goalie'||!Number.isFinite(shot.keeperTime)||shot.keeperTime<0||shot.keeperTime>1e9))return 'Некорректное время удара.';
  if(shot.trail!==undefined&&!['none','lilac','banana'].includes(shot.trail))return 'Неизвестный след.';
  if (onBlack(state) && (!Number.isInteger(shot.called) || shot.called! < 0 || shot.called! > 5)) return 'Сначала выберите лузу для восьмёрки.';
  return null;
}
export function shotSpeed(power: number) {
  return 100 + 1430 * Math.pow(power, 1.12);
}
export function startShot(state: Match, shot: Shot): Simulation {
  // Replays and saved matches retain their own poses while this shot advances.
  const balls: RollingBall[] = state.balls.map(b => ({ ...b, orientation: [...orientationOf(b)] }));
  const cue = balls[0];
  if(state.inHand && shot.place) Object.assign(cue,shot.place);
  const speed=shotSpeed(shot.power);
  cue.vx=Math.cos(shot.angle)*speed; cue.vy=Math.sin(shot.angle)*speed;
  const angular = balls.map(() => ({ x: 0, y: 0, z: 0 }));
  angular[0] = {
    x: cue.vy / R * 1.65 * shot.spinY,
    y: cue.vx / R * 1.65 * shot.spinY,
    z: speed / R * 1.35 * shot.spinX,
  };
  const arc=beginFlight(state,shot,state.arcade?targets(state).map(b=>b.id):[]);
  const special=beginSuper(shot,cue,arc?.legal??[],balls);
  return {balls, angular,...(state.school?{school:{...state.school,contacts:[],banks:[],approach:[]}}:{}),...(arc?{arc}:{}),...(special?{super:special}:{}), first:null, rails:new Set(), afterRail:false, potted:[], spinX:shot.spinX, spinY:shot.spinY, elapsed:0, steps:0, done:false};
}
function pocketIndex(x:number,y:number) {
  let nearest=0, dist=Infinity;
  for(let i=0;i<6;i++) {const p=POCKETS[i], d=(x-p.x)**2+(y-p.y)**2; if(d<dist){dist=d;nearest=i;}}
  return dist <= pocketCaptureRadius(nearest)**2+1e-8 || x < -27 || x>W+27 || y< -27 || y>H+27 ? nearest : -1;
}

// Find the first impact inside this fixed tick, including a grazing hit that
// would pass entirely between two tick samples. Velocities are constant here:
// drag and arcade forces are applied once at the start of the tick.
function timeToContact(sim:Simulation,dt:number){
  let first=Infinity;
  for(let i=0;i<sim.balls.length;i++){
    const a=sim.balls[i];
    if(a.pocketed)continue;
    const radius=a.id===0 && sim.super?sim.super.radius:R;
    if(a.vx || a.vy){
      const span=Math.min(dt,first),pad=Math.max(32,radius)+Math.max(Math.abs(a.vx),Math.abs(a.vy))*span;
      if(a.x<=pad || a.x>=W-pad || a.y<=pad || a.y>=H-pad){
        const speed=Math.hypot(a.vx,a.vy),dx=a.vx/speed,dy=a.vy/speed,reach=speed*span;
        const rail=firstCushion(a.x,a.y,dx,dy,radius,reach);
        if(rail)first=Math.min(first,rail.distance/speed);
        for(let k=0;k<POCKETS.length;k++){
          const p=POCKETS[k],distance=discEntry(p.x-a.x,p.y-a.y,dx,dy,pocketCaptureRadius(k));
          if(distance<=reach)first=Math.min(first,distance/speed);
        }
      }
    }
    for(let j=i+1;j<sim.balls.length;j++){
      const b=sim.balls[j];
      if(b.pocketed)continue;
      const vx=a.vx-b.vx,vy=a.vy-b.vy;
      if(!vx && !vy)continue;
      const x=b.x-a.x,y=b.y-a.y,gap=radius+R,span=Math.min(dt,first);
      if(Math.abs(x)>gap+Math.abs(vx)*span || Math.abs(y)>gap+Math.abs(vy)*span)continue;
      const speed=Math.hypot(vx,vy);
      const time=discEntry(x,y,vx/speed,vy/speed,gap)/speed;
      if(time<=dt && time<first)first=time;
    }
  }
  return first;
}

function advanceOnCloth(sim: Simulation, sound?: Sound) {
  let moving=arcadeStep(sim,STEP);
  if(sim.super&&superStep(sim,STEP))moving=true;
  if(sim.school && sim.super?.kind==='prapor'){
    for(const b of sim.balls)if(!b.pocketed)checkSwitch(sim.school,b,R);
  }
  let travelling=false;
  for(const b of sim.balls) {
    if (b.pocketed) continue;
    const spin = sim.angular[b.id];
    if (!b.vx && !b.vy && !spin.x && !spin.y && !spin.z) continue;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed) {
      const next = Math.max(0, speed - (82 + .23 * speed) * STEP);
      if (next < 2.8) {
        b.vx = b.vy = 0;
      } else {
        b.vx *= next / speed;
        b.vy *= next / speed;
      }
    }
    if (!sim.preview && rollOnCloth(b.orientation, spin, b.vx, b.vy, R, STEP)) moving = true;
    if(b.vx || b.vy)travelling=true;
  }
  if(!travelling)return moving;
  let left=STEP;
  // The cap bounds work for a malformed stack of coincident balls. Leave
  // unspent time there instead of advancing unchecked through the stack.
  for(let n=0;left>1e-12 && n<128;n++){
    const f=sim.super;
    // The airborne height and the growing radius change over a tick. Their
    // existing 3D/expansion overlap tests decide whether they touch a ball.
    const changingShape=f && ((f.kind==='jump' && f.distance<f.range) || f.growing);
    const impact=changingShape?Infinity:timeToContact(sim,left);
    const span=Math.min(left,Math.max(1e-10,impact));
    moveOnCloth(sim,span,impact<=left || !!f || sim.arc?.challenge==='goalie',sound);
    left-=span;
  }
  return true;
}

function moveOnCloth(sim:Simulation,dt:number,checkPairs:boolean,sound?:Sound){
  for(const b of sim.balls){
    if(b.pocketed || (!b.vx && !b.vy))continue;
    const spin=sim.angular[b.id];
    b.x+=b.vx*dt; b.y+=b.vy*dt;
    if(sim.super){
      const enteringPortal=sim.preview && !b.id && sim.super.kind==='portal' && !sim.super.used;
      moveSuperBall(sim,b,dt);
      if(enteringPortal && sim.super.used){
        const [entrance,exit]=sim.super.pulses;
        sim.preview!.point(b.id,entrance);sim.preview!.point(b.id,exit,true);
      }
    }
    keeperBounce(sim,b);
    const pocket=pocketIndex(b.x,b.y);
    if(pocket>=0 && !(sim.super?.height && !b.id && b.x>=0&&b.x<=W&&b.y>=0&&b.y<=H)) {
      if(saveCue(sim,b,pocket)){sim.preview?.point(b.id,POCKETS[pocket]);sim.preview?.point(b.id,b,true);continue;}
      sim.potted.push(beginPocketFall(b, spin, pocket, sim.elapsed));
      onCapture(sim,b.id,pocket);
      b.pocketed=true; b.vx=b.vy=0; continue;
    }
    const radius=!b.id&&sim.super?sim.super.radius:R;
    if(sim.school)schoolContact(sim,b,radius);
    if(b.x>radius+1 && b.x<W-radius-1 && b.y>radius+1 && b.y<H-radius-1) continue;
    for(const s of cushions) {
      const t=Math.max(0,Math.min(1,((b.x-s.ax)*s.dx+(b.y-s.ay)*s.dy)/s.len2));
      const dx=b.x-(s.ax+t*s.dx), dy=b.y-(s.ay+t*s.dy), d2=dx*dx+dy*dy;
      if(d2>radius*radius+1e-8 || d2<.000001) continue;
      const d=Math.sqrt(d2), nx=dx/d, ny=dy/d, vn=b.vx*nx+b.vy*ny;
      const penetration=Math.max(0,radius-d);
      b.x+=penetration*nx; b.y+=penetration*ny;
      if(vn>=-1e-9) continue;
      sim.preview?.point(b.id,b);
      const rebound=cushionVelocity(b.vx,b.vy,nx,ny,b.id===0?sim.spinX:0);
      b.vx=rebound.vx; b.vy=rebound.vy;
      if (b.id === 0) {
        stopCurve(sim);
        sim.spinX *= .54;
        spin.z *= .65;
      }
      if(sim.first!==null) { sim.afterRail=true; if(b.id) sim.rails.add(b.id); }
      if(sim.school && Math.max(Math.abs(nx),Math.abs(ny))>.9999){
        const side=Math.abs(nx)>.99?(nx>0?0:1):(ny>0?2:3);
        sim.school.banks.push([b.id,side]);
        if(!b.id&&sim.first===null)sim.school.approach.push(side);
      }
      if(sim.super)superRail(sim,b,nx,ny);
      sim.onImpact?.('rail', b.x-radius*nx, b.y-radius*ny, Math.atan2(ny,nx), Math.min(1,-vn/850));
      sound?.('rail',Math.min(1,-vn/850),b.x);
    }
  }
  if(!checkPairs)return;
  for(let i=0;i<sim.balls.length-1;i++) {
    const a=sim.balls[i]; if(a.pocketed) continue;
    for(let j=i+1;j<sim.balls.length;j++) {
      const b=sim.balls[j]; if(b.pocketed) continue;
      const dx=b.x-a.x,dy=b.y-a.y,d2=dx*dx+dy*dy;
      const gap=!a.id&&sim.super?sim.super.radius+R:2*R;
      let z=!a.id?sim.super?.height??0:0;
      if(d2>gap*gap+1e-8)continue;
      if(z>0&&d2+z*z>=gap*gap&&sim.super){
        const leap=sim.super;
        if(!leap.cleared.size||leap.cleared.has(b.id)){
          if(z>=2*R)leap.cleared.add(b.id);
          continue;
        }
        leap.distance=leap.range;leap.height=z=0;leap.landing={x:a.x,y:a.y};
      }
      const contactGap=z?Math.sqrt(gap*gap-z*z):gap;
      const d=Math.sqrt(d2)||.00001,nx=d2?dx/d:1,ny=d2?dy/d:0,overlap=Math.max(0,contactGap-d)*.5;
      a.x-=nx*overlap; a.y-=ny*overlap; b.x+=nx*overlap; b.y+=ny*overlap;
      const incoming=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;
      if(incoming<=1e-9) continue;
      sim.school?.contacts.push([a.id,b.id]);
      if(sim.super?.kind==='herring')interruptGlide(sim,a.id,b.id);
      sim.onImpact?.('collide', b.x-R*nx, b.y-R*ny, Math.atan2(ny,nx), Math.min(1,incoming/1000));
      const firstContact=a.id===0 && sim.first===null;
      if (sim.preview) {
        if (firstContact) {
          sim.preview.contact = {x:a.x,y:a.y,nx,ny,ballId:b.id};
          sim.preview.hit(sim.preview.contact,b);
        }
        else if (a.id===sim.first || b.id===sim.first) {
          const target=a.id===sim.first?a:b;
          sim.preview.point(target.id,target);
          sim.preview.blocked = true;
        }
      }
      const heading=firstContact?Math.atan2(a.vy,a.vx):0;
      const impulse=CONTACT_TRANSFER*incoming;
      a.vx-=impulse*nx; a.vy-=impulse*ny; b.vx+=impulse*nx; b.vy+=impulse*ny;
      if(firstContact) {
        sim.first=b.id;
        onFirstHit(sim,b,incoming,heading);
        const roll=incoming*sim.spinY*CUE_ROLL;
        a.vx+=roll*nx; a.vy+=roll*ny; sim.spinY=0;
        if(sim.super)firstSuper(sim,b,nx,ny);
      }
      sound?.('collide',Math.min(1,incoming/1000),(a.x+b.x)*.5);
    }
  }
}
export function step(sim: Simulation, sound?: Sound) {
  if(sim.done) return;
  const previous = sim.elapsed;
  sim.steps++; sim.elapsed = sim.steps * STEP;
  const clothLimit = 144 * 19;
  const rolling = sim.steps <= clothLimit && advanceOnCloth(sim, sound);
  let falling = false;
  for (const fall of sim.potted) {
    if (sim.elapsed < fall.end) falling = true;
    if (previous < fall.impact && sim.elapsed >= fall.impact) {
      sound?.('pocket', fall.strength, POCKETS[fall.at].x, fall.id);
    }
  }
  if(!falling && (!rolling || sim.steps >= clothLimit)) {
    sim.done=true;
    for(const b of sim.balls) {b.vx=0;b.vy=0;}
  }
}
export function resolveShot(before: Match, shot: Shot, sim: Simulation): Match {
  const seat=before.turn, next=other(seat), balls=sim.balls.map(b=>({...b,vx:0,vy:0}));
  const state: Match={...before,balls,groups:[...before.groups],scores:[...before.scores],shots:before.shots+1,opening:false,inHand:false};
  if(before.challenge){
    const challenge={...before.challenge};
    const scratch=sim.potted.some(b=>!b.id);
    if(challenge.kind==='goalie'){
      const goal=!scratch && sim.potted.some(p=>p.id===1&&p.at===GOAL_POCKET);
      if(goal)challenge.score++;
      state.note=goal?'Гол!':scratch?'Биток в лузе · без гола':'Мимо ворот';
      if(state.shots<5&&challenge.score<3){
        goalieStart(state.shots).forEach((p,i)=>Object.assign(state.balls[i],p,{pocketed:false}));
      }
    }else{
      const flowers=sim.potted.filter(p=>p.id>0&&p.id<GOLD_BALL).length;
      challenge.score+=flowers;
      state.note=flowers?'Собрано цветов: '+flowers:scratch?'Биток возвращён на стол':'Попробуйте сыграть от борта';
      if(scratch)Object.assign(balls[0],freePlace(balls,{x:190,y:250}),{pocketed:false});
    }
    state.challenge=challenge;state.turn=0;
    if(state.shots>=shotLimit(challenge.kind)||challenge.score>=(challenge.kind==='goalie'?3:18))
      state.winner=challenge.kind==='goalie'&&challenge.score<3?1:0;
    if(before.arcade)state.arcade=afterArcade(before,state,shot,sim,false);
    return state;
  }
  const scratched=sim.potted.some(p=>p.id===0), black=sim.potted.find(p=>p.id===8);
  const colours=sim.potted.filter(p=>groupOf(p.id)!==null);
  const legalFirst=before.opening ? sim.first!==null : targets(before).some(b=>b.id===sim.first);
  let foul='';
  if(scratched) foul='Биток в лузе';
  else if(sim.first===null) foul='Биток не коснулся шара';
  else if(!legalFirst) foul='Первым задет чужой шар';
  else if(before.opening && !sim.potted.length && sim.rails.size<4) foul='Слабый разбой';
  else if(!sim.potted.length && !sim.afterRail) foul='После касания не было борта';
  if(before.arcade)state.arcade=afterArcade(before,state,shot,sim,false);
  if(black && !before.opening) {
    const legal=onBlack(before) && !foul && shot.called===black.at;
    state.winner=legal?seat:next; state.scores[state.winner]++;
    state.note=legal?'Восьмёрка в заказанной лузе':foul?'Восьмёрка с фолом':onBlack(before)?'Восьмёрка в другой лузе':'Восьмёрка забита раньше времени';
    return state;
  }
  if(black) {
    const b=balls[8], pos=freePlace(balls,{x:702,y:250},8);
    Object.assign(b,pos,{pocketed:false});
  }
  if(foul) {
    state.turn=next; state.inHand=true; state.note=foul;
    const cue=balls[0], pos=freePlace(balls,scratched?{x:245,y:250}:{x:cue.x,y:cue.y});
    Object.assign(cue,pos,{pocketed:false});
    return state;
  }
  if(!before.opening && !state.groups[seat] && colours.length) {
    const group=groupOf(colours[0].id)!;
    state.groups[seat]=group; state.groups[next]=group==='solid'?'stripe':'solid';
  }
  if(before.arcade)state.arcade=afterArcade(before,state,shot,sim,true);
  const continueTurn=before.opening ? !!(colours.length || black) : colours.some(p=>groupOf(p.id)===state.groups[seat]);
  state.turn=continueTurn ? seat : next;
  state.note=black?'Восьмёрка возвращена на точку':colours.length?(colours.length===1?'Забит шар ':'Забиты шары ')+colours.map(p=>'№'+p.id).join(', '):'Переход хода';
  return state;
}
export function playShot(state: Match, shot: Shot) {
  const sim=startShot(state,shot);
  while(!sim.done) step(sim);
  return { state:resolveShot(state,shot,sim), seconds:sim.elapsed, sim };
}
export function aimGuide(balls: Ball[], cue: Point, angle: number) {
  const dx=Math.cos(angle), dy=Math.sin(angle);
  const walls=[dx>0?(W-R-cue.x)/dx:dx<0?(R-cue.x)/dx:Infinity,dy>0?(H-R-cue.y)/dy:dy<0?(R-cue.y)/dy:Infinity];
  let at=Math.max(0,Math.min(...walls)), hit:Ball|null=null;
  for(const b of balls) {
    if(!b.id || b.pocketed) continue;
    const x=b.x-cue.x,y=b.y-cue.y,dot=x*dx+y*dy,perp2=x*x+y*y-dot*dot;
    if(dot<0 || perp2>(2*R)**2) continue;
    const d=dot-Math.sqrt(Math.max(0,(2*R)**2-perp2));
    if(d>=-.02 && d<at) {at=Math.max(d,0);hit=b;}
  }
  const x=cue.x+at*dx,y=cue.y+at*dy;
  return {x,y,ballId:hit?.id??null,nx:hit?(hit.x-x)/(2*R):0,ny:hit?(hit.y-y)/(2*R):0};
}

export function vortexGuide(balls:Ball[],origin:Point,angle:number,side:number) {
  let x=origin.x,y=origin.y,heading=angle;
  const path:Point[]=[{x,y}],bend=curvature(side);
  for(let distance=0;distance<curveSpan;distance+=5){
    const stride=Math.min(5,curveSpan-distance);
    const direction=heading+bend*stride*.5, hit=aimGuide(balls,{x,y},direction);
    if(Math.hypot(hit.x-x,hit.y-y)<=stride){path.push({x:hit.x,y:hit.y});return {...hit,path};}
    x+=Math.cos(direction)*stride;y+=Math.sin(direction)*stride;heading+=bend*stride;
    path.push({x,y});
  }
  const hit=aimGuide(balls,{x,y},heading);
  path.push({x:hit.x,y:hit.y});return {...hit,path};
}

/** Record the ball centres from the same fixed steps used to play and replay the shot. */
export function shotGuide(board: Match, shot: Shot, balls = board.balls, cue: Point = shot.place ?? balls[0], contactOnly = false): AimGuide {
  const sim = startShot({...board, balls}, shot);
  let ball = sim.balls[0];
  ball.x = cue.x; ball.y = cue.y;
  const path: GuidePoint[] = [{x:cue.x,y:cue.y}], objectPath: GuidePoint[] = [];
  let track = path, heading = shot.angle, distance = 0, arrowFrom: Point | undefined;

  function record(p: Point, move = false) {
    const last = track.at(-1);
    if (!last || move) { track.push({x:p.x, y:p.y, ...(move && {move:true})}); return; }
    const dx = p.x - last.x, dy = p.y - last.y, gap = Math.hypot(dx,dy);
    if (gap < 1e-8 || distance >= LIGHT_RANGE) return;
    const step = Math.min(gap, LIGHT_RANGE - distance);
    const x = step === gap ? p.x : last.x + dx * step / gap;
    const y = step === gap ? p.y : last.y + dy * step / gap;
    distance += step;
    // Keep every turn in the path and collapse straight runs between impacts.
    const prev = track.at(-2);
    if (prev && !last.move) {
      const ux = last.x - prev.x, uy = last.y - prev.y;
      if (ux*dx + uy*dy > 0 && Math.abs(ux*dy - uy*dx) <= 1e-9 * Math.hypot(ux,uy) * gap) {
        last.x = x; last.y = y; return;
      }
    }
    track.push({x,y});
  }

  sim.preview={
    point(id,p,move){if(id===ball.id && !sim.preview?.blocked)record(p,move);},
    hit(contact,target){
      record(contact);
      if(contactOnly){arrowFrom={x:target.x,y:target.y};return;}
      ball=sim.balls[target.id]; track=objectPath;
      record(target);
      heading = Math.atan2(contact.ny, contact.nx);
    }
  };
  while (!sim.done && distance < LIGHT_RANGE) {
    step(sim);
    if(contactOnly && sim.preview.contact)return {...sim.preview.contact,path,objectPath,arrowFrom};
    if(sim.preview.blocked)break;
    if (ball.pocketed) {
      const fall = sim.potted.find(p => p.id === ball.id);
      if (fall) {
        record(fall.from);
        for (let i=1; i<=12; i++) record(samplePocketFall(fall, fall.start + fall.entryTime * i / 12)!);
      }
      break;
    }
    record(ball);
    if (!(ball.vx || ball.vy)) break;
    heading = Math.atan2(ball.vy,ball.vx);
  }

  let rollEnd: number | undefined;
  const actualEnd = {...path.at(-1)!};
  if (!board.school && !ball.pocketed && !sim.preview.blocked && distance < LIGHT_RANGE && !ball.vx && !ball.vy) {
    // A very faint continuation still helps to line up a softer shot. A ball
    // beyond the rolling distance must never be announced as an actual contact.
    rollEnd = distance;
    const tail = traceRay(sim.balls, ball, heading, {range:LIGHT_RANGE-distance, speed:100,
      spin:ball.id === 0 ? sim.spinX : 0, movingId:ball.id, radius:ball.id === 0 ? sim.super?.radius : R});
    track.push(...tail.path.slice(1));
  }
  const end = contactOnly ? aimReference(path, path.at(-1)!) : actualEnd;
  const contact = sim.preview.contact ?? {x:end.x, y:end.y, nx:0, ny:0, ballId:null};
  return {...contact, path, objectPath, rollEnd, seedRays:sim.arc?.seedRays};
}
