import { R,W,H,POCKETS,canPlace,groupOf,onBlack,playShot,remaining,resolveShot,shotProblem,targets,type Match,type Shot } from './pool';
import { traceRay } from './aim-ray';
import { canCatch,canSpecial } from './arcade';
import type { Hero } from './heroes';
import { directPlans,distance,mirrors,openPath } from './opponent-plans';
import { comboShots,variations } from './opponent-combos';

// Full-power cuts in descending order of colours potted on a standard rack.
// Check the actual layout (including colours) before committing to a break.
const breaks = [
  [.006471,.98], [.00645903,.988], [.00648059,.983],
  [.039303,.71], [.046348,-.757],
  [.013173,.595], [.046024,-.677], [-.104486,.982], [.031954,.969],
] as const;

function* pots(s:Match, hero:Hero):Generator<Shot> {
  const plans=directPlans(s);
  for(const [extra,spinY] of [[.06,0],[.18,-.85],[.2,.9],[.35,0],[0,-.4]]) {
    for(const {shot} of plans) yield {...shot,power:Math.min(1,shot.power+extra),spinY};
  }
  if(canSpecial(s)){
    for(const {shot} of plans){
      const power=Math.min(1,shot.power+.12);
      yield {...shot,power,special:'ice'};
      if(hero!=='dron')yield {...shot,power,special:hero};
    }
  }
}

function* escapes(s:Match,hero:Hero):Generator<Shot> {
  const cue=s.balls[0], wanted=targets(s), black=onBlack(s), special=canSpecial(s);
  const stroke=(angle:number,power:number,pocket=0):Shot=>({angle,power,spinX:0,spinY:0,called:black?pocket:null});
  for(const ball of wanted)for(const [i,p] of POCKETS.entries()){
    for(const goal of [p,...mirrors(p)]){
      const length=distance(ball,goal), dx=(goal.x-ball.x)/length, dy=(goal.y-ball.y)/length;
      const ghost={x:ball.x-2*R*dx,y:ball.y-2*R*dy};
      if(ghost.x<R||ghost.x>W-R||ghost.y<R||ghost.y>H-R)continue;
      const angle=Math.atan2(ghost.y-cue.y,ghost.x-cue.x);
      if(goal===p){
        if(!openPath(ball,p,s.balls,ball.id))continue;
        if(special && !openPath(cue,ghost,s.balls,ball.id))yield {...stroke(angle,.78),special:'jump'};
        if(special)yield {...stroke(angle,.58),special:'magnet',setup:{pocket:i}};
        for(const target of mirrors(ghost)){
          const kick=Math.atan2(target.y-cue.y,target.x-cue.x);
          if(traceRay(s.balls,cue,kick,{range:2000,speed:1400}).ballId===ball.id)yield stroke(kick,.95,i);
        }
      }else if((ghost.x-cue.x)*dx+(ghost.y-cue.y)*dy>0 && openPath(cue,ghost,s.balls,ball.id)){
        yield stroke(angle,.9,i);
      }
    }
  }
  // Cut into a cluster at different thicknesses, including via a rail.
  // Filter illegal first contacts cheaply before simulating a whole stroke.
  for(let n=0;n<41;n++){
    const fraction=(n%2===0?1:-1)*Math.ceil(n/2)/21;
    for(const ball of wanted)for(const point of [ball,...mirrors(ball)]){
      const angle=Math.atan2(point.y-cue.y,point.x-cue.x)+Math.asin(fraction*2*R/Math.max(2*R,distance(cue,point)));
      const hit=traceRay(s.balls,cue,angle,{range:2500,speed:1500});
      if(hit.ballId!==ball.id)continue;
      yield stroke(angle,1);
      if(special && point===ball && hero!=='dron')yield {...stroke(angle,.92),special:hero};
      if(n<7)yield stroke(angle,.6);
    }
  }
}

function trial(s:Match,shot:Shot) {
  const {state,sim}=playShot(s,shot);
  // A called pocket affects the rules and arcade rewards, never the trajectory.
  if(onBlack(s)){
    const eight=sim.potted.find(p=>p.id===8);
    if(!eight||shot.called===eight.at)return state;
    shot.called=eight.at;
  }else if(canCatch(s) && state.turn===s.turn && !state.inHand){
    const drop=sim.potted.find(p=>groupOf(p.id)===state.groups[s.turn]);
    if(!drop)return state;
    shot.bonusPocket=drop.at;
  }else return state;
  return resolveShot(s,shot,sim);
}

type Search={left:number; depth:number; best?:Shot; safety?:Shot; risk:number};
const budget=(left:number):Search=>({left,depth:0,risk:Infinity});

// Each recursive edge is a clean pot retaining the turn. Backtrack on a
// dead end, remembering the longest continuation if the budget runs out.
function finish(s:Match,hero:Hero,search:Search,depth=0,first?:Shot,options=pots(s,hero)):boolean {
  for(const shot of options){
    if(search.left<=0)break;
    if(shotProblem(s,shot))continue;
    search.left--;
    const next=trial(s,shot);
    if(next.winner===s.turn){search.best=first??shot;return true;}
    if(next.winner!==null||next.inHand)continue;
    if(next.turn!==s.turn){
      if(!depth){
        const risk=directPlans(next).length;
        if(risk<search.risk){search.risk=risk;search.safety=shot;}
      }
      continue;
    }
    if(depth+1>search.depth){search.best=first??shot;search.depth=depth+1;}
    if(finish(next,hero,search,depth+1,first??shot))return true;
  }
  return false;
}

type Combo={shot:Shot;next:Match;count:number;left:number};
// Compare the actual number of own colours potted, including on an open
// table where the first drop determines the group. Never trade a known
// run-out for a spectacular shot with no verified continuation.
function improve(s:Match,hero:Hero,base:Search,winning:boolean):Shot|undefined {
  if(onBlack(s)||targets(s).length<2)return base.best;
  const options:Combo[]=[];
  function consider(shot:Shot){
    if(shotProblem(s,shot))return;
    const next=trial(s,shot);
    if(next.turn!==s.turn||next.inHand||next.winner!==null)return;
    const group=next.groups[s.turn], left=remaining(next,group);
    const count=remaining(s,group)-left;
    if(count>=2)options.push({shot,next,count,left});
  }
  if(base.best)consider(base.best);
  let tries=100;
  for(const shot of comboShots(s,hero)){
    if(--tries<0)break;
    consider(shot);
  }
  const order=(a:Combo,b:Combo)=>b.count-a.count || a.left-b.left;
  for(const option of options.sort(order).slice(0,4)){
    if(option.left)for(const shot of variations(s,option.shot,option.next,hero))consider(shot);
  }
  let checks=240;
  for(const {shot,next,left} of options.sort(order)){
    if(shot===base.best)return shot;
    const continuation=budget(Math.min(checks,80)), start=continuation.left;
    if(finish(next,hero,continuation))return shot;
    if(!left && finish(next,hero,continuation,0,undefined,escapes(next,hero)))return shot;
    if(!winning && continuation.depth+1>=base.depth)return shot;
    checks-=start-continuation.left;
    if(!checks)break;
  }
  return base.best;
}

export function bananaShot(s:Match,hero:Hero):Shot {
  if(s.opening){
    let best:Shot|undefined, longest=-1;
    for(const [angle,spinY] of breaks){
      const shot={angle,power:1,spinX:0,spinY};
      const next=playShot(s,shot).state;
      if(next.turn!==s.turn)continue;
      const search=budget(120);
      if(finish(next,hero,search))return shot;
      if(search.depth>longest){best=shot;longest=search.depth;}
    }
    if(best)return best;
  }
  // The same ordered search with at least the opening budget rediscovers
  // a winning suffix even after a worker restart or a different worker.
  const search=budget(240);
  let winning=finish(s,hero,search);
  if(!winning && search.depth<3){
    search.left=210;
    winning=finish(s,hero,search,0,undefined,escapes(s,hero));
  }
  return improve(s,hero,search,winning)??search.safety??lastChance(s);
}

function lastChance(s:Match):Shot {
  const cue=s.balls[0], balls=targets(s), wanted=new Set(balls.map(b=>b.id));
  // With ball in hand even a blocked pocket need not mean a blocked contact.
  if(s.inHand)for(const ball of balls)for(let i=0;i<24;i++){
    const angle=i*Math.PI/12;
    const place={x:ball.x-3*R*Math.cos(angle),y:ball.y-3*R*Math.sin(angle)};
    if(!canPlace(s.balls,place))continue;
    const shot={angle,place,power:.65,spinX:0,spinY:0,called:0};
    const next=trial(s,shot);
    if(!next.inHand && (next.winner===null||next.winner===s.turn))return shot;
  }
  // Fully snookered: try multi-cushion escapes around the blockers.
  for(let i=0;i<1440;i++){
    const angle=i*Math.PI/720;
    const hit=traceRay(s.balls,cue,angle,{range:2800,speed:1530});
    if(!wanted.has(hit.ballId??-1))continue;
    const shot={angle,power:1,spinX:0,spinY:0,called:0};
    const next=trial(s,shot);
    if(!next.inHand && (next.winner===null||next.winner===s.turn))return shot;
  }
  // If no legal contact is reachable, avoid knocking in the eight early.
  const ball=balls[0]??s.balls[8];
  const angle=Math.atan2(ball.y-cue.y,ball.x-cue.x);
  let fallback:Shot|undefined;
  for(let i=0;i<24;i++){
    const shot={angle:angle+i*Math.PI/12,power:.24,spinX:0,spinY:0,called:0};
    const next=trial(s,shot);
    if(next.winner!==null && next.winner!==s.turn)continue;
    if(!next.inHand)return shot;
    fallback??=shot;
  }
  return fallback??{angle,power:.04,spinX:0,spinY:0,called:0};
}
