import {jsx as render,jsxs as many,Fragment} from 'react/jsx-runtime';
import {host} from '../lib/host';

export {Fragment};
let parts:RegExp;
export function translate(text:unknown):any {
  if(typeof text!=='string'||document.documentElement.lang!=='en'||!/[а-яё]/i.test(text))return text;
  if(text===host?.player.display_name||text===host?.peer?.display_name)return text;
  const catalog=(parent as any).BananzaI18n.poolText;
  const literal=text.trim().replace(/\s+/g,' ');
  if(catalog[literal])return text.replace(text.trim(),catalog[literal]);
  // Dynamic status strings join a note, a score and one or more shot hints.
  parts??=new RegExp(Object.keys(catalog).sort((a,b)=>b.length-a.length).map(x=>x.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&')).join('|'),'g');
  return text.replace(parts,part=>catalog[part]);
}
function localized(factory:typeof render) {
  return (tag:any,props:any,key:any)=>{
    if(typeof tag==='string'||tag===Fragment){
      props={...props};
      for(const field of ['title','aria-label','alt','placeholder'])if(props[field])props[field]=translate(props[field]);
      props.children=Array.isArray(props.children)?props.children.map(translate):translate(props.children);
    }
    return factory(tag,props,key);
  };
}
export const jsx=localized(render);
export const jsxs=localized(many);
