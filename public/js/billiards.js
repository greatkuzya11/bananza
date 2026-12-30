(() => {
  'use strict';
  const bridge = () => window.BananzaAppBridge;
  const t = (key,params) => bridge().t(key,params);
  const api = (path,body) => bridge().api('/api/billiards/'+path,body ? {method:'POST',body} : {});
  const button = document.getElementById('poolAction');
  const games = window.BananzaGames;
  const bar = document.getElementById('poolBar');
  if (!button || !bar) return;
  const el = (tag,cls,text) => {
    const node=document.createElement(tag);
    node.className=cls;
    if(text) node.textContent=text;
    return node;
  };
  const toast = message => bridge().showToast(message);
  const report = e => toast(t(e.serverError||e.message||'Game unavailable'));
  function control(label,run,cls='btn btn-primary') {
    const b=el('button',cls,t(label));
    b.type='button';
    b.onclick=async()=>{
      b.disabled=true;
      try{await run();} catch(e){report(e);void sync();}
      finally{b.disabled=false;}
    };
    return b;
  }
  const eligible = c => c && !c.is_document && !Number(c.contact_unavailable) &&
    (c.type==='notes'||Number(c.is_notes)===1||c.type==='private' && c.private_user && Number(c.private_user.is_ai_bot)===0);
  const mode = g => t(g.rules==='arcade'?'Arcade':'Classic');
  const arena = g => t({emerald:'Banana Grove',midnight:'Catch! Yard',garnet:'Library'}[g.theme]);
  const me = () => bridge()?.getCurrentUser?.();
  const chat = () => bridge()?.getCurrentChat?.();
  const opponent = g => g.bot ? t({kuzy:'Kuzya',dron:'Dron',max:'Max'}[g.bot]) : g.names[1-g.seat];
  const app=document.getElementById('app');
  const screen=el('div','pool-screen hidden');
  const invites=el('div','billiards-invites');
  document.body.append(screen);games.alerts.append(invites);
  let current=null,incoming=[],session=null,seq=0,timer,skipBack=false,started=false;
  let previousIndicators='',trainingChat=null,practiceState=null,aim=null,countdown;
  const dismissed=new Set();
  function timeLeft(game){
    const value=el('time','pool-timer');
    value.dataset.until=game.deadline;
    tick(value);
    return value;
  }
  function tick(value){
    const seconds=Math.max(0,Math.ceil((Number(value.dataset.until)-Date.now())/1000));
    value.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  }
  function chatStatus(id){
    const chatId=Number(id);
    if(current?.chatId===chatId)return current.status;
    return incoming.some(g=>g.chatId===chatId)?'incoming':null;
  }
  const covers = id => games.covers(id) || (!!session && session.chat.id===Number(id));
  const post = (type,data={}) => session?.frame.contentWindow?.postMessage({channel:'bz-pool',type,...data},location.origin);
  const unread = () => {games.unread();post('unread',{count:chat()?.unread_count||0});};

  function render(c=chat()) {
    games.render(c,eligible(c));
    button.classList.toggle('hidden',!eligible(c));
    bridge()?.syncChatHeaderActions?.();
    const game=current?.chatId===c?.id?current:incoming.find(i=>i.chatId===c?.id);
    const practice=trainingChat===c?.id;
    bar.classList.toggle('hidden',!eligible(c)||(!game&&!practice));
    bar.replaceChildren();
    if(!game&&!practice)return;
    const pending=game?.status==='pending';
    const copy=el('div','pool-copy');
    copy.append(el('strong','',game ? t('Pool with {name}',{name:opponent(game)}) : t('Pool')));
    const detail=pending?t(game.seat?'Game invitation':'Waiting for reply'):game ?
      t(game.board.turn===game.seat?'Your turn':'Opponent’s turn'):t('Practice');
    copy.append(el('span','',game?mode(game)+' · '+detail:detail));
    if(pending)copy.lastElementChild.append(' · ',timeLeft(game));
    bar.append(el('span','pool-icon','🎱'),copy);
    if(pending&&!game.seat)bar.append(control('Cancel',()=>respond(game,'cancel'),'btn btn-secondary'));
    else if(pending)bar.append(control('View',()=>{dismissed.delete(game.code);showInvites();}));
    else bar.append(control('Resume',()=>open(c,game),'pool-resume'));
  }
  async function respond(g,action,hero) {
    const next=await api('invites/'+g.code+'/'+action,{hero});
    if(action==='accept'){
      games.close(true);
      if(session)close(true);
      if(chat()?.id!==next.chatId)await bridge().openChatFromPush(next.chatId);
      if(chat()?.id===next.chatId)open(chat(),next);
    }
    await sync();
  }
  function showInvites(){
    const saved=new Map(Array.from(invites.querySelectorAll('select')).map(s=>[s.dataset.id,s.value]));
    invites.replaceChildren();
    for(const id of dismissed)if(!incoming.some(g=>g.code===id))dismissed.delete(id);
    for(const g of incoming){
      if(dismissed.has(g.code))continue;
      const card=el('section','pool-card');
      card.setAttribute('role','alertdialog');
      const title=t(g.rematch?'{name} offers a rematch':'{name} invites you to play pool',{name:opponent(g)});
      card.setAttribute('aria-label',title);
      const caption=el('div','pool-caption');
      const hide=control('×',()=>{dismissed.add(g.code);showInvites();},'pool-dismiss');
      hide.setAttribute('aria-label',t('Minimize invitation'));
      caption.append(el('span','pool-icon','🎱'),el('strong','',title),hide);
      const detail=el('span','',mode(g)+' · '+arena(g)+' · ');
      detail.append(timeLeft(g));
      card.append(caption,detail);
      const select=el('select','pool-special');
      if(g.rules==='arcade'&&!g.rematch){
        select.dataset.id=g.code;
        select.setAttribute('aria-label',t('Signature move'));
        for(const [id,key] of Object.entries({kuzy:'Banana fountain',dron:'Burp vortex',max:'Triple volley'}))
          select.add(new Option(t(key),id));
        select.value=saved.get(g.code)||'kuzy';
        card.append(select);
      }
      const actions=el('div','pool-choices');
      actions.append(control('Accept',()=>respond(g,'accept',select.value||'kuzy')),control('Decline',()=>respond(g,'decline'),'btn btn-secondary'));
      card.append(actions);invites.append(card);
    }
  }
  function close(fromBack=false) {
    if(!session)return;
    clearTimeout(session.loading);
    if(document.fullscreenElement===session.frame) document.exitFullscreen().catch(()=>{});
    if(session.restoreApp)app.inert=false;
    session=null;
    screen.classList.add('hidden');
    screen.replaceChildren();
    games.poolClosed();
    document.body.append(games.alerts);
    if(!fromBack && history.state?.pool){skipBack=true;history.back();}
    bridge().recoverChatViewportLayout({reason:'pool'});
    bridge().refreshPoolChat();
    render();
  }
  function open(c,room) {
    if(!eligible(c)||session||games.visible())return;
    bridge().closeChatHeaderActions();
    bridge().dismissMobileComposer?.({reason:'pool'});
    const frame=el('iframe','pool-frame');
    frame.title=t('Pool');
    frame.allowFullscreen=true;
    const active=session={frame,chat:c,game:room?.code,room,restoreApp:app&&!app.inert};
    // Delayed composer focus must not take keyboard input from the table.
    if(active.restoreApp)app.inert=true;
    screen.classList.remove('hidden');
    const loading=control('Return to chat',()=>close(),'pool-loading');
    screen.replaceChildren(frame,loading,games.alerts);
    active.loading=setTimeout(()=>{
      if(session===active){close();toast(t('Connection interrupted'));}
    },20000);
    if(history.state?.games||history.state?.pool)history.replaceState({pool:true},'',location.href);
    else history.pushState({...history.state,pool:true},'',location.href);
    games.poolOpened(frame);
    frame.src='/billiards/index.html?v=14';
    frame.focus();
    active.context=Promise.all([api('profile'),api('stats'),room?api('games/'+room.code):null]).catch(e=>{
      if(session===active){close();report(e);}
      return null;
    });
  }
  function launch(){
    const c=chat();
    if(!eligible(c))return;
    if(current?.chatId===c.id && current.status==='pending'){bridge().closeChatHeaderActions();render();return;}
    if(current && current.chatId!==c.id){
      bridge().closeChatHeaderActions();
      const message=current.status==='pending'?'Waiting for a reply from “{name}”':'You are already playing pool with “{name}”';
      toast(t(message,{name:opponent(current)}));
      return;
    }
    open(c,current);
  }
  button.addEventListener('click',()=>{if(eligible(chat()))games.catalog(chat());});
  function apply(room) {
    if(!session||session.game!==room.code)return;
    if(session.room && room.revision<session.room.revision)return;
    session.room=room;
    post('room',{room});
  }
  async function sync() {
    if(!me())return;
    const n=++seq;
    try{
      const data=await api('state');
      if(n!==seq||!data)return;
      current=data.current;incoming=data.incoming;
      clearTimeout(timer);
      const pending=[current,...incoming].filter(g=>g?.expires);
      clearInterval(countdown);
      if(pending.length){
        for(const game of pending) game.deadline=Date.now()+game.expires-game.now;
        timer=setTimeout(sync,Math.max(300,Math.min(...pending.map(g=>g.expires-g.now))+120));
        countdown=setInterval(()=>document.querySelectorAll('.pool-timer').forEach(tick),1000);
      }
      if(current?.status==='active')apply(current);
      if(session?.game && session.game!==current?.code && session.room?.status==='active'){
        const s=session;
        const ended=await api('games/'+s.game).catch(()=>null);
        if(session===s){
          if(ended?.status==='finished')apply(ended);
          else close();
        }
      }
      if(n!==seq)return;
      showInvites();render();unread();
      const indicators=[current?.chatId,current?.status,...incoming.map(g=>g.chatId)].join();
      if(previousIndicators!==indicators){previousIndicators=indicators;bridge().refreshPoolChat(false);}
    }catch(e){
      if(n===seq){clearTimeout(timer);timer=setTimeout(sync,5000);}
    }
  }
  function update(msg) {
    const {event,actor,gameId,chatId}=msg;
    const g=[current,...incoming,session?.room].find(g=>g?.code===gameId);
    if((event==='ended'||event==='unavailable') && session?.game===gameId)close();
    if(event==='accepted' && current?.code===gameId && current.status==='pending' && chat()?.id===chatId && !session && !games.visible() && !document.hidden){
      sync().then(()=>{if(current?.code===gameId && current.status==='active' && chat()?.id===chatId)open(chat(),current);});
      return;
    }
    if(!msg.solo && ['ended','declined','accepted','expired','cancelled','busy','unavailable','turn','finished'].includes(event)
       && (actor!==me()?.id||event==='turn') && !(event==='turn' && (session || g?.bot || actor===me()?.id))
       && !(event==='finished' && session)){
      toast(t('pool_'+event,{name:g?opponent(g):t('Opponent')}));
    }
    void sync();
  }
  async function rpc(s,kind,body) {
    let room;
    if(kind==='refreshProfile')return api('profile');
    if(kind==='profile')return api('profile',body);
    if(kind==='start'){
      const solo=s.chat.type==='notes'||Number(s.chat.is_notes)===1;
      room=await api(solo?'solo':'invites',{...body,chatId:s.chat.id});
    }else if(kind==='action' && s.game){
      room=await api('games/'+s.game+'/actions',body);
    }else throw new Error('Invalid game action');
    if(session===s){
      if(room.status==='pending'||room.status==='closed'){close();}
      else {s.game=room.code;apply(room);}
    }
    void sync();
    return room;
  }
  window.addEventListener('message',async e=>{
    const s=session, m=e.data;
    if(!s||e.origin!==location.origin||e.source!==s.frame.contentWindow||m?.channel!=='bz-pool')return;
    if(m.type==='mounted'){
      screen.querySelector('.pool-loading')?.remove();
      clearTimeout(s.loading);
      s.frame.focus({preventScroll:true});
      return;
    }
    if(m.type==='ready'){
      const ctx=await s.context;
      if(!ctx||session!==s)return;
      const [profile,stats,fresh]=ctx;
      if(fresh){
        if(fresh.status==='closed'){close();void sync();return;}
        if(fresh.revision>=s.room.revision)s.room=fresh;
      }
      post('init',{profile,stats,room:s.room,player:me(),peer:s.chat.private_user||null,
        aim:s.game && aim?.code===s.game && aim.revision===s.room.revision?aim.controls:null,
        language:window.BananzaI18n.getLanguage(),count:s.chat.unread_count||0,practice:trainingChat===s.chat.id?practiceState:null});
      return;
    }
    if(m.type==='minimize'){
      aim=m.aim;
      if(m.practice){trainingChat=s.chat.id;practiceState=m.practice;}
      else if(trainingChat===s.chat.id)trainingChat=null;
      close();return;
    }
    if(m.type==='backHandled'){history.pushState({...history.state,pool:true},'',location.href);return;}
    if(m.type==='rpc'){
      try{
        const result=await rpc(s,m.kind,m.body);
        if(session===s)post('reply',{id:m.id,result});
      }catch(e){
        if(session===s)post('reply',{id:m.id,error:t(e.serverError||e.message)});
        void sync();
      }
    }
  });
  window.addEventListener('popstate',e=>{
    if(skipBack){skipBack=false;e.stopImmediatePropagation();return;}
    if(session){
      e.stopImmediatePropagation();
      if(session.frame.contentDocument?.querySelector('[role=dialog]'))post('back',{fromHistory:true});
      else close(true);
    }
  },true);
  window.addEventListener('keydown',e=>{
    if(session && e.key==='Escape'){
      e.stopImmediatePropagation();
      if(screen.querySelector('.pool-loading'))close();
      else post('back');
    }
  },true);
  function init(){
    if(started||!me())return;
    started=true;render();void sync();
    bridge().onLanguageChange(()=>{render();showInvites();post('language',{language:window.BananzaI18n.getLanguage()});});
    window.addEventListener('online',sync);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync();});
  }
  function removed(id){
    if(covers(id))close();
    if(chatStatus(id))void sync();
  }
  window.BananzaBilliards={launch,close,playing:()=>!!session,current:()=>current,onChatChanged:render,chatStatus,covers,unread,update,sync,removed};
  window.addEventListener('bananza:ready',init);
  init();
})();
