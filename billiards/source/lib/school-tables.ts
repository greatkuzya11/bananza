import {LESSONS} from './pool-school';
import {POCKETS,arcadeBoard,type Match,type Shot} from './pool';
import type {Switch,Wall} from './school-geometry';
import type {SuperId,SuperSetup} from './super-shots';

type XY=[number,number];
type Position=[number,number,number];
type Stroke={
  pots:XY[]; power:number; aim?:XY; move?:SuperId; setup?:SuperSetup; spin?:number;
  first?:number; bank?:number; rails?:number; open?:number; zone?:Position; draw?:number;
  hit?:number[]; over?:number; combo?:XY; cap?:number; landing?:Position;
};
export type Layout={
  balls:Position[]; steps:Stroke[]; walls?:Wall[]; pads?:Switch[]; danger?:number[]; red?:number[];
  choices?:SuperId[]; precision:number;
};
const pot=(id:number,hole:number,power:number,extra:Partial<Stroke>={}):Stroke=>({pots:[[id,hole]],power,...extra});
const line=(x:number,y:number,power:number,extra:Partial<Stroke>={}):Stroke=>({pots:[],aim:[x,y],power,...extra});
const split=line(500,235,.49,{pots:[[1,1],[2,2]],first:1});
const pair:Position[]=[[0,350,380],[1,500,210],[2,740,214]];
const slide= line(665,146,.62,{pots:[[5,5]],move:'herring',hit:[5],setup:{x:738,y:0,length:136},open:1});
const chain:SuperSetup={points:[{x:390,y:278},{x:500,y:241},{x:500,y:150}]};
const rope=pot(1,1,.52,{move:'sausage',hit:[2],setup:{ids:[1,2]},open:1});
const ropeBalls:Position[]=[[0,500,350],[1,500,222],[2,385,312],[9,423,309]];
const sign= line(523,238,.34,{pots:[[5,4]],move:'sign',first:5,setup:{x:523,y:238,angle:Math.PI/4}});
const signWalls:Wall[]=[[400,280,400,490],[570,70,570,290]];
export const TABLES:Layout[]=[
 ...LESSONS.map<Layout>(l=>({balls:[[0,l.cue.x,l.cue.y],[l.ball,l.object.x,l.object.y]],steps:[pot(l.ball,l.pocket,l.power)],precision:55})),
 // I
 {balls:[[0,90,170],[1,190,269.43]],steps:[line(190,269.43,.62,{pots:[[1,2]],bank:1})],precision:50},
 {balls:[[0,220,400],[3,814,64]],walls:[[395,260,395,370]],steps:[line(12.5,340.598,.69,{pots:[[3,2]],rails:1})],precision:49},
 {balls:[[0,435,370],[1,500,255],[2,500,125]],steps:[pot(2,1,.28,{aim:[500,280],first:1,combo:[1,2]})],precision:48},
 // II
 {balls:[[0,94,345],[4,533,233.5]],steps:[pot(4,2,.48,{zone:[556,315,38]})],precision:23},
 {balls:[[0,500,400],[3,500,175]],steps:[pot(3,1,.42,{spin:-.65,draw:275})],precision:22},
 {balls:[[0,850,160],[1,270,186.105]],walls:[[480,88,480,280]],steps:[line(987.5,254.77562,.85,{pots:[[1,0]],rails:2})],precision:36},
 {balls:[[0,360,360],[5,780,110],[3,500,235],[11,535,297],[9,705,112],[12,740,182]],danger:[3,11,9,12],steps:[pot(5,2,.46)],precision:32},
 {balls:[[0,400,350],[1,500,210],[2,810,395]],steps:[pot(1,1,.25,{zone:[715,242,82]}),pot(2,5,.34)],precision:40},
 {balls:[...pair,[8,940,450]],steps:[split,pot(8,5,.23)],precision:32},
 // III
 {balls:[[0,500,395],[4,500,98],[9,500,296]],walls:[[459,145,459,365],[541,145,541,365]],danger:[9],choices:['jump'],
  steps:[pot(4,1,.53,{move:'jump',over:9,landing:[500,208,21]})],precision:22},
 {balls:[[0,55,420],[1,700,156]],walls:[[455,0,455,500]],choices:['portal'],
  steps:[line(12.5,386,.51,{move:'portal',setup:{y:386},first:1,pots:[[1,1]]})],precision:31},
 {balls:[[0,581,285],[2,550,134]],walls:[[407,96,509,96],[620,70,620,253]],choices:['magnet'],
  steps:[line(550,134,.22,{move:'magnet',setup:{pocket:1},pots:[[2,1]]})],precision:21},
 {balls:[[0,485,185],[3,740,170],[6,885,373]],choices:['ice'],steps:[pot(3,2,.44,{move:'ice',zone:[719,184,20]}),pot(6,5,.31)],precision:25},
 {balls:[[0,280,238],[5,507,372],[3,770,165]],walls:signWalls,choices:['sign'],steps:[sign,pot(3,2,.41)],precision:35},
 {balls:[[0,405,309],[7,525,175]],walls:[[592,265,730,265]],choices:['save'],steps:[line(500,175,.54,{move:'save',first:7,setup:{pocket:1}}),pot(7,2,.38)],precision:36},
 // IV
 {balls:[[0,175,240],[2,740,107]],walls:[[500,0,500,320,1],[500,320,500,500]],pads:[[0,385,141]],
  steps:[line(300,12.5,.25,{open:1,rails:1,zone:[436,217,35]}),pot(2,2,.41)],precision:28},
 {balls:[[0,500,410],[1,500,240],[2,795,106]],walls:[[350,80,600,80,1],[907,0,907,220,2],[650,235,762,235]],
  pads:[[1,500,157],[2,852,76]],steps:[pot(1,1,.31,{open:1,zone:[500,264,31]}),pot(2,2,.36,{open:2})],precision:28},
 {balls:[[0,485,185],[3,740,170],[6,805,382],[9,865,278]],walls:[[673,240,673,458,1]],pads:[[9,904,280,10]],choices:['ice','prapor'],
  steps:[line(719.1,183.7,.44,{move:'prapor',setup:{ids:[9]},hit:[9],pots:[[3,2]],open:1}),pot(6,1,.3)],precision:28},
 {balls:[[0,632,246],[5,665,146],[2,348,340]],pads:[[5,860,153]],walls:[[768,70,768,255],[448,208,448,469,1]],choices:['jump','herring'],
  steps:[slide,pot(2,3,.37)],precision:27},
 {balls:[...ropeBalls,[3,820,362]],pads:[[2,540,95]],walls:[[345,225,400,225],[745,220,745,480,1]],choices:['sausage','prapor','jump'],
  steps:[rope,pot(2,2,.28),pot(3,5,.35)],precision:26},
 {balls:[[0,175,278],[6,300,278],[2,500,110],[4,815,360]],walls:[[360,185,740,185,1],[740,185,740,240]],pads:[[2,500,59]],choices:['kick','domino','portal'],
  steps:[line(300,278,.5,{move:'domino',first:6,setup:chain,pots:[[2,1]],hit:[2],open:1}),pot(6,5,.38),pot(4,5,.45)],precision:26},
 // V
 {balls:[[0,400,390],[1,500,205],[2,795,110],[5,593,359],[3,610,140],[11,535,346],[12,347,209]],danger:[3,11,12],red:[0,5],
  steps:[pot(1,1,.26),pot(2,2,.34),pot(5,4,.45)],precision:25},
 {balls:[[0,704,315],[1,704,107],[3,776,17],[2,635,18]],walls:[[594,0,594,116],[813,0,813,116],[659,0,659,92],[746,0,746,90]],
  choices:['giant','slam','ice'],steps:[line(704,107,.42,{move:'slam',hit:[2,3],first:1}),pot(3,2,.25),pot(2,0,.38)],precision:24},
 {balls:[[0,235,163],[4,550,298],[1,850,420]],pads:[[0,260,265,5]],walls:[[198,70,198,312],[274,70,274,312],[420,185,420,460,1]],
  choices:['jump','ice','giant'],steps:[line(235,30,.38,{move:'giant',open:1}),pot(4,2,.38),pot(1,5,.35)],precision:24},
 {balls:[[0,130,295],[6,200,130],[2,371,360],[1,755,140]],walls:[[253,288,253,411],[535,45,535,445,1]],pads:[[6,424,319]],choices:['lightning','slam','magnet'],
  steps:[line(200,130,.31,{move:'lightning',pots:[[6,4]],open:1,cap:.31}),pot(2,4,.32),pot(1,2,.4)],precision:24},
 {balls:[[0,95,205],[3,211,205],[4,660,290],[8,780,103]],walls:[[395,307,395,457],[539,160,539,486,1]],pads:[[3,419,99]],choices:['sign','herring','kick'],
  steps:[line(211,205,.25,{move:'kick',setup:{x:335,y:205,angle:-52*Math.PI/180},hit:[3],pots:[[3,1]],open:1}),pot(4,5,.46),pot(8,2,.38)],precision:23},
 {balls:[...pair,[3,940,450],[4,550,420],[7,690,150],[5,245,117.3]],walls:[[370,79,370,288],[370,79,460,79,1],[0,288,370,288]],pads:[[4,523,467]],choices:['domino','flush','ice'],
  steps:[split,pot(3,5,.23),pot(4,4,.48,{open:1}),line(690,150,.32,{first:7,move:'flush',setup:{x:0,y:225,angle:-23*Math.PI/180},hit:[5],pots:[[5,1]]})],precision:22},
 // VI
 {balls:[[0,90,170],[1,190,269.43],[2,500,130],[3,797,390],[4,893,194]],walls:[[355,110,355,173],[575,249,627,249]],steps:[
 line(190,269.43,.62,{pots:[[1,2]],bank:1}),pot(2,1,.45),pot(3,5,.34),pot(4,2,.48)],precision:22},
 {balls:[[0,102.2,180],[9,500,287],[1,500,405],[2,775,90],[3,836,385]],pads:[[0,677,180]],walls:[[387,0,387,500],[436,237,615,237,1],[675,320,675,465]],
  choices:['save','jump','portal'],danger:[9],steps:[line(0,180,.25,{zone:[500,180,37],move:'portal',setup:{y:180},open:1}),pot(1,4,.46,{move:'jump',over:9}),pot(2,2,.46),pot(3,5,.45)],precision:21},
 {balls:[[0,632,246],[5,665,146],[2,348,340],[1,500,119],[3,788,170]],pads:[[5,860,153],[2,209,404]],walls:[[765,60,765,115],[448,208,448,469,1],[394,68,650,68,2],[510,318,590,318],[535,191,571,191]],choices:['ice','slam','herring'],
  steps:[slide,pot(2,3,.37,{move:'ice',open:2,zone:[371,330,21]}),pot(1,1,.4),pot(3,3,.4)],precision:20},
 {balls:[...ropeBalls,[3,562,400],[4,815,360],[5,585,109]],pads:[[2,540,95],[3,530,453]],walls:[[345,225,400,225],[467,371,591,371,1],[749,215,749,490,2]],choices:['domino','kick','sausage'],
  steps:[rope,pot(2,2,.28,{first:2,move:'domino',setup:{points:[{x:719,y:141},{x:664,y:229},{x:600,y:336}]},hit:[3],pots:[[2,2],[3,4]],open:2}),pot(4,5,.35),pot(5,1,.4)],precision:20},
 {balls:[[0,879.6,238],[5,507,372],[3,770,165],[2,776,375],[8,500,99],[9,395,195],[10,688,320]],walls:[...signWalls,[813,0,813,500,1]],pads:[[5,502,440]],danger:[9,10],choices:['sign','jump','portal'],
  steps:[line(990,238,.18,{move:'portal',setup:{y:238},zone:[280,238,26]}),{...sign,open:1},pot(3,2,.41),pot(2,5,.41),pot(8,1,.47)],precision:19},
 {balls:[[0,560,220],[9,655,172.5],[1,810,95],[2,300,387.8],[3,424,378.7],[4,500,95],[8,743,165]],walls:[[470,0,470,500,1],[15,170,543,170,2]],pads:[[1,900,50],[4,500,47]],choices:['domino','portal','jump'],danger:[9],
  steps:[pot(1,2,.5,{move:'jump',over:9,open:1}),line(990,222.5,.56,{move:'portal',first:2,setup:{y:216},pots:[[2,4]]}),line(424,378.7,.18,{first:3,move:'domino',setup:{points:[{x:495,y:379},{x:500,y:255},{x:500,y:140}]},pots:[[4,1]],hit:[4],open:2}),pot(3,5,.31,{zone:[686,279,40]}),pot(8,5,.52,{bank:8,aim:[734.79664,188.61577]})],precision:18},
];
export function schoolBoard(index:number){
 const l=TABLES[index],b=arcadeBoard(382+index);
 b.groups=['solid','stripe'];b.opening=false;
 if(!l.choices)delete b.arcade;
 for(const ball of b.balls)ball.pocketed=true;
 for(const [id,x,y] of l.balls)Object.assign(b.balls[id],{x,y,pocketed:false});
 b.school={walls:l.walls??[],pads:l.pads??[],moves:l.choices??[],open:0};
 return b;
}
export function solutionShot(index:number,b:Match):Shot {
 const s=TABLES[index].steps[b.shots],cue=b.balls[0];
 let point=s.aim;
 if(!point){
   const [id,hole]=s.pots[0],ball=b.balls[id],k=POCKETS[hole];
   const d=Math.hypot(ball.x-k.x,ball.y-k.y);
   point=[ball.x+25*(ball.x-k.x)/d,ball.y+25*(ball.y-k.y)/d];
 }
 const deg=Math.atan2(point[1]-cue.y,point[0]-cue.x)*180/Math.PI;
 return {angle:Number(deg.toFixed(5))*Math.PI/180,power:s.power,spinX:0,spinY:s.spin??0,
   called:s.pots.find(([id])=>id===8)?.[1]??null,...(s.move?{special:s.move}:{}),...(s.setup?{setup:s.setup}:{})};
}
