import {e,ico,select,link,request,badge,day} from '../shared/ui.js'
import {stateName} from '../shared/api.ts'
export {button,modal,submit,has} from '../catalog/common.js'

export const events={email:'邮件',task_create:'发卷',task_reminder:'催作答与延期',task_complete:'完成作答',task_cancel:'撤回问卷',
  relation_assignment_complete:'已完成指定评价人',relation_exemption_review_complete:'名单审核完成',
  relation_assignment:'指定与催指定',relation_exemption_review:'名单审核',anomaly_review:'异常答卷',report_release:'报告开放',notice:'站内通知'}
export const channels={oa:'OA',email:'邮件',inbox:'站内',off:'已停用'}
export const states={queued:'排队中',sending:'投递中',sent:'已通知',accepted:'OA 已受理',failed:'通知失败',simulated:'演示通知',skipped:'已跳过'}
const tones={failed:'bad',sent:'ok',skipped:'gray',queued:'warn',sending:'warn'}
export const deliveryStatus=s=>badge(states[s]||s,tones[s]||'blue')
export const channelText=r=>(r.channels||[]).map(k=>channels[k]||k).join(' / ')||'—'
export function receiptHint(row){
  if(row.status==='accepted')return '泛微已受理请求，实际送达请核对 OA 消息日志。'
  if(row.status==='failed'&&row.error==='OA 未确认受理，请核对消息推送日志')
    return '旧版可能未识别泛微回执。请先核对 OA 消息日志，确认未收到再重试，以免重复通知。'
  return ''
}
export function eventText(r){
  if(r.kind==='email')return r.email_event+' · '+r.email_sender
  if(r.kind==='task_reminder')return r.id.startsWith('extension:')?'延期通知':'催作答'
  if(r.kind==='relation_assignment')return r.id.startsWith('relation-remind:')?'催指定':'指定评价人'
  return events[r.kind]||r.kind
}
export const time=t=>!t||!Number.isFinite(Date.parse(t))?'—':new Date(Date.parse(t)+28800000).toISOString().slice(0,19).replace('T',' ')
export const stamp=t=>`<time class="op-time">${time(t)}</time>`
export const opts=obj=>Object.entries(obj)
export const selectAll=(name,label,values,value='')=>select(name,label,[['','全部'+label],...opts(values)],value)
export const input=(name,label,val='',extra='')=>`<input name="${name}" aria-label="${e(label)}" placeholder="${e(label)}" value="${e(val||'')}" ${extra}>`
export const search=(name,label)=>`<label class="op-search">${ico('search')}${input(name,label,'','type="search"')}</label>`
export const info=entries=>`<dl class="op-info">${entries.map(([k,v])=>'<dt>'+e(k)+'</dt><dd>'+e(v??'—')+'</dd>').join('')}</dl>`
export const href=(page,fields={})=>'?'+e(new URLSearchParams({page,...Object.fromEntries(Object.entries(fields).filter(([,v])=>v!=null&&v!==''))}))
export const anchor=(title,page,fields={},cls='')=>`<a class="${cls}" href="${href(page,fields)}">${title}</a>`
export const route=(name,fields)=>name+(Object.keys(fields).length?'?'+new URLSearchParams(fields):'')
export const params=(query,keys)=>Object.fromEntries(keys.filter(k=>query.get(k)).map(k=>[k,query.get(k)]))
export const index=rows=>new Map(rows.map(row=>[row.id,row]))
export const identity=(people,id)=>people.get(id)?.name||(id==='system'?'系统':id||'—')
export const person=(people,id)=>`<span class="op-person">${e(identity(people,id))}${people.has(id)?'<small>'+e(id)+'</small>':''}</span>`
export function projectPicker(list,id,all=false){
  const values=list.map(p=>[p.id,p.name])
  if(id&&!list.some(p=>p.id===id))values.unshift([id,id])
  if(all)values.unshift(['','全部授权项目'])
  return `<label class="op-project">${select('project','切换项目',values,id)}${ico('down')}</label>`
}
export function projectHeader(ctx,tools){
  const {projects,p}=ctx
  return `<div class="s-strip op-hero"><div class="s-row">
    ${projectPicker(projects,p.id)}${badge(stateName[p.status]||p.status,p.status==='closed'?'gray':'blue')}
    <div class="s-tools s-right">${tools}</div></div><div class="s-tools op-meta">
    <span>${ico('calendar')} 测评周期　${day(p.start_at)} 至 ${day(p.end_at)}</span>
    <span>${ico('users')} 被评价者　${p.participants.length} 人</span>
    <span>${ico('project')} ${e(p.id)}</span></div></div>`
}
export function shortcuts(project,view){
  if(!project)return ''
  const audit=(title,action)=>anchor(title,'audit',{action,reference:project})
  const out=(title,event)=>anchor(title,'deliveries',{project,event})
  return `<nav class="s-tools op-links" aria-label="关联记录">
    ${audit('项目催办记录','催办')}${audit('每日提醒记录','每日')}
    ${view==='audit'?out('催作答与延期投递','task_reminder')+out('指定与催指定投递','relation_assignment')+out('本项目全部投递记录'):''}
    ${link('返回进度看板','progress','',project,'btn sm')}</nav>`
}
export function pages(main,host,draw,initial=10){
  let size=initial,current=1
  const el=main.querySelector(host)
  function render(rows,reset=false){
    if(reset)current=1
    const n=rows.length,last=Math.max(1,Math.ceil(n/size))
    current=Math.min(Math.max(current,1),last)
    const start=(current-1)*size
    const nums=[...new Set([1,current-1,current,current+1,last].filter(x=>x>0&&x<=last))].sort((a,b)=>a-b)
    const jump=(page,title,label='',disabled=false)=>`<button type="button" data-jump="${page}" class="btn sm ${page===current?'primary':''}" ${label?'aria-label="'+label+'"':''} ${disabled?'disabled':''}>${title}</button>`
    el.innerHTML=n?`<span>共 ${n} 条　当前显示 ${start+1}–${Math.min(start+size,n)} 条</span>
      <div class="s-tools s-right">${select('size','每页条数',[10,15,20,50,100].map(x=>[x,x+' 条 / 页']),size)}
      ${jump(current-1,ico('back'),'上一页',current===1)}
      ${nums.map((x,i)=>(i&&nums[i-1]<x-1?'…':'')+jump(x,x)).join('')}
      ${jump(current+1,ico('right'),'下一页',current===last)}</div>`:''
    return rows.slice(start,start+size)
  }
  el.addEventListener('click',ev=>{
    const btn=ev.target.closest('[data-jump]')
    if(btn){current=Number(btn.dataset.jump);draw()}
  })
  el.addEventListener('change',ev=>{if(ev.target.name==='size'){size=Number(ev.target.value);draw(true)}})
  return render
}
export function submitSearch(main,page,preset={}){
  const form=main.querySelector('form[data-query]')
  form.addEventListener('submit',ev=>{
    ev.preventDefault()
    const query=new URLSearchParams({page,...preset})
    for(const [k,v] of new FormData(form))if(v.trim())query.set(k,v.trim())
    location.assign('?'+query)
  })
}
export const loadDeliveries=filters=>request(route('/deliveries',filters))
