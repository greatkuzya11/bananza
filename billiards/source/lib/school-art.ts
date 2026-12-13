import {TABLES} from './school-tables';
import {finishRings} from './school';
import {POCKETS,type Shot} from './pool';

export type CourseView={index:number;stage:number;open:number;hint?:Shot};
export const felt=['#066542','#104482','#57238c','#8c1837','#553215','#101421'];
export function drawCourse(c:CanvasRenderingContext2D,{index,stage,open,hint}:CourseView,mini=false,upright=false){
  const level=TABLES[index],goal=level.steps[stage],chapter=Math.floor(index/6);
  c.save();
  if(mini){c.fillStyle=felt[chapter];c.fillRect(0,0,1000,500);}
  function label(text:string,x:number,y:number){
    c.save();c.translate(x,y);
    if(upright)c.rotate(Math.PI/2);
    c.textAlign='center';c.textBaseline='middle';c.fillText(text,0,0);c.restore();
  }
  function circle(x:number,y:number,r:number,color:string,fill=false){
    c.beginPath();c.arc(x,y,r,0,2*Math.PI);
    if(fill){c.fillStyle=color;c.fill();}else{c.strokeStyle=color;c.stroke();}
  }
  function line(x:number,y:number,u:number,v:number,color:string,w:number){
    c.lineWidth=w;c.strokeStyle=color;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();
  }
  const key=['#67ffff','#ff96e4','#afff6d'];
  c.lineCap='round';
  for(const [x,y,u,v,k] of level.walls??[]){
    if(k&&k<=open)continue;
    line(x,y,u,v,'#130d1d',mini?19:13);
    line(x,y,u,v,k?key[k-1]:'#c89355',mini?12:9);
    c.setLineDash(k?[8,8]:[]);
    line(x,y-2,u,v-2,k?'#173248':'#ffeba0',3);
    c.setLineDash([]);
    if(k){c.fillStyle='#132526';c.font='bold 14px sans-serif';c.textAlign='center';circle((x+u)/2,(y+v)/2,11,key[k-1],true);c.fillStyle='#132526';label(String(k),(x+u)/2,(y+v)/2);}
  }
  c.lineWidth=mini?8:3;
  level.pads?.forEach(([id,x,y,r=14],i)=>{
    const col=i<open?'#8cff88':key[i];
    circle(x,y,r+3,'#151e23',true);circle(x,y,r+3,col);
    c.font='bold 15px sans-serif';c.textAlign='center';c.fillStyle=col;
    label(i<open?'✓':String(i+1),x,y);
    label(id?'#'+id:'○',x+31,y);
  });
  if(goal?.landing){
    const [x,y,r]=goal.landing;
    circle(x,y,r,'#79daff55',true);circle(x,y,r,'#68daff');
  }
  if(goal?.zone){
    const [x,y,r]=goal.zone;
    circle(x,y,r,'#98ffba40',true);circle(x,y,r,'#afffa5');
  }
  if(goal?.draw)line(0,goal.draw,1000,goal.draw,'#afffa5',3);
  if(stage===level.steps.length-1){
    const [x,y]=finishRings[index];c.setLineDash([6,6]);circle(x,y,level.precision,'#ffd85b');c.setLineDash([]);
  }
  POCKETS.forEach((p,i)=>{
    if(mini)circle(p.x,p.y,31,'#031319',true);
    if(level.red?.includes(i))circle(p.x,p.y,30,'#ff4242');
    if(goal?.pots.some(([,hole])=>hole===i))circle(p.x,p.y,27,'#ffdb5b');
  });
  if(hint){
    const m=hint.setup;
    if(m?.points)for(const p of m.points)circle(p.x,p.y,14,'#faffae');
    if(m?.x!=null&&m.y!=null){
      circle(m.x,m.y,18,'#faffae');
      const a=m.angle??0;
      line(m.x,m.y,m.x+52*Math.cos(a),m.y+52*Math.sin(a),'#faffae',3);
    }else if(m?.y!=null)for(const x of [0,1000])circle(x,m.y,40,'#faffae');
    if(m?.pocket!=null){const p=POCKETS[m.pocket];circle(p.x,p.y,38,'#faffae');}
  }
  if(mini)for(const [id,x,y] of level.balls){
    circle(x,y,18,['#fff','#ffcf33','#68bfff','#ff5142','#ae88ff','#ff9745','#45e291','#cc4266','#070913'][id]??'#f2dab1',true);
    if(level.danger?.includes(id))circle(x,y,23,'#ff4a49');
  }
  c.restore();
}
