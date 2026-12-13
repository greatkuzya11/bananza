import type {RoomView} from './rooms';
import type {ArcadeProfile} from './arcade-profile';
import type {Match,Level} from './pool';
import type {Hero} from './heroes';
import type {ClubGame,Prefs} from './session';

export type Player={display_name:string;id?:number;avatar_url?:string;avatar_color?:string;bot?:Hero};
export type Table=RoomView & {players:Player[];status:string;bot?:Hero};
export type Summary={peerId:number;name:string;level:Level;bot?:Hero;rules:string;games:number;wins:number;bestStreak:number};
type Profile=ArcadeProfile & {prefs:Partial<Prefs>; challenges:Record<string,Match>};
type Init={aim?:Pick<ClubGame,'power'|'angle'|'spin'|'called'|'placing'|'placement'|'draft'>;profile:Profile;player:Player;peer?:Player;room?:Table;stats:Summary[];count:number;practice?:{version?:number;aim?:Pick<ClubGame,'power'|'angle'|'spin'|'called'|'draft'>;intent?:ClubGame['intent'];lesson?:number;drill?:string;kind?:string}};
export let host:Init|undefined;
let game:ClubGame|null=null;
let index=0;
const waiting=new Map<number,{resolve:(value:any)=>void,reject:(err:Error)=>void}>();
function post(type:string,data:object={}){
  parent.postMessage({channel:'bz-pool',type,...data},location.origin);
}
export function rpc<T>(kind:string,body:object):Promise<T>{
  return new Promise((resolve,reject)=>{
    const id=++index;
    waiting.set(id,{resolve,reject});
    post('rpc',{kind,body,id});
    setTimeout(()=>{if(waiting.delete(id))reject(new Error('Connection interrupted'));},20000);
  });
}
export function minimize(g:ClubGame){
  const {room,power,angle,spin,called,placing,placement,draft}=g;
  const aim=room && g.canAct?{code:room.code,revision:room.revision,controls:{power,angle,spin,called,placing,placement,draft}}:null;
  const trainingAim=g.school&&g.canAct?{version:g.profile.schoolVersion,aim:{power,angle,spin,called,draft},intent:g.intent}:{};
  post('minimize',{aim,practice:g.training||g.board.challenge?{...trainingAim,lesson:g.school?.index,drill:g.drill?.id,kind:g.board.challenge?.kind}:null});
}
export function bindGame(g:ClubGame){game=g;post('mounted');}
export function connect(render:()=>void){
  if(parent===window)return;
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==parent||e.data?.channel!=='bz-pool')return;
    const m=e.data;
    if(m.type==='init'&&!host){
      host=m;document.documentElement.lang=m.language;render();
    }else if(m.type==='reply'){
      const req=waiting.get(m.id);waiting.delete(m.id);
      if(m.error)req?.reject(new Error(m.error));else req?.resolve(m.result);
    }else if(host && game){
      if(m.type==='room')game.receive(m.room);
      if(m.type==='back'){
        if(game.dialog){game.setDialog('');if(m.fromHistory)post('backHandled');}
        else minimize(game);
      }
      if(m.type==='unread'){host.count=m.count;game.refresh();}
      if(m.type==='language'){document.documentElement.lang=m.language;game.refresh();}
    }
  });
  post('ready');
}
export async function saveProgress(g:ClubGame,action:string,extra:object={}){
  if(!host)return;
  const profile=await rpc<Profile>('profile',{action,...extra});
  host.profile=profile;g.profile=profile;g.refresh();
  return profile;
}
