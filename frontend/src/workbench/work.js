import {b,e,enc,ico,badge,bar,metric,stats,day,sec,link,count,empty,tab,request,dialog,table} from '../shared/ui.js'
import {setBadge} from '../app/frame.js'
import {relationName} from '../shared/api.ts'
import {visibleMessages} from './inbox.js'

const flag=s=>s?badge('已读','gray'):badge('未读','warn')
const profile=u=>`<h1>${e(u.name)}</h1><span class="s-note">${e([u.department,u.position].filter(Boolean).join(' · '))}</span>`
const meter=t=>t.total_count?`<div class="s-meter">${bar(t.answered_count,t.total_count)} <small>${t.answered_count} / ${t.total_count} 题</small></div>`:'—'
const taskKey=t=>[t.project_id,t.subject_id].join('/')
export async function messages(ctx){
  const {user,action,main,root}=ctx
  const [mail,list,work]=await Promise.all(['/messages','/tasks','/tasks/workspace'].map(url=>request(url)))
  const items=visibleMessages(user,mail.items)
  const assignments=user.role==='employee'?[]:work.assignments
  const byId=new Map(list.map(t=>[t.id,t]))
  const pending=list.filter(t=>t.status==='pending'&&t.project_status!=='closed'&&
    (!t.start_at||Date.parse(t.start_at)<=Date.now())&&(!t.end_at||Date.parse(t.end_at)>Date.now()))
  const todo=items.filter(m=>m.actionable)
  const reviews=todo.filter(m=>m.page==='rel-hr').length
  function render(){
    const unread=items.filter(m=>!m.read_at).length
    setBadge(root,'inbox',unread)
    setBadge(root,'tasks',pending.length+assignments.length)
    if(ctx.staff){
      setBadge(root,'relations',reviews)
      setBadge(root,'scores',work.anomaly_reviews?.reduce((n,r)=>n+r.count,0))
    }
    const section=(label,active)=>{
      const rows=items.map((m,i)=>{
        if(!!m.actionable!==active)return ''
        const t=m.page==='survey'&&byId.get(m.target)
        const name=t?(t.relation==='self'?'本人（自评）':'评价'+t.subject):m.title
        const mode=t?relationName[t.relation]:m.page==='todo'?'待指定':m.title
        const end=t?.end_at||assignments.find(a=>a.project_id===m.project_id&&a.subject_id===m.target)?.end_at
        const cta=!active?'查看':t?(t.started_at?'继续作答':'开始作答'):m.page==='todo'?'去指定':'去办理'
        return `<section class="card s-mail ${m.read_at?'':'unread'}">
          <div><strong>${e(name)}</strong> ${active&&mode!==name?badge(mode,t?'blue':'warn'):''}<small>${t?e(m.title)+' · ':''}${e(m.project)}</small></div>
          <div>${t?meter(t):e(m.message||'—')}</div>${active?'<div class="s-end">'+day(end,true,true)+'</div>':''}
          <div>${day(m.created_at,true,true)}</div>
          <div class="s-tools">${b(cta,'openMessage',i,t?.started_at?'primary sm':'sm')}
            ${b(ico('down'),'messageMore',i,'subtle',' aria-label="消息详情" aria-expanded="false"')}</div>
          <div class="s-mail-more" hidden>${e(m.message||m.title)}</div>
          <div class="s-mail-state">${flag(m.read_at)} ${!m.read_at?b('标为已读','readMessage',i,'subtle'):''}</div>
        </section>`
      }).join('')
      return sec(label+count(active?todo.length:items.length-todo.length),active?'<small>蓝点表示未读</small>':'')+
        (rows?`<div class="s-mailbox ${active?'':'notice-list'}"><div class="s-mail s-mail-head"><span>${active?'测评任务':'通知标题'}</span><span>${active?'作答进度 / 办理要求':'内容'}</span>${active?'<span>截止日期</span>':''}<span>消息时间</span><span>操作</span></div>${rows}</div>`:empty(active?'当前没有待办事项':'暂无普通通知'))
    }
    return `<div class="s-row">${profile(user)}${badge(ctx.roles[user.role])}
      <div class="s-right s-tools">${unread?b(ico('workbench')+' 全部标为已读','readAll'):''}
      ${link('测评任务','tasks','','','btn primary')}</div></div>`+
      stats(metric('待我作答',pending.length,' 份','todo'),
        ...(assignments.length?[metric('待我指定评价人',assignments.length,' 人','person','warn')]:[]),
        ...(ctx.staff?[metric('待我审核名单',reviews,' 项','project','ok')]:[]),
        metric('消息提醒',items.length,' 条　'+badge(unread?unread+' 条未读':'已读',unread?'warn':'ok'),'bell'))+
      section('待我处理',true)+section('通知与提醒',false)
  }
  async function read(m){
    if(!m.read_at)m.read_at=(await request('/messages/read','PUT',{id:m.id})).read_at
  }
  action('openMessage',async i=>{
    const m=items[i];await read(m)
    location.assign('?'+new URLSearchParams({page:m.page,id:m.target||'',project:m.project_id||''}))
  })
  action('readMessage',async i=>{await read(items[i]);main.innerHTML=render()})
  action('messageMore',(_,el)=>{
    const row=el.closest('section')
    const open=row.querySelector('.s-mail-more').hidden
    row.querySelector('.s-mail-more').hidden=!open
    el.setAttribute('aria-expanded',String(open))
  })
  action('readAll',async()=>{
    const ids=items.filter(m=>!m.read_at).map(m=>m.id)
    for(let i=0;i<ids.length;i+=500)await request('/messages/read-all','PUT',{ids:ids.slice(i,i+500)})
    location.reload()
  })
  return render()
}

export async function tasks(ctx,{ordered,openTask,alerts,workspace}){
  const {main,root,user,action}=ctx
  const lists=[...workspace.assignments,...(workspace.managed||[])]
  const pending=new Set(workspace.assignments.map(taskKey))
  const bySubject=new Map()
  if(user.role==='manager'){
    await Promise.all([...new Set(lists.map(a=>a.project_id))].map(async project_id=>{
      try{
        const rows=await request('/projects/'+enc(project_id)+'/relationship-status')
        for(const r of rows)bySubject.set(taskKey({project_id,subject_id:r.subject_id}),r.rule)
      }catch(error){
        if(error.status===401)throw error
        // The task and the existing assignment link remain usable without the optional breakdown.
      }
    }))
  }
  function tally(a){
    const rule=bySubject.get(taskKey(a))
    if(!rule?.groups)return '—'
    return '<div class="s-tools">'+['up','peer','down'].map(k=>{
      const group=rule.groups[k]
      if(!group)return ''
      const missing=rule.shortages?.[k]
      return '<span>'+e({up:'上级',peer:'平级',down:'下属'}[k])+' '+group.selected+' / '+group.required+
        (missing?' '+badge('缺 '+missing,'warn'):'')+'</span>'
    }).join('')+'</div>'
  }
  const finished=ordered.filter(o=>o.state==='submitted').length
  const waiting=ordered.filter(o=>o.state==='pending').length
  setBadge(root,'tasks',waiting+pending.size)
  const projects=new Map([...ordered.map(o=>o.t),...lists,...workspace.progress].map(x=>[x.project_id,x.project]))
  const states={waiting:'尚未开放',expired:'已截止',closed:'已关闭',submitted:'已提交'}
  const filter={assignment:0,answer:0}
  const menu=(key,labels)=>`<div class="s-chips" data-filter="${key}">${labels.map((label,i)=>tab(label,i,filter[key]===i)).join('')}</div>`
  const notice=t=>t.reminder?'<small>催办提醒 · '+e(t.reminder.message)+'</small>':''
  function draw(){
    const assigned=lists.filter(a=>!filter.assignment||pending.has(taskKey(a))===(filter.assignment===1))
    const rows=ordered.filter(({state,t})=>!filter.answer||[false,state==='pending',state==='pending'&&!t.started_at,state==='submitted'][filter.answer])
    const assignments=lists.length?sec('指定评价人'+count(lists.length),b('指定规则','assignmentHelp',null,'subtle'))+
      menu('assignment',['全部 '+lists.length,'待指定 '+pending.size,'已提交 / 已生效 '+(lists.length-pending.size)])+
      table(['被评价者','测评项目','已选 / 要求人数','指定状态','截止时间','操作'],assigned.map(a=>{
        const todo=pending.has(taskKey(a))
        return [`<div><b>${e(a.name)}</b>　${e(a.department)}${a.reminded_at?'<small>已催办 '+day(a.reminded_at)+'</small>':''}</div>`,e(a.project),tally(a),
          badge(a.review==='ready'?'待统一发卷':a.review==='approved'?'已生效':a.review==='review'?'待 HR 审核':a.review==='returned'?'已退回':'待指定',todo?'warn':a.review==='approved'?'ok':'gray'),
          day(a.end_at),link(todo?'指定评价人':a.review==='approved'?'查看关系与换人':'查看待审名单','todo',a.subject_id,a.project_id,todo?'btn primary sm':'')]
      })):''
    const answerRows=rows.map(({t,state})=>{
      const mode=state==='pending'?(t.started_at?'进行中':'未开始'):states[state]||ctx.status(state)
      return [`<div><b>${e(t.relation==='self'?'本人（自评）':t.subject)}</b><small>${e(t.project)} · 第 ${t.attempt} 轮</small>${notice(t)}</div>`,
        badge(relationName[t.relation]),meter(t),day(t.end_at,true,true),badge(mode,state==='submitted'?'ok':state==='pending'?'blue':'gray'),openTask(t,state)]
    })
    const answers=table(['评价对象','评价关系','作答进度','截止时间','状态','操作'],answerRows,'暂无符合条件的任务','s-task-list')
    const personal=workspace.progress.length?sec('对我的评价')+table(['项目名称','他评进度','操作'],[...workspace.progress].reverse().map(p=>[e(p.project),
      p.review==='approved'?p.other_pending?'还有 '+p.other_pending+' 份对我的评价未交':'他评已交齐':'评价关系尚未生效',link('报告汇总','reports','',p.project_id)+'　'+link('历史对比','history')])):''
    return `<div class="s-strip"><h1>${e(projects.values().next().value||'测评任务')}</h1>${badge(user.name)}<div class="s-right">${b('任务说明','taskHelp',null,'subtle')}</div></div>`+
      stats(...(lists.length?[metric('待我指定评价人',pending.size,' 位','person','warn')]:[]),
        metric('待我作答',waiting,' 份','todo'),metric('已完成作答',finished,' 份','check','ok'),
        ...(lists.length?[metric('我负责的下属',new Set(lists.map(x=>x.subject_id)).size,' 人','team-result')]:[]))+
      alerts+assignments+sec('参与的测评'+count(ordered.length))+
      menu('answer',['全部 '+ordered.length,'待完成 '+waiting,'未开始 '+ordered.filter(x=>x.state==='pending'&&!x.t.started_at).length,'已完成 '+finished])+answers+personal
  }
  action('assignmentHelp',()=>dialog(ctx,'指定规则','<p>按项目要求逐组核对上级、平级和下属人数。打开指定名单可以查看本人的各组缺口、人数上限及豁免条件。已提交的名单以审核结果为准。</p>'))
  action('taskHelp',()=>dialog(ctx,'任务说明','<p>自评在「参与的测评」中完成。作答中可以保存草稿，提交后只能查阅回执。「对我的评价」只显示匿名的他评进度。</p>'))
  function markCards(){for(const tr of main.querySelectorAll('.s-task-list tbody tr'))tr.classList.add('task-card')}
  ctx.mounted=markCards
  main.addEventListener('click',ev=>{
    const t=ev.target.closest('[data-filter] [data-tab]')
    if(t){filter[t.parentElement.dataset.filter]=Number(t.dataset.tab);main.innerHTML=draw();markCards()}
  })
  return draw()
}
