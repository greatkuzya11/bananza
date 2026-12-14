import { R,W,H,POCKETS,canPlace,onBlack,targets,type Match,type Ball,type Point,type Shot } from './pool';

export const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
// Unfold the outgoing leg using the normal/tangential speed ratio from
// cushionVelocity. Simulation still checks pocket jaws and obstructions.
export function mirrors(p:Point) {
  return [
    {x:R+(R-p.x)/.83,y:p.y},{x:W-R+(W-R-p.x)/.83,y:p.y},
    {x:p.x,y:R+(R-p.y)/.83},{x:p.x,y:H-R+(H-R-p.y)/.83},
  ];
}
export function openPath(a: Point,b: Point,balls: Ball[],skip: number,skip2=0) {
  const x=b.x-a.x,y=b.y-a.y,len=x*x+y*y;
  for(const ball of balls) {
    if(ball.pocketed || ball.id===skip || ball.id===skip2 || ball.id===0) continue;
    const t=Math.max(0,Math.min(1,((ball.x-a.x)*x+(ball.y-a.y)*y)/len));
    if((a.x+t*x-ball.x)**2+(a.y+t*y-ball.y)**2 < (R*1.98)**2) return false;
  }
  return true;
}
export type Plan={shot:Shot;cost:number};
export function directPlans(s:Match):Plan[] {
  const cue=s.balls[0], wanted=targets(s), black=onBlack(s);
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
  return plans;
}
