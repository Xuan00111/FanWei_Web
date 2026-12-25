import {extend} from './deadline.js'
import {e,ico,b,link,day,sec,count,pct,bar,badge,select,empty,enc} from '../shared/ui.js'
import {catalogVersion,relationName} from '../shared/api.ts'
import {describePreset} from '../reports/readerRules.js'
import {setBadge} from '../app/frame.js'
import {canRelease} from './projectRelease.js'
const sizeOf=p=>p.participant_count??p.participants.length
const readyForRelease=p=>p.read_only?p.rules.central_release&&p.status==='active'&&Date.parse(p.end_at)>Date.now()&&p.summary.all_waiting:canRelease(p)
const rowState=p=>p.status==='active'&&sizeOf(p)&&!p.summary.assigned&&p.summary.relations_ready<sizeOf(p)?'assign':p.status
const stages={draft:'草稿',assign:'评价关系指定中',active:'作答中',closed:'已关闭'}
const published=p=>Date.parse(p.published_at)||0
const meter=(n,total,color)=>`<div class="s-ratio"><span>${n} / ${total}</span><b>${pct(n,total)}</b></div>${total?bar(n,total,color):''}`
export function projectRows(ctx,projects,banks){
  const {main,user,action}=ctx,launch=user.role==='hr'
  // The editor updates its own array on draft saves. Sort a copy before finding the page.
  const ordered=()=>[...projects].sort((a,b)=>published(b)-published(a))
  let rows=ordered()
  const books=new Map(banks.map(v=>[v.id,v.name+' · '+catalogVersion(v)]))
  const stateKey='sendex.projects.'+user.id
  let saved={}
  try{if(performance.getEntriesByType('navigation')[0]?.type==='back_forward')saved=JSON.parse(sessionStorage.getItem(stateKey)||'{}')}catch{}
  let page=saved.page||1,size=saved.size||10,keyword=saved.keyword||'',stage=saved.stage||'',year=saved.year||''
  let expanded=new Set(saved.expanded||[])
  const mode=ctx.query.get('mode'),id=ctx.query.get('source')
  if(launch&&['copy','edit'].includes(mode)&&id){
    const index=rows.findIndex(p=>p.id===id)
    if(index>=0){
      year=stage=keyword=''
      page=Math.floor(index/size)+1
    }
  }
  const focus=ctx.query.get('focus')
  if(focus){
    const index=rows.findIndex(p=>p.id===focus)
    if(index>=0)page=Math.floor(index/size)+1
    history.replaceState(null,'','?page=projects')
  }
  const find=s=>main.querySelector(s)
  const config=p=>`<div class="s-config"><div><small>题本版本</small>${e(books.get(p.bank_id)||p.bank_id)}</div>
    <div><small>计分权重</small>${Object.entries(p.rules.weights||{}).map(([k,v])=>e(relationName[k])+' '+v+'%').join('　')}</div>
     ${p.rules.no_down_weights?'<div><small>无下属权重</small>'+['up','self','peer'].map(k=>e(relationName[k])+' '+p.rules.no_down_weights[k]+'%').join('　')+'</div>':''}
    ${p.read_only?'':'<div><small>授权对象预设</small>'+e(describePreset(p.reader_rule,p.participants))+'</div>'}
    <div><small>报告开放</small>${p.send_mode==='auto'?'自动开放':'手动开放'}
      <small>发布时间</small>${p.status==='draft'?'未发布':day(p.published_at,false,true)}</div></div>`
  function row(p){
    const {assigned,submitted,relations_ready,staff}=p.summary
    const status=rowState(p),draft=status==='draft'
    const go=(name,target,style='')=>link(name,target,'',p.id,style)
    const isOpen=expanded.has(p.id)
    const adminLinks=user.role==='admin'?`<a href="?page=corrections&amp;tab=project&amp;project=${enc(p.id)}">编辑项目</a> ${go('问卷与评分','corrections')}`:''
    const actions=()=>{
      if(p.read_only)return `<div class="s-tools">${adminLinks}<button type="button" data-expand="${e(p.id)}" aria-expanded="${isOpen}">${isOpen?'收起配置':'查看配置'}</button></div>`
    const edit=draft&&launch?b('继续编辑','editProject',p.id,'subtle'):p.can_reopen&&launch?b('重新启用','showReopen',p.id,'subtle'):
      readyForRelease(p)?go('前往统一发卷','progress','btn primary sm'):p.pending_anomalies?go('异常答卷','scores'):go('评价关系','relations')
      return `<div class="s-tools">${adminLinks} ${go('详情','projects')} ${edit}
        ${launch&&p.status==='active'?b('关闭项目','closeProject',p.id,'subtle'):''}
        <a title="通知与提醒" aria-label="通知与提醒" href="?page=notify&amp;project=${enc(p.id)}">${ico('notify')}</a>
        <details class="s-menu"><summary>更多${ico('down')}</summary><div>
          ${launch?b('复制项目','copyProject',p.id,'subtle'):''}${draft&&launch?b('发布项目','publish',p.id,'subtle'):''}
          ${go('评价关系处理','relations')}${go('进度看板','progress')}${go('异常与计分','scores')}
          ${go('报告管理','reports')}${go('报告授权设置','rules')}${go('通知与提醒','notify')}
          ${p.can_extend?b('调整测评周期','cycle',p.id,'subtle'):''}</div></details>
        </div>`
    }
    return `<tr class="s-project">
      <td data-label="项目"><div class="s-tools"><button type="button" data-expand="${e(p.id)}" aria-label="展开项目配置" aria-expanded="${isOpen}">${ico(isOpen?'down':'right')}</button>
        <div>${go(p.name,p.read_only?'corrections':'projects')}<small>${e(books.get(p.bank_id)||p.bank_id)}</small></div></div></td>
      <td data-label="状态">${badge(readyForRelease(p)?'待统一发卷':stages[status]||ctx.status(status),draft?'warn':status==='closed'?'gray':'blue')}</td>
      <td data-label="测评周期"><div><span class="s-date">${day(p.start_at)} 至</span><span class="s-date">${day(p.end_at)}</span>
        ${status==='active'&&p.end_at&&Date.parse(p.end_at)<Date.now()?'<small class="s-down">已过截止时间</small>':''}</div></td>
      <td data-label="被评价者">${sizeOf(p)} 人</td>
      <td data-label="关系完成率"><div>${meter(relations_ready,sizeOf(p),'green')}</div></td>
      <td data-label="答卷回收率"><div>${meter(submitted,assigned,'')}</div></td>
      <td data-label="负责人">${e(staff.join('、')||'—')}</td>
      <td data-label="操作">${actions()}</td></tr>${isOpen?'<tr class="s-project-info"><td colspan="8">'+config(p)+'</td></tr>':''}`
  }
  const yearOf=p=>String(p.rules.year||day(p.end_at).slice(0,4))
  const filtered=()=>rows.filter(p=>(!stage||rowState(p)===stage)&&(!year||year===yearOf(p))&&
    [p.name,p.id,books.get(p.bank_id),...p.summary.staff].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
  function draw(){
    const list=filtered()
    page=Math.min(Math.ceil(list.length/size)||1,Math.max(1,page))
    const labels=['项目名称 / 题本','状态','测评周期','被评价者','关系完成率','答卷回收率','负责人','操作']
    const controls=`<button type="button" data-expand-all>${expanded.size?'收起配置':'展开配置'}</button>
      <button type="button" data-refresh>刷新</button>`
    return sec('项目列表'+count(list.length),controls,'<small>按发布时间从新到旧</small>')+(list.length?`<table class="s-table s-projects"><thead><tr>${labels.map(x=>'<th>'+x+'</th>').join('')}</tr></thead>
      <tbody>${list.slice((page-1)*size,page*size).map(row).join('')}</tbody></table>`:empty('没有符合条件的项目。'))+
      `<div class="s-row s-pager"><div class="s-tools">${link('能力模型','model')}${link('题本管理','qbank')}${link('授权对象与提醒设置','rules')}${link('待确认事项','changes')}</div>
      <div class="s-right s-tools">共 ${list.length} 个项目 ${select('size','每页项目数',[5,10,20,50].map(n=>[n,n+' 条/页']),size)}
      <button type="button" data-page="-1" aria-label="上一页" ${page<=1?'disabled':''}>${ico('back')}</button>
      ${badge(page)}<button type="button" data-page="1" aria-label="下一页" ${page*size>=list.length?'disabled':''}>${ico('right')}</button></div></div>`
  }
  const redraw=()=>{find('[data-project-list]').innerHTML=draw()}
  main.addEventListener('input',({target:t})=>{
    if(t.name==='projectQuery')keyword=t.value
    else if(t.name==='projectStatus')stage=t.value
    else if(t.name==='projectYear')year=t.value
    else if(t.name==='size')size=Number(t.value)
    else return
    page=1;redraw()
  })
  main.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-expand],[data-expand-all],[data-page],[data-refresh],[data-clear-project]')
    if(!el)return
    if(el.hasAttribute('data-refresh'))return location.reload()
    if(el.hasAttribute('data-clear-project')){
      year=stage=keyword='';page=1;expanded.clear()
      for(const node of main.querySelectorAll('.s-project-filters input,.s-project-filters select'))node.value=''
    }else if(el.dataset.page)page+=Number(el.dataset.page)
    else if(el.hasAttribute('data-expand-all'))expanded=expanded.size?new Set():new Set(filtered().map(p=>p.id))
    else{
      const id=el.dataset.expand
      expanded.has(id)?expanded.delete(id):expanded.add(id)
    }
    redraw()
  })
  window.addEventListener('pagehide',()=>{try{sessionStorage.setItem(stateKey,JSON.stringify({page,size,stage,year,keyword,expanded:[...expanded],top:window.scrollY}))}catch{}})
  action('cycle',id=>{
    const item=rows.find(r=>r.id===id)
    if(!item?.can_extend)return
    extend(ctx,item)
  })
  ctx.mounted=()=>{
    setBadge(ctx.root,'scores',rows.reduce((n,p)=>n+(p.pending_anomalies||0),0))
    setBadge(ctx.root,'relations',rows.reduce((n,p)=>n+(p.read_only?0:p.participants.filter(r=>r.review==='review').length),0))
    if(launch&&mode==='new')find('[data-act=newProject]')?.click()
    if(launch&&['copy','edit'].includes(mode)&&id)Array.from(main.querySelectorAll('[data-act="'+mode+'Project"]')).find(el=>el.dataset.arg===id)?.click()
    if(focus)Array.from(main.querySelectorAll('[data-expand]')).find(el=>el.dataset.expand===focus)?.closest('tr').scrollIntoView({block:'center'})
    else if(saved.top)requestAnimationFrame(()=>window.scrollTo(0,saved.top))
  }
  const render=()=>`<div class="s-row s-project-filters"><input type="search" name="projectQuery" value="${e(keyword)}" aria-label="搜索项目" placeholder="搜索项目、题本或负责人">
    ${select('projectStatus','项目状态',[['','全部状态'],...Object.entries(stages)],stage)}
    ${select('projectYear','测评周期',[['','全部周期'],...[...new Set(rows.map(yearOf))].map(x=>[x,x])],year)}
    <button data-clear-project type="button">重置</button><div class="s-right s-tools">${launch?b(ico('plus')+' 新建项目','newProject',null,'primary'):''}</div></div>
    <div data-project-list>${draw()}</div>`
  ctx.refreshProjects=()=>{rows=ordered();return render()}
  return render()
}
