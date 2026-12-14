'use client';
import { useEffect, useRef, useState, useReducer, type CSSProperties, type PointerEvent as ReactPointer } from 'react';
import { host,minimize,type Table } from '@/lib/host';
import { Collapse, Portrait } from './clubhouse';
import { ClubGame } from '@/lib/session';
import { SWIPE } from '@/lib/swipe';
import { drawTable, tablePoint } from '@/lib/table-art';
import { POCKETS, R, other, remaining, type Seat, type Level } from '@/lib/pool';
import { tableView, screenPoint, pocketName, pocketTarget, type TableView } from '@/lib/table-view';
import { HEROES } from '@/lib/heroes';
import { gameAsset } from '@/lib/game-assets';
import { soundtrack } from '@/lib/soundtrack';
import { ArcadeHub, ArcadeShop, ChallengeResult, ChallengeScore, RulesPicker, challengeStatus } from './arcade-menu';
import { canCatch, canSpecial, SPECIALS } from '@/lib/arcade';
import { Icon } from './glyphs';
import { arenas, levels, ArenaPicker, HeroPicker, Clubhouse, ClubProfile, SoloSetup } from './clubhouse';
import { SuperMenu, DrillResult, MarkPanel } from './super-menu';
import { needsSetup } from '@/lib/super-shots';
import { courseText } from '@/lib/school-text';
import { LessonIntro,SchoolMenu,SchoolResult,Tutor,Example,stageLabel } from './school';
import { LESSONS, lessonContact } from '@/lib/pool-school';

const palette=['','#ffd332','#368aff','#ef4c45','#ab63ee','#ff922b','#22b478','#a73b51'];
function spinName(x:number,y:number) {
  if(Math.hypot(x,y)<.12)return 'По центру';
  if(Math.abs(y)>.35 && Math.abs(x)>.35)return (y>0?'Накат':'Оттяжка')+(x>0?' вправо':' влево');
  if(Math.abs(x)>Math.abs(y))return x>0?'Правый винт':'Левый винт';
  return y>0?'Накат':'Оттяжка';
}
function CanvasBoard({g}:{g:ClubGame}){
  const el=useRef<HTMLCanvasElement>(null);
  const [view,setView]=useState<TableView|null>(null);
  useEffect(()=>{
    const canvas=el.current!;let handle=0,painted=-1,lastDensity=0;
    const change=()=>{
      g.cancelGesture();
      painted=-1;
      const {width,height}=canvas.getBoundingClientRect();
      const camera=tableView(width,height);
      g.tableScale=camera.scale;
      setView(camera);
    };
    change();
    const observer=new ResizeObserver(change);observer.observe(canvas);
    const loop=(t:number)=>{
      g.frame(t);
      const density=window.devicePixelRatio||1;
      if(g.paints!==painted || density!==lastDensity){
        drawTable(canvas,g.model(),density);painted=g.paints;lastDensity=density;
      }
      handle=requestAnimationFrame(loop);
    };
    handle=requestAnimationFrame(loop);return()=>{cancelAnimationFrame(handle);observer.disconnect();g.cancelGesture();};
  },[g]);
  const screen=(e:ReactPointer)=>({x:e.clientX,y:e.clientY});
  const world=(e:ReactPointer<HTMLCanvasElement>)=>tablePoint(e.currentTarget,e.clientX,e.clientY);
  const lesson=g.school&&LESSONS[g.school.index];
  const contact=view&&lesson?screenPoint(view,lessonContact(lesson)):null;
  return <><canvas ref={el} className={'table-canvas'+(g.placing?' placing':'')} width={1120} height={616} tabIndex={0} role="application" aria-label="Бильярдный стол. Свайп влево или вправо сдвигает рукоять кия в сторону свайпа. Стрелки уточняют угол, пробел выполняет удар."
    onPointerDown={e=>{
      if(!e.isPrimary || e.button!==0 || !g.startGesture(e.pointerId,screen(e),world(e)))return;
      g.audio.unlock();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))g.moveGesture(e.pointerId,screen(e),world(e));}}
    onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){
      g.endGesture(e.pointerId,screen(e),world(e));e.currentTarget.releasePointerCapture(e.pointerId);
    }}}
    onLostPointerCapture={e=>g.cancelGesture(e.pointerId)}
    onPointerCancel={e=>g.cancelGesture(e.pointerId)}>Для игры нужен браузер с поддержкой Canvas.</canvas>
    {view && lesson && !g.run && !g.school?.outcome && <>
      {g.school&&g.school.hint>=2&&contact&&<i aria-hidden="true" className="school-ghost" style={{left:contact.x,top:contact.y,width:2*R*view.scale,height:2*R*view.scale}}/>}
    </>}
    {view && (g.draft?.id==='sausage'||g.draft?.id==='prapor')&&<div className="ball-mark-targets" role="group" aria-label="Выбор цветного шара">
      {g.markBalls.map(b=>{
        const p=screenPoint(view,b),on=g.draft?.setup.ids?.includes(b.id);
        return <button type="button" key={b.id} className="mark-ball" aria-label={'Выбрать шар №'+b.id} aria-pressed={!!on} style={{left:p.x,top:p.y,width:Math.max(24,R*2.3*view.scale),height:Math.max(24,R*2.3*view.scale)}} onClick={()=>g.markBall(b.id)}/>;
      })}
    </div>}
    {view && (g.markingPocket||g.pickingBonus||g.needsPocket&&g.called===null) && g.canAct && !g.placing &&
      <div className="pocket-targets" role="group" aria-label={g.markingPocket?'Выберите лузу для приёма':g.pickingBonus?'Закажите лузу для цветного шара':'Выберите лузу для восьмёрки'}>
        {POCKETS.map((p,i)=>{
          const target=pocketTarget(view,p);
          const label=pocketName(i,view.upright);
          return <button key={i} className={'pocket-target'+(g.objective?.pots.some(([,at])=>at===i)?' lesson-pocket':'')} style={{left:target.left,top:target.top,width:target.size,height:target.size}} aria-label={label} title={label}
            onClick={()=>{g.callPocket(i);el.current?.focus({preventScroll:true});}}><i style={{left:target.markerX,top:target.markerY}}/></button>;
        })}
      </div>}
  </>;
}
function Player({g,seat,away=false}:{g:ClubGame;seat:Seat;away?:boolean}){
  const group=g.board.groups[seat],active=g.board.winner===null&&g.board.turn===seat&&(!g.room||g.room.paired);
  const hero=g.heroAt(seat), waiting=away&&g.room&&!g.room.paired;
  const title=waiting?'Свободно':g.room?g.room.names[seat]:host!.player.display_name;
  return <div className={'player'+(away?' away':'')+(active?' active':'')} data-hero={hero}>
    <div className="p-frame">{waiting?<Icon name="person" size={22}/>:<Portrait player={(g.room as Table)?.players[seat]??host?.player}/>}</div>
    <div className="player-lines"><div className="player-name" title={title}>{title}</div>
      {group ? <div className="group-summary" data-group={group} title={group==='solid'?'Сплошные':'Полосатые'}>
        <span className="group-label"><span className="group-name">{group==='solid' ? 'Сплошные' : 'Полосатые'}</span><em className="group-count">{remaining(g.board,group)}</em></span>
        <div className="remaining" aria-label="Оставшиеся шары">
          {Array.from({length:7},(_,i)=>i+(group==='solid'?1:9)).map(n=>
            <span key={n}
              className={'mini-ball '+(group==='stripe'?'striped ':'')+(g.board.balls[n].pocketed?'sunk':'')}
              style={{'--ball':palette[(n-1)%8+1]} as CSSProperties}
              aria-label={'Шар '+n+(g.board.balls[n].pocketed?' забит':' на столе')}/>
          )}
        </div>
      </div>:<span className="player-sub">{away?((g.room as Table)?.bot?'Компьютер':'Соперник'):'Вы'}</span>}
    </div><strong className="rail-score" aria-label={'Счёт '+title+' '+g.board.scores[seat]}>{g.board.scores[seat]}</strong>
  </div>;
}
function status(g:ClubGame){
  if(g.drill)return [g.run?'Шары в движении':g.drill.outcome?'Удар завершён':'Ваш удар',g.drill.task];
  if(g.school)return [stageLabel(g),courseText[g.school.index].task];

  if(g.board.challenge)return challengeStatus(g);
  if(g.pickingBonus)return ['Лови!', 'Коснитесь выбранной лузы'];
  if(g.displayedSpecial)return [SPECIALS[g.displayedSpecial].name,g.run?(g.run.sim?'Шары в движении':'Замах'):(g.mine?'Ваш спецудар':'Соперник объявил спецудар')];
  if(g.intent.pocket!==null&&!g.mine&&!g.run)return ['Лови!','Соперник заказал отмеченную лузу'];
  if(g.connection)return ['Нет связи',g.connection];
  if(g.room&&!g.room.paired)return ['Ожидание', 'Пригласите второго игрока'];
  if(g.board.winner!==null)return ['Партия окончена',g.board.note];
  if(g.run && !g.run.sim)return ['Замах',g.mine?'Ваш удар':'Удар соперника'];
  if(g.run)return ['Удар',g.mine?'Шары в движении':'Ход соперника'];
  if(!g.mine)return [g.room?'Ход соперника':'Ход '+HEROES[g.heroAt(other(g.seat))].genitive,g.board.inHand?g.board.note+' · Биток с руки':g.room?'Соперник у стола':g.opponentName+' выбирает удар'];
  if(g.placing)return ['Биток с руки',g.board.note+' · Выберите место на столе'];
  if(g.needsPocket&&g.called===null)return ['Заказ восьмёрки','Коснитесь лузы'];
  if(g.board.opening)return ['Ваш ход','Разбейте пирамиду'];
  return ['Ваш ход',g.board.inHand?'Биток с руки':g.board.note];
}
function SpinBall({x,y,big=false}:{x:number;y:number;big?:boolean}){
  return <span className={'spin-ball'+(big?' large':'')}><i className="spin-line a"/><i className="spin-line b"/><i className="spin-dot" style={{left:(50+x*36)+'%',top:(50-y*36)+'%'}}/></span>;
}
function TurnButtons({g,disabled}:{g:ClubGame;disabled:boolean}) {
  function press(e:ReactPointer<HTMLButtonElement>, direction:-1|1) {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    g.pressTurn(direction, e.pointerId, e.shiftKey);
  }
  const release=(e:ReactPointer)=>g.releaseTurn(e.pointerId);
  return <div className="fine-buttons" role="group" aria-label="Точная наводка"
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onContextMenu={e=>e.preventDefault()}>
    {([-1,1] as const).map(direction=>{
      const side=direction<0?'влево':'вправо';
      return <button key={direction} type="button" disabled={disabled} aria-label={'Сдвинуть рукоять кия '+side}
        title={'Рукоять '+side+' · 1 пиксель за нажатие, Shift — ¼ пикселя'}
        onPointerDown={e=>press(e,direction)}
        onClick={e=>{if(e.detail===0)g.fine(direction,e.shiftKey);}}>
        <Icon name={direction<0?'arrowLeft':'arrow'} size={19}/>
      </button>;
    })}
  </div>;
}
function ShotPanel({g}:{g:ClubGame}){
  if(g.draft)return <MarkPanel g={g}/>;
  const amount=Math.round(g.shotPower*100),able=g.canAct&&!g.placing;
  const timed=g.prefs.holdPower&&!g.school&&!g.placing;
  const shootLabel=g.placing?'Поставить':timed?(g.charging?'Отпустить':'Зажать'):'Ударить';
  const [turn,note]=status(g);
  const needsCall=g.needsPocket&&g.called===null&&!g.placing;
  const arc=!g.drill&&(!g.school||!!g.board.school?.moves.length)&&!!g.board.arcade&&g.board.challenge?.kind!=='goalie';
  const drillSetup=g.drill && needsSetup(g.drill.id);
  const canPlaceAgain=able&&g.board.inHand, canChangePocket=able&&g.needsPocket&&g.called!==null;
  return <section className="shot-panel" aria-label="Управление ударом">
    <div className="turn-line" aria-live="polite">
      <div className="turn-copy">
        <strong className={g.mine&&!g.run?'your-turn':''}><i/>{turn}</strong>
        <span className="turn-note">{g.notice||note}</span>
      </div>
      {(canPlaceAgain||canChangePocket||g.pickingBonus)&&<div className="context-actions">
        {g.pickingBonus&&<button className="context-button" onClick={()=>{g.pickingBonus=false;g.refresh();}}>Отмена</button>}
        {canPlaceAgain&&<button className="context-button" aria-label="Переставить биток" onClick={()=>g.placeAgain()}>{canChangePocket||g.pickingBonus?'Биток':'Переставить биток'}</button>}
        {canChangePocket&&<button className="context-button" onClick={()=>g.callPocket(null)}>Сменить лузу</button>}
      </div>}
    </div>
    <div className="shot-tools">
      <div className="power-block">
        <div className="field-head"><label htmlFor="strength">Сила</label><output htmlFor="strength" aria-live="off" className="power-value">{amount}%</output></div>
        <div className="power-range" style={{'--value':((amount-4)/96*100)+'%'} as CSSProperties}>
          <div className="power-color"/>{timed
            ? <meter id="strength" className="timed-power" min={4} max={100} value={amount} aria-label="Сила удара" aria-valuetext={amount+'%'}/>
            : <input id="strength" type="range" min={4} max={100} value={amount} aria-label="Сила удара" disabled={!able} onChange={e=>g.setPower(Number(e.target.value)/100)}/>}
        </div>
      </div>
      <div className={'precision-tools'+(arc||drillSetup?' arc-tools':'')}>
        {drillSetup&&<button type="button" className="special-key" aria-label="Настроить приём" title="Настроить приём" disabled={!able} onClick={()=>g.selectMove(g.drill!.id)}><Icon name="banana" size={22}/></button>}
        {arc&&<button type="button" className="special-key" aria-label="Спецудар и бонусы" title={g.board.opening?'Спецудар после разбоя':g.needsPocket?'Восьмёрка играется обычным ударом':SPECIALS[g.heroAt(g.seat)].name}
          data-active={!!g.intent.special||g.intent.pocket!==null} disabled={!able||!canSpecial(g.board)&&!canCatch(g.board)}
          onClick={()=>g.setDialog('special')}><Icon name="banana" size={22}/></button>}
        <button className="spin-button" aria-label="Настроить вращение битка" title={'Вращение битка · '+spinName(g.spin.x,g.spin.y)}
          disabled={!able} onClick={()=>g.setDialog('spin')}><SpinBall x={g.spin.x} y={g.spin.y}/><span className="control-name">Винт</span></button>
        <TurnButtons g={g} disabled={!able}/>
      </div>
      <button type="button" className="shoot-gold" data-timed={timed} data-charging={g.charging} disabled={!g.canAct||needsCall||g.pickingBonus}
        aria-label={g.placing?'Поставить биток':timed?(g.charging?'Отпустить для удара':'Зажать для удара'):'Ударить'}
        title={g.placing?'Поставить биток':timed?'Удерживайте кнопку или пробел и отпустите для удара':'Ударить · Пробел'}
        onPointerDown={e=>{if(e.isPrimary && e.button===0 && timed && g.startCharge(e.pointerId))e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerUp={e=>g.releaseCharge(e.pointerId)}
        onLostPointerCapture={e=>g.cancelCharge(e.pointerId)} onPointerCancel={e=>g.cancelCharge(e.pointerId)}
        onContextMenu={e=>{if(timed)e.preventDefault();}}
        onClick={e=>{
          if(!timed){g.shoot();return;}
          if(e.detail===0 && !g.releaseCharge('assistive'))g.startCharge('assistive');
        }}>
        <Icon name={g.placing?'check':'cue'} size={20}/><span>{shootLabel}</span>
      </button>
    </div>
  </section>;
}
function Rules(){return <div className="rules-copy">
  <div><h3>Банановая аркада</h3><p>После разбоя нажмите банан рядом с винтом. У каждого игрока один заряд. Свой шар в заказанной лузе даёт дольку, два своих в разные лузы за удар дают ещё две. Первые две дольки за партию открывают второй заряд, золото остаётся у вас. Четыре забитых своих шара заряжают «Смыв» отдельно. Бонусы начисляются без фола. Один раз за партию несработавший приём с разметкой вернёт заряд, если нет фола. На разбое и восьмёрке приёмы недоступны.</p></div>
  <div><h3>Как выиграть</h3><p>Забейте семь шаров своей группы, затем закажите лузу и забейте восьмёрку. Восьмёрка раньше времени, в другой лузе или с фолом приносит победу сопернику.</p></div>
  <div><h3>Разбой и группы</h3><p>На разбое забейте шар или доведите до борта четыре разных прицельных шара. Стол остаётся открытым. Первый чисто забитый цветной шар после разбоя определяет сплошные (1–7) и полосатые (9–15). Если упали обе группы, считается первый шар. Восьмёрка на разбое возвращается на точку.</p></div>
  <div><h3>Ход и фолы</h3><p>Чисто забили свой шар — играете дальше. Сначала коснитесь шара своей группы, затем любой шар должен коснуться борта или упасть в лузу. При фоле соперник получает биток с руки и может поставить его на свободное место.</p></div>
  <div><h3>Управление</h3><p>Управляйте кием со стороны рукояти. Свайп влево сдвигает рукоять влево, свайп вправо — вправо. Начинайте жест в любом месте стола, даже под кием. Касание шара наводит кий на него. Кнопки ← и → и стрелки клавиатуры двигают рукоять так же. Одно нажатие сдвигает прицел примерно на пиксель, с Shift — на четверть пикселя. Светлая линия показывает путь битка, золотистая стрелка — направление прицельного шара. Чтобы увидеть весь его путь, включите «Линию прицела для читеров». При обычном ударе по центру сила меняет скорость и дальность. За местом остановки линия тускнеет. Белый шар в панели открывает настройку вращения.</p>
    <p>Выберите силу ползунком и нажмите «Ударить» или пробел. В настройках можно включить «Удар удержанием». Зажмите кнопку удара или пробел, следите за шкалой и отпустите в нужный момент. Сила растёт до 100%, затем снижается до 4%, и цикл повторяется.</p></div>
</div>;}
type MenuProps={g:ClubGame;focus:boolean;fullscreen:()=>void};
function SwipeSensitivity({g}:{g:ClubGame}){
  const slider=useRef<HTMLInputElement>(null);
  const [value,setValue]=useState(g.prefs.swipeSensitivity);
  const percent=value.toLocaleString(document.documentElement.lang)+'%';
  useEffect(()=>{
    // Preview every input locally, persist only when the slider commits.
    const input=slider.current!;
    const commit=()=>g.setPref('swipeSensitivity',input.valueAsNumber);
    input.addEventListener('change',commit);
    return ()=>input.removeEventListener('change',commit);
  },[g]);
  return <div className="swipe-setting">
    <label htmlFor="swipe-sensitivity"><Icon name="sliders"/>Чувствительность свайпа</label>
    <output htmlFor="swipe-sensitivity">{percent}</output>
    <button type="button" aria-label="Сбросить чувствительность до 100%" title="Сбросить чувствительность до 100%"
      disabled={value===SWIPE.defaultValue} onClick={()=>{setValue(SWIPE.defaultValue);g.setPref('swipeSensitivity',SWIPE.defaultValue);}}>
      <Icon name="reset" size={17}/>
    </button>
    <input id="swipe-sensitivity" ref={slider} type="range" min={SWIPE.min} max={SWIPE.max} step={SWIPE.step}
      value={value} aria-valuetext={percent} onChange={e=>setValue(e.currentTarget.valueAsNumber)}/>
    <small>Медленнее</small><small>Быстрее</small>
  </div>;
}
function Options({g,focus,fullscreen}:MenuProps){return <>
    <div className="options-list">
      <button className="menu-row" role="switch" aria-label="Звуковые эффекты" aria-checked={g.prefs.sound} onClick={()=>{g.setPref('sound',!g.prefs.sound);g.audio.unlock();}}>
        <span><Icon name={g.prefs.sound?'vol':'mute'}/>Звуковые эффекты</span><i className="toggle" aria-hidden="true"/></button>
      <button className="menu-row" role="switch" aria-label="Музыка" aria-describedby="music-title" aria-checked={g.prefs.music} onClick={()=>{g.setPref('music',!g.prefs.music);g.audio.unlock();}}>
        <span><Icon name="music"/><span className="music-label">Музыка<small id="music-title">{soundtrack[g.musicScene].title}</small></span></span><i className="toggle" aria-hidden="true"/></button>
      <button className="menu-row" role="switch" aria-label="Спецэффекты" aria-checked={g.prefs.effects} onClick={()=>g.setPref('effects',!g.prefs.effects)}>
        <span><Icon name="sparkles"/>Спецэффекты</span><i className="toggle" aria-hidden="true"/></button>
      <button className="menu-row" role="switch" aria-label="Линия прицела для читеров" aria-checked={g.prefs.guide} onClick={()=>g.setPref('guide',!g.prefs.guide)}>
        <span><Icon name="target"/>Линия прицела для читеров</span><i className="toggle" aria-hidden="true"/></button>
      <button className="menu-row" role="switch" aria-label="Удар удержанием" aria-describedby="hold-hint" aria-checked={g.prefs.holdPower} onClick={()=>g.setPref('holdPower',!g.prefs.holdPower)}>
        <span><Icon name="meter"/><span className="music-label">Удар удержанием<small id="hold-hint">Удерживайте кнопку или пробел. Отпустите на нужной силе.</small></span></span><i className="toggle" aria-hidden="true"/></button>
      <SwipeSensitivity g={g}/>
    </div>
    <div className="menu-shortcuts">
      <button className="line-btn" onClick={()=>g.setDialog('rules')}><Icon name="book"/>Правила игры</button>
      {document.fullscreenEnabled&&<button className="line-btn" onClick={fullscreen}><Icon name={focus?'collapse':'expand'}/>{focus?'Обычный экран':'Во весь экран'}</button>}
    </div>
  </>;}
function GameMenu({g,focus,fullscreen}:MenuProps){
  return <>
    <button className="line-btn wide menu-home" onClick={()=>minimize(g)}><Icon name="collapse"/>Свернуть</button>
    {g.room&&g.board.winner===null&&<button className="line-btn wide" onClick={()=>g.setDialog('leave')}><Icon name="exit"/>Завершить партию</button>}
    {!g.room&&<button className="line-btn wide" onClick={()=>g.goHome()}><Icon name="home"/>В клуб</button>}
    <button className="gold-button resume" data-confirm onClick={()=>g.setDialog('')}><Icon name="play" size={18}/>К столу</button>
    <details className="more-settings"><summary><Icon name="sliders"/>Настройки и правила<Icon name="down" size={15}/></summary>
    <Options g={g} focus={focus} fullscreen={fullscreen}/>
    {g.board.groups[g.seat]&&<details className="ball-list"><summary>Шары на столе</summary>
      {(['solid','stripe'] as const).map(group=>{
        const numbers=Array.from({length:7},(_,i)=>i+(group==='solid'?1:9)).filter(n=>!g.board.balls[n].pocketed);
        return <p key={group}><b>{group==='solid'?'Сплошные':'Полосатые'}</b> {numbers.length?numbers.join(' · '):'Все забиты'}</p>;
      })}
    </details>}
    </details>
  </>;
}
function DialogBox({g,focus,fullscreen}:MenuProps){
  const box=useRef<HTMLDivElement>(null), type=g.dialog;
  const titles={tutor:'Задание и подсказки',supers:'Лаборатория суперударов',setup:host?.peer?'Вызвать на партию':'Партия с компьютером',options:'Настройки клуба',profile:'Мой профиль',school:'Школа бильярда',arcade:'Банановая аркада',special:'Спецудар и бонусы',shop:'За золотые дольки',settings:'Бильярд',online:g.room?(g.room.paired?'Ваша комната':'Пригласите друга'):'Партия с другом',rules:'Правила восьмёрки',spin:'Вращение битка',leave:'Завершить партию?',restart:'Начать заново?','':''};
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const target=type==='intro'?box.current?.querySelector<HTMLButtonElement>('[data-confirm]'):box.current;
    target?.focus({preventScroll:true});
    return()=>{previous?.focus?.({preventScroll:true});};
  },[type]);
  const close=()=>{if(!g.pending)g.setDialog('');};
  function spin(e:ReactPointer<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    g.setSpin((e.clientX-r.left-r.width/2)/(r.width*.40),(r.top+r.height/2-e.clientY)/(r.height*.40));
  }
  return <div className="overlay" onPointerDown={e=>{if(e.target===e.currentTarget)close();}}>
    <div className={'modal '+(type==='supers'||type==='special'||type==='rules'||type==='settings'||type==='setup'?'wide-modal':'')} data-dialog={type} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="modal-title"
      onKeyDown={e=>{if(e.key!=='Tab')return; const nodes=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select,summary,a[href],[tabindex="0"]')).filter(n=>n.getClientRects().length);if(!nodes.length)return; if(e.shiftKey && (document.activeElement===nodes[0]||document.activeElement===e.currentTarget)){e.preventDefault();nodes.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0].focus();}}}>
      {type==='intro'?<LessonIntro g={g}/>:<>
      <header className="dialog-bar"><div>{type==='settings'&&<span className="poster-logo" lang="en">Bananas Heroes</span>}<h2 id="modal-title">{titles[type]}</h2></div>
        <button className="round" type="button" aria-label="Закрыть" onClick={close} disabled={g.pending}><Icon name="close"/></button></header>
      <div className="dialog-body" key={type}>
      {type==='setup'&&<SoloSetup g={g}/>}
      {type==='profile'&&<ClubProfile g={g}/>}
      {type==='tutor'&&<Tutor g={g}/>}
      {type==='school'&&<SchoolMenu g={g}/>}
      {type==='options'&&<Options g={g} focus={focus} fullscreen={fullscreen}/>}
      {type==='arcade'&&<ArcadeHub g={g}/>}
      {type==='shop'&&<ArcadeShop g={g}/>}
      {type==='special'&&<SuperMenu g={g}/>}
      {type==='supers'&&<SuperMenu g={g} practice/>}

      {type==='rules'&&<><Rules/><button className="gold-button" onClick={close}>{g.home?'В клуб':'К столу'}</button></>}
      {type==='settings'&&<GameMenu g={g} focus={focus} fullscreen={fullscreen}/>}
      {type==='spin'&&<><p className="muted">Коснитесь битка в точке удара или выберите вращение ниже.</p>
        <div className="spin-disc" role="group" aria-label="Точка удара по битку" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);spin(e);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))spin(e);}}><SpinBall x={g.spin.x} y={g.spin.y} big/></div>
        <div className="spin-presets">{[[0,1,'Накат'],[-1,0,'Левый'],[0,0,'Центр'],[1,0,'Правый'],[0,-1,'Оттяжка']].map(([x,y,n])=><button className="line-btn compact" key={n} onClick={()=>g.setSpin(Number(x),Number(y))}>{n}</button>)}</div>
        <button className="gold-button" onClick={close}>Готово</button></>}
      {(type==='restart'||type==='leave')&&<><p className="muted">{type==='leave'?(g.room?.paired&&g.board.winner===null?'Партия завершится без результата. Статистика не изменится.':'Вы вернётесь на главный экран клуба.'):'Шары вернутся в пирамиду. Счёт завершённых партий сохранится.'}</p><button className="gold-button" disabled={g.pending} onClick={()=>type==='leave'?void g.action('leave'):g.newSolo()}>{type==='leave'?'Завершить партию':'Начать заново'}</button><button className="line-btn wide" onClick={close}>Продолжить игру</button></>}
      {g.linkError&&<p className="error-text" role="alert">{g.linkError}</p>}
      </div>
      </>}
    </div>
  </div>;
}
function VictoryConfetti(){
  return <div className="confetti" aria-hidden="true">
    {Array.from({length:42},(_,i)=><i key={i} style={{
      left:(i*37%100)+'%',animationDelay:(i%11*.08)+'s',
      animationDuration:(1.45+i%7*.19)+'s',
      '--drift':(i%2?-1:1)*(18+i%9*7)+'px'
    } as CSSProperties}/>)}
  </div>;
}

function Result({g}:{g:ClubGame}){
  const won=g.board.winner===g.seat,room=g.room,waiting=room && !!(room.votes & (1<<room.seat)),asked=room && !!(room.votes & (1<<other(room.seat)));
  const winner=g.board.winner??g.seat;
  return <div className="result-wrap" data-success={won}>
    {won&&g.prefs.effects&&<VictoryConfetti/>}
    <div className="result-card" role="status" data-won={won}><div className="winner-portrait" data-hero={g.heroAt(winner)}><Portrait player={(room as Table)?.players[winner]}/><div className="result-icon"><Icon name="trophy" size={18}/></div></div><h2>{won?'Победа!':g.room?'Соперник выиграл':g.opponentName+' выиграл'}</h2><p>{g.board.note}</p>
    <div className="result-facts"><span>Счёт серии <b>{g.board.scores[g.seat]} : {g.board.scores[other(g.seat)]}</b></span><span>Ударов за партию <b>{g.board.shots}</b></span>
      {!!g.board.arcade?.earned[g.seat]&&<span>Золотых долек <b>+{g.board.arcade.earned[g.seat]}</b></span>}</div>
    {room?.departed!==null&&room?<button className="gold-button" onClick={()=>g.toSolo()}>В клуб</button>:<button className="gold-button" disabled={!!waiting||g.pending} onClick={()=>room?void g.action('rematch'):g.newSolo()}><Icon name="reset" size={17}/>{waiting?'Ждём ответа…':asked?'Принять реванш':room?'Предложить реванш':'Сыграть реванш'}</button>}
    {!room&&<button className="link-button" onClick={()=>g.goHome()}>В клуб</button>}
    {room&&room.departed===null&&<button className="link-button" onClick={()=>minimize(g)}>Вернуться в чат</button>}
  </div></div>;
}
export function Club(){
  const [g]=useState(()=>new ClubGame()), [,render]=useReducer(v=>v+1,0),[focus,setFocus]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{g.listen=render;g.mount();const unlock=()=>g.audio.unlock();
    const shotKey=(e:KeyboardEvent)=>e.code==='Space'||e.key===' '?'Space':e.key==='Enter'?'Enter':null;
    const keys=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){if(g.charging){g.cancelCharge();return;}if(g.draft){g.cancelMark();return;}if(g.pickingBonus){g.pickingBonus=false;g.refresh();return;}if(g.dialog&&!g.pending)g.setDialog('');else minimize(g);return;}
      if(e.key==='Tab' && g.charging)g.cancelCharge();
      if(g.home || g.dialog || e.ctrlKey || e.metaKey || e.altKey)return;
      const t=e.target as HTMLElement|null;if(t?.closest('input,select,textarea,[contenteditable="true"]'))return;
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();g.fine(e.key==='ArrowLeft'?-1:1,e.shiftKey,e.repeat);}
      const key=shotKey(e),button=t?.closest('button');
      if(!key || (button && !button.classList.contains('shoot-gold')) || (key==='Enter' && !button))return;
      e.preventDefault();
      if(e.repeat)return;
      if(g.prefs.holdPower && !g.school && !g.placing)g.startCharge(key);
      else g.shoot();
    };
    const keyUp=(e:KeyboardEvent)=>{const key=shotKey(e);if(key && g.releaseCharge(key))e.preventDefault();};
    const screen=()=>setFocus(!!document.fullscreenElement);
    const reset=()=>g.resetControls();
    const visibility=()=>{if(document.hidden)reset();};
    window.addEventListener('keydown',keys);window.addEventListener('keyup',keyUp);window.addEventListener('pointerup',unlock,{once:true});window.addEventListener('keydown',unlock,{once:true});
    if(navigator.userActivation?.hasBeenActive)unlock();
    window.addEventListener('blur',reset);document.addEventListener('visibilitychange',visibility);
    document.addEventListener('fullscreenchange',screen);
    return()=>{g.listen=()=>{};g.stop();window.removeEventListener('keydown',keys);window.removeEventListener('keyup',keyUp);window.removeEventListener('pointerup',unlock);window.removeEventListener('keydown',unlock);window.removeEventListener('blur',reset);document.removeEventListener('visibilitychange',visibility);document.removeEventListener('fullscreenchange',screen);};
  },[g]);
  async function fullscreen(){
    g.setDialog('');
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    }catch{ /* The browser may deny fullscreen. Keep the current layout. */ }
  }
  const expandLabel=focus?'Обычный экран':'Развернуть игру';
  const expandButton=document.fullscreenEnabled&&<button className="round quick-fullscreen" title={expandLabel} aria-label={expandLabel} onClick={fullscreen}><Icon name={focus?'collapse':'expand'}/></button>;
  const arena=arenas.find(a=>a.id===g.theme)??arenas[0];
  return <div className={'app'+(focus?' focus-mode':'')} ref={root} data-theme={g.theme} data-chapter={g.school?1+Math.floor(g.school.index/6):undefined} data-effects={g.prefs.effects}
    onClickCapture={e=>{
      const control=(e.target as Element).closest<HTMLButtonElement>('button,summary');
      if(!control || control.disabled || control.closest('.fine-buttons,.shoot-gold,.pocket-targets'))return;
      g.audio.unlock();g.audio.ui(control.hasAttribute('data-confirm')?'confirm':'click');
    }}
    style={{'--venue-art':'url("'+gameAsset('/art/'+arena.id+'.webp')+'")','--menu-art':'url("'+gameAsset('/art/breakshot.webp')+'")'} as CSSProperties}>
    {g.home?<Clubhouse g={g} expandButton={expandButton}/>:<main className={'game-shell'+(g.training?' school-shell':'')} aria-label="Bananas Heroes — Бильярд" inert={!!g.dialog}>
      <header className="match-hud">
        <div className="hud-identity">
          <div className="brand"><img className="emblem" src={gameAsset('/heroes/mark.webp')} alt=""/><h1 className="wordmark" lang="en"><span>Bananas</span><b>Heroes</b><span className="sr-only" lang="ru"> — Бильярд</span></h1></div>
          {!g.training&&<button className="arena-shortcut" aria-label={'Выбрать арену. Сейчас '+arena.title} onClick={()=>g.setDialog('settings')}><Icon name="place" size={14}/><span>{arena.title}</span></button>}
        </div>
        {g.drill?<div className="lesson-hud"><span>Лаборатория суперударов</span><strong>{SPECIALS[g.drill.id].name}</strong></div>:g.school?<div className="lesson-hud"><span>{g.demo?'Показ решения':'Школа бильярда'} · {g.school.index+1} / 36</span><strong>{courseText[g.school.index].title}</strong></div>:g.board.challenge?<ChallengeScore g={g}/>:<div className="scoreboard" role="group" aria-label="Счёт партии">
          <Player g={g} seat={g.seat}/>
          <div className="match-score"><span>Партия {g.board.rack}</span><strong>{g.board.scores[g.seat]}<i>:</i>{g.board.scores[other(g.seat)]}</strong></div>
          <Player g={g} seat={other(g.seat)} away/>
        </div>}
        <nav className="hud-actions" aria-label="Управление столом">
          <Collapse g={g}/>
          {g.drill?<><button className="round" aria-label="Другой приём" title="Другой приём" onClick={()=>g.setDialog('supers')}><Icon name="banana"/></button><button className="round" aria-label="В клуб" title="В клуб" onClick={()=>g.goHome()}><Icon name="home"/></button></>:g.school?<>{expandButton}<button className="round tutor-toggle" aria-label="Подсказка по удару" disabled={g.pending||!!g.run||!!g.demo} onClick={()=>g.setDialog('tutor')}><Icon name="hint"/></button><button className="round" aria-label="В клуб" title="В клуб" onClick={()=>g.goHome()}><Icon name="home"/></button></>:<>
          {expandButton}
          <button className="menu-button" onClick={()=>g.setDialog('settings')} aria-label="Меню игры" aria-haspopup="dialog"><Icon name="menu" size={19}/><span>Меню</span></button></>}
        </nav>
      </header>
      <section className="table-stage" aria-label="Игровой стол">
        <CanvasBoard g={g}/>{g.drill?.outcome&&!g.dialog?<DrillResult g={g}/>:g.school?.outcome?<SchoolResult g={g}/>:!g.training&&g.board.winner!==null&&!g.run&&(g.board.challenge?<ChallengeResult g={g}/>:<Result g={g}/>)}
      </section>
      {g.demo?<Example g={g}/>:<ShotPanel g={g}/>}
    </main>}
    {!!g.dialog&&<DialogBox g={g} focus={focus} fullscreen={fullscreen}/>}
  </div>;
}
