import {e,ico,tab,count} from '../shared/ui.js'
import {pages} from '../operations/common.js'

export const reset=`<button type="reset" class="btn subtle s-right">${ico('my-history')} 重置</button>`
export const check=(name,text,checked=false,value='1')=>`<label class="adm-check"><input type="checkbox" name="${name}" value="${e(value)}" ${checked?'checked':''}>${e(text)}</label>`
export const note=html=>`<div class="adm-note">${ico('audit')}<span>${html}</span></div>`
export const listHost='<div data-rows></div><div class="op-pager" data-pager></div>'
export const status=u=>`<span class="adm-status ${u.active?'':'off'}">${u.active?'在职':'停用'}</span>`
export const lookup=(host,name)=>host.querySelector('[name="'+name+'"]')
export const filters=html=>`<form class="s-row adm-filters" data-filter>${html}${reset}</form>`
export function paginated(main,filtered,paint,changed){
  const form=main.querySelector('[data-filter]')
  const pager=pages(main,'[data-pager]',draw)
  function draw(start=false){
    const rows=filtered(Object.fromEntries(new FormData(form)))
    const current=pager(rows,start)
    main.querySelector('[data-rows]').innerHTML=paint(current)
    changed?.(rows,current)
  }
  form.oninput=()=>draw(true)
  form.onsubmit=ev=>{ev.preventDefault();draw(true)}
  // Native reset restores the controls after the reset event has finished.
  form.onreset=()=>requestAnimationFrame(()=>draw(true))
  draw()
  return draw
}

export const countedTab=(title,n,id,active,attr)=>`<button type="button" class="s-tab" data-${attr}="${e(id)}" aria-pressed="${active}">${e(title)} ${count(n)}</button>`
export function panels(titles,initial,views,extra=''){
  const key=Object.hasOwn(titles,initial)?initial:Object.keys(titles)[0]
  const button=([id,t])=>Array.isArray(t)?countedTab(t[0],t[1],id,id===key,'panel'):tab(t,id,id===key,'panel')
  return `<div class="s-tabs adm-tabs">${Object.entries(titles).map(button).join('')}${extra}</div>`+
    Object.keys(titles).map(k=>`<section data-pane="${k}" ${key===k?'':'hidden'}>${views[k]}</section>`).join('')
}
export function bindPanels(main){
  for(const btn of main.querySelectorAll('[data-panel]'))btn.onclick=()=>{
    for(const item of main.querySelectorAll('[data-panel]'))item.setAttribute('aria-pressed',String(btn===item))
    for(const pane of main.querySelectorAll('[data-pane]'))pane.hidden=pane.dataset.pane!==btn.dataset.panel
  }
}

// Each tab is an independently versioned form. Saving one must not discard edits in another.
export function guardForms(ctx){
  const dirty=new Set(),busy=new Set()
  ctx.guards.register(()=>!dirty.size&&!busy.size)
  function mark(form,value=true){
    if(value)dirty.add(form)
    else dirty.delete(form)
    form.querySelector('[data-dirty]')?.toggleAttribute('hidden',!value)
    const pane=form.closest('[data-pane]')?.dataset.pane
    if(pane)ctx.main.querySelector('[data-panel="'+pane+'"]')?.classList.toggle('adm-edited',
      [...dirty].some(el=>el.closest('[data-pane]')?.dataset.pane===pane))
  }
  for(const form of ctx.main.querySelectorAll('form[data-editor]')){
    form.onsubmit=ev=>ev.preventDefault()
    form.addEventListener('input',ev=>{if(ev.target.name&&ev.target.type!=='search')mark(form)})
  }
  async function save(form,fn){
    if(busy.has(form)||!form.reportValidity())return
    busy.add(form)
    form.inert=true
    try{await fn(new FormData(form));mark(form,false)}
    finally{busy.delete(form);form.inert=false}
  }
  return {save,mark}
}
export const footer=(hint,buttons)=>`<footer class="adm-actions s-row"><span>${ico('users')} ${hint}</span><small data-dirty hidden>尚未保存</small><div class="s-tools s-right">${buttons}</div></footer>`
