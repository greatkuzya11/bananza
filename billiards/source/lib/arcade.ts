import type { Ball, Match, Point, Seat, Shot, Simulation } from './pool';
import { POCKETS } from './pocket-fall';
import { isHero, type Hero } from './heroes';

import { SUPER_MOVES, isSuper, setupProblem, needsSetup, pairAvailable, type SuperId, type SuperSetup } from './super-shots';
export type Special = Hero | SuperId;
export const SPECIALS = {
  ...SUPER_MOVES,
  kuzy: { name:'Банановый фонтан', text:'Ударьте по своему шару с края группы. Веер раздвинет соседей в отмеченном секторе. На восьмёрку сам веер не действует.' },
  dron: { name:'Вихрь рыга', text:'Обогните помеху по дуге. Боковой «Винт» задаёт сторону и крутизну изгиба.' },
  max: { name:'Тройной залп', text:'После касания косточки полетят к ближайшим своим шарам слева и справа по ходу удара. Пунктир показывает их путь.' },
} as const;
export type Trail = 'none' | 'banana' | 'lilac';
export type Intent = { special: Special|null; pocket: number|null; setup?:SuperSetup };
export const emptyIntent = ():Intent => ({special:null,pocket:null});
export type Reward = { seat:Seat; caught:number|null; split:number[]; amount:number; returned?:boolean };
export type ArcadeRack = { key:string; spent:[boolean,boolean]; rackSlices?:[number,number]; extraSpent?:[boolean,boolean]; retryUsed?:[boolean,boolean]; books?:[number,number]; flushed?:[boolean,boolean]; earned:[number,number]; intent:Intent; last:Reward|null };
export function arcadeRack(key:string):ArcadeRack {
  return {key,rackSlices:[0,0],books:[0,0],flushed:[false,false],spent:[false,false],earned:[0,0],intent:emptyIntent(),last:null};
}
export type Challenge = { kind:'goalie'|'lilac'; day:string; score:number; bestTarget?:number };
export const GOAL_POCKET=2, GOLD_BALL=19, KEEPER_RADIUS=18, WAVE_SPEED=995, WAVE_TRAVEL=1170;
export const validPocket=(i:unknown):i is number => typeof i==='number'&&Number.isInteger(i)&&i>=0&&i<6;
export const activeArcade=(s:Match) => !!s.arcade && !s.opening && s.winner===null &&
  (s.challenge ? s.challenge.kind==='lilac' : !s.groups[s.turn] || s.balls.some(b=>!b.pocketed && ownColour(b.id,s.groups[s.turn])));
function ownColour(id:number, group:Match['groups'][0]) {
  return group==='solid'?id>0&&id<8:group==='stripe'?id>8&&id<=15:false;
}
export const FLUSH_COST=4, BONUS_COST=2;
export function charges(a:ArcadeRack,seat:Seat){
  return Number(!a.spent[seat])+Number((a.rackSlices?.[seat]??0)>=BONUS_COST&&!a.extraSpent?.[seat]);
}
export const canSpecial=(s:Match) => activeArcade(s) && charges(s.arcade!,s.turn)>0;
export const canCatch=(s:Match) => !s.school && activeArcade(s) && !s.challenge;
export function canUseMove(s:Match,id:Special,hero?:Hero){
  if(s.school&&!s.school.moves.some(m=>m===id))return false;
  if((id==='sausage'||id==='domino')&&(!canSpecial(s)||!pairAvailable(s)))return false;
  if(id==='flush')return activeArcade(s)&&!s.challenge&&(s.arcade?.books?.[s.turn]??0)>=FLUSH_COST&&!s.arcade?.flushed?.[s.turn];
  return canSpecial(s)&&(!isHero(id)||hero===undefined||hero===id);
}
export function intentError(s:Match,special:unknown,pocket:unknown,hero?:Hero,setup?:unknown) {
  if(special!=null && ((!isHero(special)&&!isSuper(special))||!canUseMove(s,special,hero)))return 'Этот спецудар сейчас недоступен.';
  const problem=setupProblem(s,special,setup);if(problem)return problem;
  if(pocket!=null && (!validPocket(pocket)||!canCatch(s))) return 'Сейчас нельзя заказать цветной шар.';
  return null;
}
export function afterArcade(s:Match, after:Match, shot:Shot, sim:Simulation, clean:boolean):ArcadeRack {
  const a=s.arcade!, seat=s.turn;
  const drops=clean && !s.challenge && !s.opening ? sim.potted.filter(p=>ownColour(p.id,after.groups[seat])):[];
  const caught=drops.find(p=>p.at===shot.bonusPocket)?.id??null;
  const second=drops.find(p=>p.at!==drops[0]?.at);
  const split=second?[drops[0].id,second.id]:[];
  const amount=Number(caught!==null)+(split.length?2:0);
  const earned:[number,number]=[...a.earned],spent:[boolean,boolean]=[...a.spent];
  earned[seat]+=amount;
  // Room gold persists across rematches, but the bonus charge starts from zero.
  const rackSlices:[number,number]=[...(a.rackSlices??[0,0] as const)];
  rackSlices[seat]=Math.min(BONUS_COST,rackSlices[seat]+amount);
  const books:[number,number]=[...(a.books??[0,0] as const)],flushed:[boolean,boolean]=[...(a.flushed??[false,false] as const)];
  books[seat]=Math.min(FLUSH_COST,books[seat]+drops.length);
  const extraSpent:[boolean,boolean]=[...(a.extraSpent??[false,false] as const)];
  const retryUsed:[boolean,boolean]=[...(a.retryUsed??[false,false] as const)];
  // A missed placement may be retried once. A foul always costs the charge.
  const f=sim.super;
  const returned=!!(clean&&!s.challenge&&!retryUsed[seat]&&f&&isSuper(shot.special)&&needsSetup(shot.special)&&
    (f.kind==='domino'||f.kind==='flush'?f.hits.size===0:!f.used));
  if(returned)retryUsed[seat]=true;
  else if(shot.special==='flush')flushed[seat]=true;
  else if(shot.special){
    if(spent[seat])extraSpent[seat]=true;
    else spent[seat]=true;
  }
  return {...a,earned,spent,rackSlices,extraSpent,retryUsed,books,flushed,intent:emptyIntent(),
    last:{seat,caught,split,amount,...(returned?{returned:true}:{})}};

}
export function dayKey(d=new Date()){return d.toISOString().slice(0,10);}
export function validDay(day:unknown):day is string {
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;
  const t=Date.parse(day+'T00:00:00Z');return Number.isFinite(t)&&dayKey(new Date(t))===day;
}
export function daySeed(day:string){return [...day].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619)>>>0,2166136261);}
export const shotLimit=(kind:Challenge['kind'])=>kind==='goalie'?5:3;
export function goalieAt(time:number):Point {
  const offset=Math.sin(time*3.15)*28;
  return {x:963+offset,y:37+offset};
}
export function goalieStart(n:number) {
  const line=[[791,139,626,247],[826,168,655,330],[774,106,571,197],[838,112,678,213],[807,154,609,313]][n%5];
  return [{x:line[2],y:line[3]},{x:line[0],y:line[1]}];
}

export type Effect = {kind:'fountain'|'vortex'|'seed'|'wave';x:number;y:number;angle?:number;age:number;points?:readonly Point[];reach?:number};
type Seed = Point & {dx:number;dy:number;left:number;age:number;origin:Point};
type Burst = Point & {kind:'fountain'|'wave';at:number;angle:number;hit:number[]};
export type ArcadeFlight = {
  hero?:Hero; seedRays?:Point[]; assisted?:boolean; legal:number[]; angle:number; curve:number; distance:number; curved:boolean;
  challenge?:Challenge['kind']; clock:number; seeds:Seed[]; bursts:Burst[]; trail:Point[]; swirl:Point[];
  swirlEnd:number|null; trailStyle:Trail; triggered:boolean; soundedWave:boolean;
};
const CURVE_SPAN=185;
export const curvature=(spinX:number)=>spinX*.0067;
export function beginFlight(s:Match, shot:Shot, legal:number[]):ArcadeFlight|undefined {
  if(!s.arcade && !s.challenge && !shot.trail)return;
  return {hero:isHero(shot.special)?shot.special:undefined,legal,angle:shot.angle,curve:curvature(shot.spinX),distance:0,curved:shot.special==='dron',
    challenge:s.challenge?.kind,clock:shot.keeperTime??0,seeds:[],bursts:[],trail:[],swirl:[],swirlEnd:null,
    trailStyle:shot.trail??'none',triggered:false,soundedWave:false};
}
export function stopCurve(sim:Simulation){
  if(sim.arc?.curved){sim.arc.curved=false;sim.arc.swirlEnd=sim.elapsed;}
}
function addSample(list:Point[],ball:Point,limit:number){
  const last=list[list.length-1];
  if(!last||Math.hypot(last.x-ball.x,last.y-ball.y)>2){
    list.push({x:ball.x,y:ball.y});if(list.length>limit)list.shift();
  }
}
export function onFirstHit(sim:Simulation, target:Ball, incoming:number, heading:number) {
  const a=sim.arc;if(!a)return;
  stopCurve(sim);
  if(!a.hero || !a.legal.includes(target.id))return;
  a.triggered=true;
  const dx=Math.cos(heading),dy=Math.sin(heading);
  if(a.hero==='kuzy'){
    a.bursts.push({kind:'fountain',x:target.x,y:target.y,at:sim.elapsed,angle:heading,hit:[]});
    for(const b of sim.balls){
      if(!b.id||b.id===8||b.id===target.id||b.pocketed)continue;
      const x=b.x-target.x,y=b.y-target.y,d=Math.hypot(x,y);
      if(d<.01||d>165||(x*dx+y*dy)/d<.48)continue;
      const force=(155+Math.min(760,incoming)*.47)*(1-.68*d/165);
      a.assisted=true;b.vx+=x/d*force;b.vy+=y/d*force;
    }
  }else if(a.hero==='max'){
    a.seedRays=[];
    for(const side of [-1,1]){
      // Lock one nearby colour on each side at impact, then fly straight.
      let t=heading+side*Math.PI/12,range=400;
      for(const b of sim.balls){
        if(b.pocketed||b.id===target.id||b.id===8||!a.legal.includes(b.id))continue;
        const x=b.x-target.x,y=b.y-target.y,d=Math.hypot(x,y);
        const angle=Math.atan2(side*(dx*y-dy*x),x*dx+y*dy);
        if(angle<.06||angle>Math.PI/5||d>range)continue;
        range=d;t=Math.atan2(y,x);
      }
      a.seedRays.push({x:Math.cos(t)*range,y:Math.sin(t)*range});
      a.seeds.push({x:target.x,y:target.y,origin:{x:target.x,y:target.y},dx:Math.cos(t),dy:Math.sin(t),left:400,age:0});
    }
  }
}
export function onCapture(sim:Simulation,id:number,pocket:number) {
  const a=sim.arc;
  if(a?.challenge==='lilac'&&id===GOLD_BALL){
    const p=POCKETS[pocket];
    a.bursts.push({kind:'wave',x:p.x,y:p.y,at:sim.elapsed,angle:0,hit:[]});
  }
  if(!id)stopCurve(sim);
}
function moveSeeds(a:ArcadeFlight,sim:Simulation,dt:number) {
  a.seeds=a.seeds.filter(seed=>{
    const move=Math.min(seed.left,850*dt);
    let nearest=move,hit:Ball|undefined;
    for(const b of sim.balls){
      if(!a.legal.includes(b.id)||b.id===8||b.id===sim.first||b.pocketed)continue;
      const x=b.x-seed.x,y=b.y-seed.y,along=x*seed.dx+y*seed.dy,across=x*seed.dy-y*seed.dx;
      if(along<0||Math.abs(across)>14.3)continue;
      const entry=Math.max(0,along-Math.sqrt(14.3**2-across**2));
      if(entry<=nearest){nearest=entry;hit=b;}
    }
    seed.x+=seed.dx*nearest;seed.y+=seed.dy*nearest;seed.left-=nearest;seed.age+=dt;
    if(hit){a.assisted=true;hit.vx+=seed.dx*305;hit.vy+=seed.dy*305;return false;}
    return seed.left>.01&&seed.x>0&&seed.x<1000&&seed.y>0&&seed.y<500;
  });
}
export function arcadeStep(sim:Simulation,dt:number) {
  const a=sim.arc;if(!a)return false;
  const cue=sim.balls[0];
  if(a.curved){
    const move=Math.min(CURVE_SPAN-a.distance,Math.hypot(cue.vx,cue.vy)*dt);
    const angle=a.curve*move,c=Math.cos(angle),s=Math.sin(angle),vx=cue.vx;
    cue.vx=vx*c-cue.vy*s;cue.vy=vx*s+cue.vy*c;a.distance+=move;
    addSample(a.swirl,cue,28);
    if(a.distance>=CURVE_SPAN-.001)stopCurve(sim);
  }
  if(a.trailStyle!=='none'&&!cue.pocketed && (cue.vx||cue.vy))addSample(a.trail,cue,18);
  if(a.seeds.length)moveSeeds(a,sim,dt);
  let waveActive=false;
  for(const wave of a.bursts){
    if(wave.kind!=='wave')continue;
    const radius=(sim.elapsed-wave.at)*WAVE_SPEED;
    if(radius>WAVE_TRAVEL)continue;
    waveActive=true;
    for(const b of sim.balls){
      if(!b.id||b.pocketed||wave.hit.includes(b.id))continue;
      const x=b.x-wave.x,y=b.y-wave.y,d=Math.hypot(x,y);
      if(d<.01||d>radius+12.5)continue;
      const force=300-160*Math.min(1,d/1000);
      b.vx+=force*x/d;b.vy+=force*y/d;wave.hit.push(b.id);
    }
  }
  return !!a.seeds.length||waveActive;
}
export function keeperBounce(sim:Simulation,b:Ball) {
  const a=sim.arc;if(a?.challenge!=='goalie')return;
  const t=a.clock+sim.elapsed,p=goalieAt(t),dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy),gap=KEEPER_RADIUS+12.5;
  if(d>=gap||d<.001)return;
  const nx=dx/d,ny=dy/d,gv=28*3.15*Math.cos(t*3.15);
  b.x=p.x+nx*(gap+.02);b.y=p.y+ny*(gap+.02);
  const dot=(b.vx-gv)*nx+(b.vy-gv)*ny;
  if(dot<0){b.vx-=1.8*dot*nx;b.vy-=1.8*dot*ny;}
}
export function renderEffects(sim:Simulation):Effect[] {
  const a=sim.arc;if(!a)return [];
  const effects:Effect[]=[];
  for(const b of a.bursts){
    const age=sim.elapsed-b.at;
    if(age< (b.kind==='wave'?1.2:.7))effects.push({kind:b.kind,x:b.x,y:b.y,angle:b.angle,age,reach:b.kind==='wave'?WAVE_TRAVEL:165});
  }
  const cue=sim.balls[0];
  if(a.hero==='dron'&&(a.curved||a.swirlEnd!==null&&sim.elapsed-a.swirlEnd<.28)&&a.swirl.length){
    const end=a.swirl[a.swirl.length-1];
    effects.push({kind:'vortex',x:a.curved?cue.x:end.x,y:a.curved?cue.y:end.y,angle:Math.atan2(cue.vy,cue.vx),age:sim.elapsed,points:a.swirl});
  }
  for(const seed of a.seeds)effects.push({kind:'seed',x:seed.x,y:seed.y,angle:Math.atan2(seed.dy,seed.dx),age:seed.age,points:[seed.origin,seed]});
  return effects;
}
export const curveSpan=CURVE_SPAN;
