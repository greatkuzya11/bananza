'use strict';
const {randomUUID,randomInt} = require('node:crypto');
const engine = require('./engine.cjs');
const createSimulator = require('./simulate');

function check(ok, error='Invalid game action', status=400) {
  if (!ok) throw Object.assign(new Error(error),{status});
}
const list = row => [row.host,row.guest].filter(Boolean);
const read = row => row && {...row, options:JSON.parse(row.options), board:JSON.parse(row.board), replay:JSON.parse(row.replay)};
const stringify = JSON.stringify;
const now = Date.now;
const moveId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(id);

module.exports = function createBilliards({app,db,auth,sendToUser,notify,canContact,recordChatSystemEvent,broadcastChatSystemEvent}) {
  const simulate = createSimulator();
  const byId = db.prepare('SELECT * FROM billiards_games WHERE id=?');
  const seat = db.prepare('SELECT game_id FROM billiards_seats WHERE user_id=?');
  const reserve = db.prepare('INSERT INTO billiards_seats VALUES(?,?)');
  const user = db.prepare('SELECT id,display_name,avatar_color,avatar_url,is_ai_bot,is_blocked FROM users WHERE id=?');
  // A personal conversation can also have AI assistants attached.
  const humanMembers = db.prepare(`SELECT u.id, u.is_blocked FROM chat_members cm
    JOIN users u ON u.id=cm.user_id WHERE cm.chat_id=? AND COALESCE(u.is_ai_bot,0)=0`);
  const pending = db.prepare("SELECT * FROM billiards_games WHERE guest=? AND status='pending' ORDER BY created");
  const loadProfile = uid => engine.schoolProfile(JSON.parse(db.prepare('SELECT data FROM billiards_profiles WHERE user_id=?').get(uid)?.data || 'null')
    || {...engine.freshProfile(),prefs:{},challenges:{}});
  const saveProfile = (uid,p) => db.prepare('INSERT INTO billiards_profiles VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(uid,stringify(p));
  function peer(chatId,uid,solo) {
    const chat = db.prepare("SELECT * FROM chats WHERE id=? AND type='private'").get(chatId);
    const humans = humanMembers.all(chatId);
    const ids = humans.map(u=>u.id);
    const valid = chat && !chat.is_document && ids.includes(uid) && !humans.some(u=>u.is_blocked);
    if (solo) return valid && chat.is_notes && chat.created_by===uid && ids.length===1 ? null : false;
    return valid && !chat.is_notes && ids.length===2 && canContact(chatId,uid) ? ids.find(id=>id!==uid) : false;
  }
  function allowed(row) {
    return peer(row.chat_id,row.host,!row.guest)===row.guest;
  }
  function get(id,uid) {
    const row=read(byId.get(id));
    check(row && list(row).includes(uid) && allowed(row),'Game unavailable',403);
    return row;
  }
  function view(row,uid) {
    const {id,chat_id,options,status,expires,revision,ready,board,replay}=row;
    const players=list(row).map(id=>user.get(id));
    if(!row.guest) players.push({bot:options.bot,display_name:engine.HEROES[options.bot].name});
    return {code:id,chatId:chat_id,status,expires,revision,ready,board,replay,now:now(),
      seat:uid===row.host?0:1,players,names:players.map(p=>p.display_name),heroes:options.heroes,
      theme:options.theme,rules:options.rules,level:options.level,bot:options.bot,rematch:!!row.parent_id,
      paired:status!=='pending',votes:0,departed:status==='closed'?0:null};
  }
  // No WS, push or history broadcasts until the entire transition has committed.
  function write(run) {
    const out=[];
    const result=db.transaction(()=>run(out)).immediate();
    for(const fn of out) fn();
    return result;
  }
  function signal(out,row,event,actor) {
    out.push(()=>{
      for(const uid of list(row)){
        sendToUser(uid,{type:'billiards_update',event,actor,chatId:row.chat_id,gameId:row.id,solo:!row.guest});
        if(!row.guest || event==='unavailable') continue;
        const target = event==='turn' ? list(row)[row.board.turn] : event==='expired' ? row.host : actor===row.host ? row.guest : row.host;
        if(uid===target && !['shot','announce'].includes(event)) {
          const other=uid===row.host?row.guest:row.host;
          notify(uid,{event,gameId:row.id,chatId:row.chat_id,actorId:other,name:user.get(other)?.display_name});
        }
      }
    });
  }
  function end(out,row,actor,event) {
    const finished=event==='finished';
    db.prepare('DELETE FROM billiards_seats WHERE game_id=?').run(row.id);
    db.prepare("UPDATE billiards_games SET status=?,updated=?,expires=NULL WHERE id=?").run(finished?'finished':'closed',now(),row.id);
    const {rules,bot,level}=row.options;
    if(finished) db.prepare('INSERT INTO billiards_results VALUES (?,?,?,?,?,?,?,?)')
      .run(row.id,row.host,row.guest,bot,level,rules,list(row)[row.board.winner]||0,now());
    if(row.guest && (finished||event==='ended')){
      const item=recordChatSystemEvent({chatId:row.chat_id,eventType:'billiards_result',actorId:finished?list(row)[row.board.winner]:actor,
        metadata:{rules,game:row.id,finished},broadcast:false});
      out.push(()=>broadcastChatSystemEvent(row.chat_id,item));
    }
    signal(out,row,event,actor);
  }
  // One wake-up for the next invitation, no per-second polling on an idle server.
  let wake;
  const deadline=db.prepare("SELECT MIN(expires) AS time FROM billiards_games WHERE status='pending'");
  function scheduleExpiry(){
    clearTimeout(wake);
    const {time}=deadline.get();
    if(time) wake=setTimeout(()=>{
      if(!db.open)return;
      expire();
      scheduleExpiry();
    },Math.max(1,time-now())).unref();
  }
  function expire() {
    if (!db.open) return; // Pending restore closes SQLite before swapping runtime files.
    const rows=db.prepare("SELECT * FROM billiards_games WHERE status='pending' AND expires<=?").all(now());
    if(rows.length) write(out=>rows.forEach(r=>end(out,read(r),null,'expired')));
  }
  function reconcile() {
    const rows=db.prepare("SELECT * FROM billiards_games WHERE status IN ('active','pending')").all().map(read);
    write(out=>{for(const r of rows) if(!allowed(r)) end(out,r,null,'unavailable');});
    expire();
  }
  function dismissOther(out,uid,id) {
    for(const r of pending.all(uid)) if(r.id!==id) end(out,read(r),uid,'busy');
  }
  function start(out,row) {
    const opt=row.options;
    for(const uid of list(row)) dismissOther(out,uid,row.id);
    const board=(opt.rules==='arcade'?engine.arcadeBoard:engine.rack)(randomInt(2**32),opt.rack,opt.scores,opt.first);
    db.prepare("UPDATE billiards_games SET status='active',board=?,options=?,revision=1,expires=NULL,updated=? WHERE id=?")
      .run(stringify(board),stringify(opt),now(),row.id);
    signal(out,row,'accepted',row.guest);
  }
  function create(out,uid,body,solo,previous=null) {
    const chatId=previous?.chat_id || Number(body.chatId);
    const guest=peer(chatId,uid,solo);
    check(guest!==false,'Pool is unavailable in this chat',403);
    check(!seat.get(uid),'You already have a game',409);
    if(guest) check(!seat.get(guest),'Opponent is busy',409);
    let options;
    if(previous){
      check(previous.status==='finished' && previous.ready<=now()+150,'Game unavailable',409);
      const flip=uid!==previous.host;
      const scores=[...previous.board.scores], heroes=[...previous.options.heroes];
      if(flip){scores.reverse();heroes.reverse();}
      options={...previous.options,rack:previous.board.rack+1,scores,heroes,first:flip?previous.options.first:1-previous.options.first};
    }else{
      const {rules,theme,bot,level,hero}=body;
      check(['classic','arcade'].includes(rules) && ['emerald','midnight','garnet'].includes(theme));
      check(rules==='classic' || engine.isHero(hero));
      if(solo) check(engine.isHero(bot) && ['easy','club','pro','banana'].includes(level));
      options={rules,theme,bot:solo?bot:null,level:solo?level:null,heroes:[rules==='arcade'?hero:'kuzy',solo?bot:'dron'],first:0,rack:1,scores:[0,0]};
    }
    const id=randomUUID(), time=now();
    db.prepare(`INSERT INTO billiards_games(id,chat_id,host,guest,status,options,expires,created,updated,parent_id)
      VALUES(?,?,?,?,'pending',?,?,?,?,?)`).run(id,chatId,uid,guest,stringify(options),time+120000,time,time,previous?.id||null);
    reserve.run(uid,id);
    const row=read(byId.get(id));
    if(solo) start(out,row);
    else {signal(out,row,'invited',uid);out.push(scheduleExpiry);}
    return view(read(byId.get(id)),uid);
  }
  function answer(out,uid,id,action,body) {
    const row=get(id,uid);
    check(row.status==='pending','Invitation is no longer active',409);
    check(action==='cancel'?row.host===uid:row.guest===uid,'Game unavailable',403);
    if(action==='accept'){
      check(!seat.get(uid),'You already have a game',409);
      if(!row.parent_id && row.options.rules==='arcade'){
        check(engine.isHero(body.hero));row.options.heroes[1]=body.hero;
      }
      reserve.run(uid,id);
      start(out,row);
    }else{
      check(action==='cancel'||action==='decline');
      end(out,row,uid,action==='cancel'?'cancelled':'declined');
    }
    return view(read(byId.get(id)),uid);
  }
  function state(uid) {
    const id=seat.get(uid)?.game_id;
    const current=id?get(id,uid):null;
    return {current:current?view(current,uid):null,incoming:pending.all(uid).map(read).filter(allowed).map(r=>view(r,uid))};
  }
  function validateTurn(row,uid,body) {
    check(row.status==='active' && row.revision===body.revision,'Table changed',409);
    const bot=body.action==='bot' && !row.guest;
    const player=bot?1:Number(uid!==row.host);
    check(row.board.turn===player && now()+100>=row.ready,'Wait for your turn',409);
    check(body.action!=='bot' || bot);
    return player;
  }
  function cleanShot(board,s,trail) {
    check(s && typeof s==='object');
    const shot={angle:s.angle,power:s.power,spinX:s.spinX,spinY:s.spinY,called:Number.isInteger(s.called)?s.called:null,
      special:s.special??null,bonusPocket:s.bonusPocket??null,setup:s.setup??undefined};
    if(s.place) shot.place={x:s.place.x,y:s.place.y};
    if(trail!=='none') shot.trail=trail;
    if(board.challenge?.kind==='goalie')shot.keeperTime=s.keeperTime;
    check(!engine.shotProblem(board,shot),'Invalid shot');
    return shot;
  }
  async function act(uid,id,body) {
    const row=get(id,uid);
    const {action}=body;
    check(moveId(body.id));
    const key=uid+':'+body.id;
    if(row.last_action===key)return view(row,uid);
    if(action==='rematch')return write(out=>create(out,uid,body,!row.guest,row));
    if(action==='leave')return write(out=>{
      check(row.status==='active','Table changed',409);
      end(out,row,uid,'ended');
      return view(read(byId.get(id)),uid);
    });
    const pos=validateTurn(row,uid,body);
    const {board,options}=row;
    if(action==='announce')return write(out=>{
      const {special,pocket,setup}=body;
      check(board.arcade && !engine.intentError(board,special,pocket,options.heroes[pos],setup),'Invalid shot');
      board.arcade.intent={special:special??null,pocket:pocket??null,...(setup?{setup:engine.copySetup(setup)}:{})};
      db.prepare('UPDATE billiards_games SET board=?,last_action=?,revision=revision+1,updated=? WHERE id=?')
        .run(stringify(board),key,now(),id);
      signal(out,row,'announce',uid);
      return view(read(byId.get(id)),uid);
    });
    check(action==='shoot'||action==='bot');
    let shot;
    if(action==='shoot'){
      shot=cleanShot(board,body.shot,loadProfile(uid).trail);
      const declared=board.arcade?.intent||engine.emptyIntent();
      check(shot.special===declared.special && shot.bonusPocket===declared.pocket && engine.sameSetup(shot.setup,declared.setup),'Declare the shot first',409);
      check(!engine.isHero(shot.special)||shot.special===options.heroes[pos]);
    }
    const result=await simulate(id,{board,shot,bot:action==='bot'?options.bot:null,level:options.level});
    check(!result.error,'Invalid shot');
    check(db.open,'Game unavailable',503);
    return write(out=>{
      const fresh=get(id,uid);
      validateTurn(fresh,uid,body);
      const {state,seconds,shot}=result;
      const start=now()+engine.cueTiming(shot.power,true).windup+(shot.special||shot.bonusPocket!=null?510:0);
      if(action==='shoot')shot.cue=loadProfile(uid).cue;
      const replay={before:board,shot,start,id:key};
      db.prepare('UPDATE billiards_games SET board=?,replay=?,ready=?,last_action=?,revision=revision+1,updated=? WHERE id=?')
        .run(stringify(state),stringify(replay),start+Math.round(seconds*1000),key,now(),id);
      const gain=(state.arcade?.earned[pos]||0)-(board.arcade?.earned[pos]||0);
      if(gain>0 && action==='shoot'){
        const profile=loadProfile(uid);profile.balance+=gain;saveProfile(uid,profile);
      }
      fresh.board=state;
      if(state.winner!==null)end(out,fresh,uid,'finished');
      else signal(out,fresh,state.turn!==board.turn?'turn':'shot',uid);
      return view(read(byId.get(id)),uid);
    });
  }
  function stats(uid) {
    const rows=db.prepare(`SELECT r.*,u.display_name FROM billiards_results r
      LEFT JOIN users u ON u.id=CASE WHEN host=? THEN guest ELSE host END
      WHERE host=? OR guest=? ORDER BY finished,r.rowid`).all(uid,uid,uid);
    const groups=new Map();
    for(const row of rows){
      const peerId=row.host===uid?row.guest:row.host;
      const key=[peerId,row.bot,row.level,row.rules].join('/');
      if(!groups.has(key))groups.set(key,{peerId,name:row.display_name,bot:row.bot,level:row.level,rules:row.rules,games:0,wins:0,streak:0,bestStreak:0});
      const g=groups.get(key);
      g.games++;
      if(row.winner===uid){g.wins++;g.streak++;g.bestStreak=Math.max(g.bestStreak,g.streak);}
      else g.streak=0;
    }
    return [...groups.values()];
  }
  async function profileAction(uid,body){
    const p=loadProfile(uid);
    switch(body.action){
      case 'equip':
        check(['none','classic',...engine.GOODS.map(g=>g.id)].includes(body.item) && engine.equip(p,body.item),'Not enough slices');
        break;
      case 'prefs':
        if(body.prefs?.swipeSensitivity!==undefined){
          check(engine.isSwipeSensitivity(body.prefs.swipeSensitivity));
          p.prefs.swipeSensitivity=body.prefs.swipeSensitivity;
        }
        for(const k of ['music','sound','guide','effects','holdPower'])if(typeof body.prefs?.[k]==='boolean')p.prefs[k]=body.prefs[k];
        break;
      case 'cue':
        check(body.item==='banana'||(body.item==='bottle'&&engine.firstLocked(p)===36&&p.lessons.includes(35)));
        p.cue=body.item;
        break;
      case 'school': {
        check(body.version===p.schoolVersion,'Table changed',409);
        const {op,index,shot}=body;
        const result=await simulate('training.'+uid,{school:{profile:p,cmd:{op,index,shot}}});
        check(!result.error,'Invalid shot');
        check(db.open,'Game unavailable',503);
        const latest=loadProfile(uid);
        check(latest.schoolVersion===body.version,'Table changed',409);
        Object.assign(latest,result);
        saveProfile(uid,latest);
        return latest;
      }
      case 'challenge': {
        const {kind,day,reset,revision}=body;
        check(['lilac','goalie'].includes(kind));
        const old=p.challenges[kind];
        const fresh=reset || !old || old.challenge.day!==day;
        check(day===engine.dayKey() || (!fresh && old.winner===null));
        const board=fresh?engine.challengeBoard(kind,day):old;
        check(board.shots===revision && board.winner===null,'Table changed',409);
        const shot=cleanShot(board,body.shot,p.trail);
        const result=await simulate('training.'+uid,{board,shot});
        check(!result.error,'Invalid shot');
        check(db.open,'Game unavailable',503);
        const latest=loadProfile(uid);
        check(stringify(latest.challenges[kind])===stringify(old),'Table changed',409);
        latest.challenges[kind]=result.state;
        if(result.state.winner!==null)engine.recordChallenge(latest,result.state.challenge);
        saveProfile(uid,latest);
        return latest;
      }
      default:check(false);
    }
    saveProfile(uid,p);
    return p;
  }
  function route(method,path,fn){
    app[method]('/api/billiards'+path,auth,async(req,res,next)=>{
      try{
        res.setHeader('Cache-Control','private, no-store');
        check(Number(req.headers['content-length']||0)<16384);
        expire();
        res.json(await fn(req.user.id,req.body||{},req.params));
      }catch(e){
        if(!e.status)return next(e);
        res.status(e.status).json({error:e.message});
      }
    });
  }
  route('get','/state',state);
  route('get','/stats',stats);
  route('get','/profile',loadProfile);
  route('post','/profile',profileAction);
  route('post','/invites',(uid,body)=>write(out=>create(out,uid,body,false)));
  route('post','/solo',(uid,body)=>write(out=>create(out,uid,body,true)));
  route('post','/invites/:id/:action',(uid,body,{id,action})=>write(out=>answer(out,uid,id,action,body)));
  route('get','/games/:id',(uid,_,{id})=>view(get(id,uid),uid));
  route('post','/games/:id/actions',(uid,body,{id})=>act(uid,id,body));
  reconcile();
  scheduleExpiry();
  setInterval(()=>db.open && db.prepare("DELETE FROM billiards_games WHERE status IN ('closed','finished') AND updated<?").run(now()-7*86400000),3600000).unref();
  return {reconcile,deliver(uid,id,event) {
    const row=read(byId.get(id));
    if(!row||!list(row).includes(uid)||!allowed(row))return false;
    if(event==='invited')return row.status==='pending'&&row.expires>now();
    if(event==='turn')return row.status==='active'&&list(row)[row.board.turn]===uid;
    return event!=='accepted'||row.status==='active';
  }};
};
