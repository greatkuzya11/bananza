import { POCKETS, startShot, step, type Ball, type Match, type Point, type Shot } from './pool';
import { herringMount, isColour, selectableBalls, setupProblem, type BananaId, type SuperSetup } from './super-shots';


const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
const pocketFor=(b:Point)=>POCKETS.reduce((best,p)=>distance(b,p)<distance(b,best)?p:best);
function kickAngle(ball:Ball){
  const pocket=pocketFor(ball),angle=Math.atan2(pocket.y-ball.y,pocket.x-ball.x);
  return angle;
}
export function bananaPlans(board:Match,shot:Shot,first:number|null):Shot[]{
  if(first===null||!isColour(first))return [];
  const sim=startShot(board,shot),follower=board.balls[first];
  if(!sim.arc?.legal.includes(first))return [];
  const variants:Shot[]=[],samples:Point[]=[];
  let cushion:Point|undefined,approach:Ball|undefined,boot:Ball|undefined;
  for(let i=0;i<255&&!sim.done;i++){
    const ball=sim.balls[first],vx=ball.vx,vy=ball.vy;
    step(sim);
    if(sim.first!==first||ball.pocketed)continue;
    if(!boot&&distance(ball,follower)>=85&&Math.hypot(ball.vx,ball.vy)>3)boot={...ball};
    if(!(i%7)&&Math.hypot(ball.vx,ball.vy)>12)samples.push({x:ball.x,y:ball.y});
    if(!cushion){
      if(vx*ball.vx<0&&(ball.x<16||ball.x>984))cushion={x:ball.x<500?0:1000,y:ball.y};
      else if(vy*ball.vy<0&&(ball.y<16||ball.y>484))cushion={x:ball.x,y:ball.y<250?0:500};
    }
    if(!approach){
      const cue=sim.balls[0];
      if(!cue.pocketed)approach=sim.balls.find(b=>isColour(b.id)&&!b.pocketed&&b.id!==first&&distance(cue,b)<105&&
        (b.x-cue.x)*cue.vx+(b.y-cue.y)*cue.vy>0);
    }
  }
  function add(special:BananaId,setup:SuperSetup){
    if(!setupProblem(board,special,setup))variants.push({...shot,special,setup});
  }
  if(boot)add('kick',{x:boot.x,y:boot.y,angle:kickAngle(boot)});
  if(cushion)for(const length of [76,150])add('herring',herringMount(cushion,length));
  if(approach)add('prapor',{ids:[approach.id]});
  const own=selectableBalls(board,'sausage',first),last=samples.at(-1);
  if(last&&own.length){
    const pull=(b:Ball)=>distance(last,b)-distance(follower,b);
    const partner=own.reduce((strongest,b)=>pull(b)>pull(strongest)?b:strongest);
    if(pull(partner)>20)add('sausage',{ids:[first,partner.id]});
  }
  // Place the last two dominoes in line with a second ball and its pocket.
  for(const b of own){
    const pocket=pocketFor(b),d=distance(pocket,b);
    if(d>380||d<1)continue;
    const dx=(pocket.x-b.x)/d,dy=(pocket.y-b.y)/d;
    const c={x:b.x-34*dx,y:b.y-34*dy},middle={x:c.x-56*dx,y:c.y-56*dy};
    const a=samples.find(p=>{const gap=distance(p,middle);return gap>=27&&gap<=133&&distance(p,c)>=27;});
    if(a){const n=variants.length;add('domino',{points:[a,middle,c]});if(n!==variants.length)break;}
  }
  return variants;
}
