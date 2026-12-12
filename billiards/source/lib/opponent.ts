import { R,W,H,POCKETS,canPlace,onBlack,targets,playShot,other,aimGuide } from './pool';
import { canCatch, canSpecial, canUseMove, curvature, curveSpan } from './arcade';
import { defaultSetup, railMount, setupProblem } from './super-shots';
import { bananaPlans } from './opponent-tricks';
import type { Hero } from './heroes';
import type { Ball,Level,Match,Point,Shot } from './pool';

const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
function openPath(a: Point,b: Point,balls: Ball[],skip: number,skip2=0) {
  const x=b.x-a.x,y=b.y-a.y,len=x*x+y*y;
  for(const ball of balls) {
    if(ball.pocketed || ball.id===skip || ball.id===skip2 || ball.id===0) continue;
    const t=Math.max(0,Math.min(1,((ball.x-a.x)*x+(ball.y-a.y)*y)/len));
    if((a.x+t*x-ball.x)**2+(a.y+t*y-ball.y)**2 < (R*1.98)**2) return false;
  }
  return true;
}
type Plan={shot:Shot;cost:number};
function ordinaryShot(s:Match,level:Level,random:()=>number): Shot {
  const cue=s.balls[0], wanted=targets(s), black=onBlack(s);
  if(s.opening) return {angle:Math.atan2(s.balls[1].y-cue.y,s.balls[1].x-cue.x)+(random()-.5)*.009,power:.91+random()*.085,spinX:0,spinY:.08};
  const plans: Plan[]=[];
  for(const b of wanted) for(let pi=0;pi<POCKETS.length;pi++) {
    const p=POCKETS[pi], path=distance(b,p), nx=(p.x-b.x)/path,ny=(p.y-b.y)/path;
    const ghost={x:b.x-2*R*nx,y:b.y-2*R*ny};
    if(ghost.x<R || ghost.x>W-R || ghost.y<R || ghost.y>H-R || !openPath(b,p,s.balls,b.id)) continue;
    const starts:Point[]=[cue];
    if(s.inHand) {
      for(const d of [112,62,165]) {
        const pos={x:ghost.x-nx*d,y:ghost.y-ny*d};
        if(canPlace(s.balls,pos)) {starts.unshift(pos);break;}
      }
    }
    for(const pos of starts) {
      const travel=distance(pos,ghost); if(travel<.1) continue;
      const ux=(ghost.x-pos.x)/travel,uy=(ghost.y-pos.y)/travel, dot=nx*ux+ny*uy;
      if(dot<.15 || !openPath(pos,ghost,s.balls,b.id)) continue;
      const speedAtImpact=(Math.sqrt(2*108*path)+60)/Math.max(.18,dot);
      const speed=Math.sqrt(speedAtImpact**2+2*116*travel)+55;
      const power=Math.max(.15,Math.min(.99,((Math.max(108,speed)-100)/1430)**(1/1.12)));
      plans.push({cost:travel*.38+path*.64+(1-dot)*750,shot:{angle:Math.atan2(uy,ux),power,spinX:0,spinY:0,called:black?pi:null,...(s.inHand?{place:{x:pos.x,y:pos.y}}:{})}});
    }
  }
  plans.sort((a,b)=>a.cost-b.cost);
  if(plans.length) {
    let pick=plans[0];
    const count=Math.min(plans.length,level==='pro'?7:level==='club'?3:1);
    let best=-Infinity;
    for(let i=0;i<count;i++) {
      const p=plans[i], result=playShot(s,p.shot);
      const score=result.state.winner===s.turn?1e5:result.state.winner===other(s.turn)?-1e5:
        (result.state.inHand?-4000:0)+(result.state.turn===s.turn?1800:0)+result.sim.potted.filter(b=>wanted.some(w=>w.id===b.id)).length*350-p.cost*.14;
      if(score>best) {best=score;pick=p;}
    }
    const jitter=level==='easy'?.043:level==='club'?.012:.002;
    return {...pick.shot,angle:pick.shot.angle+(random()-.5)*jitter*2};
  }
  // With no open pocket, favour a legal first contact and a cushion over a scratch.
  const options:Plan[]=[];
  for(const b of wanted) {
    const dx=b.x-cue.x,dy=b.y-cue.y,dist=Math.hypot(dx,dy),base=Math.atan2(dy,dx);
    const pocket=POCKETS.reduce((a,p,i)=>distance(b,p)<distance(b,POCKETS[a])?i:a,0);
    for(const offset of [0,.48,-.48]) {
      const angle=base+Math.asin(Math.min(.97,2*R/Math.max(2*R,dist)))*offset;
      if(aimGuide(s.balls,cue,angle).ballId===b.id) options.push({cost:dist+Math.abs(offset)*50,shot:{angle,power:.46+random()*.21,spinX:0,spinY:0,called:black?pocket:null}});
    }
    if(!options.length) {
      for(const mirror of [{x:2*R-b.x,y:b.y},{x:2*(W-R)-b.x,y:b.y},{x:b.x,y:2*R-b.y},{x:b.x,y:2*(H-R)-b.y}]) {
        const angle=Math.atan2(mirror.y-cue.y,mirror.x-cue.x);
        options.push({cost:1500+distance(cue,mirror),shot:{angle,power:.68,spinX:0,spinY:0,called:black?pocket:null}});
      }
    }
  }
  options.sort((a,b)=>a.cost-b.cost);
  let fallback=options[0]?.shot??{angle:0,power:.5,spinX:0,spinY:0,called:black?0:null};
  for(const p of options.slice(0,level==='pro'?10:level==='club'?5:2)) {
    const result=playShot(s,p.shot);
    if(!result.state.inHand && result.state.winner!==other(s.turn)) {fallback=p.shot;break;}
  }
  return fallback;
}

export function chooseShot(s:Match,level:Level,random=Math.random,hero:Hero='dron'):Shot {
  const base=ordinaryShot(s,level,random);
  if(!canCatch(s))return base;
  const wanted=new Set(targets(s).map(b=>b.id)), origin=base.place??s.balls[0];
  const score=(r:ReturnType<typeof playShot>)=> (r.state.winner===other(s.turn)?-5000:0)
    +(r.state.inHand?-1800:0)+(r.state.turn===s.turn?510:0)+r.sim.potted.filter(p=>wanted.has(p.id)).length*280;
  let chosen=base, result=playShot(s,base),best=score(result);
  const baseline=result;
  if(canSpecial(s)){
    const variants:Shot[]=[];
    if(hero==='dron'){
      const nearest=targets(s).sort((a,b)=>distance(origin,a)-distance(origin,b))[0];
      const dist=distance(origin,nearest),length=Math.min(dist,curveSpan);
      for(const spinX of [-.7,.7,-.35,.35]){
        const deflection=curvature(spinX)*length*(1-length/(2*Math.max(1,dist)));
        for(const angle of [base.angle,Math.atan2(nearest.y-origin.y,nearest.x-origin.x)])
          variants.push({...base,special:hero,spinX,angle:angle-deflection});
      }
    }else variants.push({...base,special:hero}, {...base,special:hero,power:Math.max(.58,base.power)});
    for(const variant of variants){
      const trial=playShot(s,variant);
      const engaged=hero==='dron'?wanted.has(trial.sim.first??-1):trial.sim.arc?.assisted;
      const value=score(trial)+(engaged && (s.shots>=3||best<0)?12:0);
      if(engaged&&value>best){chosen=variant;result=trial;best=value;}
    }
  }
  // Compare a few situational tricks to the planned shot, spending a charge only for a better outcome.
  const variants:Shot[]=[];
  const nearest=targets(s).reduce<Ball|undefined>((a,b)=>!a||distance(b,origin)<distance(a,origin)?b:a,undefined);
  if(nearest && canSpecial(s)){
    const pocket=POCKETS.reduce((k,p,i)=>distance(nearest,p)<distance(nearest,POCKETS[k])?i:k,0);
    const atRisk=result.sim.potted.find(p=>p.id===0);
    if(atRisk)variants.push({...base,special:'save',setup:{pocket:atRisk.at}},{...base,special:'ice'});
    if(distance(nearest,POCKETS[pocket])<260)variants.push({...base,special:'magnet',setup:{pocket}});
    const obstructed=result.state.inHand||!wanted.has(result.sim.first??-1);
    if(obstructed){
      const a=Math.atan2(nearest.y-origin.y,nearest.x-origin.x);
      variants.push({...base,special:'jump',angle:a,power:.59},{...base,special:'giant'});
      const exitX=origin.x<500?987.5:12.5,entryX=W-exitX;
      const run=Math.abs(nearest.x-exitX)+Math.abs(entryX-origin.x);
      const dy=(nearest.y-origin.y)/Math.max(1,run);
      const y=origin.y+dy*Math.abs(entryX-origin.x);
      if(y>=82&&y<=418)variants.push({...base,special:'portal',setup:{y},angle:Math.atan2(dy,entryX<W/2?-1:1),power:.64});
      const setup=defaultSetup('sign',s),a1=Math.atan2(setup.y!-origin.y,setup.x!-origin.x);
      const a2=Math.atan2(nearest.y-setup.y!,nearest.x-setup.x!);
      setup.angle=(a1+a2)/2;
      if(!setupProblem(s,'sign',setup))variants.push({...base,special:'sign',setup,angle:a1});
    }
    if(Math.min(nearest.x,W-nearest.x,nearest.y,H-nearest.y)<130)variants.push({...base,special:'slam'});
    variants.push({...base,special:'lightning'});
    variants.push(...bananaPlans(s,base,baseline.sim.first));
  }
  if(nearest&&canUseMove(s,'flush')){
    const setup=railMount(nearest);
    setup.angle=Math.atan2(nearest.y-setup.y!,nearest.x-setup.x!);
    if(!setupProblem(s,'flush',setup))variants.push({...base,special:'flush',setup});
  }
  for(const shot of variants){
    const trial=playShot(s,shot);
    if(!trial.sim.super?.used||trial.state.arcade?.last?.returned)continue;
    let value=score(trial);
    if((shot.special==='prapor'||shot.special==='sausage')&&!trial.state.inHand&&trial.state.turn===s.turn){
      const openShots=(state:Match)=>state.balls.filter(b=>!b.pocketed&&wanted.has(b.id)&&openPath(state.balls[0],b,state.balls,b.id)&&POCKETS.some(p=>openPath(b,p,state.balls,b.id))).length;
      value+=Math.max(0,openShots(trial.state)-openShots(baseline.state))*6;
    }
    if(value>best){chosen=shot;result=trial;best=value;}
  }
  const pot=result.sim.potted.find(p=>wanted.has(p.id));
  if(pot && !result.state.inHand)return {...chosen,bonusPocket:pot.at};
  const object=s.balls.find(b=>b.id===result.sim.first);
  if(object&&wanted.has(object.id)){
    const at=POCKETS.reduce((n,p,i)=>distance(object,p)<distance(object,POCKETS[n])?i:n,0);
    return {...chosen,bonusPocket:at};
  }
  return chosen;
}
