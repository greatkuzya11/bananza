import type { Ball, Point, Simulation } from './pool';
import type { SuperFlight } from './super-physics';
import { KICK_RADIUS, DOMINO_REACH, clamp, herringEnds, isColour, type BananaId, type SuperSetup, type SuperVisual } from './super-shots';
import { POCKETS } from './pocket-fall';
import { turnBall } from './ball-rotation';

export const DOMINO_DELAY=.17, PRAPOR_REACH=84;
const R=12.5;
type Common = {phase:number;progress:number;direction:number};
type Rope = Common & {kind:'sausage';rest:number;at:number};
type Boot = Common & {kind:'kick'};
type Chain = Common & {kind:'domino';at:number;trigger:number};
type Slide = Common & {kind:'herring';ball:number;end:Point;exitDirection:number;distance:number};
type Escape = Common & {kind:'prapor';armed:boolean;travel:number;limit:number};
export type BananaFlight=Rope|Boot|Chain|Slide|Escape;
export function beginBanana(id:BananaId,s:SuperSetup,balls:Ball[]):BananaFlight{
  const base={phase:0,progress:0,direction:0};
  switch(id){
    case 'sausage':{
      const [a,b]=(s.ids??[]).map(n=>balls[n]);
      return {...base,kind:id,rest:a&&b?Math.hypot(a.x-b.x,a.y-b.y):0,at:0};
    }
    case 'kick':return {...base,kind:id,direction:s.angle??0};
    case 'domino':return {...base,kind:id,at:0,trigger:-1};
    case 'herring':return {...base,kind:id,ball:-1,end:{x:0,y:0},exitDirection:0,distance:0};
    case 'prapor':return {...base,kind:id,armed:false,travel:0,limit:25};
  }
}
function effect(sim:Simulation,p:Point,direction:number){
  const f=sim.super!;f.used=true;f.events++;
  f.pulses.push({x:p.x,y:p.y,angle:direction,kind:f.kind,at:sim.elapsed});
}
function stretch(sim:Simulation,f:SuperFlight,t:Rope,dt:number){
  const [a,b]=(f.setup.ids??[]).map(n=>sim.balls[n]);
  if(!a||!b||f.targetId!==a.id||b.pocketed||t.phase===2)return false;
  const dx=a.x-b.x,dy=a.y-b.y,d=Math.hypot(dx,dy),extension=d-t.rest-8;
  if(!d||t.phase===0&&extension<=0)return false;
  const nx=dx/d,ny=dy/d,separation=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny;
  if(t.phase===0){
    t.phase=1;t.at=sim.elapsed;t.direction=Math.atan2(dy,dx);
    effect(sim,b,t.direction);f.hits.add(b.id);
  }
  const tug=clamp(extension*33+separation*2.2,0,2450)*dt;
  b.vx+=nx*tug;b.vy+=ny*tug;
  if(!a.pocketed){a.vx-=nx*tug*.15;a.vy-=ny*tug*.15;}
  t.progress=clamp(Math.max(extension/58,(sim.elapsed-t.at)/.46),0,1);
  if(t.progress>=1||extension< -4||a.pocketed){
    t.phase=2;
    if(extension>0){const snap=clamp(extension*2.1,0,135);b.vx+=nx*snap;b.vy+=ny*snap;}
  }
  return t.phase===1;
}
function kick(sim:Simulation,f:SuperFlight,t:Boot,dt:number){
  if(t.phase>=2)return false;
  if(f.targetId===null)return false;
  const {x,y}=f.setup;
  let best=Infinity;
  for(const ball of sim.balls){
    if(ball.pocketed||!isColour(ball.id)||!f.legal.includes(ball.id))continue;
    const speed=Math.hypot(ball.vx,ball.vy);
    if(speed<3)continue;
    const dx=x!-ball.x,dy=y!-ball.y;
    const along=(dx*ball.vx+dy*ball.vy)/speed;
    const side=(dx*ball.vy-dy*ball.vx)/speed;
    if(Math.abs(side)>KICK_RADIUS||along< -speed*dt-.1)continue;
    best=Math.min(best,Math.max(0,along)/speed);
    if(along>speed*dt*.5)continue;
    // Redirect at the closest point of the pass, independent of arrival time.
    const launch=clamp(speed*.70+195,365,635);
    ball.vx=launch*Math.cos(t.direction);ball.vy=launch*Math.sin(t.direction);
    f.hits.add(ball.id);t.phase=2;t.progress=1;effect(sim,ball,t.direction);
    return false;
  }
  t.phase=best<.24?1:0;t.progress=clamp(1-best/.24,0,1);
  return false;
}
function topple(sim:Simulation,f:SuperFlight,t:Chain){
  const points=f.setup.points;
  if(f.targetId===null||points?.length!==3||t.phase===4)return false;
  const [a,b,c]=points;
  if(!t.phase){
    const first=sim.balls.find(ball=>!ball.pocketed&&isColour(ball.id)&&f.legal.includes(ball.id)&&
      Math.hypot(ball.vx,ball.vy)>3&&Math.hypot(ball.x-a.x,ball.y-a.y)<=24);
    if(!first)return false;
    t.trigger=first.id;t.at=sim.elapsed;t.phase=1;t.direction=Math.atan2(c.y-b.y,c.x-b.x);
    effect(sim,a,t.direction);
  }
  const clock=(sim.elapsed-t.at)/DOMINO_DELAY;
  t.phase=Math.min(4,1+Math.floor(clock));t.progress=Math.min(1,clock-Math.floor(clock));
  if(t.phase<4)return true;
  const dx=Math.cos(t.direction),dy=Math.sin(t.direction);
  let next:Ball|undefined,best=DOMINO_REACH;
  for(const ball of sim.balls){
    if(ball.id===t.trigger||!f.legal.includes(ball.id)||(ball.id<8)!==(t.trigger<8)||!isColour(ball.id)||ball.pocketed)continue;
    const x=ball.x-c.x,y=ball.y-c.y,along=x*dx+y*dy,side=x*dy-y*dx;
    if(along<0||along>best||Math.abs(side)>25)continue;
    best=along;next=ball;
  }
  if(next){next.vx+=dx*380;next.vy+=dy*380;f.hits.add(next.id);}
  t.progress=1;return false;
}
export function catchHerring(sim:Simulation,b:Ball,nx:number,ny:number){
  const f=sim.super!,t=f.trick;
  if(t?.kind!=='herring'||t.phase!==0)return;
  const s=f.setup,vertical=s.x===0||s.x===1000;
  const axis=vertical?b.y:b.x,center=vertical?s.y!:s.x!,inward=vertical?(s.x===0?1:-1):(s.y===0?1:-1);
  if((vertical?nx:ny)*inward<.999||Math.abs(axis-center)>s.length!/2)return;
  const tangent=vertical?b.vy:b.vx;
  const sign=Math.abs(tangent)>.001?Math.sign(tangent):(axis<=center?1:-1);
  const endpoint=herringEnds(s)[sign>0?1:0],endAxis=vertical?endpoint.y:endpoint.x;
  if(Math.abs(endAxis-axis)<.5)return;
  const speed=Math.max(148,Math.hypot(b.vx,b.vy));
  t.phase=1;t.ball=b.id;t.exitDirection=Math.atan2(b.vy,b.vx);t.distance=Math.abs(endAxis-axis);
  t.direction=vertical?sign*Math.PI/2:sign>0?0:Math.PI;
  t.end=vertical?{x:s.x!+inward*(R+.03),y:endAxis}:{x:endAxis,y:s.y!+inward*(R+.03)};
  if(vertical)b.x=t.end.x;else b.y=t.end.y;
  b.vx=vertical?0:sign*speed;b.vy=vertical?sign*speed:0;
  f.hits.add(b.id);effect(sim,b,t.direction);
}
export function glideHerring(sim:Simulation,b:Ball){
  const t=sim.super?.trick;
  if(t?.kind!=='herring'||t.phase!==1||t.ball!==b.id)return;
  const dx=Math.cos(t.direction),dy=Math.sin(t.direction);
  const left=(t.end.x-b.x)*dx+(t.end.y-b.y)*dy;
  t.progress=clamp(1-left/t.distance,0,1);
  if(left>0){
    // A glancing low-speed shot still reaches the end of the lubricated patch.
    const speed=Math.max(112,Math.hypot(b.vx,b.vy));b.vx=dx*speed;b.vy=dy*speed;return;
  }
  const speed=Math.max(135,Math.hypot(b.vx,b.vy));
  const ex=Math.cos(t.exitDirection),ey=Math.sin(t.exitDirection);
  b.x=t.end.x-left*ex;b.y=t.end.y-left*ey;b.vx=speed*ex;b.vy=speed*ey;t.phase=2;
}
export function interruptGlide(sim:Simulation,a:number,b:number){
  const t=sim.super?.trick;
  if(t?.kind==='herring'&&t.phase===1&&(a===t.ball||b===t.ball))t.phase=2;
}
function safeRun(sim:Simulation,b:Ball,nx:number,ny:number,step:number){
  let move=step;
  if(nx>0)move=Math.min(move,(1000-R-b.x)/nx);
  if(nx<0)move=Math.min(move,(R-b.x)/nx);
  if(ny>0)move=Math.min(move,(500-R-b.y)/ny);
  if(ny<0)move=Math.min(move,(R-b.y)/ny);
  const avoid=(p:Point,gap:number)=>{
    const dx=p.x-b.x,dy=p.y-b.y,dot=dx*nx+dy*ny,side=dx*ny-dy*nx;
    if(dot>0&&Math.abs(side)<gap)move=Math.min(move,dot-Math.sqrt(gap*gap-side*side));
  };
  for(const p of sim.balls)if(!p.pocketed&&p.id!==b.id)avoid(p,2*R+.01);
  for(const p of POCKETS)avoid(p,30);
  return Math.max(0,move);
}
function flee(sim:Simulation,f:SuperFlight,t:Escape,dt:number){
  const id=f.setup.ids?.[0],marked=id===undefined?undefined:sim.balls[id],cue=sim.balls[0];
  if(!marked||marked.pocketed||t.phase===2)return false;
  const dx=marked.x-cue.x,dy=marked.y-cue.y,d=Math.hypot(dx,dy);
  if(!t.phase){
    if(cue.pocketed)return false;
    if(d>PRAPOR_REACH){t.armed=true;return false;}
    const speed=Math.hypot(cue.vx,cue.vy);
    if(!d||(cue.vx*dx+cue.vy*dy)/d<12)return false;
    if(f.targetId===null){
      // A ball directly blocking the line can sidestep before first contact.
      const nx=-cue.vy/speed,ny=cue.vx/speed,offset=dx*nx+dy*ny;
      if(sim.first!==null||Math.abs(offset)>25||d<44)return false;
      const side=[1,-1].find(k=>Math.abs(offset+k*30)>25.1&&safeRun(sim,marked,nx*k,ny*k,30)>=30);
      if(!side)return false;
      t.direction=Math.atan2(ny*side,nx*side);t.limit=30;
    }else{
      if(!t.armed)return false;
      t.direction=Math.atan2(dy,dx);
      if(safeRun(sim,marked,dx/d,dy/d,25)<.1)return false;
    }
    t.phase=1;f.hits.add(marked.id);effect(sim,marked,t.direction);
  }
  const nx=Math.cos(t.direction),ny=Math.sin(t.direction),step=Math.min(t.limit-t.travel,(t.limit===30?Math.max(390,Math.hypot(cue.vx,cue.vy)*1.5):210)*dt);
  const move=safeRun(sim,marked,nx,ny,step);
  marked.x+=nx*move;marked.y+=ny*move;t.travel+=move;t.progress=t.travel/t.limit;
  if(!sim.preview)turnBall(marked.orientation,ny*move/R,nx*move/R,0);
  if(move<step-1e-6||t.travel>=t.limit-1e-6)t.phase=2;
  return t.phase===1;
}
export function advanceBanana(sim:Simulation,dt:number){
  const f=sim.super!,t=f.trick;
  switch(t?.kind){
    case 'sausage':return stretch(sim,f,t,dt);
    case 'kick':return kick(sim,f,t,dt);
    case 'domino':return topple(sim,f,t);
    case 'prapor':return flee(sim,f,t,dt);
    default:return false;
  }
}
export function bananaVisual(id:BananaId,s:SuperSetup,balls:Ball[],t?:BananaFlight):NonNullable<SuperVisual['trick']>{
  let anchors:Point[]=[];
  if(id==='sausage'||id==='prapor')anchors=(s.ids??[]).map(n=>balls[n]).filter((b):b is Ball=>!!b);
  if(id==='kick'&&s.x!==undefined&&s.y!==undefined)anchors=[{x:s.x,y:s.y}];
  if(id==='domino')anchors=s.points??[];
  if(id==='herring'&&s.length!==undefined){anchors=herringEnds(s);if(t?.kind==='herring'&&t.phase===1&&balls[t.ball])anchors.push(balls[t.ball]);}
  return {anchors,phase:t?.phase??0,progress:t?.progress??0,direction:t?.direction??s.angle??0,
    submerged:!!(id==='prapor'&&s.ids?.length&&balls[s.ids[0]]?.pocketed)};
}
