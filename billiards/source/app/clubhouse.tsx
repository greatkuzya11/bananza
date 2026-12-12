'use client';
import {host,minimize,type Player,type Summary} from '@/lib/host';
import {SuperIcon} from './super-menu';
import {useState,type ReactNode} from 'react';
import type {ClubGame, Prefs} from '@/lib/session';
import type {Theme, Level} from '@/lib/pool';
import {gameAsset} from '@/lib/game-assets';
import {HEROES, HERO_ORDER, type Hero} from '@/lib/heroes';
import {LESSONS} from '@/lib/pool-school';
import {dayKey, SPECIALS} from '@/lib/arcade';
import {RulesPicker} from './arcade-menu';
import {Icon} from './glyphs';

export const arenas:{id:Theme;title:string}[]=[
  {id:'emerald',title:'Банановая роща'},{id:'midnight',title:'Двор «Ловлю»'},{id:'garnet',title:'Библиотека'},
];
export const levels:Record<Level,string>={easy:'Новичок',club:'Опытный',pro:'Мастер'};
type GameProps={g:ClubGame};

export function HeroPicker({value,choose,disabled=false}:{value:Hero;choose:(h:Hero)=>void;disabled?:boolean}){
  return <section className="hero-picker"><h3>Соперник</h3>
    <div className="hero-roster" role="group" aria-label="Соперник">{HERO_ORDER.map(h=>
      <button key={h} className="hero-card" data-hero={h} aria-pressed={h===value} disabled={disabled} title={SPECIALS[h].name} onClick={()=>choose(h)}>
        <img src={gameAsset('/heroes/'+h+'.webp')} alt=""/><strong>{HEROES[h].name}</strong>
        {h===value&&<span className="selected-check"><Icon name="check" size={10}/></span>}
      </button>)}</div></section>;
}
export function ArenaPicker({value,choose,disabled=false}:{value:Theme;choose:(t:Theme)=>void;disabled?:boolean}){
  return <section className="venue-picker"><h3>Арена</h3>
    <div className="clubs" role="group" aria-label="Арена">{arenas.map(a=><button className="club-card" key={a.id} aria-pressed={a.id===value} disabled={disabled} onClick={()=>choose(a.id)}>
      <img src={gameAsset('/art/'+a.id+'.webp')} alt=""/><span className="club-shade"/><span className="club-caption"><strong>{a.title}</strong></span>
      {a.id===value&&<span className="selected-check"><Icon name="check" size={11}/></span>}</button>)}</div></section>;
}
export function Portrait({player}:{player?:Player}){
  if(!player)return null;
  const src=player.bot?gameAsset('/heroes/'+player.bot+'.webp'):player.avatar_url;
  return src?<img alt="" src={src}/>:<span className="pool-initial" style={{backgroundColor:player.avatar_color}}>{Array.from(player.display_name)[0]}</span>;
}
export function Collapse({g}:GameProps){
  return <button className="round return-chat" aria-label="Свернуть" title="Свернуть" onClick={()=>minimize(g)}>
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 9 7 7 7-7"/></svg>
    {!!host?.count&&<b>{host.count>99?'99+':host.count}</b>}
  </button>;
}
function total(rows:Summary[]){
  const games=rows.reduce((n,r)=>n+r.games,0),wins=rows.reduce((n,r)=>n+r.wins,0);
  return {games,wins,losses:games-wins};
}
function Stats({rows}:{rows:Summary[]}){
  const [filter,set]=useState('all');
  const filtered=rows.filter(r=>filter==='all'||r.rules===filter);
  const {games,wins,losses}=total(filtered);
  return <section className="pool-stats">
    <div className="mode-tabs">{[['all','Все'],['classic','Классика'],['arcade','Аркада']].map(([key,title])=>
      <button key={key} aria-pressed={key===filter} onClick={()=>set(key)}>{title}</button>)}</div>
    <dl className="career-stats">{[['Партий',games],['Победы',wins],['Поражения',losses]].map(([label,n])=><div key={label}><dt>{label}</dt><dd>{n}</dd></div>)}</dl>
    {filtered.map(r=><div className="pool-stat" key={[r.bot,r.level,r.peerId,r.rules].join('-')}>
      <span><strong>{r.bot?HEROES[r.bot].name:r.name}</strong> · {r.rules==='arcade'?'Аркада':'Классика'}{r.bot?' · '+levels[r.level]:''}
      <small>Лучшая серия · {r.bestStreak}</small></span><b>{r.wins} : {r.games-r.wins} · {Math.round(100*r.wins/r.games)}%</b>
    </div>)}
  </section>;
}
export function Clubhouse({g,expandButton}:GameProps & {expandButton:ReactNode}){
  const peer=host!.peer;
  const rows=host!.stats.filter(r=>peer?r.peerId===peer.id:!!r.bot);
  const score=total(rows);
  const best=g.profile.bests['lilac.'+dayKey()];
  return <main className="clubhouse" aria-label="Главный экран бильярдного клуба" inert={!!g.dialog}>
    <div className="lobby-content">
      <header className="lobby-nav">
        <div className="brand"><img className="emblem" src={gameAsset('/heroes/mark.webp')} alt=""/><span className="wordmark" lang="en"><span>Bananas</span><b>Heroes</b></span></div>
        <nav aria-label="Клуб игрока">
          <button className="lobby-wallet" onClick={()=>g.setDialog('shop')} aria-label={'Витрина. Золотых долек: '+g.profile.balance}><Icon name="banana" size={20}/><b>{g.profile.balance}</b></button>
          <button className="lobby-profile" aria-label="Мой профиль" onClick={()=>g.setDialog('profile')}><Portrait player={host!.player}/><span>Мой профиль</span></button>
          <button className="lobby-gear" aria-label="Настройки клуба" onClick={()=>g.setDialog('options')}><Icon name="gear" size={20}/></button>
          {expandButton}
          <Collapse g={g}/>
        </nav>
      </header>
      <section className="lobby-hero" aria-labelledby="club-title">
        <img className="lobby-illustration" src={gameAsset('/art/clubhouse.webp')} alt="" fetchPriority="high"/>
        {g.prefs.effects && <div className="fireflies" aria-hidden="true">
          {Array.from({length:18},(_,i)=><i key={i} style={{
            left:(33+i*31%66)+'%',top:(10+i*41%84)+'%',
            animationDelay:(-i*.73)+'s',animationDuration:(4+i%5)+'s'
          }}/>)}
        </div>}
        <div className="hero-copy">
          <h1 id="club-title"><span>Банановый</span><strong>бильярд</strong></h1>
          {peer?<div className="pool-duel"><Portrait player={peer}/><span>{peer.display_name}</span><b>{score.wins} : {score.losses}</b></div>
            :<p>Классическая восьмёрка и аркада со спецударами</p>}
          <div className="lobby-play">
            <button className="gold-button lobby-main" data-confirm onClick={()=>g.setDialog('setup')}><Icon name="play" size={18}/>{peer?'Вызвать на партию':'С компьютером'}</button>
          </div>
        </div>
      </section>
      {peer&&<section className="lobby-activities"><h2>Личные встречи</h2><Stats rows={rows}/></section>}
      {!peer&&<section className="lobby-activities" aria-labelledby="activities-title">
        <h2 id="activities-title">Тренировки и испытания</h2>
        <div className="activity-grid">
          <button className="activity-card lab-card" onClick={()=>g.setDialog('supers')}><span className="activity-art lab-art"><SuperIcon id="kick"/><SuperIcon id="sausage"/><SuperIcon id="domino"/></span><span className="activity-copy"><strong>Лаборатория суперударов</strong><small>15 приёмов на готовых раскладах</small></span><span className="activity-arrow"><Icon name="arrow" size={17}/></span></button>
          <Activity image="breakshot" title="Школа бильярда" detail={g.profile.lessons.length?'Освоено ударов: '+g.profile.lessons.length+' / '+LESSONS.length:'Три удара на учебном столе'} onClick={()=>g.setDialog('school')}/>
          <Activity image="arcade-lilac" title="Стол дня" detail={best===undefined?'Соберите сирень за три удара':'Ваш рекорд: '+best+' из 18'} onClick={()=>g.startChallenge('lilac',dayKey(),undefined,true)}/>
          <Activity image="arcade-goalie" title="нАсок на воротах" detail="Три гола за пять ударов" onClick={()=>g.startChallenge('goalie',dayKey(),undefined,true)}/>
        </div>
      </section>}
      {!peer&&<section className="lobby-activities"><h2>Игры с компьютером</h2><Stats rows={rows}/></section>}
    </div></main>;
}
function Activity({image,title,detail,onClick}:{image:string;title:string;detail:string;onClick:()=>void}){
  return <button className="activity-card" onClick={onClick}><span className="activity-art"><img src={gameAsset('/art/'+image+'.webp')} alt=""/></span><span className="activity-copy"><strong>{title}</strong><small>{detail}</small></span><span className="activity-arrow"><Icon name="arrow" size={17}/></span></button>;
}

export function SoloSetup({g}:GameProps){
  const [rules,setRules]=useState<Prefs['rules']>(g.prefs.rules),[hero,setHero]=useState<Hero>('kuzy'),
    [bot,setBot]=useState<Hero>('dron'),[arena,setArena]=useState(g.prefs.theme),[level,setLevel]=useState(g.prefs.level);
  const peer=host!.peer;
  return <>
    <div className="pool-duel"><Portrait player={host!.player}/><span>{host!.player.display_name}</span><b>VS</b>
      <span>{peer?.display_name??HEROES[bot].name}</span><Portrait player={peer??{bot,display_name:HEROES[bot].name}}/></div>
    <RulesPicker value={rules} choose={setRules}/>
    {!peer&&<HeroPicker value={bot} choose={setBot}/>}
    {rules==='arcade'&&<section className="hero-picker"><h3>Фирменный приём</h3>
      <div className="pool-moves">{HERO_ORDER.map(k=><button type="button" key={k} aria-pressed={hero===k} onClick={()=>setHero(k)}>
        {SPECIALS[k].name}</button>)}</div><p className="menu-hint">{SPECIALS[hero].text}</p>
    </section>}
    <ArenaPicker value={arena} choose={setArena}/>
    {!peer&&<label className="menu-row difficulty"><span>Сложность соперника</span><span className="level-wrap"><select aria-label="Сложность соперника" value={level} onChange={e=>setLevel(e.target.value as Level)}>{Object.entries(levels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select><Icon name="down" size={14}/></span></label>}
    <button className="gold-button" data-confirm disabled={g.pending} onClick={()=>void g.start({rules,hero,bot,theme:arena,level})}><Icon name="play" size={17}/>{peer?'Пригласить':'Начать партию'}</button>
  </>;
}
export function SchoolMenu({g}:GameProps){
  return <><p className="muted">Три коротких упражнения. Выберите удар и попробуйте его за столом.</p>
    <div className="lesson-list">{LESSONS.map((lesson,i)=><button key={lesson.ball} className="lesson-row" onClick={()=>g.startLesson(i)}>
      <i className={'lesson-ball ball-'+lesson.ball}><b>{lesson.ball}</b></i><span><strong>{lesson.title}</strong><small>{g.profile.lessons.includes(i)?'Пройдено · Можно повторить':lesson.task}</small></span>
      <Icon name={g.profile.lessons.includes(i)?'check':'arrow'} size={18}/></button>)}</div></>;
}
export function SchoolResult({g}:GameProps){
  const school=g.school!,result=school.outcome!,last=school.index===LESSONS.length-1;
  return <div className="result-wrap" data-success={result.passed}><div className="result-card school-result" role="status">
    <i className={'lesson-ball ball-'+LESSONS[school.index].ball}><b>{LESSONS[school.index].ball}</b></i>
    <h2>{result.passed?'Удар освоен!':'Ещё попытка?'}</h2><p>{result.text}</p>
    <button className="gold-button" data-confirm onClick={()=>{if(result.passed&&last){g.goHome();g.setDialog('setup');}else g.startLesson(school.index+Number(result.passed));}}>
      <Icon name={result.passed?'play':'reset'} size={16}/>{result.passed?(last?'Сыграть партию':'Следующий удар'):'Повторить удар'}</button>
    <button className="link-button" onClick={()=>g.goHome()}>В клуб</button>
  </div></div>;
}
export function ClubProfile({g}:GameProps){
  return <><div className="pool-duel"><Portrait player={host!.player}/><strong>{host!.player.display_name}</strong></div>
    <h3>Личные встречи</h3><Stats rows={host!.stats.filter(r=>!r.bot)}/>
    <h3>Игры с компьютером</h3><Stats rows={host!.stats.filter(r=>r.bot)}/>
    <button className="lesson-row profile-link" onClick={()=>g.setDialog('shop')}><Icon name="banana"/><span><strong>Витрина</strong><small>Золотых долек: {g.profile.balance}</small></span><Icon name="arrow"/></button>
  </>;
}
