import type {Ball,Simulation} from './pool';
import type {SuperId} from './super-shots';
import {cushionVelocity} from './table-geometry';

// Capsule walls, with an optional 1-based lock number. Switches are sequential.
export type Wall=[number,number,number,number,number?];
export type Switch=[ball:number,x:number,y:number,radius?:number];
export type Geometry={
  walls:Wall[]; pads:Switch[]; open:number; moves:SuperId[];
};
export type SchoolFlight=Geometry & {
  giantSwitch?:boolean;contacts:number[][]; banks:number[][]; approach:number[];
};
export function schoolContact(sim:Simulation,b:Ball,r:number){
  const g=sim.school!;
  for(const [x,y,u,v,key] of g.walls){
    if(key && key<=g.open)continue;
    const dx=u-x,dy=v-y;
    const t=Math.max(0,Math.min(1,((b.x-x)*dx+(b.y-y)*dy)/(dx*dx+dy*dy)));
    const a=b.x-x-t*dx,c=b.y-y-t*dy,d=Math.hypot(a,c);
    if(d>=r+5||!d)continue;
    const nx=a/d,ny=c/d;
    b.x+=(r+5-d)*nx;b.y+=(r+5-d)*ny;
    if(b.vx*nx+b.vy*ny>=0)continue;
    sim.preview?.point(b.id,b);
    Object.assign(b,cushionVelocity(b.vx,b.vy,nx,ny,b.id?0:sim.spinX));
    sim.onImpact?.('rail',b.x,b.y,Math.atan2(ny,nx),.6);
  }
  checkSwitch(g,b,r);
}
export function checkSwitch(g:SchoolFlight,b:Ball,r:number){
  const pad=g.pads[g.open];
  if(pad&&pad[0]===b.id&&Math.hypot(b.x-pad[1],b.y-pad[2])<=r+(pad[3]??14)){
    if(r>12.5)g.giantSwitch=true;
    g.open++;
  }
}
