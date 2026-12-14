import { R,W,H,POCKETS,CONTACT_TRANSFER,CUE_ROLL,aimGuide,groupOf,targets,type Match,type Shot } from './pool';
import { canSpecial,canUseMove } from './arcade';
import { traceRay } from './aim-ray';
import { bananaPlans } from './opponent-tricks';
import { directPlans,distance,mirrors,openPath } from './opponent-plans';
import type { Hero } from './heroes';

// The cue keeps its tangential speed. Solve for the normal component that
// points the cue at the second ghost ball after the first pot (see moveOnCloth).
function* caroms(s:Match,shot:Shot) {
  const cue=shot.place??s.balls[0], hit=aimGuide(s.balls,cue,shot.angle);
  if(!hit.ballId)return;
  const {nx,ny}=hit, ux=Math.cos(shot.angle), uy=Math.sin(shot.angle);
  const normal=ux*nx+uy*ny, tangent=uy*nx-ux*ny;
  if(normal<=0||Math.abs(tangent)<1e-6)return;
  const afterHit=s.balls.filter(b=>b.id!==hit.ballId);
  for(const ball of targets(s)){
    if(ball.id===hit.ballId || groupOf(ball.id)!==groupOf(hit.ballId))continue;
    for(const p of POCKETS){
      const path=distance(ball,p), dx=(p.x-ball.x)/path, dy=(p.y-ball.y)/path;
      const ghost={x:ball.x-2*R*dx,y:ball.y-2*R*dy};
      if(!openPath(ball,p,afterHit,ball.id))continue;
      for(const aim of [ghost,...mirrors(ghost)]){
        const x=aim.x-hit.x,y=aim.y-hit.y;
        const across=y*nx-x*ny, along=x*nx+y*ny;
        if(Math.abs(across)<1e-6 || across*tangent<0)continue;
        const spinY=(tangent*along/across/normal-(1-CONTACT_TRANSFER))/CUE_ROLL;
        if(Math.abs(spinY)>1)continue;
        const ray=traceRay(afterHit,hit,Math.atan2(y,x),{range:2200,speed:1200});
        if(ray.ballId===ball.id && distance(ray,ghost)<.1)yield {...shot,power:1,spinY};
      }
    }
  }
}

function* pairedTricks(s:Match,shot:Shot):Generator<Shot>{
  const first=aimGuide(s.balls,shot.place??s.balls[0],shot.angle).ballId;
  for(const move of bananaPlans(s,shot,first)){
    if(move.special==='domino'||move.special==='sausage')yield move;
  }
}

export function* comboShots(s:Match,hero:Hero):Generator<Shot>{
  const plans=directPlans(s);
  for(const {shot} of plans)yield* caroms(s,shot);
  // Harder cuts can open a cluster, or carry the cue on to another ball via a rail.
  for(const spinY of [.95,-.95,0,.5,-.5]){
    for(const {shot} of plans)yield {...shot,power:1,spinY};
  }
  if(canSpecial(s) && hero!=='dron'){
    for(const {shot} of plans)yield {...shot,power:.95,special:hero};
  }
  if(canUseMove(s,'domino')){
    for(const {shot} of plans)yield* pairedTricks(s,{...shot,power:.88});
  }
}

// Vary the speed and cushion spin around proven pairs to find further pots.
export function* variations(s:Match,shot:Shot,next:Match,hero:Hero):Generator<Shot>{
  const side=Math.sqrt(Math.max(0,1-shot.spinY**2));
  for(const power of [.84,.7,1,.92]){
    for(const spinX of [0,side,-side]){
      if(power!==shot.power||spinX!==shot.spinX)yield {...shot,power,spinX};
    }
  }
  if(shot.special)return;
  if(canSpecial(s)){
    if(hero!=='dron')yield {...shot,special:hero};
    yield* pairedTricks(s,shot);
  }
  // Aim the unlocked arcade jets from the opposite rail through a remaining
  // colour towards its pocket. shotProblem checks the mounting position.
  if(canUseMove(s,'flush'))for(const b of targets(next)){
    const ball=s.balls[b.id];
    for(const p of POCKETS){
      if(!openPath(ball,p,s.balls,ball.id))continue;
      const dx=p.x-ball.x,dy=p.y-ball.y;
      const tx=dx>0?ball.x/dx:dx<0?(ball.x-W)/dx:Infinity;
      const ty=dy>0?ball.y/dy:dy<0?(ball.y-H)/dy:Infinity;
      const x=tx<ty?(dx>0?0:W):ball.x-dx*ty;
      const y=ty<=tx?(dy>0?0:H):ball.y-dy*tx;
      yield {...shot,special:'flush',setup:{x,y,angle:Math.atan2(dy,dx)}};
    }
  }
}
