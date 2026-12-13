import { host,bindGame,rpc,saveProgress,type Table } from './host';
import { BallMotion, recordImpact, type Impact } from './table-effects';
import { drillFeedback, drillPassed, superDrill } from './super-drills';
import { superVisual } from './super-physics';
import { clamp, copySetup, defaultSetup, herringMount, selectableBalls, isSuper, needsSetup, railMount, setupProblem, type SuperId, type SuperSetup } from './super-shots';
import { BONUS_COST, FLUSH_COST, canCatch, canUseMove, dayKey, emptyIntent, GOAL_POCKET, goalieAt, intentError, renderEffects, validDay, type Challenge, type Intent, type Special } from './arcade';
import { collectRack, equip, freshProfile, loadProfile, PROFILE_KEY, recordChallenge, recordMatch, type ArcadeProfile, type Good } from './arcade-profile';
import { cueTiming } from './cue-stroke';
import { ClubAudio } from './club-audio';
import type { MusicScene } from './soundtrack';
import { arcadeBoard, challengeBoard, playShot, shotGuide, canPlace, onBlack, other, POCKETS, R, rack, resolveShot, shotProblem, startShot, step, STEP, targets } from './pool';
import type { Ball, Level, Match, Point, Seat, Shot, Simulation, Theme } from './pool';
import type { RoomView } from './rooms';
import { chooseShot } from './opponent';
import type { TableModel } from './table-art';
import { AIMING_REACH, aimingCue, createCueStroke, sampleCueStroke, type CueStroke } from './cue-stroke';
import { HEROES, isHero, nextHero, type Hero } from './heroes';
import { SWIPE, isSwipeSensitivity } from './swipe';
import { fineAimTurn } from './fine-aim';
import { AIM_REFERENCE } from './aim-ray';
import { TABLES,solutionShot } from './school-tables';
import { advanceSchool,firstLocked,schoolAction,startTable,type Attempt,type SchoolAction } from './school';
import { LESSONS } from './pool-school';

export type Dialog = '' | 'rules' | 'settings' | 'online' | 'leave' | 'restart' | 'spin' | 'arcade' | 'special' | 'shop' | 'setup' | 'options' | 'profile' | 'school' | 'intro' | 'tutor' | 'supers';
export type Prefs = {theme:Theme;level:Level;sound:boolean;music:boolean;guide:boolean;effects:boolean;holdPower:boolean;swipeSensitivity:number;name:string;hero:Hero|null;rules:'classic'|'arcade'};
const defaults:Prefs={theme:'emerald',level:'club',sound:true,music:true,guide:true,effects:true,holdPower:false,swipeSensitivity:SWIPE.defaultValue,name:'',hero:null,rules:'arcade'};
type Run = {
  impacts: Impact[];
  motion?: BallMotion;
  before: Match; shot: Shot; stroke: CueStroke; impactAt: number; sinceImpact: number;
  sim: Simulation | null; result?: Match; id?: string;
};
const emptySpin=()=>({x:0,y:0});
const HOLD_DELAY_MS = 300;
const HOLD_STEP_PIXELS = 1.5;
const SWIPE_PIXELS_PER_RADIAN = 180;
// The handle is behind the cue ball. Moving it right rotates the shot counterclockwise.
const HANDLE_TURN = { left: 1, right: -1 } as const;
const POWER_SWEEP_MS = 1200;
type ChargeInput = number | 'Space' | 'Enter' | 'assistive';
function chargePower(elapsed: number) {
  const phase = Math.max(0,elapsed) % (2 * POWER_SWEEP_MS) / POWER_SWEEP_MS;
  return Math.round(4 + 96 * (1 - Math.abs(phase - 1))) / 100;
}
function read<T>(key:string,store:Storage):T|null {try{return JSON.parse(store.getItem(key)??'null');}catch{return null;}}
function save(key:string,value:unknown,store:Storage) {try{store.setItem(key,JSON.stringify(value));}catch{/* Storage is optional for playing. */}}
function unique() {return Array.from(crypto.getRandomValues(new Uint8Array(20)),n=>n.toString(16).padStart(2,'0')).join('');}
const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
export class ClubGame {
  profile=freshProfile();
  home=true;
  school:Attempt|null=null;
  demo:{saved:{board:Match;angle:number;power:number;spin:Point;called:number|null};waiting:boolean}|null=null;
  drill:{id:SuperId;task:string;outcome:{passed:boolean;text:string}|null}|null=null;
  draft:{id:SuperId;setup:SuperSetup;slot:number}|null=null;
  private draggedMarkSlot=0;
  get training(){return !!(this.school||this.drill);}
  private beforeSchool:{board:Match;power:number;angle:number;called:number|null;spin:Point;placing:boolean;placement:Point|null}|null=null;
  private beforeRoom:Match|null=null;
  private started=new Set<Prefs['rules']>();
  private pausedKeeper=0;
  pickingBonus=false;
  onlineRules:'classic'|'arcade'='arcade';
  private keeperEpoch=0;
  private lastVoice='';
  private storageUpdate=(e:StorageEvent)=>{if(e.key===PROFILE_KEY){this.profile=loadProfile()??this.profile;this.refresh();}};
  prefs:Prefs={...defaults};
  board=rack(218);
  solo:Match=this.board;
  room:RoomView|null=null;
  dialog:Dialog='';
  levelMenu=false;
  linkError='';
  joinInput='';
  notice='';
  noticeEnd=0;
  pending=false;
  connection='';
  angle=0;
  power=.76;
  private lastChargePower:number|null=null;
  private charge:{input:ChargeInput;started:number;power:number}|null=null;
  private gesture:{pointer:number;start:Point;angle:number;moved:boolean;tapTarget:boolean;positioning:boolean}|null=null;
  spin=emptySpin();
  called:number|null=null;
  placing=false;
  placement:Point|null=null;
  run:Run|null=null;
  paints=1;
  tableScale=1; // CSS pixels per table unit, supplied by the canvas camera.
  listen:()=>void=()=>{};
  audio=new ClubAudio();
  private token='';
  private resume:Record<string,{token:string;until:number}>={};
  private live=false;
  private generation=0;
  private polling=false;
  private nextPoll=0;
  private seenReplay='';
  private thinkAt=0;
  private botPlan:Shot|null=null;
  private botFireAt=0;
  private turnButton: { pointer: number; started: number; direction: -1 | 1; precise: boolean; travel: number } | null = null;
  constructor(){this.aimDefault();}
  refresh(){
    this.audio.setScene(this.musicScene);
    this.paints++;
    this.listen();
  }
  get musicScene():MusicScene {return this.home ? 'menu' : this.theme;}
  get seat():Seat{return this.room?.seat??0;}
  get theme():Theme{
    if(host&&this.school)return (['emerald','midnight','midnight','garnet','garnet','garnet'] as Theme[])[Math.floor(this.school.index/6)];
    return this.room?.theme??this.prefs.theme;
  }
  get mine(){return this.board.turn===this.seat && (!this.room || this.room.paired && this.room.departed===null);}
  get canAct(){return !this.home && !this.demo && !this.school?.outcome && !this.drill?.outcome && this.mine && this.board.winner===null && !this.run && !this.pending;}
  get charging(){return this.charge!==null;}
  get shotPower(){return this.prefs.holdPower ? this.charge?.power??this.lastChargePower??this.power : this.power;}
  private get canCharge(){
    return this.prefs.holdPower && this.canAct && !this.dialog && !this.placing && !this.draft && !this.pickingBonus &&
      !globalThis.document?.hidden && (!this.needsPocket || this.called!==null);
  }
  get hasResume(){return this.board.winner===null && (!!this.board.challenge||this.started.has(this.board.arcade?'arcade':'classic'));}
  canResumeRules(rules:Prefs['rules']){
    const table=!!this.solo.arcade===(rules==='arcade')?this.solo:this.savedSolo(rules);
    return !!table && table.winner===null && this.started.has(rules);
  }
  get needsPocket(){return !this.board.challenge && this.board.winner===null && onBlack(this.board);}
  heroAt(seat:Seat):Hero {
    if(this.room)return this.room.heroes?.[seat] ?? (seat===0?'kuzy':'dron');
    const player=this.prefs.hero??'kuzy';
    return seat===0?player:nextHero(player);
  }
  get opponentName(){return this.room ? this.room.names[other(this.seat)] : HEROES[this.heroAt(other(this.seat))].name;}
  pickHero(hero:Hero){
    if(this.board.arcade && (this.run || this.board.arcade.intent.special && this.board.turn===this.seat)){this.tell('Сначала завершите или снимите спецудар');return;}
    if(this.room) {
      if(!this.pending && this.room.departed===null)void this.action('hero',{hero});
    } else this.setPref('hero',hero);
  }
  get visibleBalls():Ball[] {
    if(this.run?.sim)return this.run.sim.balls;
    const place = this.run ? this.run.shot.place : this.placement;
    if(place)return this.board.balls.map(b=>b.id===0?{...b,...place}:b);
    return this.board.balls;
  }
  receive(data:Table){
    if(!this.live||data.status==='closed'||data.status==='pending')return;
    const entering=this.room?.code!==data.code;
    if(entering){this.dialog='';this.home=false;this.room=null;this.run=null;this.seenReplay='';}
    this.applyRoom(data,entering);
  }
  async start(body:object){
    if(this.pending)return;
    this.pending=true;this.linkError='';this.refresh();
    try{this.receive(await rpc<Table>('start',body));}
    catch(e){this.linkError=(e as Error).message;}
    finally{this.pending=false;this.refresh();}
  }
  mount() {
    if(host){
      bindGame(this);
      this.live=true;this.profile=host.profile;
      Object.assign(this.prefs,host.profile.prefs);
      this.audio.setEnabled(this.prefs.sound);this.audio.setMusicEnabled(this.prefs.music);
      const p=host.practice;
      if(host.room){
        this.receive(host.room);
        if(this.canAct&&host.aim)Object.assign(this,host.aim);
      }
      else if(p?.lesson!==undefined&&p.lesson===this.profile.attempt?.index){
        this.enterSchool(this.profile.attempt);
        if(p.version===this.profile.schoolVersion&&p.aim){
          const {power,angle,spin,called,draft}=p.aim;
          Object.assign(this,{power,angle,spin,called,draft});
          if(this.board.arcade&&p.intent)this.board={...this.board,arcade:{...this.board.arcade,intent:p.intent}};
        }
      }
      else if(isSuper(p?.drill))this.startDrill(p!.drill as SuperId);
      else if(p?.kind==='goalie'||p?.kind==='lilac')this.startChallenge(p.kind,dayKey(),undefined,true);
      this.refresh();return;
    }
    this.live=true;
    this.home=true;this.started.clear();
    try {
      const p=read<Partial<Prefs>>('luza.prefs.1',localStorage);
      if(p) this.prefs={
        theme:['midnight','garnet'].includes(String(p.theme))?p.theme!:defaults.theme,
        level:['easy','pro'].includes(String(p.level))?p.level!:defaults.level,
        swipeSensitivity:isSwipeSensitivity(p.swipeSensitivity)?p.swipeSensitivity:defaults.swipeSensitivity,
        name:typeof p.name==='string'?p.name.slice(0,20):'',
        sound:p.sound!==false, music:typeof p.music==='boolean'?p.music:p.sound!==false,
        guide:p.guide!==false, effects:p.effects!==false, holdPower:p.holdPower===true, hero:isHero(p.hero)?p.hero:null, rules:p.rules==='classic'?'classic':'arcade',
      };
      const legacy=read<Match>('luza.solo.2',localStorage);
      if(legacy && !p?.rules)this.prefs.rules='classic';
      const launch=new URL(location.href).searchParams.get('mode');
      if(launch==='arcade'||launch==='classic')this.prefs.rules=launch;
      for(const rules of ['classic','arcade'] as const){
        const stored=this.savedSolo(rules);
        if(stored && (stored.shots>0||stored.rack>1||read<boolean>('bh.pool.started.'+rules,localStorage)))this.started.add(rules);
      }
      this.board=this.loadSolo(this.prefs.rules);
      this.solo=this.board;
      this.profile=loadProfile()??freshProfile();
      this.onlineRules=this.prefs.rules;
      const params=new URL(location.href).searchParams;
      const active=read<Match>('bh.pool.challenge.1',localStorage);
      if(!params.has('room')){
        const requested=params.get('challenge');
        if(requested==='lilac'||requested==='goalie'){
          const supplied=params.get('day'),day=validDay(supplied)?supplied:dayKey(),goal=params.has('target')?Number(params.get('target')):NaN;
          this.board=this.savedChallenge(requested,day)??challengeBoard(requested,day);
          if(Number.isInteger(goal)&&goal>=0&&goal<=18)this.board.challenge!.bestTarget=goal;
          this.home=false;this.rememberSolo();
        }else if(launch==='arcade'||launch==='classic'){
          this.home=false;this.markStarted(launch);this.clearActiveChallenge();this.rememberSolo();
        }else if(active?.challenge&&Array.isArray(active.balls)){
          if(active.winner===null)this.board=active;
          else {const challenge=active.challenge;this.updateProfile(p=>recordChallenge(p,challenge));this.clearActiveChallenge();}
        }
      }else if(active?.challenge && active.winner===null && Array.isArray(active.balls))this.board=active;
    } catch {this.board=this.solo=arcadeBoard(randomSeed());}
    if(typeof window!=='undefined')window.addEventListener('storage',this.storageUpdate);
    try {
      this.token=read<string>('luza.player.1',sessionStorage)||unique();
      save('luza.player.1',this.token,sessionStorage);
    } catch {this.token=unique();}
    this.audio.setEnabled(this.prefs.sound);this.audio.setMusicEnabled(this.prefs.music);this.prepareTurn();this.recordBoard();
    const code=new URL(location.href).searchParams.get('room')?.toUpperCase();
    try {
      const known=read<typeof this.resume>('luza.return.1',localStorage) || {};
      this.resume=Object.fromEntries(Object.entries(known).filter(([,v])=>v?.until>Date.now()).slice(-24));
      if(code){
        const tab=read<{code:string;token:string}>('luza.seat.1',sessionStorage);
        const saved=tab?.code===code?tab.token:this.resume[code]?.token;
        if(saved)this.token=saved;
      }
    } catch {this.resume={};}
    const practice=new URL(location.href).searchParams.get('practice');
    if(!code&&practice==='supers'){this.home=true;this.dialog='supers';}
    else if(!code&&isSuper(practice)){this.home=true;this.startDrill(practice);}
    if(code){this.dialog='online';this.joinInput=code;if(/^https?:$/.test(new URL(location.href).protocol))void this.enter('join');}
    this.refresh();
  }
  stop(){if(typeof window!=='undefined')window.removeEventListener('storage',this.storageUpdate);this.resetControls();this.live=false;this.generation++;this.run=null;this.pending=false;this.polling=false;this.audio.dispose();}
  setPref<K extends keyof Prefs>(key:K,value:Prefs[K]) {
    if(key==='holdPower')this.resetControls();
    this.prefs={...this.prefs,[key]:value};
    if(host)void saveProgress(this,'prefs',{prefs:this.prefs}).catch(e=>this.tell(e.message));
    else try{save('luza.prefs.1',this.prefs,localStorage);}catch{}
    if(key==='sound')this.audio.setEnabled(this.prefs.sound);
    if(key==='music')this.audio.setMusicEnabled(this.prefs.music);
    this.refresh();
  }
  themePick(theme:Theme) {
    if(!this.room) {this.setPref('theme',theme);return;}
    if(this.room.seat!==0){this.tell('Арену выбирает создатель комнаты');return;}
    if(this.pending)return;
    void this.action('theme',{theme});
  }
  setDialog(dialog:Dialog) {
    this.resetControls();
    if(!dialog && this.home && this.dialog==='supers')this.setPlayUrl();
    if(dialog)this.draft=null;
    if(!dialog && this.home && this.dialog==='online' && !this.room)this.updateUrl('');
    this.dialog=dialog;this.linkError='';this.levelMenu=false;this.refresh();
  }
  tell(text:string){this.notice=text;this.noticeEnd=performance.now()+3800;this.refresh();}
  setLevel(level:Level){this.levelMenu=false;this.botPlan=null;this.setPref('level',level);}
  setPower(n:number){this.power=Math.max(.04,Math.min(1,n));this.refresh();}
  startCharge(input:ChargeInput,now=performance.now()){
    if(!this.canCharge || this.charge)return false;
    this.cancelGesture();
    this.releaseTurn();
    this.audio.unlock();
    this.charge={input,started:now,power:chargePower(0)};
    this.refresh();
    return true;
  }
  releaseCharge(input:ChargeInput,now=performance.now()){
    const hold=this.charge;
    if(!hold || hold.input!==input)return false;
    this.charge=null;
    if(this.canCharge){
      this.lastChargePower=chargePower(now-hold.started);
      this.shoot();
    }else this.refresh();
    return true;
  }
  cancelCharge(input?:ChargeInput){
    if(!this.charge || (input!==undefined && input!==this.charge.input))return;
    this.charge=null;
    this.refresh();
  }
  private advanceCharge(now:number){
    const hold=this.charge;
    if(!hold)return;
    if(!this.canCharge){this.cancelCharge();return;}
    const power=chargePower(now-hold.started);
    if(power!==hold.power){hold.power=power;this.refresh();}
  }
  resetControls(){
    this.cancelGesture();
    this.releaseTurn();
    this.cancelCharge();
  }
  setSpin(x:number,y:number){const d=Math.max(1,Math.hypot(x,y));this.spin={x:x/d,y:y/d};this.refresh();}
  aimDefault() {
    const cue=this.placement??this.board.balls[0];
    const candidates=targets(this.board);
    const target=this.board.opening?this.board.balls[1]:candidates.sort((a,b)=>Math.hypot(a.x-cue.x,a.y-cue.y)-Math.hypot(b.x-cue.x,b.y-cue.y))[0];
    if(target)this.angle=Math.atan2(target.y-cue.y,target.x-cue.x);
  }
  private prepareTurn(){
    this.resetControls();
    this.audio.stopResult();
    this.lastChargePower=null;
    this.draft=null;this.pickingBonus=false;this.keeperEpoch=performance.now();
    this.placement=null;this.placing=this.board.inHand && this.mine && this.board.winner===null;
    this.called=null;this.spin=emptySpin();this.botPlan=null;this.thinkAt=performance.now()+800;
    this.aimDefault();
  }
  private touchesObjectBall(p:Point){
    return this.board.balls.some(b=>b.id!==0 && !b.pocketed && Math.hypot(b.x-p.x,b.y-p.y)<=R*1.25);
  }
  startGesture(pointer:number,screen:Point,world:Point){
    if(!this.canAct || this.dialog || this.charging || this.gesture)return false;
    this.releaseTurn();
    const positioning=!!(this.placing || this.draft || this.pickingBonus);
    const tapTarget=this.touchesObjectBall(world) || POCKETS.some(p=>Math.hypot(p.x-world.x,p.y-world.y)<24);
    this.gesture={pointer,start:screen,angle:this.angle,moved:false,tapTarget,positioning};
    if(positioning)this.point(world,true);
    return true;
  }
  moveGesture(pointer:number,screen:Point,world:Point){
    const drag=this.gesture;
    if(!drag || drag.pointer!==pointer)return;
    if(!this.canAct || this.dialog){this.cancelGesture();return;}
    if(drag.positioning){
      if(this.placing || this.draft || this.pickingBonus)this.point(world);
      return;
    }
    const dx=screen.x-drag.start.x,dy=screen.y-drag.start.y;
    // Allow finger jitter when tapping a target. On the cloth even a one-pixel swipe turns the cue.
    if(!drag.moved && ((dx===0 && dy===0) || (drag.tapTarget && Math.hypot(dx,dy)<3)))return;
    drag.moved=true;
    const angle=drag.angle + dx*HANDLE_TURN.right/SWIPE_PIXELS_PER_RADIAN*(this.prefs.swipeSensitivity/100);
    if(this.angle!==angle){this.angle=angle;this.paints++;}
  }
  endGesture(pointer:number,screen:Point,world:Point){
    if(this.gesture?.pointer!==pointer)return;
    this.moveGesture(pointer,screen,world);
    const drag=this.gesture;
    this.gesture=null;
    if(drag && !drag.positioning && !drag.moved)this.point(world,true);
  }
  cancelGesture(pointer?:number){
    if(pointer===undefined || this.gesture?.pointer===pointer)this.gesture=null;
  }
  point(p:Point,firstTouch=false) {
    if(!this.canAct)return;
    this.releaseTurn();
    if(this.draft){
      const {id,setup}=this.draft;
      // Only a tap near a visible setup marker snaps. The player still places
      // each marker, chooses the rotation, spin, power and takes the shot.
      const target=this.school?.hint===2&&this.objective?.move===id?this.objective.setup:undefined;
      const marker=target?.points?.[firstTouch?this.draft.slot:this.draggedMarkSlot]??target;
      if(marker?.y!=null&&Math.hypot((marker.x??p.x)-p.x,marker.y-p.y)<18)p={x:marker.x??p.x,y:marker.y};
      if(id==='prapor'||id==='sausage'){
        if(!firstTouch)return;
        const closest=this.markBalls.reduce<Ball|undefined>((best,b)=>
          !best||Math.hypot(b.x-p.x,b.y-p.y)<Math.hypot(best.x-p.x,best.y-p.y)?b:best,undefined);
        if(closest&&Math.hypot(closest.x-p.x,closest.y-p.y)<27)this.markBall(closest.id);
        return;
      }
      if(id==='domino'){
        if(firstTouch)this.draggedMarkSlot=this.draft.slot;
        const points=[...(setup.points??[])],i=this.draggedMarkSlot;
        points[i]={x:clamp(p.x,18,982),y:clamp(p.y,18,482)};
        this.draft.setup={points};this.draft.slot=Math.min(points.length,2);
      }
      else if(id==='kick')this.draft.setup={...setup,x:clamp(p.x,18,982),y:clamp(p.y,18,482)};
      else if(id==='herring')this.draft.setup=herringMount(p,setup.length!);
      else if(id==='portal')this.draft.setup={y:clamp(p.y,82,418)};
      else if(id==='sign')this.draft.setup={...setup,x:clamp(p.x,18,982),y:clamp(p.y,18,482)};
      else if(id==='flush'){
        const next=railMount(p),old=railMount({x:setup.x!,y:setup.y!});
        this.draft.setup=next.angle===old.angle?{...next,angle:setup.angle}:next;
      }
      else {const i=POCKETS.findIndex(k=>Math.hypot(k.x-p.x,k.y-p.y)<45);if(i>=0)this.draft.setup={pocket:i};}
      this.refresh();return;
    }
    if(this.placing) {
      if(canPlace(this.board.balls,p)){this.placement=p;this.refresh();}
      return;
    }
    if(canCatch(this.board) && (this.pickingBonus||firstTouch)){
      const index=POCKETS.findIndex(k=>Math.hypot(k.x-p.x,k.y-p.y)<(this.pickingBonus?43:21));
      if(index>=0){this.callPocket(index);return;}
      if(this.pickingBonus)return;
    }
    if(this.needsPocket && this.called === null) {
      const near=POCKETS.findIndex(k=>Math.hypot(k.x-p.x,k.y-p.y)<42);
      if(near>=0){this.called=near;this.refresh();return;}
    }
    const cue=this.placement??this.board.balls[0];
    if(firstTouch){
      const dx=p.x-cue.x,dy=p.y-cue.y,ux=Math.cos(this.angle),uy=Math.sin(this.angle);
      const along=dx*ux+dy*uy,across=dy*ux-dx*uy,padding=Math.max(R*1.6,12/this.tableScale);
      if(along>=-AIMING_REACH-padding && along<=R && Math.abs(across)<=padding && !this.touchesObjectBall(p))return;
    }
    if(Math.hypot(p.x-cue.x,p.y-cue.y)>3){this.angle=Math.atan2(p.y-cue.y,p.x-cue.x);
      if(this.school?.hint===2){
        const guide=solutionShot(this.school.index,this.board);
        if(Math.cos(guide.angle-this.angle)>Math.cos(.015))this.angle=guide.angle;
      }
      this.refresh();}
  }
  private nudge(direction: -1 | 1, precise: boolean, heldSteps=0) {
    const sign = direction < 0 ? HANDLE_TURN.left : HANDLE_TURN.right;
    const scale = this.tableScale * (globalThis.visualViewport?.scale || 1);
    let step: number;
    if (heldSteps > 0 && !precise) {
      // Continuous rotation stays independent of which ball the guide hits.
      step = sign * heldSteps * HOLD_STEP_PIXELS / (AIM_REFERENCE * scale);
    } else {
      // A single press moves the projected guide by one native pixel.
      const pixels = precise ? (heldSteps || 1) * .25 : 1;
      const travel = pixels / (scale * (globalThis.devicePixelRatio || 1));
      const cue = this.placement ?? this.board.balls[0];
      const selected = this.selectedShot();
      step = fineAimTurn(this.board.balls, cue, this.angle, sign, travel,
        (balls,p,angle)=>shotGuide(this.board,{...selected,angle},balls,p,true));
    }
    this.angle += step;
    this.paints++;
    return step;
  }
  fine(direction: -1 | 1, precise=false, repeat=false) {
    if (!this.canAct || this.placing || this.draft || this.dialog || this.charging || this.gesture) return 0;
    this.releaseTurn();
    return this.nudge(direction, precise, repeat ? 1 : 0);
  }
  pressTurn(direction: -1 | 1, pointer: number, precise=false) {
    if (this.turnButton) return;
    const step = this.fine(direction, precise);
    if (step) this.turnButton = { pointer, started:performance.now(), direction, precise, travel:0 };
  }
  releaseTurn(pointer?: number) {
    if (pointer === undefined || this.turnButton?.pointer === pointer) this.turnButton = null;
  }
  private advanceTurn(now: number) {
    const hold = this.turnButton;
    if (!hold) return;
    if (!this.canAct || this.placing || this.draft || this.dialog || document.hidden) { this.releaseTurn(); return; }
    const seconds = (now - hold.started - HOLD_DELAY_MS) / 1000;
    if (seconds <= 0) return;
    // Ramp from 12 to 60 continuous steps per second over the first second of a hold.
    const ramp = Math.min(seconds, 1);
    const steps = 12 * ramp + 24 * ramp * ramp + 60 * (seconds - ramp);
    // Discard a backlog after a stalled frame instead of catching up in one jump.
    const frameSteps = Math.min(steps - hold.travel, 6);
    if (frameSteps > 0) this.nudge(hold.direction, hold.precise, frameSteps);
    hold.travel = steps;
  }
  get intent(){return this.board.arcade?.intent??emptyIntent();}
  get keeperTime(){return Math.max(0,performance.now()-this.keeperEpoch)/1000;}
  private declare(value:Intent){
    if(!this.canAct || !this.board.arcade || intentError(this.board,value.special,value.pocket,this.heroAt(this.seat),value.setup))return;
    this.pickingBonus=false;
    if(this.room){void this.action('announce',value);return;}
    this.board={...this.board,arcade:{...this.board.arcade,intent:value}};
    this.voiceCall(this.board,value.pocket);this.rememberSolo();this.refresh();
  }
  private voiceCall(board:Match,pocket:number|null){
    if(pocket===null||!board.arcade)return;
    const id=[this.room?.code??'solo',board.arcade.key,board.rack,board.shots,board.turn,pocket].join('.');
    if(id===this.lastVoice)return;
    this.lastVoice=id;this.audio.arcade('lovi');
  }
  toggleSpecial(){this.selectMove(this.intent.special?null:this.heroAt(this.seat));}
  selectMove(special:Special|null){
    if(!this.canAct||special&&!canUseMove(this.board,special,this.heroAt(this.seat)))return;
    this.setDialog('');
    if(isSuper(special)&&needsSetup(special)){
      this.pickingBonus=false;
      this.draft={id:special,slot:0,setup:this.intent.special===special&&this.intent.setup?copySetup(this.intent.setup):defaultSetup(special,this.board)};
      this.draggedMarkSlot=0;
      this.refresh();return;
    }
    if(special==='dron'&&Math.abs(this.spin.x)<.08)this.setSpin(.66,0);
    this.draft=null;this.declare({special,pocket:this.intent.pocket});
  }
  get markBalls():Ball[]{
    const m=this.draft;
    if(!m||(m.id!=='sausage'&&m.id!=='prapor'))return [];
    return selectableBalls(this.board,m.id,m.slot===1?m.setup.ids?.[0]:undefined);
  }
  setMarkSlot(slot:number){
    const m=this.draft;if(!m)return;
    const count=m.setup.points?.length??m.setup.ids?.length??0;
    m.slot=clamp(slot,0,Math.min(count,m.id==='domino'?2:1));this.draggedMarkSlot=m.slot;this.refresh();
  }
  markBall(id:number){
    const m=this.draft;if(!m||!this.markBalls.some(b=>b.id===id))return;
    const ids=[...(m.setup.ids??[])];ids[m.slot]=id;
    if(m.id==='sausage'&&m.slot===0&&ids[1]!==undefined&&!selectableBalls(this.board,'sausage',id).some(b=>b.id===ids[1]))ids.splice(1);
    m.setup={ids};m.slot=m.id==='sausage'?1:0;this.refresh();
  }
  setPatchLength(length:number){
    const m=this.draft;if(m?.id!=='herring')return;
    m.setup=herringMount({x:m.setup.x!,y:m.setup.y!},clamp(length,60,180));this.refresh();
  }
  get markingPocket(){return this.draft?.id==='save'||this.draft?.id==='magnet';}
  rotateMark(angle:number){if(this.draft){this.draft.setup={...this.draft.setup,angle};this.refresh();}}
  cancelMark(){this.draft=null;this.refresh();}
  confirmMark(){
    if(!this.draft||!this.canAct)return;
    const {id:special,setup}=this.draft,issue=setupProblem(this.board,special,setup);
    if(issue){this.tell(issue);return;}
    this.draft=null;this.notice='';this.declare({special,pocket:this.intent.pocket,setup:copySetup(setup)});
  }
  selectBonus(){
    if(!canCatch(this.board)||!this.canAct)return;
    this.setDialog('');this.pickingBonus=true;this.refresh();
  }
  callPocket(i:number|null){
    if(!this.canAct)return;
    if(this.draft&&this.markingPocket&&i!==null){this.draft.setup={pocket:i};this.refresh();return;}
    if(!this.needsPocket&&canCatch(this.board)){this.declare({...this.intent,pocket:i});return;}
    this.called=i;this.refresh();
  }
  placeAgain(){if(this.canAct && this.board.inHand){this.resetControls();this.placing=true;this.refresh();}}
  private selectedShot(): Shot {
    const power=this.shotPower;
    return {angle:this.angle,power,spinX:this.spin.x,spinY:this.spin.y,called:this.called,
      ...(this.intent.special?{special:this.intent.special}:{}),...(this.intent.setup?{setup:this.intent.setup}:{}),...(this.intent.pocket!==null?{bonusPocket:this.intent.pocket}:{}),
      ...(this.profile.trail!=='none'?{trail:this.profile.trail}:{}),
      ...(this.board.challenge?.kind==='goalie'?{keeperTime:this.keeperTime+cueTiming(power).windup/1000}:{}),...(this.placement?{place:this.placement}:{})};
  }
  shoot(){
    if(!this.canAct || this.dialog || this.draft || this.pickingBonus || this.charging)return;
    this.cancelGesture();
    this.releaseTurn();
    this.audio.unlock();
    if(this.placing){this.placing=false;this.aimDefault();this.refresh();return;}
    const shot=this.selectedShot();
    const issue=shotProblem(this.board,shot);
    if(issue){this.tell(issue);return;}
    if(this.school)void this.schoolCommand('shot',this.school.index,shot);
    else if(this.room) void this.action('shoot',{shot});
    else if(host&&this.board.challenge){
      const before=this.board, {kind,day}=before.challenge!;
      this.pending=true;this.refresh();
      void saveProgress(this,'challenge',{kind,day,revision:before.shots,reset:!before.shots,shot})
        .then(p=>{if(p)this.begin(before,shot,undefined,p.challenges[kind]);})
        .catch(e=>this.tell(e.message)).finally(()=>{this.pending=false;this.refresh();});
    }else this.begin(this.board,shot);
  }
  private begin(before:Match,shot:Shot,sinceImpact?:number,result?:Match,id?:string) {
    this.resetControls();
    this.board=before;this.placement=null;this.placing=false;this.notice='';
    const origin = shot.place ?? before.balls[0];
    const stroke = createCueStroke(origin, shot, id !== undefined);
    const now = performance.now(), time = sinceImpact ?? -stroke.windup;
    if(!result && !this.room && !this.training){
      result=playShot(before,shot).state;
      // A reload in mid-stroke restores the accepted result, including a spent attempt.
      if(before.challenge)this.saveChallenge(result);
      else try{save(before.arcade?'bh.pool.solo.arcade.1':'luza.solo.2',result,localStorage);}catch{}
    }
    if(!this.room&&this.mine)shot={...shot,cue:this.profile.cue};
    this.voiceCall(before,shot.bonusPocket??null);
    this.run = {impacts:[], before, shot, stroke, impactAt: now - time, sinceImpact: time, sim: null, result, id};
    this.angle=shot.angle;this.called=shot.called??null;
    this.advanceStroke(this.run, time);
    this.refresh();
  }
  private advanceStroke(run:Run, sinceImpact:number) {
    run.sinceImpact = Math.max(run.sinceImpact, sinceImpact);
    if (run.sinceImpact < 0) return;
    if (!run.sim) {
      const sim = run.sim = startShot(run.before, run.shot);
      if (this.prefs.effects) {
        run.motion = new BallMotion();
        const {x,y,angle} = run.stroke;
        recordImpact(run.impacts,{kind:'cue',x,y,angle,strength:run.shot.power,time:0});
        sim.onImpact = (kind,x,y,angle,strength) => {
          recordImpact(run.impacts,{kind,x,y,angle,strength,time:sim.elapsed});
        };
      }
      if (!document.hidden && run.sinceImpact < 120){
        this.audio.cue(run.shot.power);if(run.shot.special==='dron')this.audio.arcade('vortex');
      }
    }
    const steps = Math.floor(run.sinceImpact / (1000 * STEP));
    const audible = !document.hidden && steps - run.sim.steps < 25;
    while (!run.sim.done && run.sim.steps < steps) {
      const triggered=run.sim.arc?.triggered,events=run.sim.super?.events??0;
      if (steps - run.sim.steps <= 2) run.motion?.capture(run.sim.balls);
      step(run.sim, audible ? (kind, strength, x, ballId) => {
        const pan=x/500-1;
        if(kind==='pocket'){
          const bonus=run.result?.arcade?.last;
          this.audio.pocket(strength,pan,ballId,!bonus?.split.includes(ballId!));
          if(bonus?.split.includes(ballId!))this.audio.arcade(bonus.split[0]===ballId?'pocketLow':'pocketHigh',pan);
          if(bonus?.caught===ballId && ballId!=null)this.audio.arcade('lovlyu',pan);
        }
        else this.audio[kind](strength,pan);
      } : undefined);
      const f=run.sim.super;
      if(audible&&f&&f.events>events)this.audio.super(f.kind,(f.pulses.at(-1)?.x??500)/500-1);
      const arc=run.sim.arc;
      if(audible && !triggered && arc?.triggered && arc.hero!=='dron')this.audio.arcade(arc.hero==='kuzy'?'fountain':'volley');
      if(arc && !arc.soundedWave && arc.bursts.some(b=>b.kind==='wave')){arc.soundedWave=true;if(audible)this.audio.arcade('gold');}
    }
  }
  private savedSolo(rules:Prefs['rules']):Match|null {
    try{
      const saved=read<Match>(rules==='arcade'?'bh.pool.solo.arcade.1':'luza.solo.2',localStorage);
      if(saved?.balls?.length===16 && Array.isArray(saved.scores)&&Array.isArray(saved.groups)&&!saved.challenge&&!!saved.arcade===(rules==='arcade'))return saved;
    }catch{}
    return null;
  }
  private loadSolo(rules:Prefs['rules']):Match {
    return this.savedSolo(rules)??(rules==='arcade'?arcadeBoard:rack)(randomSeed());
  }
  private markStarted(rules:Prefs['rules']){
    this.started.add(rules);
    try{save('bh.pool.started.'+rules,true,localStorage);}catch{}
  }
  private savedChallenge(kind:Challenge['kind'],day:string){
    if(host){const b=host.profile.challenges[kind];return b?.challenge?.day===day?b:null;}
    try {
      for(const key of ['bh.pool.challenge.1','bh.pool.challenge.'+kind]){
        const saved=read<Match>(key,localStorage);
        if(saved?.challenge?.kind===kind && saved.challenge.day===day && Array.isArray(saved.balls))return saved;
      }
    }catch{}
    return null;
  }
  private clearActiveChallenge(){if(host)return;try{localStorage.removeItem('bh.pool.challenge.1');}catch{}}
  private saveChallenge(board:Match){
    try{save('bh.pool.challenge.1',board,localStorage);save('bh.pool.challenge.'+board.challenge!.kind,board,localStorage);}catch{}
  }
  private rememberSolo() {
    if(host)return;
    if(this.training||this.room)return;
    if(this.board.challenge){this.saveChallenge(this.board);return;}
    this.solo=this.board;try{save(this.board.arcade?'bh.pool.solo.arcade.1':'luza.solo.2',this.solo,localStorage);}catch{}
  }
  private settle(quiet=false){
    const run=this.run;if(!run)return;
    if(this.drill){
      const sim=run.sim??startShot(run.before,run.shot);
      while(!sim.done)step(sim);
      const after=resolveShot(run.before,run.shot,sim);
      const passed=!after.inHand&&drillPassed(this.drill.id,sim);
      this.board={...run.before,balls:sim.balls};this.run=null;
      this.drill.outcome={passed,text:after.inHand?'Фол. '+after.note+'.':passed?drillFeedback[this.drill.id]:'Попробуйте ещё раз. '+this.drill.task};
      if(!quiet)this.audio.finish(passed);
      this.refresh();return;
    }
    if(this.school){
      this.run=null;
      if(this.demo){
        this.school=advanceSchool(this.school,run.shot,run.sim??undefined);
        this.board=this.school.board;
        if(this.school.outcome)this.endExample();
        else this.showDemoShot();
      }else{
        this.enterSchool(this.profile.attempt!);
        if(!quiet&&this.school.outcome)this.audio.finish(this.school.outcome.passed);
      }
      return;
    }
    if(run.result) this.board=run.result;
    else {
      const sim = run.sim ?? startShot(run.before, run.shot);
      while(!sim.done)step(sim);
      this.board=resolveShot(run.before,run.shot,sim);
    }
    this.run=null;this.prepareTurn();
    this.nextPoll=0;
    if(!this.room)this.rememberSolo();
    this.recordBoard();
    const bonus=this.board.arcade?.last;
    if(!quiet&&bonus){
      const seat=bonus.seat,old=run.before.arcade,now=this.board.arcade;
      const news:string[]=[];
      if(bonus.amount)news.push((bonus.split.length?'Банана-сплит! ':'Ловлю! ')+'+'+bonus.amount+' 🍌');
      if(seat===this.seat&&canCatch(this.board)&&this.board.turn===seat){
        if((old?.rackSlices?.[seat]??0)<BONUS_COST&&now?.rackSlices?.[seat]===BONUS_COST)news.push('+1 спецудар');
        if((old?.books?.[seat]??0)<FLUSH_COST&&now?.books?.[seat]===FLUSH_COST)news.push('Смыв готов');
      }
      if(bonus.returned&&seat===this.seat)news.push('Приём не сработал, заряд возвращён');
      if(news.length)this.tell(news.join(' · '));
    }
    if(!quiet && this.board.challenge?.kind==='goalie' && this.board.challenge.score>(run.before.challenge?.score??0))this.audio.arcade('goal');
    if(this.board.winner!==null&&!quiet)this.finishSound(this.board.winner===this.seat);
    this.refresh();
  }
  frame(now:number) {
    if(!this.live||this.home)return;
    this.advanceTurn(now);
    this.advanceCharge(now);
    if(this.board.challenge?.kind==='goalie'&&!this.run&&this.board.winner===null&&!this.dialog)this.paints++;
    if(this.notice && now>=this.noticeEnd){this.notice='';this.refresh();}
    if(host && (this.room as Table)?.bot && !this.mine && !this.pending && !this.run && this.board.winner===null && !document.hidden && now>=this.thinkAt){
      this.thinkAt=now+1800;void this.action('bot');
    }
    if(!host && this.room && !this.polling && !this.pending && now>=this.nextPoll) {
      const awaitingShot = this.room.paired && this.room.departed === null && !this.run && !this.mine && this.board.winner === null;
      this.nextPoll=now+(document.hidden?3000:awaitingShot?280:1000); void this.poll();
    }
    if(this.run) {
      const run=this.run, beforeContact = !run.sim;
      this.advanceStroke(run, now - run.impactAt);
      if(run.sim?.done)this.settle();
      else if(beforeContact && run.sim)this.refresh();
      else this.paints++;
    } else if(!this.training && !this.room && this.board.winner===null && !this.mine && !this.dialog && !document.hidden) {
      if(this.botPlan && now>=this.botFireAt){const shot=this.botPlan;this.botPlan=null;this.begin(this.board,shot);}
      else if(!this.botPlan && now>=this.thinkAt){
        this.botPlan=chooseShot(this.board,this.prefs.level,Math.random,this.heroAt(this.board.turn));this.voiceCall(this.board,this.botPlan.bonusPocket??null);this.angle=this.botPlan.angle;
        this.placement=this.botPlan.place??null;this.called=this.botPlan.called??null;this.botFireAt=performance.now()+(this.botPlan.special?1100:670);this.refresh();
      }
    }
  }
  model():TableModel {
    const balls=this.visibleBalls, cue=balls[0];
    const aim=!this.run && !this.school?.outcome && !this.drill?.outcome && this.board.winner===null && (this.mine || !!this.botPlan);
    let cuePose = null;
    let guide:TableModel['guide'] = null;
    if (this.run) cuePose = sampleCueStroke(this.run.stroke, this.run.sinceImpact);
    else if (aim && !this.placing && !cue.pocketed) {
      const mark=this.draft;
      const input = mark&&!setupProblem(this.board,mark.id,mark.setup)
        ? {...this.selectedShot(),special:mark.id,setup:mark.setup}
        : this.botPlan ?? this.selectedShot();
      cuePose = aimingCue(createCueStroke(cue, input));
      if (this.prefs.guide||this.training) guide=shotGuide(this.board,input,balls,cue);
    }
    const sim=this.run?.sim,phase=this.run&&this.board.challenge?.kind==='goalie'?(this.run.shot.keeperTime??0)+this.run.sinceImpact/1000:this.keeperTime;
    const preview=this.draft?{...this.selectedShot(),special:this.draft.id,setup:this.draft.setup}:this.run?.shot??this.botPlan??this.selectedShot();
    if(this.draft)cuePose=null;
    return {balls,motion:this.run?.motion,impacts:this.run?.impacts,visuals:this.prefs.effects,
      charge:this.charging?this.shotPower:undefined,super:superVisual(preview,cue,sim,balls),shot:sim??undefined,cue:cuePose,theme:this.theme,ballInHand:this.placing,guide,
      bottle:this.run?this.run.shot.cue==='bottle':this.profile.cue==='bottle'&&this.mine,
      foam:this.run&&this.run.shot.power>.58?this.run.sinceImpact:undefined,
      course:this.school?{index:this.school.index,stage:this.board.shots,open:sim?.school?.open??this.board.school!.open,
        hint:!this.run&&!this.school.outcome&&this.school.hint>=2?solutionShot(this.school.index,this.board):undefined}:undefined,
      calledPocket:this.school?this.objective?.pots[0]?.[1]:this.board.challenge?.kind==='goalie'?GOAL_POCKET:this.called??this.run?.shot.bonusPocket??this.botPlan?.bonusPocket??this.intent.pocket,
      special:this.displayedSpecial,effects:sim?.arc?renderEffects(sim):undefined,trail:sim?.arc?.trail,trailStyle:sim?.arc?.trailStyle,
      challenge:this.board.challenge?.kind,keeper:this.board.challenge?.kind==='goalie'?{...goalieAt(phase),time:phase}:undefined};

  }
  goHome(){
    if(this.pending)return;
    if(this.room){
      if(this.room.departed!==null)this.toSolo();
      else this.setDialog('leave');
      return;
    }
    if(this.training && this.beforeSchool){
      this.run=null;this.demo=null;this.school=null;this.drill=null;this.draft=null;
      const saved=this.beforeSchool;this.beforeSchool=null;
      Object.assign(this,saved);
    }else{
      if(this.run)this.settle(true);
      if(this.board.challenge || this.started.has(this.board.arcade?'arcade':'classic'))this.rememberSolo();
      if(this.board.challenge && this.board.winner!==null){this.clearActiveChallenge();this.board=this.solo;this.prepareTurn();}
      this.pausedKeeper=this.keeperTime;
    }
    this.home=true;this.draft=null;this.resetControls();this.botPlan=null;this.notice='';this.dialog='';this.linkError='';
    this.setPlayUrl();this.refresh();
  }
  resumeTable(){
    if(this.room||this.training)return;
    this.home=false;this.dialog='';this.notice='';this.thinkAt=performance.now()+800;
    this.keeperEpoch=performance.now()-this.pausedKeeper*1000;
    if(this.board.challenge)this.setPlayUrl(this.board.challenge);
    else {this.markStarted(this.board.arcade?'arcade':'classic');this.rememberSolo();}
    this.refresh();
  }
  playSolo(rules:Prefs['rules'],fresh=false){
    if(this.room||this.training||this.run)return;
    this.setSoloRules(rules);
    const arc=this.board.arcade;
    if(arc && isHero(arc.intent.special) && this.board.turn===0 && arc.intent.special!==this.heroAt(0)){
      this.board={...this.board,arcade:{...arc,intent:{...arc.intent,special:null}}};
    }
    if(this.board.winner!==null)this.recordBoard();
    if(this.board.winner!==null||fresh)this.newSolo();
    this.resumeTable();
  }
  startDrill(id:SuperId){
    if(this.room||!isSuper(id)||!this.home&&!this.drill)return;
    if(!this.beforeSchool)this.beforeSchool={board:this.board,power:this.power,angle:this.angle,called:this.called,spin:this.spin,placing:this.placing,placement:this.placement};
    const {board,shot,task}=superDrill(id);
    this.run=null;this.school=null;this.drill={id,task,outcome:null};this.board=board;
    this.home=false;this.dialog='';this.notice='';this.prepareTurn();
    this.angle=shot.angle;this.power=shot.power;this.refresh();
  }
  get objective(){
    if(!this.school)return;
    const steps=TABLES[this.school.index].steps;
    return steps[Math.min(this.board.shots,steps.length-1)];
  }
  startLesson(index:number,resume=false){
    if(this.pending||this.room||!TABLES[index]||(!this.school&&!this.home)||index>=firstLocked(this.profile))return;
    if(resume&&this.profile.attempt?.index===index&&!this.profile.attempt.outcome?.passed)this.enterSchool(this.profile.attempt);
    else void this.schoolCommand('start',index);
  }
  private enterSchool(a:Attempt,intro=false){
    if(!this.school)this.beforeSchool={board:this.board,power:this.power,angle:this.angle,called:this.called,spin:this.spin,placing:this.placing,placement:this.placement};
    this.school=a;this.board=a.board;this.home=false;this.dialog=intro?'intro':'';this.notice='';
    this.run=null;this.demo=null;this.power=LESSONS[a.index]?.power??.4;
    this.prepareTurn();this.refresh();
  }
  async schoolCommand(op:SchoolAction['op'],index=this.school!.index,shot?:Shot){
    if(this.pending||this.demo||this.run)return;
    this.pending=true;this.refresh();
    try{
      const cmd={op,index,shot};
      if(host)await saveProgress(this,'school',{...cmd,version:this.profile.schoolVersion});
      else {
        schoolAction(this.profile,cmd);
        try{save(PROFILE_KEY,this.profile,localStorage);}catch{}
      }
      const a=this.profile.attempt!;
      if(op==='shot')this.begin(this.board,shot!);
      else if(op==='hint')this.school=a;
      else if(op==='demo'){
        this.demo={saved:{angle:this.angle,power:this.power,spin:this.spin,called:this.called,board:this.board},waiting:true};
        this.school=startTable(index);this.board=this.school.board;
        this.dialog='';this.showDemoShot();
      }else this.enterSchool(a,op==='start'&&this.school?.index!==a.index);
    }catch(e){
      this.linkError=(e as Error).message;this.tell(this.linkError);
      if(host)try{
        const p=await rpc<typeof host.profile>('refreshProfile',{});
        this.profile=host.profile=p;
        if(this.school&&p.attempt)this.enterSchool(p.attempt);
      }catch{}
    }finally{this.pending=false;this.refresh();}
  }
  private showDemoShot(){
    const s=solutionShot(this.school!.index,this.board);
    this.angle=s.angle;this.power=s.power;this.called=s.called??null;this.spin={x:s.spinX,y:s.spinY};
    if(this.board.arcade)this.board={...this.board,arcade:{...this.board.arcade,intent:{special:s.special??null,setup:s.setup,pocket:null}}};
    this.demo!.waiting=true;this.refresh();
  }
  playExample(){
    if(this.demo?.waiting){
      this.demo.waiting=false;
      this.begin(this.board,solutionShot(this.school!.index,this.board));
    }
  }
  endExample(){
    if(!this.demo)return;
    Object.assign(this,this.demo.saved);
    this.run=null;this.demo=null;this.school=this.profile.attempt!;this.refresh();
  }
  async chooseCue(item:ArcadeProfile['cue']){
    if(this.pending||item==='bottle'&&this.profile.lessons.length!==TABLES.length)return;
    this.pending=true;
    try{if(host)await saveProgress(this,'cue',{item});else this.updateProfile(p=>p.cue=item);}
    catch(e){this.linkError=(e as Error).message;this.tell(this.linkError);}
    finally{this.pending=false;this.refresh();}
  }
  newSolo() {
    if(this.room||this.training)return;
    if(this.run)this.settle(true);
    if(this.board.challenge){this.startChallenge(this.board.challenge.kind,this.board.challenge.day,this.board.challenge.bestTarget);return;}
    const done=this.board.winner!==null;
    this.board=(this.board.arcade?arcadeBoard:rack)(randomSeed(),done?this.board.rack+1:this.board.rack,this.board.scores,done?(this.board.rack%2) as Seat:0);
    this.dialog='';this.prepareTurn();this.rememberSolo();this.refresh();
  }
  setSoloRules(rules:Prefs['rules']){
    if(this.room || this.run || this.training)return;
    if(this.board.challenge)this.exitChallenge();
    if(!!this.board.arcade!==(rules==='arcade')){
      this.rememberSolo();this.board=this.loadSolo(rules);this.solo=this.board;this.prepareTurn();
    }
    try{const url=new URL(location.href);if(url.searchParams.has('mode')){url.searchParams.delete('mode');history.replaceState(null,'',url.href);}}catch{}
    this.markStarted(rules);this.clearActiveChallenge();this.onlineRules=rules;this.setPref('rules',rules);this.dialog='';this.rememberSolo();this.refresh();
  }
  private setPlayUrl(challenge?:Challenge){
    if(host)return;
    try{
      const u=new URL(location.href);for(const k of ['mode','challenge','day','target','practice'])u.searchParams.delete(k);
      if(challenge){
        u.searchParams.set('challenge',challenge.kind);
        if(challenge.kind==='lilac'){u.searchParams.set('day',challenge.day);if(challenge.bestTarget!==undefined)u.searchParams.set('target',String(challenge.bestTarget));}
      }
      history.replaceState(null,'',u.href);
    }catch{}
  }
  startChallenge(kind:Challenge['kind'],day=dayKey(),target?:number,resume=false){
    if(this.room||this.run||this.training)return;
    this.rememberSolo();
    const saved=resume?this.savedChallenge(kind,day):null;
    this.board=saved && saved.winner===null?saved:challengeBoard(kind,day,target);
    this.setPlayUrl(this.board.challenge);
    this.home=false;this.dialog='';this.notice='';this.prepareTurn();
    this.rememberSolo();this.refresh();
  }
  exitChallenge(){
    if(!this.board.challenge||this.run)return;
    this.clearActiveChallenge();this.setPlayUrl();
    this.board=this.solo;this.prepareTurn();this.notice='';this.dialog='';this.refresh();
  }
  private updateProfile(change:(p:ArcadeProfile)=>void){
    if(host){
      change(this.profile);
      return;
    }
    const write=()=>{
      const p=loadProfile()??this.profile;change(p);this.profile=p;
      try{save(PROFILE_KEY,p,localStorage);}catch{}this.refresh();
    };
    if(typeof navigator!=='undefined'&&navigator.locks)void navigator.locks.request(PROFILE_KEY,write).catch(()=>write());
    else write();
  }
  private recordBoard(){
    if(host)return;
    const s=this.board,a=s.arcade,seat=this.seat,c=s.challenge;
    if(this.training)return;
    if(c){if(s.winner!==null)this.updateProfile(p=>recordChallenge(p,c));return;}
    if(s.winner!==null && (!this.room||this.room.paired)){
      const key=this.room?'room.'+this.room.code+'.'+s.rack+'.'+seat:'solo.'+(a?'arcade.':'classic.')+(s.key??a?.key??('legacy.'+s.rack+'.'+s.scores.join('.')));
      const won=s.winner===seat;
      if(!Object.hasOwn(this.profile.career.results,key))this.updateProfile(p=>recordMatch(p,key,won));
    }
    if(a&&a.earned[seat]>0){
      const key=(this.room?.code??'solo')+'.'+a.key+'.'+seat;
      if((this.profile.credits['rack.'+key]??0)>=a.earned[seat])return;
      this.updateProfile(p=>collectRack(p,key,a.earned[seat]));
    }
  }
  buy(id:Good|'none'|'classic'){
    if(host){
      void saveProgress(this,'equip',{item:id}).catch(e=>{this.linkError=e.message;this.refresh();});return;
    }
    this.updateProfile(p=>{
      if(!equip(p,id)){this.tell('Пока не хватает золотых долек');return;}
      if(id==='victoryMarimba'||id==='victoryStadium')this.audio.arcade(id);
      else if(id==='classic')this.audio.finish(true);
    });
  }
  private finishSound(won:boolean){
    if(won&&this.profile.fanfare!=='classic')this.audio.arcade(this.profile.fanfare);
    else this.audio.finish(won);
  }
  get displayedSpecial(){return this.run?.shot.special??this.botPlan?.special??this.intent.special;}
  private async request<T=RoomView>(path:string,body?:Record<string,unknown>):Promise<T> {
    const response=await fetch(path,{method:body?'POST':'GET',headers:{'x-player-key':this.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(13000)});
    let data;try{data=await response.json();}catch {throw Error('Сервер комнаты временно недоступен.');}
    if(!response.ok)throw Error((data as {error?:string})?.error||'Нет связи с игровым сервером.');
    return data as T;
  }
  private updateUrl(value:string) {
    try{const u=new URL(location.href);if(value){for(const k of ['challenge','day','target','mode','practice'])u.searchParams.delete(k);u.searchParams.set('room',value);}else u.searchParams.delete('room');history.replaceState(null,'',u.toString());}catch{}
  }
  async enter(action:'create'|'join') {
    if(this.pending||this.room||this.training)return;
    this.audio.unlock();
    const id=++this.generation;this.pending=true;this.linkError='';this.dialog='online';this.refresh();
    try {
      const data:RoomView=await this.request('/api/room',{action,code:this.joinInput.trim().toUpperCase(),name:this.prefs.name,hero:this.prefs.hero,theme:this.prefs.theme,rules:this.onlineRules,id:unique()});
      if(!this.live || id!==this.generation)return;
      if(this.run)this.settle(true);
      this.beforeRoom=this.board;this.home=false;
      this.resume[data.code]={token:this.token,until:Date.now()+7*86400000};
      try{save('luza.return.1',this.resume,localStorage);save('luza.seat.1',{token:this.token,code:data.code},sessionStorage);}catch{}
      this.joinInput='';this.updateUrl(data.code);this.applyRoom(data,true);
    } catch(e){if(id===this.generation){this.linkError=this.error(e);this.audio.ui('error');}}
    finally{if(id===this.generation){this.pending=false;this.refresh();}}
  }
  private error(e:unknown){return e instanceof Error && !/fetch|timeout|abort|network|load failed/i.test(e.message)?e.message:'Связь прервалась. Попробуйте ещё раз.';}
  private applyRoom(data:RoomView,entering=false) {
    if(!entering && this.room && (data.code!==this.room.code||data.revision<this.room.revision))return;
    const prev=this.room,boardChanged=!prev || prev.board.rack!==data.board.rack || prev.board.shots!==data.board.shots || prev.board.winner!==data.board.winner;
    const newPeer=!!prev && !prev.paired && data.paired;
    this.room=data;this.connection='';
    if(!data.paired && data.departed===null)this.dialog='online';
    else if(this.dialog==='online' && (entering||newPeer))this.dialog='';
    const rep=data.replay;
    if(rep && rep.id!==this.seenReplay && data.departed===null && data.now<data.ready+100) {
      this.seenReplay=rep.id;this.begin(rep.before,rep.shot,data.now-rep.start,data.board,rep.id);
    } else if(this.run && rep?.id===this.run.id && data.departed===null) {
      this.run.result=data.board;
    } else if(entering||boardChanged||newPeer||data.departed!==prev?.departed){
      if(rep)this.seenReplay=rep.id;
      const previousWinner=this.board.winner;
      this.run=null;this.board=data.board;this.prepareTurn();
      if(previousWinner===null && this.board.winner!==null && !entering)this.finishSound(this.board.winner===this.seat);
    }
    if(!this.run && this.board.arcade && data.board.arcade){
      this.board={...this.board,arcade:data.board.arcade};
      this.voiceCall(this.board,this.intent.pocket);
    }
    if(!this.run)this.recordBoard();
    this.refresh();
  }
  private async poll() {
    const room=this.room,gen=this.generation;if(!room)return;
    this.polling=true;
    try {
      const data=await this.request<RoomView|{same:true}>('/api/room?code='+room.code+'&revision='+room.revision);
      if(gen!==this.generation || !this.live)return;
      if(!('same' in data))this.applyRoom(data);
      else if(this.connection){this.connection='';this.refresh();}
    } catch {if(this.live && gen===this.generation && !this.connection){this.connection='Восстанавливаем связь…';this.refresh();}}
    finally{if(gen===this.generation)this.polling=false;}
  }
  async action(action:'bot'|'shoot'|'announce'|'theme'|'hero'|'rematch'|'leave',extra:Record<string,unknown>={}) {
    const room=this.room;if(!room||this.pending)return;
    this.pending=true;this.linkError='';this.refresh();
    const gen=this.generation;
    try{
      if(host){
        const result=await rpc<Table>('action',{action,id:unique(),revision:room.revision,...extra});
        if(this.live)this.receive(result);
        return;
      }
      const data:RoomView=await this.request('/api/room',{action,code:room.code,revision:room.revision,id:unique(),...extra});
      if(!this.live||gen!==this.generation)return;
      if(action==='leave'){
        const newResult=this.board.winner===null && data.board.winner!==null;
        this.room=data;this.board=data.board;this.recordBoard();this.toSolo();
        if(newResult)this.finishSound(data.board.winner===data.seat);
      }
      else {this.applyRoom(data);if(action==='hero')this.setPref('hero',data.heroes[data.seat]);}
    } catch(e){if(gen===this.generation){const m=this.error(e);this.linkError=m;this.tell(m);this.nextPoll=0;}}
    finally{if(gen===this.generation){this.pending=false;this.refresh();}}
  }
  toSolo() {
    if(this.room){
      try{
        const known=read<typeof this.resume>('luza.return.1',localStorage)||{};
        if(known[this.room.code]?.token===this.token){delete known[this.room.code];save('luza.return.1',known,localStorage);}
        sessionStorage.removeItem('luza.seat.1');
      }catch{}
    }
    this.generation++;this.room=null;this.run=null;this.seenReplay='';this.polling=false;this.pending=false;this.linkError='';this.connection='';this.notice='';
    this.board=this.beforeRoom??this.solo;this.beforeRoom=null;this.home=true;this.dialog='';this.updateUrl('');this.prepareTurn();this.refresh();
  }
  invite(){const u=new URL(location.pathname,location.origin);if(this.room)u.searchParams.set('room',this.room.code);return u.toString();}
}
