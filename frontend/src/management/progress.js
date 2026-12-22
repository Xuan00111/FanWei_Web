import {e,b,enc,ico,request,table,bar,badge,sec,select,count,day,link} from '../shared/ui.js'
import {relationName} from '../shared/api.ts'
import {releasePanel} from '../projects/projectRelease.js'
import {extend} from '../projects/deadline.js'
import {answerExport} from './answerExport.js'
import {ring,person,menu,tr,grid,percent,tag,submitted,due,total,filters,initFilters,matching,paginate,panel,exportSummary} from './common.js'
import {reminders} from './reminders.js'

const stages={assigned:'已发卷',due:'待指定',review:'待审核',ready:'待统一发卷',outstanding:'待补交',refill:'待重填',under_review:'异常待审',excluded:'无效',done:'已交齐'}
const taskNames={valid:'有效',pending:'待审核',excluded:'无效',refill:'待重填',in_progress:'填写中',not_started:'未开始'}
const matches=(u,s)=>!s||({due:due(u),review:u.review==='review',ready:u.review==='ready',assigned:u.review==='approved',
  done:u.assigned>0&&!u.outstanding})[s]||u[s]>0
const ratio=(n,t)=>`<b>${n}</b> / ${t}`
const pctBar=(n,t,lime='')=>`<span class="mx-rate">${bar(n,t,lime)} ${percent(n,t)}</span>`
const cell=(title,n,k)=>b(title+' '+n,'byProgress',k,'subtle')
function overview(list){
  const n=list.length,done=list.filter(submitted).length,issued=list.filter(u=>u.review==='approved').length
  const sum=k=>total(list,k),all=sum('assigned'),current=sum('submitted')
  const data=(title,key)=>`<div class="${key==='submitted'?'mx-key':''}"><span>${title}</span><span>${ratio(sum(key),all)} 份</span><b>${percent(sum(key),all)}</b></div>`
  return `<div class="mx-overview">
    <section>${ring(done,n,'指定进度')}<div><h3>指定名单已提交</h3>
      <strong>${done}</strong> / ${n} 人
      <div class="s-tools">${cell('待指定',list.filter(due).length,'due')} ${cell('待审核',list.filter(r=>r.review==='review').length,'review')}</div>
      已发卷 ${issued} / ${n} 人</div></section>
    <section>${ring(current,all,'回收率',true)}<div class="mx-total">
      <h3>答卷回收　<small>应收 ${all} 份</small></h3>${data('曾提交','ever_submitted')}${data('当前已交','submitted')}${data('有效','valid')}</div></section>
    <section><div class="mx-breakdown">${['outstanding','refill','under_review','excluded'].map(k=>b(`<span>${k==='refill'?'其中':''}${stages[k]}</span><b>${sum(k)} 份</b>`,'byProgress',k,'subtle')).join('')}</div></section>
    </div>`
}
function departments(ctx,rows,expanded,groups){
  const buckets=new Map()
  groups.clear()
  // Group under the highest unit with participants of its own. Keep empty company roots out of the table.
  const present=new Set([...ctx.members.values()].map(r=>r.department_id))
  for(const r of rows){
    const path=r.org_path.filter(u=>present.has(u.id))
    if(!path.length)path.push({name:r.department,id:r.department})
    let level=buckets
    for(const u of path){
      if(!level.has(u.id))level.set(u.id,{...u,children:new Map(),members:[]})
      const record=level.get(u.id)
      record.members.push(r);groups.set(u.id,record.members);level=record.children
    }
  }
  const branch=(nodes,depth=0)=>[...nodes.values()].sort((a,b)=>a.id.localeCompare(b.id,'zh-CN',{numeric:true})).map(g=>{
    const list=g.members,n=list.length,done=list.filter(submitted).length
    const sent=list.filter(r=>r.review==='approved').length,unpaid=total(list,'outstanding'),all=total(list,'assigned'),got=total(list,'submitted')
    const open=expanded.has(g.id)
    const expand=g.children.size?b(ico(open?'down':'right'),'toggleDept',g.id,'subtle',' aria-label="展开分组" aria-expanded="'+open+'"'):'<span class="mx-spacer"></span>'
    return tr([`<div class="mx-indent" style="padding-left:${depth*18}px">${expand}${b(e(g.name),'deptShow',g.id,'subtle')}</div>`,
      n,'<span class="mx-fraction">'+bar(done,n)+ratio(done,n)+'</span>',sent,ratio(got,all),total(list,'valid'),
      unpaid?b(unpaid+'','deptDue',g.id,'subtle'):'0',all?pctBar(got,all,'green'):'—',b('查看'+ico('right'),'deptShow',g.id,'subtle')])+
      (open?branch(g.children,depth+1):'')
  }).join('')
  return grid(['部门','被评人','已指定 / 应指定','已发卷','已交 / 应收','有效','待补交','回收率','操作'],branch(buckets),'当前没有符合条件的部门。','mx-depts')
}
async function collection(ctx,u){
  const {p,active,base}=ctx
  const rows=await request(base+'/progress/'+enc(u.id))
  const d=panel(ctx,'回收明细 · '+u.name,
    `<div class="s-tools">${person(u)}${tag(u)}</div>
    <p class="s-help">应收 ${u.assigned} 份　已交 ${u.submitted} 份　有效 ${u.valid} 份　待补交 ${u.outstanding} 份</p>
    <div class="s-tools">${select('relation','评价关系',[['','全部关系'],...Object.entries(relationName)])}
    ${select('taskStatus','答卷状态',[['','全部状态'],['due','待补交'],...Object.entries(taskNames)])}</div><div data-tasks></div>`,
    active&&u.outstanding?b('催办未完成答卷','urgeAnswers',u.id,'primary'):'',true)
  function render(){
    const relation=d.querySelector('[name=relation]').value,state=d.querySelector('[name=taskStatus]').value
    d.querySelector('[data-tasks]').innerHTML=table(['评价人','评价关系','作答状态','截止时间','操作'],rows.flatMap((r,i)=>{
      if(relation&&r.relation!==relation||state&&(state==='due'?r.status!=='pending':state!==r.collection_state))return []
      const can=active&&r.status==='pending'
      return [[e(r.name),e(relationName[r.relation]),badge(taskNames[r.collection_state]||ctx.status(r.status),r.collection_state==='valid'?'ok':'gray')+'<small>第 '+r.attempt+' 轮</small>',
        day(r.end_at,false,true),can?`<div class="s-tools"><button class="btn subtle" data-remind="${i}">单项催办</button>${p.can_extend?'<button class="btn subtle" data-moretime="'+i+'">单卷延期</button>':''}</div>`:'—']]
    }),'没有符合条件的答卷。','keep')
  }
  d.onchange=render
  d.addEventListener('click',({target:t})=>{
    if(t.dataset.remind!=null)reminders(ctx,[u],'answers',rows[t.dataset.remind])
    if(t.dataset.moretime!=null){
      const r=rows[t.dataset.moretime]
      extend(ctx,p,u.name+' · '+r.name+' · 第 '+r.attempt+' 轮',{task_id:r.id},r.end_at)
    }
  })
  render()
}

export async function progress(ctx){
  const {p,base,go,open,active,main,header,action,members,filter:f}=ctx
  const [data,relations]=await Promise.all([request(base+'/progress'),request(base+'/relationship-status')])
  const byId=new Map(relations.map(u=>[u.subject_id,u]))
  const rows=data.map(u=>({...members.get(u.id),...u,manager:byId.get(u.id)?.manager||ctx.users.get(members.get(u.id)?.manager_id)?.name,
    manager_id:byId.get(u.id)?.manager_id||members.get(u.id)?.manager_id})).sort((a,b)=>b.outstanding-a.outstanding||b.assigned-a.assigned)
  const byPerson=new Map(rows.map(u=>[u.id,u]))
  const expanded=new Set(),groups=new Map()
  const visible=()=>rows.filter(r=>matching(f,r,[r.manager])&&matches(r,f.state))
  const audit=`<a href="?page=audit&amp;action=催办&amp;reference=${enc(p.id)}">催办记录</a>`
  const deliveries=`<a href="?page=deliveries&amp;event=task_reminder&amp;project=${enc(p.id)}">催办与延期投递结果</a>`
  const logFor=u=>`<a href="?page=audit&amp;action=催办&amp;reference=${enc(p.id+'/'+u.id)}">催指定记录</a>`
  function tools(u){
    const links=(u.assigned?b('回收明细','collection',u.id,'subtle'):'')+
      (open&&due(u)&&u.manager_id?b('催指定','urgeAssignment',u.id,'subtle'):'')+
      (active&&u.outstanding?b('催答卷','urgeAnswers',u.id,'subtle'):'')
    return `<div class="s-tools">${links}${menu('',go('评价关系','relations','',u.id)+(u.manager_id?logFor(u):'')+
      (p.can_extend&&u.assigned?b('按人延期','extendMember',u.id,'subtle'):'')+go('异常答卷','scores'))}</div>`
  }
  function redraw(){
    const list=visible(),page=paginate(ctx,list)
    main.querySelector('#mx-total').innerHTML=overview(list)
    main.querySelector('#mx-dept').innerHTML=departments(ctx,list,expanded,groups)
    main.querySelector('[data-act=expandAll]').innerHTML=ico('down')+(expanded.size?'收起班组':'展开班组')
    main.querySelector('.s-count').textContent=list.length+' 人'
    main.querySelector('#mx-list').innerHTML=grid(['被评人 / 岗位','部门','指定人','评价关系','曾提交 / 应收','已交','有效','填写中','未开始','待补交','回收率','操作'],
      page.rows.map(r=>tr(['<b>'+e(r.name)+'</b><small>'+e(r.position||'')+'</small>',e(r.department),e(r.manager||'—'),tag(r),
        ratio(r.ever_submitted,r.assigned),r.submitted,r.valid,r.in_progress,Math.max(0,r.outstanding-r.in_progress-r.refill),
        r.outstanding?b(String(r.outstanding),'collection',r.id,'subtle'):0,percent(r.submitted,r.assigned),tools(r)])).join(''),'当前没有符合条件的被评人。','mx-people')+page.footer
  }
  const {org,change}=initFilters(ctx,rows,redraw)
  const state=k=>{f.state=k;main.querySelector('[name=state]').value=k}
  action('byProgress',k=>{state(k);change()})
  action('toggleDept',id=>{expanded.has(id)?expanded.delete(id):expanded.add(id);redraw()})
  action('expandAll',()=>{if(expanded.size)expanded.clear();else for(const r of rows)for(const node of r.org_path)expanded.add(node.id);redraw()})
  const show=(id,dueOnly=false)=>{
    if(dueOnly)state('outstanding')
    org(groups.get(id).map(r=>r.id));main.querySelector('#mx-list').scrollIntoView({block:'center'})
  }
  action('deptShow',id=>show(id));action('deptDue',id=>show(id,true))
  action('collection',id=>collection(ctx,byPerson.get(id)))
  action('extendMember',id=>extend(ctx,p,byPerson.get(id).name,{subject_id:id}))
  action('extendAll',()=>extend(ctx,p))
  action('urgeAssignment',id=>reminders(ctx,id?[byPerson.get(id)]:visible(),'assignment'))
  action('urgeAnswers',id=>reminders(ctx,id?[byPerson.get(id)]:visible(),'answers'))
  action('batchRemind',()=>panel(ctx,'批量催办','<p>仅催办当前筛选范围。请分别核对主管名单或未交答卷。</p><div class="s-tools">'+
    (open?b('按主管催指定','urgeAssignment'):'')+b('催办未交答卷','urgeAnswers')+'</div>'))
  action('progressHelp',()=>panel(ctx,'统计口径','<p>指定已提交含待审核、待统一发卷和已发卷。应收按已发出的问卷计算。当前已交包括有效、待复核和无效答卷。退回重填计入曾提交和待补交，重交后按最新一轮统计。回收率为当前已交除以应收。</p>'))
  const remaining=p.end_at?Math.ceil((Date.parse(p.end_at)-Date.now())/86400000):null
  const extra=menu('更多操作',go('项目详情','projects')+go('评价关系审核','relations')+go('授权对象与提醒设置','rules')+
    go('通知与提醒','notify')+go('组织变动及申请','changes')+go('异常与计分','scores')+
    (p.can_extend?b('全项目延期','extendAll',null,'subtle'):''))
  action('progressSummary',()=>exportSummary(ctx,'progress'))
  const exportMenu=menu('导出',answerExport(action,p.id,'subtle')+b('导出回收进度','progressSummary',null,'subtle')+go('导出项目统计','export')+'<a href="/api'+e(base)+'/answers.csv" download>已交答卷明细（CSV）</a>')
  ctx.mounted=redraw
  const pending=rows.some(r=>due(r)||r.outstanding)
  return header(extra+exportMenu+(active&&pending?b(ico('bell')+' 批量催办','batchRemind','','primary'):''),
    (active&&remaining!=null?badge(remaining<=0?'已截止':'距截止 '+remaining+' 天','warn'):'')+'<span>被评人 '+rows.length+' 人</span>'+go('返回项目','projects'))+
    releasePanel(p,rows,action,link)+
    '<div class="s-row mx-filters">'+filters(ctx,Object.entries(stages),'被评人、工号、部门或岗位')+'<div class="s-right">'+b('统计口径','progressHelp','','subtle')+'</div></div><div id="mx-total"></div>'+
    sec('部门进度','<small>按被评人所属部门汇总，含下级班组</small>'+b('展开班组','expandAll','','subtle'))+
    '<div id="mx-dept"></div>'+sec('被评人进度'+count(rows.length),(open?b(ico('users')+' 按主管催指定','urgeAssignment','','subtle'):'')+
      (active?b(ico('bell')+' 催办未交答卷','urgeAnswers','','subtle'):'')+audit)+
    '<div id="mx-list"></div><div class="mx-foot">'+deliveries+'<a href="?page=audit&amp;action=每日&amp;reference='+enc(p.id)+'">每日提醒记录</a>'+go('通知模板与自动提醒','notify')+'</div>'
}
