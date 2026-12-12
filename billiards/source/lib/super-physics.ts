import { beginBanana, advanceBanana, catchHerring, glideHerring, bananaVisual, type BananaFlight } from './banana-trick-physics';
import type { Ball, Point, Shot, Simulation } from './pool';
import { POCKETS } from './pocket-fall';
import { MAGNET_RADIUS, clamp, isBananaTrick, copySetup, isSuper, jumpRange, segmentPoint, type SuperId, type SuperSetup, type SuperVisual } from './super-shots';

type Pulse=Point & {angle:number;at:number;kind:SuperId};
type Jet=Point & {angle:number};
type Wave=Point & {nx:number;ny:number;hit:Set<number>;at:number};
export type SuperFlight={
  kind:SuperId;setup:SuperSetup;legal:number[];trick?:BananaFlight;used:boolean;distance:number;height:number;range:number;radius:number;growing:boolean;
  landing:Point;targetId:number|null;magnetId:number|null;pulses:Pulse[];jets:Jet[];launched:number;flushAt:number|null;wave?:Wave;
  cleared:Set<number>;hits:Set<number>;contact?:Point & {nx:number;ny:number;ballId:number};events:number;
};
export function beginSuper(shot:Shot,cue:Point,legal:number[],balls:Ball[]):SuperFlight|undefined {
  if(!isSuper(shot.special))return;
  const range=jumpRange(shot.power);
  const setup=copySetup(shot.setup??{}), trick=isBananaTrick(shot.special)?beginBanana(shot.special,setup,balls):undefined;
  return {kind:shot.special,setup,trick,legal,used:false,distance:0,height:0,range,radius:12.5,growing:false,
    landing:{x:cue.x+Math.cos(shot.angle)*range,y:cue.y+Math.sin(shot.angle)*range},targetId:null,magnetId:null,
    pulses:[],jets:[],launched:0,flushAt:null,cleared:new Set(),hits:new Set(),events:0};
}
function pulse(sim:Simulation,p:Point,angle=0){
  const f=sim.super!;f.used=true;f.events++;f.pulses.push({x:p.x,y:p.y,angle,at:sim.elapsed,kind:f.kind});
}
export function moveSuperBall(sim:Simulation,b:Ball,dt:number) {
  const f=sim.super!;
  if(f.kind==='herring')glideHerring(sim,b);
  if(b.id===0){
    const stride=Math.hypot(b.vx,b.vy)*dt;
    if(f.kind==='jump'&&f.distance<f.range){
      const takeoff=f.distance===0;f.distance+=stride;
      const t=Math.min(1,f.distance/f.range);f.height=4*45*t*(1-t);
      if(takeoff)pulse(sim,b,Math.atan2(b.vy,b.vx));
      if(t===1){f.landing={x:b.x,y:b.y};f.pulses.push({...f.landing,angle:0,at:sim.elapsed,kind:'jump'});}
    }
    if(f.kind==='giant'&&f.growing){f.distance+=stride;f.radius=12.5*(1+.75*Math.min(1,f.distance/108));}
    if(f.kind==='portal'&&!f.used&&Math.abs(b.y-f.setup.y!)<=43){
      const left=b.vx<0&&b.x<=12.5,right=b.vx>0&&b.x>=987.5;
      if(left||right){
        const x=b.x+(left?975:-975);
        if(!sim.balls.some(k=>k.id>0&&!k.pocketed&&Math.hypot(k.x-x,k.y-b.y)<25)){
          const a=Math.atan2(b.vy,b.vx);pulse(sim,b,a);b.x=x;f.pulses.push({x,y:b.y,angle:a,at:sim.elapsed,kind:f.kind});
        }
      }
    }
  }
  if(f.kind==='sign'&&!f.used){
    const p=segmentPoint(b,f.setup),dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy);
    if(d>0&&d<16.5){
      const nx=dx/d,ny=dy/d,vn=b.vx*nx+b.vy*ny;
      if(vn<0){
        b.x=p.x+16.51*nx;b.y=p.y+16.51*ny;b.vx-=1.86*vn*nx;b.vy-=1.86*vn*ny;
        if(sim.first!==null){sim.afterRail=true;if(b.id)sim.rails.add(b.id);}
        pulse(sim,p,f.setup.angle);
      }
    }
  }
}
export function saveCue(sim:Simulation,b:Ball,index:number){
  const f=sim.super;
  if(b.id||f?.kind!=='save'||f.used||f.setup.pocket!==index)return false;
  const p=POCKETS[index],inward={x:-p.nx,y:-p.ny};
  const speed=clamp(Math.hypot(b.vx,b.vy)*.32,100,285);
  const tangent=clamp(b.vy*inward.x-b.vx*inward.y,-speed*.4,speed*.4);
  b.x=p.x+inward.x*44;b.y=p.y+inward.y*44;
  b.vx=inward.x*speed-inward.y*tangent;b.vy=inward.y*speed+inward.x*tangent;
  pulse(sim,b,Math.atan2(b.vy,b.vx));return true;
}
export function superRail(sim:Simulation,b:Ball,nx:number,ny:number) {
  const f=sim.super!;
  if(f.kind==='herring'){catchHerring(sim,b,nx,ny);return;}
  if(f.kind==='jump'&&!b.id&&f.height>0){f.height=0;f.distance=f.range;f.landing={x:b.x,y:b.y};}
  if(f.kind==='giant'&&!b.id&&!f.used&&sim.first===null){f.growing=true;pulse(sim,b,Math.atan2(ny,nx));}
  if(b.id!==f.targetId||f.used)return;
  if(f.kind==='lightning'){
    const v=Math.hypot(b.vx,b.vy);if(!v)return;
    const factor=clamp(v*1.72+45,360,1580)/v;b.vx*=factor;b.vy*=factor;pulse(sim,b,Math.atan2(b.vy,b.vx));
  }else if(f.kind==='slam'){
    f.wave={x:b.x,y:b.y,nx,ny,at:sim.elapsed,hit:new Set([b.id])};pulse(sim,b,Math.atan2(ny,nx));
  }
}
export function firstSuper(sim:Simulation,target:Ball,nx:number,ny:number) {
  const f=sim.super!,cue=sim.balls[0];
  f.contact={x:cue.x,y:cue.y,nx,ny,ballId:target.id};f.growing=false;f.radius=12.5;
  if(!f.legal.includes(target.id))return;
  f.targetId=target.id;
  if(f.kind==='ice'){
    cue.vx=cue.vy=0;Object.assign(sim.angular[0],{x:0,y:0,z:0});sim.spinX=0;
    pulse(sim,cue);
  }
  if(f.kind==='flush'){f.flushAt=sim.elapsed;pulse(sim,{x:f.setup.x!,y:f.setup.y!},f.setup.angle);}
}
export function superStep(sim:Simulation,dt:number){
  const f=sim.super!;
  if(f.trick)return advanceBanana(sim,dt);
  if(f.kind==='magnet'&&f.targetId!==null){
    const p=POCKETS[f.setup.pocket!];
    for(const b of sim.balls){
      if(b.pocketed||!f.legal.includes(b.id)||f.used&&b.id!==f.magnetId)continue;
      const dx=p.x-b.x,dy=p.y-b.y,d=Math.hypot(dx,dy);
      if(d<1||d>MAGNET_RADIUS||(!b.vx&&!b.vy)||(!f.used&&dx*b.vx+dy*b.vy<=0))continue;
      if(!f.used){f.magnetId=b.id;pulse(sim,b,Math.atan2(dy,dx));}
      const force=5250*(1-.54*d/MAGNET_RADIUS)*dt/d;b.vx+=dx*force;b.vy+=dy*force;
    }
  }
  if(f.wave){
    const w=f.wave,reach=(sim.elapsed-w.at)*680;
    if(reach>360)f.wave=undefined;
    else for(const b of sim.balls){
      if(!b.id||b.id===8||b.pocketed||w.hit.has(b.id))continue;
      const dx=b.x-w.x,dy=b.y-w.y,along=Math.abs(dx*w.ny-dy*w.nx),perp=dx*w.nx+dy*w.ny;
      if(perp< -14||perp>62||along>reach+12)continue;
      const force=265-115*along/380;b.vx+=w.nx*force;b.vy+=w.ny*force;w.hit.add(b.id);f.hits.add(b.id);
    }
  }
  if(f.flushAt!==null){
    const s=f.setup;
    if(f.launched<5&&sim.elapsed-f.flushAt>=f.launched*.115){
      const angle=s.angle!,jet={x:s.x!+3*Math.cos(angle),y:s.y!+3*Math.sin(angle),angle};
      f.jets.push(jet);f.launched++;
    }
    f.jets=f.jets.filter(j=>{
      const dx=Math.cos(j.angle),dy=Math.sin(j.angle),step=760*dt;
      let hit:Ball|undefined,entry=step;
      for(const b of sim.balls){
        if(!f.legal.includes(b.id)||b.id===8||b.pocketed)continue;
        const x=b.x-j.x,y=b.y-j.y,along=x*dx+y*dy,perp=x*dy-y*dx;
        if(along< -12||Math.abs(perp)>14)continue;
        const dist=Math.max(0,along-Math.sqrt(196-perp*perp));
        if(dist<=entry){entry=dist;hit=b;}
      }
      j.x+=dx*entry;j.y+=dy*entry;
      if(hit){const impulse=f.hits.has(hit.id)?95:290;hit.vx+=dx*impulse;hit.vy+=dy*impulse;f.hits.add(hit.id);return false;}
      return j.x>0&&j.x<1000&&j.y>0&&j.y<500;
    });
  }
  return !!f.wave||f.flushAt!==null&&(f.launched<5||f.jets.length>0);
}
export function superVisual(shot:Shot|undefined,cue:Point,sim:Simulation|null|undefined,balls:Ball[]):SuperVisual|undefined{
  if(!shot||!isSuper(shot.special))return;
  const f=sim?.super,range=jumpRange(shot.power),id=shot.special;
  const target=f?.targetId==null?undefined:sim?.balls.find(b=>b.id===f.targetId);
  return {kind:id,setup:shot.setup??{},trick:isBananaTrick(id)?bananaVisual(id,shot.setup??{},balls,f?.trick):undefined,cue,active:!!f,used:!!f?.used,radius:f?.radius??12.5,height:f?.height??0,
    landing:id==='jump'?(f?.landing??{x:cue.x+Math.cos(shot.angle)*range,y:cue.y+Math.sin(shot.angle)*range}):undefined,
    target,pulses:f&&sim?f.pulses.map(p=>({...p,age:sim.elapsed-p.at})).filter(p=>p.age<1.1):[],jets:f?.jets??[]};
}
