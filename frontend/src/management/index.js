import {request,e,empty,day,link,badge,ico} from '../shared/ui.js'
import {setBadge} from '../app/frame.js'
import {canRelease} from '../projects/projectRelease.js'
import {relations} from './relations.js'
import {progress} from './progress.js'
import {scores} from './scores.js'
import {reports} from './reports.js'
import './manage.css'

export async function manage(ctx){
  const {main,root,page,query,user}=ctx
  root.classList.add('mx')
  if(innerWidth<=1160)root.querySelector('.s-fold').click()
  for(const group of root.querySelectorAll('.s-nav-group')){
    if(!group.querySelector('[aria-current]')&&!group.querySelector('[href="?page=inbox"]'))
      group.querySelector('button').setAttribute('aria-expanded','false')
  }
  // Position a table menu within the viewport even when the table is scrolled.
  main.addEventListener('toggle',ev=>{
    const menu=ev.target
    if(!menu.matches('.mx-scroll .s-menu[open]'))return
    const rect=menu.querySelector('summary').getBoundingClientRect(),list=menu.querySelector('div')
    const top=rect.bottom+list.offsetHeight+10>innerHeight?rect.top-list.offsetHeight-4:rect.bottom+4
    menu.style.setProperty('--menu-top',Math.max(8,top)+'px')
    menu.style.setProperty('--menu-right',Math.max(8,innerWidth-rect.right)+'px')
  },true)
  const projects=await request('/projects')
  const p=ctx.project?projects.find(p=>p.id===ctx.project):
    (page==='scores'&&projects.find(p=>p.pending_anomalies))||projects.find(p=>p.status==='active')||projects[0]
  if(!p)return empty(ctx.project?'当前账号无权管理该项目或项目不存在。':'暂无获授权的项目。')+link('返回项目总览','projects')
  setBadge(root,'scores',projects.reduce((n,x)=>n+(x.pending_anomalies||0),0))
  setBadge(root,'relations',projects.reduce((n,x)=>n+x.participants.filter(u=>u.review==='review').length,0))
  const base='/projects/'+encodeURIComponent(p.id)
  const [roster,units]=await Promise.all([request('/assignable'),request('/departments?flat=true')])
  const org=new Map(units.map(v=>[v.id,v]))
  const users=new Map(roster.map(v=>[v.id,v]))
  function profile(v){
    const info=users.get(v.id)||{}
    const path=[],seen=new Set()
    let unit=org.get(info.department_id)
    while(unit&&!seen.has(unit.id)){
      seen.add(unit.id);path.unshift({id:unit.id,name:unit.name});unit=org.get(unit.parent_id)
    }
    return {...info,...v,org_path:path,subject_id:v.id,subject:v.name}
  }
  const members=new Map(p.participants.map(v=>[v.id,profile(v)]))
  const go=(name,page,style='',id='')=>link(name,page,id,p.id,style)
  const active=p.status==='active'
  const open=active&&(!p.end_at||Date.parse(p.end_at)>Date.now())
  const stage=canRelease(p)?'待统一发卷':!p.summary.assigned&&p.participants.some(u=>u.review!=='approved')?'指定中':'作答中'
  function header(actions,sub=''){
    return `<div class="mx-head"><div class="s-tools"><h1><span>${e(p.name)}</span>${ico('down')}
      <select aria-label="切换测评项目" name="pid">${projects.map(x=>`<option value="${e(x.id)}" ${p.id===x.id?'selected':''}>${e(x.name)}</option>`).join('')}</select></h1>
      ${badge(active?stage:p.status==='closed'?'已关闭':'草稿',active?'blue':'gray')}</div>
      <div class="s-tools mx-actions">${actions}</div>
      ${sub?`<div class="mx-meta">${ico('calendar')} ${day(p.start_at)} 至 ${day(p.end_at,false,page==='progress')} ${sub}</div>`:''}</div>`
  }
  main.addEventListener('change',ev=>{
    if(ev.target.name==='pid')location.assign('?'+new URLSearchParams({page,project:ev.target.value}))
  })
  const key='management.'+[user.id,page,p.id].join('.')
  const focus=['progress','relations'].includes(page)&&members.has(ctx.id)?[ctx.id]:[]
  const filter={q:'',ids:focus,state:'',page:1,size:10,history:false}
  if(['reload','back_forward'].includes(performance.getEntriesByType('navigation')[0]?.type)){
    try{Object.assign(filter,JSON.parse(sessionStorage.getItem(key)||'{}'))}catch{}
  }
  window.addEventListener('pagehide',()=>{
    try{sessionStorage.setItem(key,JSON.stringify({...filter,top:window.scrollY}))}catch{}
  })
  const env={...ctx,query,p,project:p.id,base,go,header,roster,users,members,active,open,filter}
  const html=await ({relations,progress,scores,reports})[page](env)
  ctx.mounted=()=>{
    env.mounted?.()
    if(filter.top)requestAnimationFrame(()=>window.scrollTo(0,filter.top))
  }
  return html
}
