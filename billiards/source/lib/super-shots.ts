import type { Ball, Match, Point } from './pool';
import { POCKETS } from './pocket-fall';

export const BANANA_TRICKS = ['sausage','kick','domino','herring','prapor'] as const;
export type BananaId = typeof BANANA_TRICKS[number];
export const isBananaTrick=(id:unknown):id is BananaId=>(BANANA_TRICKS as readonly unknown[]).includes(id);
export const SUPER_ORDER = ['portal','magnet','ice','jump','slam','giant','sign','lightning','save','flush',...BANANA_TRICKS] as const;
export type SuperId = typeof SUPER_ORDER[number];
export type SuperSetup = {pocket?:number; x?:number; y?:number; angle?:number; length?:number; ids?:number[]; points?:Point[]};
export type SuperVisual = {
  kind:SuperId; setup:SuperSetup; cue:Point; active:boolean; used:boolean; radius:number; height:number;
  trick?:{anchors:readonly Point[];phase:number;progress:number;direction:number;submerged?:boolean};
  landing?:Point; target?:Point; pulses:readonly (Point & {angle:number;age:number;kind:SuperId})[];
  jets:readonly (Point & {angle:number})[];
};
export const SUPER_MOVES = {
  sausage:{name:'Сосисочная связка Букина',text:'Выберите ведущий шар, затем зажатый. Ударьте по ведущему так, чтобы он катился от второго. Связка потянет зажатый шар следом.'},
  kick:{name:'Волшебный пендель Кузи',text:'Поставьте след на пути своего шара. Когда шар пересечёт метку, Кузя направит его по стрелке. Поверните носок к лузе.'},
  domino:{name:'Три банана на берёзках',text:'Свой шар должен задеть первый банан. Второй и третий выставьте в линию к другому своему шару. Последний банан толкнёт его по стрелке.'},
  herring:{name:'Селёдка в кожуре',text:'Выберите борт и длину скользкого участка. Первый попавший туда шар проскользит до конца пятна и отскочит уже оттуда.'},
  prapor:{name:'Прапор, стоять!',text:'Отметьте помеху на линии удара. Если сбоку свободно, шар отступит и пропустит биток. После касания своего шара Прапор убегает от битка.'},
  portal:{name:'Сквозной борт',text:'Поставьте окна на коротких бортах. Биток впервые войдёт в одно окно и вылетит точно напротив с прежним направлением.'},
  magnet:{name:'Луза-магнит',text:'Выберите лузу и направьте свой шар в подсвеченный круг. Магнит подтянет первый свой шар, который движется к этой лузе.'},
  ice:{name:'Ледяной стоп',text:'Биток мгновенно остановится в точке первого правильного касания. Прицельный шар получит обычный удар.'},
  jump:{name:'Прыжок Макса',text:'Биток перелетит помеху по дуге. Мощность определяет дальность прыжка. Метка на сукне показывает приземление.'},
  slam:{name:'Топот Очка',text:'Отправьте свой шар в борт. От точки его первого отскока в обе стороны побежит волна и вытолкнет соседние шары к центру.'},
  giant:{name:'Разнесло на 67',text:'После первого отскока от борта биток начнёт расти. Зацепите дальним краем нужный шар, и биток вернётся к обычному размеру.'},
  sign:{name:'Табличка Букина',text:'Поставьте и поверните деревянную табличку на сукне. Она выдержит один отскок любого шара и развалится.'},
  lightning:{name:'Молния на отскоке',text:'Направьте свой шар в лузу от борта. На первом отскоке он получит ускорение даже при слабом ударе.'},
  save:{name:'Сэйв нАска',text:'Отметьте лузу, в которую рискует уйти биток. Вратарь один раз мягко вернёт его на стол. Остальные фолы по-прежнему считаются.'},
  flush:{name:'Библиотечный смыв',text:'Забейте четыре своих шара без фола. Направьте бачок с борта на оставшийся шар. После верного касания пять струй толкнут только свои шары.'},
} as const;
export const isSuper=(v:unknown):v is SuperId=>typeof v==='string'&&(SUPER_ORDER as readonly string[]).includes(v);
export const jumpRange=(power:number)=>70+220*power;
export const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
export const needsSetup=(id:SuperId)=>isBananaTrick(id)||['portal','magnet','sign','save','flush'].includes(id);
export function segmentPoint(p:Point,s:SuperSetup) {
  const dx=Math.cos(s.angle!),dy=Math.sin(s.angle!);
  const t=clamp((p.x-s.x!)*dx+(p.y-s.y!)*dy,-52,52);
  return {x:s.x!+t*dx,y:s.y!+t*dy};
}
export function railMount(p:Point):SuperSetup {
  const distances=[Math.abs(p.x),Math.abs(1000-p.x),Math.abs(p.y),Math.abs(500-p.y)];
  const side=distances.indexOf(Math.min(...distances));
  if(side<2)return {x:side===0?0:1000,y:clamp(p.y,45,455),angle:side===0?0:Math.PI};
  let x=clamp(p.x,45,955);
  if(Math.abs(x-500)<40)x=x<500?460:540;
  return {x,y:side===2?0:500,angle:side===2?Math.PI/2:-Math.PI/2};
}
export const isColour=(id:number)=>Number.isInteger(id)&&id>=1&&id<=15&&id!==8;
export function selectableBalls(board:Match,id:'prapor'|'sausage',firstId?:number):Ball[] {
  const group=board.groups[board.turn];
  return board.balls.filter(b=>{
    if(b.pocketed||!isColour(b.id))return false;
    if(id==='prapor')return true;
    if(firstId===b.id)return false;
    if(group)return (b.id<8)===(group==='solid');
    return firstId===undefined||(firstId<8)===(b.id<8);
  });
}
export function pairAvailable(board:Match){
  const balls=selectableBalls(board,'sausage');
  return balls.some(b=>balls.some(other=>other.id!==b.id&&(other.id<8)===(b.id<8)));
}
export const DOMINO_MIN=26, DOMINO_MAX=155;
export const MAGNET_RADIUS=72, KICK_RADIUS=29, DOMINO_REACH=92;
export const HERRING_MIN=60, HERRING_MAX=180;
export function herringMount(p:Point,length:number):SuperSetup{
  const mount=railMount(p),vertical=mount.x===0||mount.x===1000;
  const low=vertical||mount.x!<500?40:533, high=vertical?460:mount.x!<500?467:960;
  const center=clamp(vertical?mount.y!:mount.x!,low+length/2,high-length/2);
  return vertical?{x:mount.x,y:center,length}:{x:center,y:mount.y,length};
}
export function herringEnds(s:SuperSetup):[Point,Point]{
  const x=s.x!,y=s.y!,half=s.length!/2;
  return x===0||x===1000?[{x,y:y-half},{x,y:y+half}]:[{x:x-half,y},{x:x+half,y}];
}
export function copySetup(s:SuperSetup):SuperSetup{
  return {...s,...(s.ids?{ids:[...s.ids]}:{}),...(s.points?{points:s.points.map(p=>({...p}))}:{})};
}
export function sameSetup(a?:SuperSetup,b?:SuperSetup){
  if(!a||!b)return a===b||(!a&&!b);
  const ai=a.ids,bi=b.ids,ap=a.points,bp=b.points;
  return (['x','y','angle','pocket','length'] as const).every(k=>a[k]===b[k])&&
    ai?.length===bi?.length&&(!ai||ai.every((n,i)=>n===bi?.[i]))&&
    ap?.length===bp?.length&&(!ap||ap.every((p,i)=>p.x===bp?.[i]?.x&&p.y===bp?.[i]?.y));
}
function exactKeys(s:object,keys:readonly string[]){
  return Object.keys(s).length===keys.length&&keys.every(k=>Object.hasOwn(s,k));
}
const finitePoint=(p:unknown):p is Point=>!!p&&typeof p==='object'&&exactKeys(p,['x','y'])&&Number.isFinite((p as Point).x)&&Number.isFinite((p as Point).y);
const onFelt=(p:Point)=>p.x>=18&&p.x<=982&&p.y>=18&&p.y<=482&&POCKETS.every(k=>Math.hypot(k.x-p.x,k.y-p.y)>=33);
function bananaSetupProblem(board:Match,id:BananaId,s:SuperSetup){
  if(id==='sausage'||id==='prapor'){
    const ids=s.ids,n=id==='sausage'?2:1;
    if(!exactKeys(s,['ids'])||!Array.isArray(ids)||ids.length!==n)return id==='sausage'?'Выберите два своих шара по порядку.':'Выберите цветной шар для фуражки.';
    if(!ids.every((v,i)=>Number.isInteger(v)&&selectableBalls(board,id,i===1?ids[0]:undefined).some(b=>b.id===v)))return id==='sausage'?'Нужны два разных шара своей группы.':'Выберите цветной шар на столе.';
    return null;
  }
  if(id==='domino'){
    const ps=s.points;
    if(!exactKeys(s,['points'])||!Array.isArray(ps)||ps.length!==3)return 'Поставьте три банана по порядку.';
    if(!ps.every(p=>finitePoint(p)&&onFelt(p)))return 'Поставьте все три банана на сукно.';
    for(const [i,p] of ps.entries()){
      if(board.balls.some(b=>!b.pocketed&&Math.hypot(b.x-p.x,b.y-p.y)<17))return 'Банану нужно свободное место рядом с шаром.';
      if(ps.slice(0,i).some(q=>Math.hypot(p.x-q.x,p.y-q.y)<DOMINO_MIN))return 'Оставьте между бананами место для падения.';
      if(i&&Math.hypot(p.x-ps[i-1].x,p.y-ps[i-1].y)>DOMINO_MAX)return 'Придвиньте соседние бананы ближе друг к другу.';
    }
    return null;
  }
  if(id==='herring'){
    if(!exactKeys(s,['x','y','length'])||![s.x,s.y,s.length].every(Number.isFinite)||s.length!<HERRING_MIN||s.length!>HERRING_MAX)return 'Выберите длину пятна от 60 до 180.';
    const m=herringMount({x:s.x!,y:s.y!},s.length!);
    return m.x===s.x&&m.y===s.y?null:'Всё пятно должно лежать на одном борту между лузами.';
  }
  return exactKeys(s,['x','y','angle'])&&[s.x,s.y,s.angle].every(Number.isFinite)&&Math.abs(s.angle!)<=Math.PI*4&&onFelt({x:s.x!,y:s.y!})?null:'Поставьте след на сукно и поверните носок.';
}
export function setupProblem(board:Match,id:unknown,value?:unknown):string|null {
  if(!isSuper(id)||!needsSetup(id))return value==null?null:'Для этого удара нет разметки.';
  if(!value || typeof value!=='object'||Array.isArray(value))return 'Сначала установите приём на столе.';
  const s=value as SuperSetup;
  if(isBananaTrick(id))return bananaSetupProblem(board,id,s);
  const keys=id==='portal'?['y']:id==='save'||id==='magnet'?['pocket']:['x','y','angle'];
  if(Object.keys(s).length!==keys.length||!keys.every(k=>Number.isFinite(s[k as keyof SuperSetup])))return 'Проверьте разметку приёма.';
  if(id==='save'||id==='magnet')return Number.isInteger(s.pocket)&&s.pocket!>=0&&s.pocket!<6?null:'Выберите одну из шести луз.';
  if(id==='portal')return s.y!>=82&&s.y!<=418?null:'Сдвиньте окна дальше от угловых луз.';
  const {x,y,angle}=s as Required<SuperSetup>;
  if(Math.abs(angle)>Math.PI*4)return 'Проверьте направление.';
  if(id==='flush'){
    const m=railMount({x,y}),inward=Math.cos(angle-m.angle!);
    return x===m.x&&y===m.y&&inward>.1?null:'Поставьте бачок на борт и направьте струю на стол.';
  }
  for(const t of [-52,52]){
    const px=x+t*Math.cos(angle),py=y+t*Math.sin(angle);
    if(px<18||px>982||py<18||py>482)return 'Края таблички должны быть на сукне.';
  }
  for(const b of board.balls){
    if(b.pocketed)continue;
    const p=segmentPoint(b,s);
    if(Math.hypot(p.x-b.x,p.y-b.y)<18)return 'Передвиньте табличку на свободное место.';
  }
  return null;
}
export function defaultSetup(id:SuperId,board:Match):SuperSetup {
  const cue=board.balls[0];
  if(id==='sausage'||id==='prapor')return {ids:[]};
  if(id==='domino')return {points:[]};
  if(id==='herring')return herringMount({x:300,y:0},105);
  if(id==='kick')return {x:500,y:250,angle:0};
  if(id==='portal')return {y:clamp(cue.y,82,418)};
  if(id==='magnet'||id==='save'){
    const own=selectableBalls(board,'sausage');
    const candidates=id==='save'||!own.length?[cue]:own;
    const ds=POCKETS.map(p=>Math.min(...candidates.map(b=>Math.hypot(p.x-b.x,p.y-b.y))));
    return {pocket:ds.indexOf(Math.min(...ds))};
  }
  if(id==='flush')return {x:0,y:250,angle:0};
  if(id==='sign'){
    for(const y of [250,150,350,75,425])for(const x of [500,360,640,190,810]){
      const s={x,y,angle:Math.PI/4};if(!setupProblem(board,id,s))return s;
    }
    return {x:500,y:250,angle:Math.PI/4};
  }
  return {};
}
