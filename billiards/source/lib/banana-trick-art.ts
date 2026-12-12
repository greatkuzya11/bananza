import { KICK_RADIUS, DOMINO_REACH } from './super-shots';
import { ellipse, line, linear, sparkle } from './arena-materials';
import type { Point } from './pool';
import type { SuperVisual } from './super-shots';

type Ctx = CanvasRenderingContext2D;
type Trick = NonNullable<SuperVisual['trick']>;
type Paint = string | CanvasGradient;
type Layer = 'cloth' | 'over';

const ink = '#2d3432';
const paths = new Map<string, Path2D>();

function shape(c:Ctx, data:string, fill?:Paint, outline?:string, width=1.4) {
  let path=paths.get(data);
  if(!path){path=new Path2D(data);paths.set(data,path);}
  if(fill){c.fillStyle=fill;c.fill(path);}
  if(outline){c.strokeStyle=outline;c.lineWidth=width;c.stroke(path);}
}

function oval(c:Ctx,x:number,y:number,rx:number,ry:number,fill:Paint) {
  ellipse(c,x,y,rx,ry);c.fillStyle=fill;c.fill();
}

function cameraAngle(c:Ctx) {
  const m=c.getTransform();
  return Math.atan2(m.b,m.a);
}

function arrow(c:Ctx, x:number, y:number, heading:number, length:number, color:string) {
  c.save();c.translate(x,y);c.rotate(heading);
  c.strokeStyle='#263b39';c.lineWidth=3.4;line(c,0,0,length,0);
  c.strokeStyle=color;c.lineWidth=1.65;line(c,0,0,length,0);
  c.translate(length,0);shape(c,'M-5.8 -3.5L0 0L-5.8 3.5',undefined,color,1.9);
  c.restore();
}

function halo(c:Ctx, center:Point, color:string) {
  c.save();c.translate(center.x,center.y);
  c.beginPath();
  for(let i=0;i<4;i++){
    const a=Math.PI*i/2+.16;
    c.moveTo(16.8*Math.cos(a),16.8*Math.sin(a));c.arc(0,0,16.8,a,a+.77);
  }
  c.strokeStyle=color;c.lineWidth=1.8;c.stroke();c.restore();
}

function sausageLink(c:Ctx, half:number) {
  c.save();c.scale(half/9,1);
  shape(c,'M-9 -1.8C-7.5 -5.4 -1 -6 5 -4.2Q10 -3 9 1Q8 4.3 2 3.1Q-1.8 2 -5 .9Q-9 2.4 -9 -1.8Z',
    linear(c,0,-5,0,4,[[0,'#ffc18b'],[.28,'#e8825b'],[.65,'#b75544'],[1,'#803e3a']]),'#523d36',1.4);
  shape(c,'M-7 -2.5Q-4 -4.3 -1.3 -4M3.8 -3.3L5.7 -2.8',undefined,'#ffe0a0',1);
  shape(c,'M-9.2 -1.9L-11.2 -3.9L-11.8 -.2Z M9.1 .5L11.4 -.9L10.8 2.6Z','#ecc788','#815d40',.75);
  c.restore();
}

function sausage(c:Ctx, trick:Trick, layer:Layer) {
  const [a,b]=trick.anchors;
  if(!a||trick.phase>1||layer!=='cloth')return;
  halo(c,a,'#ffcb89');
  if(!b)return;
  halo(c,b,'#ffcb89');
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if(d<28)return;
  const heading=Math.atan2(dy,dx),clearance=12.8,span=d-2*clearance;
  c.save();c.translate(a.x,a.y);c.rotate(heading);c.translate(clearance,0);
  const down=Math.cos(cameraAngle(c))<0?-1:1;
  const sag=down*Math.min(trick.phase===0?11:3,span*.17);
  c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(span/2,2*sag,span,0);
  c.strokeStyle='rgba(45,45,31,.75)';c.lineWidth=3.1;c.stroke();
  c.strokeStyle=trick.phase?'#ffe7a4':'#ddba7d';c.lineWidth=1.5;c.stroke();
  const count=Math.min(8,Math.max(1,Math.ceil(span/35))),half=Math.min(12,span/(count*2.8));
  for(let i=0;i<count;i++){
    const t=(i+.5)/count;
    c.save();c.translate(span*t,4*sag*t*(1-t));c.rotate(Math.atan2(4*sag*(1-2*t),span));
    sausageLink(c,half);c.restore();
  }
  c.restore();
}

function footprint(c:Ctx) {
  shape(c,'M-8 -5Q-3 -5.7 -1 -4.5L0 4.2Q-4 5.5 -8.5 4.7Q-11 1 -8 -5Z M2 -4.5Q6 -6.4 10.5 -3.6Q14 -1 12 2.7Q9 6.4 2.4 4.6Z',
    'rgba(249,206,122,.29)','#ffdd92',1.1);
  shape(c,'M-7 -2L-4 -.6L-7 1.5M4 -2L7 0L4.7 2.1',undefined,'#ffdc90',1.05);
}

function sneaker(c:Ctx) {
  shape(c,'M-9 -15Q-5 -17 -1 -14L-3 -5Q-.2 -2.5 4.5 -3.5Q12 -4.8 16 .7Q18 3 15 6Q5.3 8 -6.5 5L-11 3Q-12 -1.2 -10 -5Z',
    linear(c,0,-14,0,6,[[0,'#ffe879'],[.42,'#ebac47'],[.76,'#e69e37'],[1,'#ac5834']]),ink,1.85);
  shape(c,'M-10 -15Q-6 -17.5 -.7 -14.5L-1.5 -11.4Q-5.5 -13.4 -10.2 -12Z','#8b4b3d',ink,1.1);
  shape(c,'M-10.8 2.8Q.2 6.9 9.7 5.1Q15.4 4.6 16.1 2.8L15.9 6Q11.5 8.7 2.8 8L-9.8 6L-11.7 4.8Z',
    '#fff0ba',ink,1.25);
  shape(c,'M-3.8 -8.7L.8 -6.5M-4.6 -5.9L.3 -3.5M5.3 -2.3Q10.7 -3.6 13 -1.1',undefined,'#fff0bf',1.35);
  shape(c,'M-8 -6.9Q-7.5 -4.6 -5.2 -4.9Q-7.9 -2.8 -8.8 -5.5Z','#ffe282','#8b6334',.72);
}

function kick(c:Ctx,trick:Trick,angle:number,layer:Layer) {
  const a=trick.anchors[0];
  if(!a||trick.phase>1)return;
  const down=trick.phase===1?trick.progress:0;
  if(layer==='cloth'){
    c.save();c.translate(a.x,a.y);c.rotate(angle);
    c.setLineDash([4.5,4]);c.strokeStyle=trick.phase?'#ffe7b6':'rgba(255,229,168,.77)';
    c.lineWidth=1.3;ellipse(c,0,0,KICK_RADIUS,KICK_RADIUS);c.stroke();c.setLineDash([]);
    footprint(c);arrow(c,19,0,0,64,'#ffdc7a');c.restore();return;
  }
  if(trick.phase!==1)return;
  const height=39*(1-down*down);
  c.save();c.translate(a.x,a.y);const cam=cameraAngle(c);c.rotate(-cam);
  oval(c,0,1,9+5*down,3+2*down,'rgba(31,37,32,.28)');
  c.translate(0,-height-4);if(Math.cos(angle+cam)<0)c.scale(-1,1);
  c.rotate(-.25*(1-down));
  shape(c,'M-14 -23V-16M-19 -18V-13',undefined,'rgba(255,235,169,.74)',1.4);
  sneaker(c);c.restore();
}

// The fruit has its stem at the top and pivots at the small brown tip on the cloth.
function banana(c:Ctx) {
  shape(c,'M-7 -20Q-10.1 -12.6 -6.3 -6Q-3.9 -1.5 1.7 .1L3.4 -1.7Q-3.5 -7.4 -1.9 -14.7Q-1.1 -17.5 -1.5 -19.5L-4 -20.9Z',
    linear(c,-8,-14,2,-5,[[0,'#fff199'],[.33,'#ffdb53'],[.72,'#e8aa43'],[1,'#c07b37']]),'#665134',1.35);
  shape(c,'M-6.9 -17.6Q-8 -8.5 -2.8 -4.4',undefined,'#fff4b0',1.05);
  shape(c,'M-6 -19.6L-8 -22.5L-6.9 -24L-4.2 -22.9L-3.1 -20.4Z','#bc9151','#665134',1);
  shape(c,'M1 -1.8L3.4 -1.3L4.1 .4L1.8 .7Z','#6e523d');
}

function domino(c:Ctx,trick:Trick,angle:number|undefined,layer:Layer) {
  const points=trick.anchors;
  if(layer!=='cloth'||!points.length||trick.phase>=4)return;
  c.save();
  for(let i=0;i<points.length;i++){
    const p=points[i],next=points[i+1],before=points[Math.max(0,i-1)];
    const heading=next?Math.atan2(next.y-p.y,next.x-p.x):angle??Math.atan2(p.y-before.y,p.x-before.x);
    if(next){
      const d=Math.hypot(next.x-p.x,next.y-p.y);
      if(d>32){
        c.save();c.translate(p.x,p.y);c.rotate(heading);
        c.setLineDash([2.5,6]);c.strokeStyle='rgba(255,233,149,.61)';c.lineWidth=1.3;line(c,11,0,d-7,0);
        c.setLineDash([]);c.translate(d*.55,0);shape(c,'M-4 -2.8L0 0L-4 2.8',undefined,'#ffe395',1.4);c.restore();
      }
    }else if(i===2)arrow(c,p.x+11*Math.cos(heading),p.y+11*Math.sin(heading),heading,DOMINO_REACH-11,'#ffe593');
    const fall=trick.phase>i+1?1:trick.phase===i+1?trick.progress:0;
    c.save();c.translate(p.x,p.y);c.rotate(heading);
    if(Math.cos(cameraAngle(c))<0)c.scale(1,-1);
    oval(c,4*fall,1,5.5+5*fall,2.8,'rgba(24,43,30,.39)');
    c.rotate(.19+1.37*fall);banana(c);c.restore();
  }
  c.restore();
}

function fish(c:Ctx) {
  shape(c,'M-6 1Q-1 -5.3 7 -4Q11 -3.5 13 -.5Q11.4 2.2 6 3.5Q0 5.9 -6 2.1L-11.5 5.4L-10 -1.2L-12 -5L-7 -.7Z',
    linear(c,0,-4,0,5,[[0,'#68a89b'],[.46,'#c2d9ad'],[1,'#83aca0']]),ink,1.4);
  shape(c,'M-2 -3.5L.5 -6.3L3.8 -4M2.5 3.5L.3 5.7L-.8 4.4','#82ad92',ink,.85);
  shape(c,'M5 -2.2Q3.3 -.3 5.3 2.4M-3 -.6L-1 .5L.8 -.7',undefined,'#477761',.9);
  oval(c,8.6,-1,1.5,1.5,'#ffea98');oval(c,8.8,-1.1,.75,.75,ink);
  shape(c,'M-8 3.3Q-8 7.5 -3.1 8.6Q4.5 10 9.8 5.1Q3.1 7.4 -3.7 5Q-6 4 -8 3.3Z','#f8cb62','#785c35',1);
  shape(c,'M-6.5 3.7Q-10.4 6 -13.8 3.7Q-11.5 8.8 -7 7.5L-4.5 5.9Z','#f9dc7e','#785c35',.9);
}

function herring(c:Ctx,trick:Trick,layer:Layer) {
  const [a,b,ball]=trick.anchors;
  if(layer!=='cloth'||!a||!b||trick.phase>1)return;
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
  if(length<1)return;
  const nx=500-(a.x+b.x)/2,ny=250-(a.y+b.y)/2;
  c.save();c.translate(a.x,a.y);c.rotate(Math.atan2(dy,dx));
  // The wet edge faces inward on each of the four cushions.
  if(dx*ny-dy*nx<0)c.scale(1,-1);
  c.beginPath();c.moveTo(0,-2.7);c.lineTo(length,-2.7);c.quadraticCurveTo(length+2.5,1.8,length-2,3.7);
  c.bezierCurveTo(length*.72,6.3,length*.67,2.1,length*.52,5);
  c.bezierCurveTo(length*.32,8,length*.2,2.8,2,4.2);c.quadraticCurveTo(-2,2.8,0,-2.7);
  c.fillStyle=linear(c,0,-3,0,7,[[0,'#6f9b73'],[.39,'#d2d58a'],[.67,'#84c3ac'],[1,'#649f91']]);c.fill();
  c.strokeStyle='#365957';c.lineWidth=1.1;c.stroke();
  for(let x=9;x<length-7;x+=26){c.strokeStyle='#dfebb3';c.lineWidth=1.3;line(c,x,1,Math.min(x+8,length-3),1.3);}
  for(const x of [0,length]){
    c.strokeStyle='#fbe396';c.lineWidth=2;line(c,x,-4.5,x,5.4);
  }
  c.save();c.translate(length*.5,-10.4);fish(c);c.restore();c.restore();
  if(trick.phase===1&&ball){
    c.save();c.translate(ball.x,ball.y);c.rotate(trick.direction);
    shape(c,'M-12 -5Q-19 -5.5 -23 -4M-13 1Q-23 -1 -28 .5M-13 5Q-19 4.5 -21 6',undefined,'#c7edd4',1.5);c.restore();
  }
}

function cap(c:Ctx) {
  shape(c,'M-11 -1C-15 -4.5 -12.8 -9.5 -7 -11.1Q-.8 -14 5.8 -11.9Q12.9 -10.1 13.2 -6.3Q13.1 -3.5 10.8 -1.7Z',
    linear(c,0,-12,0,0,[[0,'#acb773'],[.44,'#77975d'],[1,'#476d50']]),ink,1.5);
  shape(c,'M-11 -2.7Q-1 -5.2 10.8 -3.8L10.5 -.2Q-.7 -1 -10.3 1.4Z','#ae604b',ink,1.05);
  shape(c,'M-6 .4Q.6 -1.3 11.5 -.5L13.6 .4Q10.5 4.4 4.3 4.2Q-2.5 3.8 -6 .4Z','#49535a',ink,1.1);
  shape(c,'M1.7 1.1Q6.7 1.3 10.4 .2',undefined,'#a0abb0',.9);
  shape(c,'M-.7 -6.8L1.2 -8.8L3 -6.7L2.5 -4.3L.6 -3.4L-1 -4.4Z','#e9c974','#685b3b',.9);
  shape(c,'M-10 -7.2Q-7.5 -10 -3.6 -10.8',undefined,'#cbd293',1.15);
}

function prapor(c:Ctx,trick:Trick,layer:Layer) {
  const p=trick.anchors[0];
  if(!p||trick.submerged||trick.phase>1)return;
  if(layer==='cloth'){
    halo(c,p,'rgba(242,195,111,.79)');
    if(trick.phase===1){
      c.save();c.translate(p.x,p.y);c.rotate(trick.direction);
      shape(c,'M-14 -5Q-21 -6 -24 -4 M-17 1L-28 1 M-13 6Q-17 5 -21 6',undefined,'#ebcf92',1.45);
      c.restore();
    }
    return;
  }
  c.save();c.translate(p.x,p.y);c.rotate(-cameraAngle(c));
  const hop=trick.phase===1?Math.sin(Math.PI*trick.progress):0;
  c.translate(0,-10.2-hop*5.7);c.rotate(-.12+hop*.23);cap(c);c.restore();
}

function impact(c:Ctx, v:SuperVisual) {
  for(const pulse of v.pulses){
    if(pulse.kind!==v.kind||pulse.age<0||pulse.age>=.54)continue;
    const t=pulse.age/.54;
    c.save();c.translate(pulse.x,pulse.y);c.rotate(pulse.angle);c.globalAlpha*=1-t;
    switch(v.kind){
      case 'sausage':
        for(const side of [-1,1]){
          c.save();c.scale(side,1);c.translate(11+t*14,-3*t);c.rotate((1-t)*.55);
          shape(c,'M-7 -3L-4 -.5L-6 1L-2 2.4L1 1.4Q5 2.8 7 .4L6 -2.2Q0 -5.1 -3 -2.5Z','#e48a62','#704635',1.2);
          c.restore();
        }
        break;
      case 'kick':
        shape(c,'M-11 -7L-16 -13L-9 -10M-2 -12L.5 -19L2.5 -13M11 -8L17 -12L14 -6',undefined,'#ffe996',2);
        c.scale(1+t*.75,.65+t*.35);c.setLineDash([9,4]);ellipse(c,0,0,17,16);
        c.strokeStyle='#ffcc79';c.lineWidth=1.65;c.stroke();break;
      case 'domino':
        c.translate(10+t*12,0);c.fillStyle='#ffe78f';sparkle(c,0,0,4.7*(1-t)+1);
        break;
      case 'herring':
        for(const s of [-1,1])oval(c,(-11-t*13)*s,-4-t*6,2.8-t,1.7-t*.7,'#bce7c9');
        break;
      case 'prapor':
        for(let i=0;i<3;i++)oval(c,-9-i*4-t*(6+i*3),i%2*5-2,2.9+i*.5,1.7+i*.35,'#e3c89b');
        break;
    }
    c.restore();
  }
}

/** Two passes keep equipment beneath rolling balls and the hat above its wearer's rim. */
export function drawBananaTrick(c:Ctx,v:SuperVisual,layer:Layer) {
  const trick=v.trick;
  if(!trick)return;
  c.save();c.lineCap=c.lineJoin='round';
  switch(v.kind){
    case 'sausage':sausage(c,trick,layer);break;
    case 'kick':kick(c,trick,v.setup.angle??0,layer);break;
    case 'domino':domino(c,trick,v.setup.angle,layer);break;
    case 'herring':herring(c,trick,layer);break;
    case 'prapor':prapor(c,trick,layer);break;
  }
  if(layer==='over')impact(c,v);
  c.restore();
}
