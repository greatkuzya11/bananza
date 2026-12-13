'use client';
import { useRef, useState } from 'react';
import { BONUS_COST, FLUSH_COST, charges, SPECIALS, canCatch, canUseMove, type Special } from '@/lib/arcade';
import { BANANA_TRICKS, SUPER_ORDER, isBananaTrick, isSuper, needsSetup, setupProblem, type SuperId } from '@/lib/super-shots';
import { gameAsset } from '@/lib/game-assets';
import { HEROES } from '@/lib/heroes';
import type { ClubGame } from '@/lib/session';
import { Icon } from './glyphs';

export function SuperIcon({id}:{id:Special}){
  if(!isSuper(id))return <img className="super-icon" src={gameAsset('/heroes/'+id+'.webp')} alt=""/>;
  if(isBananaTrick(id)){
    const i=BANANA_TRICKS.indexOf(id);
    return <i className="super-icon" aria-hidden="true" style={{backgroundImage:'url("'+gameAsset('/art/banana-tricks.webp')+'")',backgroundSize:'500% 100%',backgroundPosition:(i*25)+'% 0'}}/>;
  }
  const i=SUPER_ORDER.indexOf(id);
  return <i className="super-icon" aria-hidden="true" style={{backgroundImage:'url("'+gameAsset('/art/super-icons.webp')+'")',backgroundPosition:(i%5)*25+'% '+(i>4?100:0)+'%'}}/>;
}
const purposes:Record<Special,[string,string]>={
  kuzy:['Разбить','Раскрыть плотную группу'],max:['Разбить','Толкнуть ещё два шара'],dron:['Обойти','Обогнуть шар по дуге'],
  portal:['Обойти','Зайти с обратной стороны'],jump:['Обойти','Перепрыгнуть помеху'],sign:['Обойти','Поставить свой борт'],
  giant:['Обойти','Достать шар краем'],prapor:['Обойти','Сдвинуть помеху вбок'],
  magnet:['Забить','Дотянуть шар до лузы'],lightning:['Забить','Усилить отскок'],kick:['Забить','Повернуть шар к лузе'],
  domino:['Забить','Сыграть второй шар'],flush:['Забить','Добить шар струёй'],
  ice:['Позиция','Остановить биток'],save:['Позиция','Спасти биток от лузы'],herring:['Позиция','Сместить точку отскока'],
  slam:['Разбить','Снять шары с борта'],sausage:['Разбить','Вытянуть зажатый шар'],
};

export function SuperMenu({g,practice=false}:{g:ClubGame;practice?:boolean}){
  const detail=useRef<HTMLDivElement>(null);
  const hero=g.heroAt(g.seat);
  const [filter,setFilter]=useState('Все');
  const [id,select]=useState<Special>(practice?(g.drill?.id??'sausage'):(g.intent.special??g.board.school?.moves[0]??(canUseMove(g.board,'flush')?'flush':hero)));
  const skill=SPECIALS[id],a=g.board.arcade;
  const library:Special[]=[...BANANA_TRICKS,...SUPER_ORDER.filter(k=>!isBananaTrick(k))];
  const options:Special[]=practice?library:g.board.school?.moves??[hero,...library.filter(k=>k!=='flush'||!g.board.challenge)];
  const count=a?charges(a,g.seat):0, slices=a?.rackSlices?.[g.seat]??0;
  const books=Math.min(FLUSH_COST,a?.books?.[g.seat]??0);
  const tank=a?.flushed?.[g.seat]?'Смыв использован':books===FLUSH_COST?'Смыв готов':'Смыв '+books+'/'+FLUSH_COST;
  const catchable=!practice&&canCatch(g.board);
  const armed=g.intent.special===id&&!practice,available=practice||canUseMove(g.board,id,hero);
  const charge=id==='flush'?tank:g.school&&available?'Заряд на каждый приём':!count?'Зарядов нет':!available?'Нужны два своих шара':'Осталось зарядов — '+count;
  const button=practice?'Попробовать за столом':!available?charge:isSuper(id)&&needsSetup(id)?(armed?'Изменить разметку':'Настроить на столе'):armed?'Снять спецудар':'Выбрать спецудар';
  return <div className="super-menu">
    {catchable&&<div className="move-meter">
      <span>{slices<BONUS_COST?'До второго заряда · '+slices+'/'+BONUS_COST+' 🍌':a?.extraSpent?.[g.seat]?'Оба заряда потрачены':'Второй заряд открыт'}</span>
      <button onClick={()=>{select('flush');setFilter('Все');}}>{tank}</button>
    </div>}
    <div ref={detail} className="super-detail" role="region" aria-live="polite">
      <SuperIcon id={id}/><div><small>{practice?'Тренировка':isSuper(id)?charge:HEROES[id].name+' · '+charge}</small><h3>{skill.name}</h3></div>
      <p>{skill.text}</p>
    </div>
    <button className="gold-button" disabled={!available||g.pending} data-confirm onClick={()=>practice?g.startDrill(id as SuperId):g.selectMove(armed&&!(isSuper(id)&&needsSetup(id))?null:id)}><Icon name={practice?'play':'banana'} size={16}/>{button}</button>
    {g.intent.special&&!practice&&(!armed||isSuper(id)&&needsSetup(id))&&<button className="link-button" onClick={()=>g.selectMove(null)}>Снять выбранный приём</button>}
    {catchable&&<section className="arc-section catch-options">
      <button className="line-btn wide" onClick={()=>g.selectBonus()}><Icon name="target"/>{g.intent.pocket===null?'Заказать лузу':'Изменить заказанную лузу'}</button>
      {g.intent.pocket!==null&&<button className="link-button" onClick={()=>{g.setDialog('');g.callPocket(null);}}>Снять заказ</button>}
      <details><summary>Как получить и вернуть заряд</summary>
      <p className="menu-hint">Свой шар в заказанную лузу даёт 1 дольку, два своих в разные лузы за удар дают ещё 2. Засчитываются удары без фола. Две дольки за партию открывают второй заряд.</p>
      <p className="menu-hint">{a?.retryUsed?.[g.seat]?'Возврат заряда уже использован.':'Один раз за партию вернём заряд, если приём с разметкой не сработает и вы не совершите фол.'}</p></details>
    </section>}
    {!g.school&&<div className="move-filters" role="group" aria-label="Задача удара">
      {['Все','Забить','Обойти','Позиция','Разбить'].map(v=><button type="button" key={v} aria-pressed={filter===v}
        onClick={()=>{setFilter(v);if(v!=='Все'&&purposes[id][0]!==v){
          const group=options.filter(k=>purposes[k][0]===v);
          select(group.find(k=>practice||canUseMove(g.board,k,hero))??group[0]);
        }}}>{v}</button>)}
    </div>}
    <div className="super-grid" role="group" aria-label={practice?'Тренировочные расклады':'Приёмы аркады'}>
      {options.filter(k=>filter==='Все'||purposes[k][0]===filter).map(k=><button type="button" key={k} className="super-pick" aria-pressed={k===id} data-locked={!practice&&!canUseMove(g.board,k,hero)} onClick={()=>{select(k);detail.current?.scrollIntoView({block:'nearest'});}}><SuperIcon id={k}/><span>{SPECIALS[k].name}<small>{purposes[k][1]}</small></span></button>)}
    </div>
  </div>;
}
export function MarkPanel({g}:{g:ClubGame}){
  const mark=g.draft!;const angle=mark.setup.angle;
  const slots=mark.id==='sausage'?2:mark.id==='domino'?3:0;
  const count=mark.setup.ids?.length??mark.setup.points?.length??0;
  const instructions:Partial<Record<SuperId,string>>={
    portal:'Коснитесь стола на высоте окон',sign:'Коснитесь сукна, чтобы поставить табличку',
    flush:'Коснитесь борта, чтобы поставить бачок',kick:'Поставьте след на сукно и поверните носок',
    prapor:'Коснитесь цветного шара, на который хотите надеть фуражку',
    herring:'Коснитесь борта и выберите длину пятна',
    sausage:mark.slot===0?'Выберите шар, по которому ударите':'Выберите шар, который потянется за первым',
    domino:'Коснитесь сукна, чтобы поставить банан '+(mark.slot+1),
  };
  const problem=setupProblem(g.board,mark.id,mark.setup);
  const hint=problem&&(!slots||count===slots)?problem:instructions[mark.id]??'Коснитесь нужной лузы';
  return <section className={'shot-panel mark-panel'+(g.markingPocket?' pocket-panel':'')} aria-label="Настройка спецудара">
    <div className="mark-copy"><strong>{SPECIALS[mark.id].name}</strong><span aria-live="polite">{hint}</span></div>
    <div className="mark-tools">
      {slots>0&&<div className="mark-slots" role="group" aria-label={mark.id==='sausage'?'Шары связки':'Бананы домино'}>{Array.from({length:slots},(_,i)=><button type="button" key={i} aria-pressed={mark.slot===i} disabled={i>count} aria-label={(mark.id==='sausage'?'Шар ':'Банан ')+(i+1)} onClick={()=>g.setMarkSlot(i)}>{mark.id==='sausage'&&mark.setup.ids?.[i]?'№'+mark.setup.ids[i]:i+1}</button>)}</div>}
      {mark.id==='herring'&&<label>Длина<input aria-label="Длина пятна" type="range" min="60" max="180" step="1" value={mark.setup.length} onChange={e=>g.setPatchLength(Number(e.target.value))}/><output>{mark.setup.length}</output></label>}
      {angle!==undefined&&<label>Угол <input aria-label="Угол установки" type="range" min="-180" max="180" value={Math.round(angle*180/Math.PI)} onChange={e=>g.rotateMark(Number(e.target.value)*Math.PI/180)}/><output>{Math.round(angle*180/Math.PI)}°</output></label>}
      <button className="line-btn compact" onClick={()=>g.cancelMark()}>Отмена</button>
      <button className="gold-button" disabled={!!problem} onClick={()=>g.confirmMark()}><Icon name="check" size={16}/>Готово</button></div>
  </section>;
}
export function DrillResult({g}:{g:ClubGame}){
  const d=g.drill!,r=d.outcome!;
  return <div className="result-wrap" data-success={r.passed}><div className="result-card drill-result" role="status"><SuperIcon id={d.id}/>
    <h2>{r.passed?'Приём освоен!':'Ещё попытка?'}</h2><p>{r.text}</p>
    <button className="gold-button" data-confirm onClick={()=>g.startDrill(d.id)}><Icon name="reset" size={16}/>Повторить удар</button>
    <button className="line-btn wide" onClick={()=>g.setDialog('supers')}>Другой приём</button>
    <button className="link-button" onClick={()=>g.goHome()}>В клуб</button>
  </div></div>;
}
