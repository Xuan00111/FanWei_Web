import {e,enc,b,link,request,empty,options} from '../ui.js'
import {ico} from './icons.js'
export {e,enc,b,link,request,empty,options,ico}
export const fmt=n=>Number.isFinite(n)?n.toFixed(2):'—'
export const pct=(v,n)=>n?Math.round(v*100/n)+'%':'—'
export const badge=(text,kind='blue')=>`<span class="s-tag ${kind}">${e(text)}</span>`
export const uniq=items=>[...new Set(items)]
export const count=n=>`<span class="s-count">${e(n)}</span>`
export const bar=(value,total=100,color='')=>`<span class="s-bar ${color}"><i style="width:${total?Math.max(0,Math.min(100,value*100/total)):0}%"></i></span>`
export const sec=(title,tools='',hint='')=>`<div class="s-heading"><h2>${title}</h2>${hint}<div class="s-tools">${tools}</div></div>`
export const field=(label,body)=>`<label class="s-field"><span>${label}</span>${body}</label>`
export const select=(name,label,items,current='')=>`<select aria-label="${e(label)}" name="${e(name)}">${options(items,current)}</select>`
export const day=(s,short=false,time=false)=>{
  if(!s||!Number.isFinite(Date.parse(s)))return '—'
  const v=new Date(Date.parse(s)+8*3600000).toISOString()
  return v.slice(short?5:0,10)+(time?' '+v.slice(11,16):'')
}
export const metric=(label,value,unit='',icon='',tone='')=>`<div class="s-metric">${icon?`<span class="s-symbol ${tone}">${ico(icon)}</span>`:''}<div><span>${e(label)}</span><strong>${e(value)}</strong>${unit}</div></div>`
export const stats=(...a)=>'<div class="s-stats">'+a.join('')+'</div>'
export const tab=(title,id,active,attr='tab')=>`<button type="button" class="s-tab" data-${attr}="${e(id)}" aria-pressed="${!!active}">${e(title)}</button>`
export function table(headers,rows,none='暂无记录',cls=''){
  if(!rows.length)return empty(e(none))
  return `<div class="s-scroll"><table class="s-table ${cls}"><thead><tr>${headers.map(h=>'<th scope="col">'+e(h)+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map((v,i)=>`<td data-label="${e(headers[i])}">${v??'—'}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`
}
export function dialog(ctx,title,body,actions=''){
  const d=document.createElement('dialog')
  d.className='s-dialog'
  d.setAttribute('aria-label',title)
  d.innerHTML=`<header><h2>${e(title)}</h2><button type="button" data-dismiss aria-label="关闭">${ico('close')}</button></header><div class="s-dialog-body">${body}</div><footer><button class="btn" type="button" data-dismiss>${actions?'取消':'关闭'}</button>${actions}</footer>`
  d.addEventListener('click',ev=>{if(ev.target.closest('[data-dismiss]'))d.close()})
  d.onclose=()=>d.remove()
  ctx.root.append(d)
  d.showModal()
  return d
}
export function openDetails(ctx,title,html){
  ctx.action('detailInfo',()=>dialog(ctx,title,html))
  return b(ico('person')+' '+e(title),'detailInfo',null,'subtle')
}
export function bindFilters(main,draw){
  main.addEventListener('input',event=>{
    if(event.target.matches('input[type=search],select,input[type=checkbox]'))draw()
  })
}
export function reportFile(r){
  return r.access?.can_download?`<a href="/api/reports/${enc(r.id)}/file" class="btn" download>下载报告</a>`:''
}
