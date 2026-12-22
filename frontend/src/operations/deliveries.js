import * as dom from '../shared/dom.js'
import {e,b,ico,enc,field,badge,sec,table,request,count} from '../shared/ui.js'
import {params,channels,states,events,selectAll,stamp,channelText,eventText,deliveryStatus,projectPicker,shortcuts,
  anchor,pages,person,identity,modal,info,time,input,submit,loadDeliveries,submitSearch,has} from './common.js'

const task=r=>[r.task_id,r.attempt?'第 '+r.attempt+' 轮':''].filter(Boolean).join(' / ')||'—'
const keys=['project','event','status','task_id','attempt','batch_id','report_id']
export async function deliveries(ctx){
  const {query,main,action,people,projects}=ctx
  const filters=params(query,keys),pid=filters.project||''
  const [status,initial]=await Promise.all([request('/integrations/status'),loadDeliveries(filters)])
  let rows=initial,pager
  const advanced=keys.slice(3).some(key=>filters[key])||!!query.get('recipient')
  const $=s=>main.querySelector(s)
  const nameOf=id=>projects.find(p=>p.id===id)?.name||id||'—'
  const quick=(event,title)=>{
    const n=filters.event||filters.status||advanced||rows.length===200?'':count(rows.filter(r=>!event||r.kind===event).length)
    return anchor(title+n,'deliveries',{project:pid,event},(filters.event||'')===event?'on':'')
  }
  function draw(reset=false){
    const channel=$('[name=channel]').value,who=$('[name=recipient]').value
    const filtered=rows.filter(r=>(!channel||r.channels?.includes(channel))&&has(who,identity(people,r.recipient_id),r.recipient_id))
    const list=pager(filtered,reset)
    $('[data-total]').textContent=filtered.length
    $('[data-quick]').innerHTML='<span>快捷查询</span>'+quick('',pid?'本项目全部':'全部项目')+
      quick('task_reminder','催作答与延期')+quick('relation_assignment','指定与催指定')+quick('email','邮件')
    $('[data-delivery-list]').innerHTML=table(['创建时间','通知','渠道','接收人','任务 / 作答轮次','投递状态','尝试次数','报告 / 批次','操作'],list.map(r=>[
      stamp(r.created_at),`<b>${e(eventText(r))}</b>${pid?'':'<small>'+e(r.project_id||'—')+'</small>'}`,
      e(channelText(r)),person(people,r.recipient_id),e(task(r)),deliveryStatus(r.status),e(r.attempts),
      `<span class="op-id">${e([r.report_id,r.batch_id].filter(Boolean).join(' / ')||'—')}</span>`,
      `<div class="s-tools">${b('查看详情','viewDelivery',r.id,'subtle')}${r.status==='failed'?b('重试','retryDelivery',r.id,'subtle'):''}</div>`
    ]),'没有符合条件的投递记录。','keep op-deliveries')
    $('[data-cap]').hidden=rows.length<200
  }
  async function refresh(){
    const next=await loadDeliveries(filters)
    rows=next;draw()
  }
  function detail(id,retry=false){
    const row=rows.find(r=>r.id===id)
    if(!row||retry&&row.status!=='failed')throw Error('记录已变化，请刷新并重新核对。')
    const channel=row.status==='accepted'?'OA 已接收推送请求。是否送达请核对 OA 消息日志。':row.status==='simulated'?'演示通知未向外部渠道发消息。':row.status==='failed'?
      '重试沿用原通知，系统会重新核对接收人权限和任务轮次。':'投递状态不代表接收人已读。'
    const related=(row.project_id?anchor('通知与提醒','notify',{project:row.project_id}):'')+
      (row.batch_id?anchor('查看同批记录','deliveries',{project:row.project_id,batch_id:row.batch_id}):'')+
      (row.task_id?anchor('查看任务各轮次','deliveries',{project:row.project_id,task_id:row.task_id}):'')
    const {save,close}=modal(ctx,retry?'确认重试这条通知':'消息投递详情',
      `<div class="s-row"><h3>${e(eventText(row))}</h3>${deliveryStatus(row.status)}</div>`+
      info([['测评项目',nameOf(row.project_id)],['接收人',identity(people,row.recipient_id)+'（'+row.recipient_id+'）'],
        ['投递渠道',channelText(row)],['创建时间',time(row.created_at)],['投递时间',time(row.sent_at)],['投递尝试次数',row.attempts],
        ['任务 / 作答轮次',task(row)],['报告 ID',row.report_id],['批次 ID',row.batch_id],['消息 ID',row.id],
        ...(row.error?[['原因',row.error]]:[])])+'<p class="s-help">'+channel+'</p><div class="s-tools">'+related+'</div>',
      row.status==='failed'?submit('确认重试'):'')
    if(row.status==='failed')save(async()=>{
      await request('/deliveries/'+enc(id)+'/retry','POST')
      close()
      dom.toast('原通知已重新排队')
      await refresh()
    })
  }
  action('viewDelivery',id=>detail(id))
  action('retryDelivery',id=>detail(id,true))
  action('loadDeliveries',refresh)
  ctx.mounted=()=>{
    const form=$('[data-query]')
    submitSearch(main,'deliveries',pid?{project:pid}:{})
    pager=pages(main,'[data-pager]',draw,15)
    form.querySelector('[data-more]').onclick=ev=>{
      const el=ev.currentTarget
      $('[data-advanced]').hidden=!$('[data-advanced]').hidden
      el.setAttribute('aria-expanded',String(!$('[data-advanced]').hidden))
    }
    const receiver=$('[name=recipient]')
    receiver.value=query.get('recipient')||''
    form.addEventListener('input',ev=>{if(['channel','recipient'].includes(ev.target.name))draw(true)})
    $('[name=project]').onchange=ev=>location.assign('?'+new URLSearchParams({page:'deliveries',project:ev.target.value}))
    draw()
  }
  const heading=`<div class="op-delivery-head"><div><div class="s-row">${projectPicker(projects,pid,true)} ${pid?badge(pid,'gray'):''}</div>
      <div class="op-meta s-tools"><span>${ico('notify')} OA 投递　${status.delivery_configured?'已配置，待验证':status.demo?'模拟':'未配置'}</span>
      <span>报告模型　${status.ai_enabled&&status.ai_configured?'已配置，待验证':'模板模式'}</span>
      ${anchor(ico('settings')+' 系统设置','settings')}</div></div>
      <div class="s-tools s-right">${pid?shortcuts(pid,'deliveries'):anchor('审计日志','audit')}${anchor('通知与提醒','notify',{project:pid})}</div></div>`
  return heading+`<form class="op-filter op-send-filter" data-query>
    ${field('投递渠道',selectAll('channel','渠道',channels,query.get('channel')))}
    ${field('消息种类',selectAll('event','种类',events,filters.event))}
    ${field('投递状态',selectAll('status','状态',states,filters.status))}
    <div class="s-tools"><button type="button" class="btn subtle" data-more aria-expanded="${advanced}">更多筛选 ${ico('down')}</button>
    <button type="submit" class="btn primary">${ico('search')} 查询</button>${anchor('清空','deliveries',{project:pid},'btn')}</div>
    <div class="op-advanced" data-advanced ${advanced?'':'hidden'}>
      ${field('接收人',input('recipient','姓名或人员 ID'))}
      ${field('任务 ID',input('task_id','任务 ID',filters.task_id,'maxlength="64"'))}
      ${field('作答轮次',input('attempt','作答轮次',filters.attempt,'type="number" min="1" step="1"'))}
      ${field('报告 ID',input('report_id','报告 ID',filters.report_id))}
      ${field('批次 ID',input('batch_id','批次 ID',filters.batch_id))}
    </div>
    <div class="op-quick s-tools" data-quick></div></form>
    ${sec('投递记录 <span class="s-count" data-total></span>','<span class="op-zone">北京时间（UTC+8）</span>'+b('刷新','loadDeliveries','','subtle'))}
    <div data-delivery-list></div><div class="op-pager" data-pager></div>
    <small data-cap hidden>已载入最近 200 条，渠道与接收人仅在本批记录内筛选。可用项目、任务或批次缩小查询范围。</small>
    <small class="op-note">${ico('audit')} ${status.demo?'演示通知未向外部渠道发送消息。':''}已通知不代表接收人已读。作答轮次和投递尝试次数分别统计。</small>`
}
