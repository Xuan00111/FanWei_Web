import * as dom from '../shared/dom.js'
import {e,b,ico,enc,badge,table,request,empty} from '../shared/ui.js'
import {projectHeader,anchor,has,stamp,search,modal,pages,person,identity,channels,events,
  selectAll,eventText,channelText,loadDeliveries,deliveryStatus,receiptHint} from './common.js'
import {pendingMailHint} from '../shared/mail.js'
import {compose,urge} from './compose.js'
import {strategies,templates,bindPolicies} from './policies.js'

function batches(rows){
  const result=new Map()
  for(const r of rows){
    const key=r.batch_id?JSON.stringify([r.kind,r.batch_id]):r.id
    if(!result.has(key))result.set(key,[])
    result.get(key).push(r)
  }
  return [...result.values()]
}
const total=(g,states)=>g.filter(r=>states.includes(r.status)).length
const numbers=g=>[total(g,['sent']),total(g,['simulated']),total(g,['failed']),total(g,['sending','queued']),total(g,['skipped']),total(g,['accepted'])]
const statusCounts=g=>{
  const values=numbers(g)
  return ['已通知','演示通知','失败','处理中','跳过','OA 已受理'].map((s,i)=>values[i]?badge(s+' '+values[i],['ok','blue','bad','warn','gray','blue'][i]):'').join(' ')
}

export async function notify(ctx){
  const {p,people,action,main,query}=ctx
  if(!p)return empty('没有可管理的测评项目。')
  const base='/projects/'+enc(p.id)
  const [policy,deliveries,mail]=await Promise.all([
    request(base+'/reminder-schedule'),loadDeliveries({project:p.id}),request(base+'/mail-status')
  ])
  const $=s=>main.querySelector(s)
  const nav=[['records','发送记录'],['policy','自动提醒策略'],['templates','通知模板']]
  let rows=deliveries,groups=[],pager
  function showMail(config,current){
    const hint=pendingMailHint(current)
    const summary=$('[data-mail-summary]')
    summary.hidden=!hint||p.status!=='active'
    $('[data-mail-hint]').textContent=hint
    const state=config.email_events?.includes('release')?'已开启':'未开启'
    $('[data-mail-state]').textContent='发卷邮件'+state+'。'+hint
  }
  function switchTab(name){
    if(!nav.some(([k])=>k===name))name='records'
    for(const btn of main.querySelectorAll('[data-name]'))btn.setAttribute('aria-pressed',String(btn.dataset.name===name))
    for(const section of main.querySelectorAll('[data-panel]'))section.hidden=section.dataset.panel!==name
    const params=new URLSearchParams({page:'notify',project:p.id})
    if(name!=='records')params.set('tab',name)
    history.replaceState(null,'','?'+params)
  }
  function draw(reset=false){
    const q=$('[name=search]').value,kind=$('[name=kind]').value,channel=$('[name=channelFilter]').value
    const failed=$('[name=failed]').checked
    groups=batches(rows.filter(r=>(!kind||r.kind===kind)&&(!channel||r.channels?.includes(channel))))
      .filter(g=>(!failed||g.some(r=>r.status==='failed'))&&g.some(r=>has(q,eventText(r),r.task_id,r.batch_id,r.recipient_id,identity(people,r.recipient_id))))
    $('[data-record-count]').textContent=batches(rows).length
    $('[data-result-count]').textContent='共 '+groups.length+' 条'
    $('[data-cap]').hidden=rows.length<200
    const list=pager(groups,reset)
    $('[data-records]').innerHTML=table(['时间','消息种类','批次 / 任务','发送对象','渠道','投递结果','操作'],list.map(g=>{
      const r=g[0],ids=[...new Set(g.map(r=>r.recipient_id))]
      const names=ids.map(id=>identity(people,id))
      const audience=names.length>2?names.slice(0,2).join('、')+' 等 '+names.length+' 人':names.join('、')
      return [stamp(r.created_at),`<b>${e(eventText(r))}</b>`,`<span class="op-id">${e(r.batch_id||r.task_id||r.report_id||'—')}</span>`,
        e(audience),e([...new Set(g.map(channelText))].join('、')),statusCounts(g),b('查看详情','batchInfo',groups.indexOf(g),'subtle')]
    }),'暂无符合条件的发送记录。','keep op-records')
  }
  async function refresh(){
    try{
      const [latest,config,current]=await Promise.all([
        loadDeliveries({project:p.id}),request(base+'/reminder-schedule'),request(base+'/mail-status')
      ])
      rows=latest
      Object.assign(mail,current)
      showMail(config,current)
      draw(true)
    }
    catch(err){if(err.status===401)location.reload();else dom.toast('发送记录未刷新，请稍后重试。','err')}
  }
  action('batchInfo',i=>{
    const g=groups[i],r=g[0]
    const trail={project:p.id,event:r.kind,batch_id:r.batch_id,task_id:r.batch_id?'':r.task_id}
    modal(ctx,'发送详情',`<div class="s-row"><h3>${e(eventText(r))}</h3>${statusCounts(g)}
      <span class="s-right">${anchor('查看消息投递','deliveries',trail)}</span></div>
      <p class="s-help">${e(p.name)}${r.batch_id?'　批次 '+e(r.batch_id):''}　共 ${g.length} 条投递记录</p>`+
      table(['接收人','创建时间','渠道','状态','失败或重试原因'],g.map(r=>[person(people,r.recipient_id),stamp(r.created_at),
        e(channelText(r)),deliveryStatus(r.status),e(receiptHint(r)||r.error||'—')]),'','keep'))
  })
  action('composeNotice',()=>compose(ctx,refresh))
  action('batchUrge',()=>urge(ctx,refresh))
  action('reloadNotices',refresh)
  action('resetNotices',()=>{
    for(const k of ['search','kind','channelFilter'])$('[name='+k+']').value=''
    $('[name=failed]').checked=false;draw(true)
  })
  ctx.mounted=()=>{
    pager=pages(main,'[data-pager]',draw,15)
    showMail(policy,mail)
    bindPolicies(ctx,saved=>showMail(saved,mail))
    action('openMailPolicy',()=>{
      switchTab('policy')
      $('#autoNotices [name=email_events][value=release]').focus()
    })
    switchTab(query.get('tab'));draw()
    $('[name=project]').onchange=ev=>{
      const next=ev.target.value;ev.target.value=p.id
      location.assign('?'+new URLSearchParams({page:'notify',project:next,tab:$('[data-name][aria-pressed=true]').dataset.name}))
    }
    $('[data-record-filter]').addEventListener('input',()=>draw(true))
    main.addEventListener('click',ev=>{
      const btn=ev.target.closest('[data-name]')
      if(btn)switchTab(btn.dataset.name)
    })
  }
  return projectHeader(ctx,(p.status==='active'?b(ico('bell')+' 批量催办','batchUrge'):'')+
    b(ico('notify')+' 发送自定义通知','composeNotice','','primary'))+
    `<div class="s-tabs op-notice-tabs">${nav.map(([k,title])=>`<button type="button" class="s-tab" data-name="${k}">${title}${k==='records'?'<span class="s-count" data-record-count></span>':''}</button>`).join('')}
    <div class="s-tools s-right">${anchor('提醒时间','rules',{project:p.id})}
      ${anchor(ico('audit')+' 消息投递','deliveries',{project:p.id})}</div></div>
    <section data-panel="records">
      <div class="op-note" data-mail-summary hidden><span data-mail-state></span>
        ${b('设置邮件通知','openMailPolicy','','subtle')}</div>
      <div class="s-row op-record-filter" data-record-filter>${search('search','搜索通知、接收人、批次或任务')}
        ${selectAll('kind','种类',events)}${selectAll('channelFilter','渠道',channels)}
        <label><input type="checkbox" name="failed"> 仅看有失败的记录</label>${b('重置','resetNotices','','subtle')}
        <small class="s-right" data-result-count></small>${b('刷新','reloadNotices','','subtle')}</div>
      <div data-records></div><div class="op-pager" data-pager></div><small data-cap hidden>仅汇总最近 200 条投递。查看完整批次时请在消息投递中按批次 ID 查询。</small>
      <small class="op-note">${ico('audit')} 同批次按消息种类合并，结果按投递记录统计。演示通知不会发往外部渠道。个人收到的通知请到${anchor('消息提醒','inbox')}查看。</small>
    </section>
    <section data-panel="policy" hidden>${strategies(ctx,policy,mail)}</section>
    <section data-panel="templates" hidden>${templates(ctx)}</section>`
}
