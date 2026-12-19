import {e,b,enc,request,dialog,select,empty,ico,day,badge,pct} from '../ui.js'
import {personPicker} from '../selector.js'

export const dateText=d=>d?day(d,false,true):'—'
export const due=r=>['draft','returned'].includes(r.review)
export const submitted=r=>['review','ready','approved'].includes(r.review)
export const tag=r=>r.review==='approved'?badge('已发卷','ok'):r.review==='ready'?badge('待统一发卷'):
  r.review==='review'?badge('待审核','warn'):r.review==='returned'?badge('已退回','bad'):badge('待指定')
export const total=(rows,key)=>rows.reduce((n,r)=>n+(r[key]||0),0)
export const percent=(v,n)=>n?(100*v/n).toFixed(2)+'%':'—'
export const ring=(v,n,label='',lime=false)=>`<span class="mx-ring ${label?'large':''} ${lime?'lime':''}">
  <svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="19" pathLength="100"/>
  <circle cx="21" cy="21" r="19" pathLength="100" stroke-dasharray="${n?v/n*100:0} 100" transform="rotate(-90 21 21)" /></svg>
  <span>${label?percent(v,n):pct(v,n)}${label?'<small>'+label+'</small>':''}</span></span>`
export const tools=(...list)=>'<div class="s-tools">'+list.join('')+'</div>'
export function menu(title,body){
  return `<details class="s-menu"><summary aria-label="${e(title||'更多操作')}" class="${title?'mx-drop':''}">${title?e(title)+ico('down'):ico('more')}</summary><div>${body}</div></details>`
}
export function panel(ctx,title,body,actions='',drawer=false){
  const el=dialog(ctx,title,body+'<p class="mx-error" role="alert"></p>',actions)
  if(drawer)el.classList.add('mx-drawer')
  return el
}
export const submit=(label,cls='primary')=>`<button type="button" class="btn ${cls}" data-submit>${e(label)}</button>`
export function bind(d,run){
  const button=d.querySelector('[data-submit]')
  let busy=false
  d.addEventListener('cancel',ev=>{if(busy)ev.preventDefault()})
  button.onclick=async()=>{
    if(busy)return
    const status=d.querySelector('.mx-error')
    status.textContent=''
    busy=true
    const controls=[...d.querySelectorAll('button:not(:disabled)')]
    controls.forEach(el=>el.disabled=true)
    try{await run(d,button)}catch(error){
      status.textContent=error.message;status.scrollIntoView({block:'nearest'})
    }finally{busy=false;controls.forEach(el=>el.disabled=false)}
  }
}
export function results(d,title,html,reload=false){
  d.querySelector('header h2').textContent=title
  d.querySelector('.s-dialog-body').innerHTML=html
  d.querySelector('footer').innerHTML='<button type="button" class="btn primary" data-dismiss>完成</button>'
  if(reload)d.addEventListener('close',()=>location.reload(),{once:true})
}
export const person=u=>'<b>'+e(u.name)+'</b><small>'+e([u.department,u.position].filter(Boolean).join(' · '))+'</small>'
export const matching=(f,r,extra=[])=> (!f.ids.length||f.ids.includes(r.id))&&
  [r.name,r.employee_no,r.id,r.department,r.position,...extra].join(' ').toLowerCase().includes(f.q.trim().toLowerCase())
export function filters(ctx,statuses,placeholder,extra=''){
  const f=ctx.filter
  return `<label class="mx-search">${ico('search')}<input name="search" type="search" placeholder="${e(placeholder)}" aria-label="${e(placeholder)}" value="${e(f.q)}"></label>
    ${b(ico('org')+' <span data-org-label>'+(f.ids.length?'已选 '+f.ids.length+' 人':'按组织筛选')+'</span>'+ico('down'),'orgFilter')}
    ${select('state','状态',[['','全部状态'],...statuses],f.state)}${extra}${b('重置','resetFilter',null,'subtle')}`
}
export function initFilters(ctx,people,redraw,changed=()=>{}){
  const {main,filter:f,action}=ctx
  const change=()=>{f.page=1;changed();redraw()}
  const org=ids=>{
    f.ids=ids
    main.querySelector('[data-org-label]').textContent=ids.length?'已选 '+ids.length+' 人':'按组织筛选'
    change()
  }
  action('orgFilter',()=>personPicker(ctx,people,f.ids,org))
  action('resetFilter',()=>{
    f.q=f.state='';f.history=false
    for(const el of main.querySelectorAll('[name=search],[name=state]'))el.value=''
    const history=main.querySelector('[name=history]')
    if(history)history.checked=false
    org([])
  })
  main.addEventListener('input',({target:t})=>{
    if(t.name==='search')f.q=t.value
    else if(t.name==='state')f.state=t.value
    else if(t.name==='history')f.history=t.checked
    else return
    change()
  })
  action('jumpPage',n=>{f.page=Number(n);redraw()})
  main.addEventListener('change',({target:t})=>{if(t.name==='pageSize'){f.size=Number(t.value);f.page=1;redraw()}})
  return {org,change}
}
export const grid=(labels,body,message='没有符合条件的记录',cls='')=>body?`<div class="mx-scroll"><table class="s-table keep ${cls}">
  <thead><tr>${labels.map(h=>'<th scope="col">'+h+'</th>').join('')}</tr></thead><tbody>${body}</tbody></table></div>`:empty(message)
export const tr=(cells,cls='')=>`<tr class="${cls}">${cells.map(x=>'<td>'+(x??'—')+'</td>').join('')}</tr>`
export function paginate(ctx,list){
  const f=ctx.filter,last=Math.ceil(list.length/f.size)||1
  f.page=Math.min(last,Math.max(1,f.page))
  const pages=[...new Set([1,f.page-1,f.page,f.page+1,last].filter(n=>n>=1&&n<=last))].sort((a,b)=>a-b)
  const btn=(n,html,aria)=>b(html,'jumpPage',n,'sm'+(n===f.page?' primary':''),' aria-label="'+aria+'" '+(n<1||n>last?'disabled':''))
  const footer=list.length>10||f.size!==10?`<div class="s-row mx-pages">共 ${list.length} 条<div class="s-tools s-right">
    ${select('pageSize','每页条数',[10,20,50,100].map(n=>[n,n+' 条 / 页']),f.size)}${btn(f.page-1,ico('back'),'上一页')}
    ${pages.map((n,i)=>(i&&n-pages[i-1]>1?' … ':'')+btn(n,String(n),'第 '+n+' 页')).join('')}${btn(f.page+1,ico('right'),'下一页')}</div></div>`:''
  return {rows:list.slice((f.page-1)*f.size,f.page*f.size),footer}
}
export function exportSummary(ctx,kind){
  const title=({reports:'报告',relations:'评价关系',progress:'回收进度'})[kind]
  const d=panel(ctx,'导出'+title+'汇总',`<h3>${e(ctx.p.name)}</h3>
    <p class="s-help">导出整个项目的匿名统计，不含姓名、工号、答卷或读者名单。页面筛选不改变导出范围，下载时会再次校验权限和样本量。</p>`,submit('生成统计文件'))
  bind(d,async()=>{
    const job=await request('/exports','POST',{kind,projects:[ctx.p.id]})
    const info=await request('/exports/'+enc(job.id))
    results(d,'统计文件已生成',`<a class="btn primary" href="/api/exports/${enc(job.id)}?download=true" download>下载 CSV</a>　${e(info.watermark)}`)
  })
}
