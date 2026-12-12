import { copySetup, sameSetup } from './super-shots';
import { emptyIntent, intentError } from './arcade';
import { arcadeBoard, other, playShot, rack, shotProblem } from './pool';
import type { Match, Seat, Shot, Theme } from './pool';
import { cueTiming } from './cue-stroke';
import { isHero, nextHero, type Hero } from './heroes';

export type Replay={before:Match;shot:Shot;start:number;id:string};
export type RoomView={code:string;seat:Seat;revision:number;paired:boolean;departed:number|null;votes:number;theme:Theme;names:[string,string];heroes:[Hero,Hero];now:number;ready:number;board:Match;replay:Replay|null};
type Row={code:string;host:string;guest:string|null;revision:number;theme:Theme;host_name:string;guest_name:string;host_hero:Hero;guest_hero:Hero;board:string;replay:string|null;ready:number;votes:number;updated:number;departed:number|null;last_id:string|null};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail=(msg:string,status:number)=>json({error:msg},status);
const DAY=86400000;
function code() {
  const letters='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',bytes=crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes,n=>letters[n%32]).join('');
}
const newRack=(num=1,scores:[number,number]=[0,0],first:Seat=0,arcade=false)=>(arcade?arcadeBoard:rack)(crypto.getRandomValues(new Uint32Array(1))[0],num,scores,first);
function view(row:Row,key:string) {
  return json({code:row.code,seat:row.host===key?0:1,revision:row.revision,paired:!!row.guest,departed:row.departed,votes:row.votes,theme:row.theme,names:[row.host_name,row.guest_name],heroes:[row.host_hero,row.guest_hero],now:Date.now(),ready:row.ready,board:JSON.parse(row.board),replay:row.replay?JSON.parse(row.replay):null} satisfies RoomView);
}
export async function roomApi(req:Request,db:D1Database) {
  const raw=req.headers.get('x-player-key')||'';
  if(!/^[a-zA-Z0-9-]{32,72}$/.test(raw)) return fail('Обновите страницу для подключения.',401);
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)));
  const key=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const url=new URL(req.url), now=Date.now(), expiry=now-7*DAY;
  let body: Record<string,any>={};
  if(req.method==='POST') {try {body=await req.json();} catch {return fail('Не удалось прочитать запрос.',400);} if(!body || typeof body!=='object' || Array.isArray(body)) return fail('Некорректный запрос.',400);}
  const requested=String(body.code??url.searchParams.get('code')??'').trim().toUpperCase();
  const action=req.method==='GET'?'read':body.action;
  const get=(id:string)=>db.prepare('SELECT * FROM pool_rooms WHERE code=? AND updated>?').bind(id,expiry).first<Row>();
  const name=typeof body.name==='string'?Array.from(body.name).filter(c=>c.charCodeAt(0)>=32).join('').trim().slice(0,20):'';
  const theme:Theme=body.theme==='midnight'||body.theme==='garnet'?body.theme:'emerald';
  if(action==='create') {
    const existing=await db.prepare('SELECT * FROM pool_rooms WHERE host=? AND departed IS NULL AND (guest IS NULL OR last_id=?) AND updated>? ORDER BY updated DESC LIMIT 1').bind(key,String(body.id??''),now-90_000).first<Row>();
    const arcade=body.rules==='arcade';
    if(existing && !!JSON.parse(existing.board).arcade===arcade) return view(existing,key);
    await db.prepare('DELETE FROM pool_rooms WHERE updated<?').bind(expiry).run();
    for(let i=0;i<5;i++) {
      const id=code(),fresh=newRack(1,[0,0],0,arcade);
      const hero = isHero(body.hero) ? body.hero : 'kuzy';
      const made=await db.prepare('INSERT OR IGNORE INTO pool_rooms(code,host,host_name,host_hero,theme,board,updated,last_id) VALUES(?,?,?,?,?,?,?,?)').bind(id,key,name||'Игрок 1',hero,theme,JSON.stringify(fresh),now,String(body.id??'')).run();
      if(made.meta.changes) return view((await get(id))!,key);
    }
    return fail('Не удалось выделить комнату. Попробуйте ещё раз.',503);
  }
  if(!/^[A-Z2-9]{6}$/.test(requested)) return fail('Код комнаты состоит из шести букв или цифр.',400);
  const row=await get(requested);
  if(!row) return fail('Комната не найдена. Проверьте код приглашения.',404);
  const seat:Seat|null=row.host===key?0:row.guest===key?1:null;
  if(action==='join') {
    if(row.departed!==null && !row.guest) return fail('Комната закрыта.',409);
    if(seat!==null) return view(row,key);
    if(row.departed!==null || row.guest) return fail('Комната закрыта или оба места уже заняты.',409);
    const hero = isHero(body.hero) ? body.hero : nextHero(row.host_hero);
    const joined=await db.prepare('UPDATE pool_rooms SET guest=?,guest_name=?,guest_hero=?,revision=revision+1,updated=? WHERE code=? AND guest IS NULL AND departed IS NULL').bind(key,name||'Игрок 2',hero,now,requested).run();
    if(!joined.meta.changes) return fail('Оба места уже заняты.',409);
    return view((await get(requested))!,key);
  }
  if(seat===null) return fail('Сначала войдите в комнату по коду.',403);
  if(action==='read') {
    if(url.searchParams.get('revision')===String(row.revision)) return json({same:true,now,ready:row.ready});
    return view(row,key);
  }
  if(typeof body.id!=='string' || body.id.length>90 || !body.id.length) return fail('Обновите состояние комнаты.',400);
  if(row.last_id===body.id) return view(row,key);
  if(action!=='leave' && body.revision!==row.revision) return fail('Состояние стола изменилось.',409);
  const state=JSON.parse(row.board) as Match;
  let ready=row.ready, replay=row.replay, votes=row.votes, departed=row.departed, board=state, roomTheme=row.theme;
  if(action==='leave') {
    if(departed!==null) return view(row,key);
    departed=seat; votes=0; replay=null; ready=0;
    if(row.guest && board.winner===null) { board.winner=other(seat);board.scores[board.winner]++;board.note='Соперник покинул стол'; }
  } else if(action==='theme') {
    if(seat!==0 || departed!==null) return fail('Арену выбирает создатель комнаты.',403);
    roomTheme=theme;
  } else if(action==='hero') {
    if(departed!==null || !isHero(body.hero)) return fail('Выберите героя за своим столом.',400);
    if(state.arcade && (ready>now || state.turn===seat && state.arcade.intent.special))return fail('Завершите удар или снимите выбранный приём.',409);
    const update = seat===0
      ? 'UPDATE pool_rooms SET host_hero=?,last_id=?,revision=revision+1,updated=? WHERE code=? AND revision=?'
      : 'UPDATE pool_rooms SET guest_hero=?,last_id=?,revision=revision+1,updated=? WHERE code=? AND revision=?';
    const saved=await db.prepare(update).bind(body.hero,body.id,now,requested,row.revision).run();
    if(!saved.meta.changes) return fail('Состояние стола изменилось.',409);
    return view((await get(requested))!,key);
  } else {
    if(departed!==null || !row.guest) return fail('Для этого действия нужны оба игрока.',409);
    if(action==='announce'){
      if(!state.arcade||state.turn!==seat||state.winner!==null||now+100<ready)return fail('Дождитесь своего хода в аркаде.',409);
      const {special,pocket,setup}=body;
      const issue=intentError(state,special,pocket,seat===0?row.host_hero:row.guest_hero,setup);
      if(issue)return fail(issue,400);
      state.arcade={...state.arcade,intent:{special:special??null,pocket:pocket??null,...(setup?{setup:copySetup(setup)}:{})}};
    }else if(action==='shoot') {
      if(seat!==state.turn || now+100<ready) return fail('Дождитесь своего хода.',409);
      const shot=body.shot as Shot;
      if(!shot || typeof shot!=='object') return fail('Нет параметров удара.',400);
      const issue=shotProblem(state,shot); if(issue) return fail(issue,400);
      const clean:Shot={angle:shot.angle,power:shot.power,spinX:shot.spinX,spinY:shot.spinY,called:Number.isInteger(shot.called)?shot.called:null};
      const declared=state.arcade?.intent??emptyIntent();
      if((shot.special??null)!==declared.special||(shot.bonusPocket??null)!==declared.pocket||!sameSetup(shot.setup,declared.setup))
        return fail('Сначала объявите приём или лузу сопернику.',409);
      if(isHero(shot.special) && shot.special!==(seat===0?row.host_hero:row.guest_hero))return fail('Выберите приём своего героя.',400);
      if(declared.special)clean.special=declared.special;
      if(declared.setup)clean.setup=copySetup(declared.setup);
      if(declared.pocket!==null)clean.bonusPocket=declared.pocket;
      if(shot.trail && shot.trail!=='none')clean.trail=shot.trail;
      if(shot.place) clean.place={x:shot.place.x,y:shot.place.y};
      const result=playShot(state,clean);
      // Replay.start is the instant of contact, also for replays saved before cue animation.
      board=result.state; const start=Date.now()+cueTiming(clean.power,true).windup+(clean.special||clean.bonusPocket!=null?510:0);
      replay=JSON.stringify({before:state,shot:clean,start,id:body.id} satisfies Replay);
      ready=start+Math.round(result.seconds*1000); votes=0;
    } else if(action==='rematch') {
      if(state.winner===null) return fail('Партия ещё идёт.',409);
      votes|=1<<seat;
      if(votes===3) {board=newRack(state.rack+1,state.scores,(state.rack%2) as Seat,!!state.arcade);
        if(board.arcade&&state.arcade){board.arcade.key=state.arcade.key;board.arcade.earned=[...state.arcade.earned];}
        votes=0;replay=null;ready=0;}
    } else return fail('Неизвестное действие.',400);
  }
  const done=await db.prepare('UPDATE pool_rooms SET board=?,replay=?,ready=?,votes=?,departed=?,last_id=?,theme=?,revision=revision+1,updated=? WHERE code=? AND revision=?').bind(JSON.stringify(board),replay,ready,votes,departed,body.id,roomTheme,Date.now(),requested,row.revision).run();
  if(!done.meta.changes) return fail('Состояние стола изменилось.',409);
  return view((await get(requested))!,key);
}
