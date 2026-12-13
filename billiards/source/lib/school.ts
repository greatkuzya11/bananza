import {emptyIntent} from './arcade';
import type {ArcadeProfile} from './arcade-profile';
import {shotProblem,startShot,step,type Match,type Shot,type Simulation} from './pool';
import {lessonOutcome} from './pool-school';
import {TABLES,schoolBoard} from './school-tables';

export type SchoolResult={passed:boolean;text:string;stars:number};
export type Attempt={
  index:number;board:Match;previous?:Match;assisted:boolean;hint:number;outcome:SchoolResult|null;
};
export function firstLocked(p:ArcadeProfile){
  const next=TABLES.findIndex((_,i)=>!p.lessons.includes(i));
  return next<0?TABLES.length:next+1;
}
export function schoolProfile<T extends ArcadeProfile>(p:T){
  p.stars??={};
  for(const id of p.lessons)p.stars[id]??=1;
  p.cue??='banana';
  p.schoolVersion??=0;
  return p;
}
export function startTable(index:number):Attempt {
  return {index,board:schoolBoard(index),assisted:false,hint:0,outcome:null};
}
// These are centres of the optional gold finish rings. They don't depend on
// the player's chosen route and are deliberately separate from the demo.
export const finishRings:number[][]=[[500,166],[695,73],[160,404],[174,254],[791,72],[731,272],
  [556,315],[500,305],[289,199],[756,111],[675,388],[944,411],[500,121],[718,171],[555,158],
  [868,355],[750,178],[806,466],[720,119],[773,117],[733,462],[372,338],[746,429],[750,419],
  [606,339],[564,471],[965,81],[737,155],[709,36],[699,173],[821,368],[694,418],[819,196],
  [646,86],[537,116],[814,204]];

function mistake(index:number,n:number,s:Shot,sim:Simulation){
  const level=TABLES[index],goal=level.steps[n],g=sim.school!,cue=sim.balls[0],f=sim.super;
  if(index<3){
    const r=lessonOutcome(index,s,sim);
    return r.passed?null:r.text;
  }
  if(sim.potted.some(p=>level.red?.includes(p.at)))return 'Шар упал в красную лузу.';
  if(cue.pocketed)return 'Биток тоже упал. Попробуйте ударить мягче.';
  if(g.contacts.some(pair=>pair.some(id=>level.danger?.includes(id))))return 'Касание запрещённого шара.';
  if(goal.cap&&s.power>goal.cap)return 'Слишком сильный первый удар.';
  if(goal.move){
    if(!f?.used||f.kind!==goal.move||goal.hit?.some(id=>!f.hits.has(id)))return 'Нужный приём не сработал. Проверьте разметку и выбор шара.';
    if(goal.over&&!f.cleared.has(goal.over))return 'Перепрыгните полосатый шар.';
    if(goal.landing&&Math.hypot(f.landing.x-goal.landing[0],f.landing.y-goal.landing[1])>goal.landing[2])return 'Приземлитесь в голубом круге.';
    if(f.kind==='giant'&&!g.giantSwitch)return 'Касание метки засчитывается только увеличенным битком.';
    if(f.kind==='magnet'&&f.magnetId!==goal.pots[0][0])return 'Магнит не подхватил цель.';
    if(f.kind==='lightning'&&f.targetId!==goal.pots[0][0])return 'Разряд должен ускорить шестёрку.';
    if(f.kind==='slam'&&goal.hit!.some(id=>sim.balls[id].y<120))return 'Оба шара должны выйти из ниш.';
    if(f.kind==='flush'&&f.launched!==5)return 'Смыв не завершён.';
  }
  if(goal.open&&g.open<goal.open)return 'Ворота закрыты. Проведите нужный шар по метке.';
  if(goal.first!==undefined&&sim.first!==goal.first)return 'Первым нужно коснуться другого шара.';
  if(goal.combo&&!g.contacts.some(pair=>pair.join()===goal.combo!.join()))return 'Первый шар должен коснуться второго.';
  if(goal.bank&&!g.banks.some(([id])=>id===goal.bank))return 'Целевой шар должен отскочить от борта.';
  if(goal.rails&&new Set(g.approach).size<goal.rails)return 'До касания нужно пройти все борта.';
  if(goal.draw&&(s.spinY>=0||cue.y<goal.draw))return 'Верните биток за линию нижним винтом.';
  if(goal.zone&&Math.hypot(cue.x-goal.zone[0],cue.y-goal.zone[1])>goal.zone[2])return 'Биток остановился вне зоны.';
  if(goal.pots.some(([id,p])=>id===8&&s.called!==p))return 'Заказана другая луза. Перед ударом выберите лузу, отмеченную золотом.';
  if(sim.potted.some(p=>!goal.pots.some(([id])=>p.id===id)))return 'Лишний шар в лузе. Соблюдайте порядок.';
  if(goal.pots.some(([id,at])=>!sim.potted.some(p=>p.id===id&&p.at===at)))return 'Шар не попал в отмеченную лузу. Попробуйте чуть изменить угол или силу.';
  return null;
}

export function advanceSchool(a:Attempt,s:Shot,played?:Simulation):Attempt{
  const {board,index}=a,l=TABLES[index];
  if(a.outcome||!l.steps[board.shots]||shotProblem(board,s))throw Error('Invalid shot');
  const sim=played??startShot(board,s);
  while(!sim.done)step(sim);
  const error=mistake(index,board.shots,s,sim);
  const next:Match={...board,balls:sim.balls,shots:board.shots+1,school:{...board.school!,
    moves:board.school!.moves.filter(m=>m!==s.special),open:sim.school!.open}};
  if(board.arcade){
    next.arcade={...board.arcade,intent:emptyIntent(),books:[(board.arcade.books?.[0]??0)+sim.potted.filter(p=>p.id>0&&p.id<8).length,0]};
  }
  let outcome:SchoolResult|null=null;
  if(error)outcome={passed:false,text:error,stars:0};
  else if(next.shots===l.steps.length){
    const [x,y]=finishRings[index],cue=next.balls[0];
    const precise=Math.hypot(cue.x-x,cue.y-y)<=l.precision;
    const stars=!precise&&next.shots===1?1:a.assisted||!precise?2:3;
    outcome={passed:true,stars,text:index<3?lessonOutcome(index,s,sim).text:precise?'Точное завершение!':'Для мастерства остановите биток в золотом кольце.'};
  }
  return {...a,board:next,previous:board,outcome};
}

export type SchoolAction={op:'start'|'shot'|'undo'|'hint'|'demo';index:number;shot?:Shot};
export function schoolAction(p:ArcadeProfile,cmd:SchoolAction){
  const {op,index}=cmd;
  if(!Number.isInteger(index)||!TABLES[index]||index>=firstLocked(p))throw Error('Locked');
  let a=p.attempt;
  if(op==='start')a={...startTable(index),hint:a?.index===index&&!a.outcome?.passed?a.hint:0};
  else if(!a||index!==a.index||a.outcome?.passed)throw Error('No attempt');
  else if(op==='undo'&&a.previous)a={...a,board:a.previous,previous:undefined,assisted:true,outcome:null};
  else if(op==='hint'&&a.hint<2)a={...a,hint:a.hint+1};
  else if(op==='demo'&&a.hint===2)a={...a,assisted:true};
  else if(op==='shot'&&cmd.shot){
    const {angle,power,spinX,spinY,special,setup,called}=cmd.shot;
    a=advanceSchool(a,{angle,power,spinX,spinY,special,setup,called});
    if(a.outcome?.passed){
      if(!p.lessons.includes(index))p.lessons.push(index);
      p.stars[index]=Math.max(p.stars[index]??0,a.outcome.stars);
    }
  }else throw Error('Invalid action');
  p.schoolVersion++;
  p.attempt=a;
  return a;
}
