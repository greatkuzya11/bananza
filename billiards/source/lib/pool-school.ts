import { POCKETS, R, rack, type Point, type Shot, type Simulation } from './pool';

type Lesson = {title:string;task:string;hint:string;ball:number;pocket:number;cue:Point;object:Point;power:number};
export const LESSONS:Lesson[]=[
  {title:'Прямой удар',task:'Забейте жёлтый шар №1 в отмеченную лузу.',hint:'Коснитесь центра жёлтого шара. Кий, биток и шар должны оказаться на одной линии.',ball:1,pocket:1,cue:{x:500,y:345},object:{x:500,y:142},power:.36},
  {title:'Удар с резкой',task:'Отправьте синий шар №2 в отмеченный угол.',hint:'Наведите биток в центр светлого контура. Так он коснётся синего шара сбоку и направит его в угол.',ball:2,pocket:2,cue:{x:480,y:345},object:{x:745,y:134},power:.48},
  {title:'Заказ восьмёрки',task:'Закажите отмеченную лузу и забейте в неё восьмёрку.',hint:'Сначала коснитесь отмеченной лузы. Затем наведите кий вдоль линии от битка к восьмёрке и нажмите «Ударить».',ball:8,pocket:3,cue:{x:380,y:272},object:{x:140,y:416},power:.43},
];

export function lessonBoard(index:number) {
  const lesson=LESSONS[index], board=rack(382+index);
  board.opening=false;
  board.groups=['solid','stripe'];
  for(const b of board.balls){
    b.pocketed=b.id!==0 && b.id!==lesson.ball;
    if(!b.pocketed)Object.assign(b,b.id===0?lesson.cue:lesson.object);
  }
  return board;
}

export function lessonContact(lesson:Lesson):Point {
  const hole=POCKETS[lesson.pocket], dx=hole.x-lesson.object.x, dy=hole.y-lesson.object.y, length=Math.hypot(dx,dy);
  return {x:lesson.object.x-2*R*dx/length,y:lesson.object.y-2*R*dy/length};
}

export function lessonOutcome(index:number,shot:Shot,sim:Simulation) {
  const lesson=LESSONS[index];
  if(sim.potted.some(p=>p.id===0))return {passed:false,text:'Биток тоже упал. Попробуйте ударить мягче.'};
  if(sim.first!==lesson.ball)return {passed:false,text:'Биток прошёл мимо шара. Подсказка покажет точку прицеливания.'};
  if(lesson.ball===8&&shot.called!==lesson.pocket)return {passed:false,text:'Заказана другая луза. Перед ударом выберите лузу, отмеченную золотом.'};
  if(!sim.potted.some(p=>p.id===lesson.ball && p.at===lesson.pocket))return {passed:false,text:'Шар не попал в отмеченную лузу. Попробуйте чуть изменить угол или силу.'};
  return {passed:true,text:['Жёлтый в лузе. Вы провели биток точно через центр шара.','Синий в углу. Касание сбоку изменило направление шара.','Восьмёрка в заказанной лузе. Так выигрывают партию.'][index]};
}
