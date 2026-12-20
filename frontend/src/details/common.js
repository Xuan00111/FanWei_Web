import {e,ico} from '../shared/ui.js'
export const note=html=>`<div class="ev-note">${ico('audit')}${html}</div>`
export const emptyBlock=(icon,title,msg)=>`<div class="ev-blank"><span class="s-symbol">${ico(icon)}</span><strong>${e(title)}</strong><span>${e(msg)}</span></div>`
export const pairs=list=>`<dl class="ev-kv">${list.map(([k,v])=>'<dt>'+e(k)+'</dt><dd>'+e(v??'—')+'</dd>').join('')}</dl>`
export const check=(name,label,v)=>`<label class="ev-check"><input type="checkbox" name="${name}" ${v?'checked':''}>${e(label)}</label>`
export const fieldValue=(form,k)=>form.elements.namedItem(k).value
export function activeTab(host,fn){
  for(const el of host.querySelectorAll('[data-switch]'))el.onclick=()=>{
    const key=el.dataset.switch
    for(const btn of host.querySelectorAll('[data-switch]'))btn.setAttribute('aria-pressed',String(el===btn))
    for(const pane of host.querySelectorAll('[data-sheet]'))pane.hidden=pane.dataset.sheet!==key
    fn?.(key)
  }
}
