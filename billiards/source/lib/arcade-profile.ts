import type { Challenge, Trail } from './arcade';
export type Fanfare='classic'|'victoryMarimba'|'victoryStadium';
export const GOODS=[
  {id:'banana',name:'Банановый след',group:'trail',price:3,description:'Золотистые дольки за движущимся битком.'},
  {id:'lilac',name:'Сиреневый след',group:'trail',price:6,description:'Цепочка сиреневых лепестков на сукне.'},
  {id:'victoryMarimba',name:'Маримба',group:'fanfare',price:4,description:'Победный мотив на деревянных пластинах.'},
  {id:'victoryStadium',name:'Стадион',group:'fanfare',price:7,description:'Медные фанфары и ответ трибун.'},
] as const;
export type Good=typeof GOODS[number]['id'];
export type Career={results:Record<string,boolean>;wins:number;streak:number;bestStreak:number};
export type ArcadeProfile={balance:number;owned:Good[];trail:Trail;fanfare:Fanfare;credits:Record<string,number>;bests:Record<string,number>;career:Career;lessons:number[];stars:Record<number,number>;schoolVersion:number;attempt?:import("./school").Attempt;cue:"banana"|"bottle"};
export const freshProfile=():ArcadeProfile=>({balance:0,owned:[],trail:'none',fanfare:'classic',credits:{},bests:{},lessons:[],stars:{},schoolVersion:0,cue:"banana",career:{results:{},wins:0,streak:0,bestStreak:0}});
export const PROFILE_KEY='bh.pool.arcade.profile.1';
export function loadProfile():ArcadeProfile|null {
  try {
    const stored=JSON.parse(localStorage.getItem(PROFILE_KEY)??'null');
    if(!stored||!Array.isArray(stored.owned)||!Number.isInteger(stored.balance)||stored.balance<0)return null;
    return {...freshProfile(),...stored};
  }catch{return null;}
}
function credit(p:ArcadeProfile,key:string,total:number) {
  const previous=p.credits[key]??0;
  if(total>previous){p.balance+=total-previous;p.credits[key]=total;}
}
export function recordMatch(p:ArcadeProfile,key:string,won:boolean) {
  const career=p.career;
  if(Object.hasOwn(career.results,key))return;
  career.results[key]=won;
  if(won)career.wins++;
  career.streak=won?career.streak+1:0;
  career.bestStreak=Math.max(career.bestStreak,career.streak);
}
export function collectRack(p:ArcadeProfile,key:string,total:number){if(total>0)credit(p,'rack.'+key,total);}
export function recordChallenge(p:ArcadeProfile,c:Challenge) {
  const k=c.kind+'.'+c.day, best=Math.max(c.score,p.bests[k]??0);
  p.bests[k]=best;
  credit(p,k,c.kind==='goalie'?(best>=3?2:0):Math.floor(best/3));
}
export function equip(p:ArcadeProfile,id:Good|'none'|'classic') {
  if(id==='none'){p.trail='none';return true;}
  if(id==='classic'){p.fanfare='classic';return true;}
  const item=GOODS.find(v=>v.id===id);if(!item)return false;
  if(!p.owned.includes(id)){
    if(p.balance<item.price)return false;
    p.balance-=item.price;p.owned.push(id);
  }
  if(item.group==='trail')p.trail=item.id;
  else p.fanfare=item.id;
  return true;
}
