import {mailOptions,mailEvents,mailValues,mailSaved,pendingMailHint} from '../shared/mail.js'
import {e,b,enc,field,request,select,sec} from '../shared/ui.js'
import {noticeNames,noticeKey,reminderDays,automaticNotices as events,channelOptions,channelHelp,currentChannel,moreTemplates,moreTemplateHelp} from '../shared/notices.js'
import {anchor} from './common.js'

const relations={up:'上级',peer:'平级',down:'下属',self:'自评'}
const wording={task_down:'下属评价上级',task_peer:'同级互评',task_up:'上级评价下属',task_self:'本人自评'}
const check=(name,text,on,v='1')=>`<label><input type="checkbox" name="${name}" value="${v}" ${on?'checked':''}> ${text}</label>`
const text=(name,title,val,attr='')=>field(title,`<input name="${name}" value="${e(val??'')}" ${attr}>`)
const area=(name,title,val)=>field(title,`<textarea name="${name}" maxlength="500" rows="3">${e(val||'')}</textarea>`)
const footer=(name,saveLabel,status)=>`<footer class="op-save s-tools"><span role="status" ${status}></span>
  ${b(saveLabel,name,'','primary')}</footer>`

function mailSettings(config,mail){
  return `${sec('邮件通知')}
    <p class="op-note">邮件独立于站内和 OA。收件地址取自花名册的企业邮箱，手动催办也使用这里保存的发件人。</p>
    <p class="s-help" data-mail-hint>${e(pendingMailHint(mail))}</p>
    <div class="op-pair">${select('email_sender','邮件发件人',mailOptions(mail),mail.sender)}
      ${text('email_days','邮件催作答 · 提前天数',(config.email_days??[7,2,1]).join(','))}</div>
    <div class="s-tools op-audience"><b>自动发邮件</b>
      ${mailEvents.map(([k,title])=>check('email_events',title,config.email_events?.includes(k),k)).join('')}</div>
    <div class="s-tools">${check('email_overdue','逾期仍未交卷时每日提醒',config.email_overdue??true)}</div>
    <p class="s-help">勾选催指定后，每天提醒尚未完成指定的主管。催作答按提前天数及逾期设置执行。两类邮件均在北京时间 9 点检查，沿用催办间隔。运行包需保持开启。</p>
    <p class="s-help">管理员在 mail.local.json 配置发件账号。${mail.personal_key?'本人配置键为 '+e(mail.personal_key)+'。':''}本机地址仅能在本机打开，正式发送前请核对系统网址。</p>`
}

export function strategyValues(panel){
  const find=name=>panel.querySelector('[name="'+name+'"]')
  const payload=Object.fromEntries(events.map(([k])=>[k+'_channel',find(k+'_channel').value]))
  for(const key of ['assignment_daily','answers_daily','answers_overdue'])payload[key]=find(key).checked
  for(const key of ['days_before','assignment_days_before'])payload[key]=reminderDays(find(key).value)
  payload.local_hour=find('local_hour').value===''?null:Number(find('local_hour').value)
  payload.cooldown_hours=Number(find('cooldown_hours').value)
  payload.answer_relations=[...panel.querySelectorAll('[name=answer_relations]:checked')].map(el=>el.value)
  if(!payload.answer_relations.length)throw Error('请至少选择一种催作答关系。')
  return {...payload,...mailValues(panel)}
}

export function relationFields(t,defaults){
  return `<div class="op-pair">${Object.entries(wording).map(([k,title])=>area(k,title,t[k]||defaults[k])).join('')}</div>`
}

export function otherTemplates(t={}){
  return `<details class="op-config"><summary>指定评价人、异常答卷、退回重填及分对象模板</summary>
    <p class="op-note">${moreTemplateHelp}</p>
    <div class="op-pair">${moreTemplates.map(([k,label,sample])=>field(label,k.endsWith('_title')?
      `<input name="${k}" maxlength="80" value="${e(t[k]||'')}" placeholder="${e(sample)}">`:
      `<textarea name="${k}" maxlength="500" rows="3" placeholder="${e(sample)}">${e(t[k]||'')}</textarea>`)).join('')}</div></details>`
}

export function strategies(ctx,config,mail,embedded=false){
  const {p,flags}=ctx
  const channels=channelOptions(flags)
  const warning=p.status==='closed'?'项目已关闭，自动催办暂停。':!p.end_at?'项目未设置截止时间，暂时不能开启每日催办或提前提醒。':''
  const days=(name,title)=>text(name,title,(config[name]||[]).join(','),'placeholder="例如 7,3,1"')
  return `<section id="autoNotices" class="op-config">
    <div class="op-policy-grid">
      <div>${sec('通知渠道')}<p class="op-note">${channelHelp(flags)}邮件请在下方单独勾选。</p>
      ${events.map(([k,title,scope])=>`<div class="op-channel-row"><div><b>${title}</b><small>${scope}</small></div>
        ${select(k+'_channel',title+'渠道',channels,currentChannel(config,k))}</div>`).join('')}</div>
      <div>${sec('催办时间与范围')}<p class="op-note">按北京时间执行。手动和自动催办共用同一间隔。</p>
        ${warning?'<p class="s-help">'+warning+'</p>':''}
        <div class="op-pair">${days('assignment_days_before','催指定 · 提前天数')}${days('days_before','催作答 · 提前天数')}
        ${check('assignment_daily','每日催指定',config.assignment_daily)}${check('answers_daily','每日催作答',config.answers_daily)}</div>
        ${check('answers_overdue','逾期后每日提醒未交卷人员联系 HR',config.answers_overdue)}
        <p class="s-help">提前天数用逗号分隔，每类最多 10 个，范围 1 至 30 天。逾期提醒不会延长作答时间，关闭项目后停止催办。</p>
        <div class="op-pair">${text('local_hour','发送时间（0–23 时）',config.local_hour,'type="number" min="0" max="23" placeholder="不限"')}
        ${text('cooldown_hours','催办间隔（24–168 小时）',config.cooldown_hours??24,'type="number" min="24" max="168" required')}</div>
        <div class="s-tools op-audience"><b>自动催作答对象</b>${Object.entries(relations).map(([k,label])=>check('answer_relations',label,!config.answer_relations||config.answer_relations.includes(k),k)).join('')}</div>
      </div></div>
      ${mailSettings(config,mail)}
      ${embedded?'':footer('saveAutoNotices','保存自动策略','data-saved')}</section>`
}
export function templates({p}){
  const t=p.notice_templates||{},defaults=p.task_message_defaults||{}
  return `<section class="op-config" id="projectTemplates">
    ${sec('发卷与催作答正文',anchor('全局模板','settings'))}
    <p class="op-note">可插入 {被评价人}、{项目名}、{截止时间}。轮次由系统补充，清空后保存可恢复默认正文。</p>
    ${relationFields(t,defaults)}
    ${sec('标题与通用内容')}<p class="op-note">项目模板仅影响后续发送，已经发出的通知保持不变。</p>
    <div class="op-pair">${Object.entries(noticeNames).map(([k,label])=>`<div>
      ${text(k+'_title',label+'标题',t[k+'_title'],'maxlength="80"')}
      ${area(noticeKey(k),k==='task'||k==='reminder'?'附加说明（接在关系正文后）':'正文',t[noticeKey(k)])}</div>`).join('')}</div>
    ${otherTemplates(t)}
    ${footer('saveProjectNotice','保存项目模板','data-template-state')}</section>`
}

export function bindPolicies(ctx,onSaved){
  const {main,action,p,guards}=ctx
  const base='/projects/'+enc(p.id)
  function connect(selector,name,persist){
    const panel=main.querySelector(selector),status=panel.querySelector('[role=status]')
    let edited=false,busy=false
    const mark=()=>{
      edited=true;status.textContent='有未保存的修改'
      panel.closest('[data-panel]').dataset.dirty='true'
      main.querySelector('[data-name="'+panel.closest('[data-panel]').dataset.panel+'"]').classList.add('op-dirty')
    }
    panel.addEventListener('input',mark)
    guards.register(()=>!edited&&!busy)
    action(name,async()=>{
      const invalid=panel.querySelector(':invalid')
      if(invalid){invalid.reportValidity();return}
      busy=true;panel.inert=true
      try{
        await persist(panel)
        edited=false
        panel.closest('[data-panel]').dataset.dirty='false'
        main.querySelector('[data-name="'+panel.closest('[data-panel]').dataset.panel+'"]').classList.remove('op-dirty')
      }finally{panel.inert=false;busy=false}
    })
  }
  connect('#autoNotices','saveAutoNotices',async panel=>{
    const saved=await request(base+'/reminder-schedule','PUT',strategyValues(panel))
    mailSaved(panel,saved)
    onSaved(saved)
    panel.querySelector('[data-saved]').textContent='策略已保存，后续触发时生效'
  })
  connect('#projectTemplates','saveProjectNotice',async panel=>{
    const defaults=p.task_message_defaults||{}
    const data=Object.fromEntries([...panel.querySelectorAll('[name]')].map(el=>[el.name,el.value.trim()]))
    for(const key of Object.keys(wording))if(data[key]===defaults[key])data[key]=''
    const saved=await request(base+'/templates','PUT',data)
    p.notice_templates=saved
    for(const el of panel.querySelectorAll('[name]'))el.value=saved[el.name]||defaults[el.name]||''
    panel.querySelector('[data-template-state]').textContent='项目模板已保存，后续发送时生效'
  })
}
