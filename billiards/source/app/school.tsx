import {useEffect,useRef,useState} from 'react';
import {TABLES} from '@/lib/school-tables';
import {chapters,courseText} from '@/lib/school-text';
import {gameAsset} from '@/lib/game-assets';
import {firstLocked} from '@/lib/school';
import {bottleArt,drawBananaCue} from '@/lib/banana-cue';
import {SPECIALS} from '@/lib/arcade';
import type {ClubGame} from '@/lib/session';
import {Icon} from './glyphs';

type Props={g:ClubGame};
const stars=(n=0)=>'★'.repeat(n)+'☆'.repeat(3-n);
function CoverImage({index,lazy=false}:{index:number;lazy?:boolean}){
  return <img alt="" width={640} height={360} decoding="async" loading={lazy?'lazy':'eager'}
    src={gameAsset('/art/school/'+String(index+1).padStart(2,'0')+'.webp')}
    onError={e=>{e.currentTarget.hidden=true;}}/>;
}
export function LessonIntro({g}:Props){
  const {index}=g.school!,chapter=Math.floor(index/6),text=courseText[index];
  return <div className="lesson-intro" data-volume={chapter+1}>
    <div className="level-cover">
      <CoverImage index={index}/>
      <b className="level-number">Стол {index+1} / {TABLES.length}</b>
    </div>
    <div className="intro-copy">
      <div className="intro-chapter">{chapters[chapter]}</div>
      <h2 id="modal-title">{text.title}</h2>
      <p>{text.task}</p>
      <div className="intro-limit">Лимит ударов <b>{TABLES[index].steps.length}</b></div>
      <button className="gold-button" data-confirm onClick={()=>g.setDialog('')}><Icon name="play" size={18}/>Начать уровень</button>
    </div>
  </div>;
}
function Chapter({g,chapter,locked,next,resumed}:{g:ClubGame;chapter:number;locked:number;next:number;resumed:number|null}){
  const section=useRef<HTMLElement>(null);
  const [visible,setVisible]=useState(chapter===0);
  useEffect(()=>{
    if(visible)return;
    const node=section.current!;
    if(!('IntersectionObserver' in window)){setVisible(true);return;}
    const observer=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting)setVisible(true);
    },{root:node.closest('.dialog-body'),rootMargin:'160px 0px'});
    observer.observe(node);
    return ()=>observer.disconnect();
  },[visible]);

  const start=chapter*6;
  return <section ref={section} className="chapter" data-volume={chapter+1}>
    <h3><b>{['I','II','III','IV','V','VI'][chapter]}</b> {chapters[chapter]}</h3>
    <div>{TABLES.slice(start,start+6).map((level,j)=>{
      const i=start+j,closed=i>=locked,rating=g.profile.stars[i]??0;
      return <button key={i} disabled={g.pending||closed} data-locked={closed} aria-current={i===next?'step':undefined}
        onClick={()=>g.startLesson(i,resumed===i)}>
        <span className="level-cover">
          {visible&&<CoverImage index={i} lazy/>}
          <b className="level-number">{i+1}</b>
          {closed&&<span className="level-lock">
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
              <path d="M7 10V7a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" strokeWidth="3"/>
              <rect x="4" y="9" width="16" height="13" rx="3" fill="currentColor"/>
              <path d="M12 14v3" stroke="#432700" strokeWidth="3" strokeLinecap="round"/>
            </svg><span className="sr-only">Стол закрыт</span>
          </span>}
        </span>
        <strong>{courseText[i].title}</strong>
        <span className="level-meta">
          <span className="level-limit" title="Удары">
            <svg viewBox="0 0 32 18" width="26" height="16" aria-hidden="true">
              <path d="M1 14 22 3l1 2L3 18Z" fill="#ffd47d"/><path d="M1 14 8 10l2 3-7 5Z" fill="#df8741"/>
              <circle cx="27" cy="4" r="4" fill="#fff9df"/>
            </svg><span className="sr-only">Удары</span>{level.steps.length}
            {level.choices&&<svg viewBox="0 0 14 20" width="12" height="16" aria-label="Спецудар" role="img">
              <path d="M8 0h5L9 7h5L3 20l2-9H0Z" fill="#ffce41"/>
            </svg>}
          </span>
          <span className="level-stars">
            <span className="sr-only">Звёзды {rating} / 3</span>
            {[1,2,3].map(n=><i key={n} aria-hidden="true" data-earned={n<=rating}/>)}
          </span>
        </span>
      </button>;
    })}</div>
  </section>;
}
function CueArt({bottle}:{bottle:boolean}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const c=ref.current!.getContext('2d')!;
    c.setTransform(2,0,0,2,0,0);c.clearRect(0,0,340,66);
    if(bottle){c.translate(331,32);c.rotate(Math.PI);c.scale(1.18,1.35);bottleArt(c);}
    else drawBananaCue(c,{x:330,y:41,angle:0,lift:0,opacity:1});
  },[bottle]);
  return <canvas aria-hidden ref={ref} width={680} height={132}/>;
}
export function CueShelf({g}:{g:ClubGame}){
  const p=g.profile;
  return <section className="cue-shelf"><h3>Кии</h3><div>
    {(['banana','bottle'] as const).map(item=>{
      const locked=item==='bottle'&&p.lessons.length<36;
      return <button key={item} disabled={locked||g.pending} aria-pressed={p.cue===item} onClick={()=>g.chooseCue(item)}>
        <CueArt bottle={item==='bottle'}/><strong>{item==='banana'?'Банановый кий':'Последняя бутылка'}</strong>
        <small>{locked?<>🔒 {p.lessons.length} / 36</>:item===p.cue?'Выбрано':'Выбрать'}</small>
      </button>;
    })}
  </div></section>;
}
export function SchoolMenu({g}:Props){
  const p=g.profile,locked=firstLocked(p),current=TABLES.findIndex((_,i)=>!p.lessons.includes(i));
  const resumed=p.attempt&&!p.attempt.outcome?.passed?p.attempt.index:null;
  const next=resumed??Math.max(0,current);
  return <>
    <div className="map-top"><div><strong>{p.lessons.length} / 36</strong><span>★ {Object.values(p.stars).reduce((a,b)=>a+b,0)} / 108</span></div>
      <button className="gold-button" disabled={g.pending} onClick={()=>g.startLesson(next,true)}>Продолжить · {next+1}</button>
    </div>
    <p className="menu-hint">Пройдите все столы, чтобы получить кий. Звёзды влияют только на мастерство.</p>
    {chapters.map((title,c)=><Chapter key={title} chapter={c} g={g} locked={locked} next={next} resumed={resumed}/>)}
    <CueShelf g={g}/>
  </>;
}
export function stageLabel(g:ClubGame){
  const a=g.school!,level=TABLES[a.index],s=g.objective!;
  const move=g.intent.special?SPECIALS[g.intent.special].name:s.move&&(a.hint>=2||a.index<18||g.demo)?SPECIALS[s.move].name:s.move?'⚡':'';
  return ['Осталось ударов '+(level.steps.length-g.board.shots),s.pots.map(([i])=>'№'+i).join(' + '),move,level.pads?'◆ '+g.board.school!.open+'/'+level.pads.length:''].filter(Boolean).join(' · ');
}
export function Tutor({g}:Props){
  const a=g.school!,text=courseText[a.index],goal=g.objective!;
  return <div className="tutor"><h3>{text.title}</h3><strong>{stageLabel(g)}</strong><p>{text.task}</p>
    <small>Золотое кольцо — точная остановка в финале. Отмена или показ решения ограничат результат двумя звёздами.</small>
    {goal.zone&&<small>Зелёный круг — обязательная остановка битка.</small>}
    {TABLES[a.index].pads&&<small>Метки открываются по номерам. Символ ○ означает биток.</small>}
    {a.hint>=1&&<><p className="advice">{text.hint}</p><small className="orientation-tip">Направления в подсказках указаны для горизонтального стола.</small></>}
    {a.hint>=2&&<p>{goal.move&&<b>{SPECIALS[goal.move].name} · </b>}Совместите прицел и разметку с пунктиром на столе.</p>}
    {!a.outcome?.passed&&<button className="gold-button" disabled={g.pending} onClick={()=>g.schoolCommand(a.hint===2?'demo':'hint')}>
      {['Совет','Наводка','Показать решение'][a.hint]}</button>}
    {!a.outcome&&<form className="degree" onSubmit={e=>{
      e.preventDefault();const data=new FormData(e.currentTarget);
      g.angle=Number(data.get('angle'))*Math.PI/180;g.setPower(Number(data.get('power'))/100);g.setSpin(g.spin.x,Number(data.get('spin'))/100);g.setDialog('');
    }}>
      <label>Угол °<input name="angle" required type="number" step="any" defaultValue={(g.angle*180/Math.PI).toFixed(5)}/></label>
      <label>Сила %<input name="power" required type="number" min="4" max="100" defaultValue={Math.round(g.power*100)}/></label>
      <label>Винт ↕ %<input name="spin" required type="number" min="-100" max="100" defaultValue={Math.round(g.spin.y*100)}/></label>
      <button className="line-btn">Применить</button>
    </form>}
    {a.previous&&!a.outcome?.passed&&<button disabled={g.pending} className="line-btn wide" onClick={()=>g.schoolCommand('undo')}>Отменить удар</button>}
    <button className="line-btn wide" disabled={g.pending} onClick={()=>g.startLesson(a.index)}>Начать заново</button>
    <button className="link-button" disabled={g.pending} onClick={()=>{g.goHome();g.setDialog('school');}}>Карта школы</button>
  </div>;
}
export function Example({g}:Props){
  const s=g.objective!,m=s.setup;
  return <section className="shot-panel example"><div><strong>{stageLabel(g)}</strong>
    <div>{(g.angle*180/Math.PI).toFixed(5)}° · Сила {Math.round(s.power*100)}% · Винт ↕ {Math.round((s.spin??0)*100)}%</div>
    {m&&<small>{m.points?.map(p=>p.x+','+p.y).join(' → ')??m.ids?.join(' → ')??[m.x,m.y,m.length,m.angle!=null?(m.angle*180/Math.PI).toFixed(2)+'°':null].filter(x=>x!=null).join(' · ')}</small>}</div>
    <div><button className="line-btn" onClick={()=>g.endExample()}>К попытке</button>
    <button className="gold-button" disabled={!!g.run} onClick={()=>g.playExample()}>Показать удар</button></div>
  </section>;
}
export function SchoolResult({g}:Props){
  const a=g.school!,r=a.outcome!,last=a.index===35&&r.passed;
  return <div className={'result-wrap'+(last?' prize':'')} data-success={r.passed}><div className="result-card school-result" role="status">
    {r.passed&&<strong>{stars(r.stars)}</strong>}
    <h2>{last?'Последняя бутылка':r.passed?'Стол пройден!':'Ещё попытка?'}</h2>
    {last?<CueArt bottle/>:<p>{r.text}</p>}
    <button className="gold-button" disabled={g.pending} data-confirm onClick={()=>last?g.chooseCue('bottle'):g.startLesson(a.index+Number(r.passed))}>
      {last?g.profile.cue==='bottle'?'Выбрано':'Выбрать кий':r.passed?'Следующий стол':'Начать заново'}</button>
    {r.passed&&<button className="line-btn wide" disabled={g.pending} onClick={()=>g.startLesson(a.index)}>Повторить стол</button>}
    {!r.passed&&<button className="line-btn wide" disabled={g.pending} onClick={()=>g.schoolCommand('undo')}>Отменить удар</button>}
    <button className="link-button" disabled={g.pending} onClick={()=>{g.goHome();g.setDialog('school');}}>Карта школы</button>
  </div></div>;
}
