import {e,enc,select,field,request,ico} from '../shared/ui.js'
import {operationKey} from '../shared/forms.js'
import {manualChannel} from '../shared/notices.js'
import {personPicker} from '../analysis/selector.js'
import {modal,submit,button,anchor,info} from './common.js'

const targets=[['pending','未交卷评价人'],['managers','待指定的上级'],['subjects','所有被评价者'],['selected','选择被评价者']]

export function compose(ctx,refresh){
  const {p}=ctx,t=p.notice_templates||{}
  const path='/projects/'+enc(p.id)+'/notifications'
  const {d,watch,save,setDirty,report}=modal(ctx,'发送自定义通知',
    `<div class="s-row"><h3>${e(p.name)}</h3><small>仅发站内消息</small></div>
    ${field('发送范围',select('target','发送范围',targets))}
    <div class="s-tools op-select-users" data-people hidden>${button(ico('users')+' 选择人员','data-pick')}<span data-chosen></span></div>
    ${field('通知标题',`<input name="title" maxlength="80" required value="${e(t.reminder_title||'测评提醒')}">`)}
    ${field('正文',`<textarea name="message" rows="5" maxlength="1500" required>${e(t.reminder||'请在截止时间前处理待办。')}</textarea>`)}
    <div data-preview aria-live="polite"></div>`,
    button('预览收件人','data-preflight','primary')+submit('确认发送站内通知'))
  const $=s=>d.querySelector(s),out=$('[data-preview]'),preview=$('[data-preflight]'),confirm=$('[data-save]')
  const target=$('[name=target]')
  let selected=[],approval=null
  const body=()=>({target:target.value,people:target.value==='selected'?selected:[],
    title:$('[name=title]').value.trim(),message:$('[name=message]').value.trim()})
  function clear(){
    out.textContent='';confirm.hidden=true;preview.hidden=false;approval=null;report('')
    $('[data-people]').hidden=target.value!=='selected'
    $('[data-chosen]').textContent=selected.length?'已选 '+selected.length+' 人':'请选择要通知的被评价者'
  }
  clear()
  d.addEventListener('input',()=>{clear();setDirty()})
  $('[data-pick]').onclick=()=>personPicker(ctx,p.participants.map(u=>({...u,subject_id:u.id,subject:u.name})),selected,ids=>{
    selected=ids;clear();setDirty()
  },500)
  watch(preview,async()=>{
    const content=body()
    if(!content.title||!content.message)throw Error('请填写通知标题和正文。')
    if(content.target==='selected'&&!selected.length)throw Error('请至少选择一位被评价者。')
    const result=await request(path,'POST',content)
    out.innerHTML=`<div class="s-help"><b>共 ${result.count} 人，跳过 ${result.skipped} 人</b>
      <p>${result.count?result.recipients.map(e).join('、'):'此范围没有可接收通知的人员。'}</p></div>`
    if(result.count){
      approval={json:JSON.stringify(content),snapshot:result.snapshot,key:operationKey()}
      confirm.hidden=false;preview.hidden=true
    }
    out.scrollIntoView({block:'nearest'})
  })
  save(async()=>{
    const content=body()
    if(!approval||JSON.stringify(content)!==approval.json){clear();throw Error('通知内容有变更，请重新预览。')}
    let sent
    try{sent=await request(path,'POST',{...content,snapshot:approval.snapshot},{idempotencyKey:approval.key})}
    catch(err){if(err.status===409)clear();throw err}
    setDirty(false);approval=null;confirm.hidden=true
    for(const el of d.querySelectorAll('input,textarea,select,[data-pick]'))el.disabled=true
    d.querySelector('footer [data-dismiss]').textContent='完成'
    out.innerHTML=`<div class="s-help"><b>已发送 ${sent.sent} 人</b>　批次 ${e(sent.batch_id)}　
      ${anchor('查看投递记录','deliveries',{project:p.id,batch_id:sent.batch_id})}</div>`
    void refresh()
  })
}

export function urge(ctx,refresh){
  const {flags,p}=ctx
  const pending=p.summary?Math.max(0,p.summary.assigned-p.summary.submitted):null
  const {d,save,setDirty}=modal(ctx,'批量催办',
    info([['当前项目',p.name],['催办范围','已发卷且仍未提交的评价人'],...(pending==null?[]:[['待交答卷',pending+' 份']])])+
    `<div class="s-tools"><b>催办渠道</b><label><input type="checkbox" name="channel" value="oa" checked> ${manualChannel(flags)}</label>
      <label><input type="checkbox" name="channel" value="email"> 邮件（按项目发件配置发送）</label></div>
    ${field('补充说明（选填）','<textarea name="note" rows="3" maxlength="500"></textarea>')}
    <p class="s-help">系统自动跳过催办间隔内已提醒的任务。要核对某个人的任务，请使用${anchor('按人催办','progress',{project:p.id})}。</p>
    <div data-result role="status"></div>`,submit('催办未交答卷'))
  let key,signature
  d.oninput=()=>setDirty()
  save(async()=>{
    const channels=[...d.querySelectorAll('[name=channel]:checked')].map(t=>t.value)
    if(!channels.length)throw Error('请选择催办渠道。')
    const body={channels,note:d.querySelector('[name=note]').value.trim()}
    if(signature!==JSON.stringify(body)){key=operationKey();signature=JSON.stringify(body)}
    const result=await request('/projects/'+enc(p.id)+'/remind','POST',body,{idempotencyKey:key})
    setDirty(false)
    for(const el of d.querySelectorAll('input,textarea'))el.disabled=true
    d.querySelector('[data-save]').hidden=true
    d.querySelector('footer [data-dismiss]').textContent='完成'
    d.querySelector('[data-result]').innerHTML=`<b>已排队 ${result.queued} 项，跳过 ${result.skipped} 项</b>　
      ${anchor('查看投递结果','deliveries',{project:p.id,event:channels.length>1?'':channels[0]==='email'?'email':'task_reminder'})}`
    void refresh()
  })
}
