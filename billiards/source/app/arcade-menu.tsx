'use client';
import { useState } from 'react';
import type { ClubGame, Prefs } from '@/lib/session';
import { shotLimit, SPECIALS } from '@/lib/arcade';
import { GOODS } from '@/lib/arcade-profile';
import { gameAsset } from '@/lib/game-assets';
import { Icon } from './glyphs';

type GameProps={g:ClubGame};
const titles={goalie:'нАсок на воротах',lilac:'Сирень пошла!'};
export function RulesPicker({value,choose}:{value:Prefs['rules'];choose:(v:Prefs['rules'])=>void}){
  return <div className="mode-tabs arcade-rules" role="group" aria-label="Правила партии">
    <button type="button" aria-pressed={value==='classic'} onClick={()=>choose('classic')}>Классика</button>
    <button type="button" aria-pressed={value==='arcade'} onClick={()=>choose('arcade')}><Icon name="banana" size={16}/>Аркада</button>
  </div>;
}
export function ArcadeHub({g}:GameProps) {
  const ch=g.board.challenge;
  return <>
    {!g.room&&<section className="arc-section">
      <h3>Партия с компьютером</h3>
      <RulesPicker value={(ch?g.solo:g.board).arcade?'arcade':'classic'} choose={v=>g.setSoloRules(v)}/>
      <p className="menu-hint">После разбоя доступен один спецудар. Заработайте две дольки за заказ лузы или сплит, чтобы получить второй. Четыре своих шара без фола отдельно заряжают «Смыв».</p>
    </section>}
    {!g.room&&<section className="arc-section"><h3>Испытания</h3>
      <div className="challenge-picks">{(['goalie','lilac'] as const).map(kind=>
        <button type="button" key={kind} className="challenge-card" onClick={()=>g.startChallenge(kind,undefined,undefined,true)} disabled={!!g.run}>
          <img src={gameAsset('/art/arcade-'+kind+'.webp')} alt=""/>
          <span><strong>{titles[kind]}</strong><small>{kind==='goalie'?'3 гола за 5 ударов':'Стол дня · 3 удара'}</small></span>
        </button>)}</div>
      <p className="menu-hint">Три гола приносят две дольки. На столе дня дают дольку за каждые три цветка в личном рекорде.</p>
      {ch&&<button className="line-btn wide" disabled={!!g.run} onClick={()=>g.exitChallenge()}>Вернуться к партии</button>}
    </section>}
    <section className="arc-section"><h3>Золотые дольки <span className="slice-amount"><Icon name="banana" size={16}/>{g.profile.balance}</span></h3>
      <button className="menu-row arcade-shop-link" onClick={()=>g.setDialog('shop')}><span><Icon name="trophy"/>Следы и мелодии победы</span><Icon name="down" size={14}/></button>
    </section>
    {g.room&&<p className="menu-hint">За столом действуют правила создателя комнаты. Испытания доступны в одиночной игре.</p>}
    <button className="gold-button" onClick={()=>g.setDialog('')}>К столу</button>
  </>;
}
import {CueShelf} from './school';
export function ArcadeShop({g}:GameProps) {
  const p=g.profile;
  return <><div className="wallet-balance"><Icon name="banana"/><strong>{p.balance}</strong> золотых долек</div>
    <CueShelf g={g}/>
    {(['trail','fanfare'] as const).map(group=><section className="arc-section" key={group}>
      <h3>{group==='trail'?'След битка':'Мелодия победы'}</h3>
      {GOODS.filter(item=>item.group===group).map(item=>{
        const selected=p[group]===item.id,owned=p.owned.includes(item.id);
        return <div className="shop-row" key={item.id}><i className={'shop-swatch swatch-'+item.id} aria-hidden="true"><Icon name={group==='trail'?'banana':'music'}/></i>
          <div><strong>{item.name}</strong><small>{item.description}</small></div>
          <button className="line-btn compact" disabled={selected||!owned&&p.balance<item.price}
            aria-label={(selected?'Выбрано. ':owned?'Выбрать. ':'Купить. ')+item.name+(owned?'':'. Долек: '+item.price)}
            onClick={()=>g.buy(item.id)}>{selected?'Выбрано':owned?'Выбрать':<><Icon name="banana" size={14}/>{item.price}</>}</button>
        </div>;
      })}
      <button className="link-button" disabled={p[group]===(group==='trail'?'none':'classic')} onClick={()=>g.buy(group==='trail'?'none':'classic')}>{group==='trail'?'Убрать след':'Мелодия Bananas Heroes'}</button>
    </section>)}
    <button className="gold-button" onClick={()=>g.setDialog(g.home?'':'arcade')}>{g.home?'В клуб':'В аркаду'}</button>
  </>;
}
export function ChallengeScore({g}:GameProps){
  const ch=g.board.challenge!;
  return <div className="challenge-score" aria-label="Счёт испытания">
    <img src={gameAsset('/art/arcade-'+ch.kind+'.webp')} alt=""/>
    <div><strong>{titles[ch.kind]}</strong><small>{ch.kind==='lilac'?ch.day.split('-').reverse().join('.')+' · одинаковый стол для всех':'Попадите в лузу за вратарём'}</small></div>
    <b>{ch.score}<i>/{ch.kind==='goalie'?3:18}</i></b></div>;
}
export function ChallengeResult({g}:GameProps){
  const ch=g.board.challenge!,daily=ch.kind==='lilac',won=ch.score>=3;
  const best=g.profile.bests[ch.kind+'.'+ch.day]??0;
  return <div className="result-wrap" data-success={daily?ch.score>0:won}><div className="result-card challenge-result" role="status">
    <img className="result-art" src={gameAsset('/art/arcade-'+ch.kind+'.webp')} alt=""/>
    <h2>{daily?(ch.score?'Сирень собрана':'Три удара сыграны'):won?'Хет-трик!':'Финальный свисток'}</h2>
    <p>{daily?'Цветов':'Голов'} <b>{ch.score} / {daily?18:3}</b> · Ударов {g.board.shots} / {shotLimit(ch.kind)}</p>
    {daily&&<p>Ваш рекорд — {Math.max(best,ch.score)}.{ch.bestTarget!==undefined?' У друга — '+ch.bestTarget+'.':''}</p>}
    <button className="gold-button" onClick={()=>g.startChallenge(ch.kind,ch.day,ch.bestTarget)}>Сыграть ещё</button>
    <button className="link-button" onClick={()=>g.goHome()}>В клуб</button>
  </div></div>;
}
export function challengeStatus(g:ClubGame) {
  const c=g.board.challenge!,total=shotLimit(c.kind),prev=g.board.shots;
  const target=c.kind==='lilac'&&c.bestTarget!==undefined?' · У друга '+c.bestTarget:'';
  const progress=g.board.winner!==null?'Испытание окончено':'Удар '+Math.min(prev+1,total)+' из '+total;
  if(!g.run&&g.displayedSpecial)return [progress,SPECIALS[g.displayedSpecial].name];
  return [progress,
    g.run?c.kind==='goalie'?'нАсок защищает лузу':'Шары в движении':prev?g.board.note+target:c.kind==='goalie'?'Забейте три шара в отмеченную лузу':'Золотой шар поднимает волну'+target];
}
