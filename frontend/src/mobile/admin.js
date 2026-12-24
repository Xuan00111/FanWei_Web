import {mailOptions,mailEvents,mailValues,mailSaved,pendingMailHint} from '../shared/mail.js'
import {noticeNames, noticeKey, reminderDays, automaticNotices, channelOptions, channelHelp, currentChannel,
        moreTemplates, moreTemplateHelp, manualChannel} from '../shared/notices.js'
import {request,operationKey,enc,e,b,date,field,check,area,select,card,tools,link,lines,base64,reload,dataFor,toast,scoped} from '../shared/forms.js'

export async function settings(ctx){
  const {user,action}=ctx
  const admin=user.role==='admin'
  const sections=['branding','dictionary','parameters','watermark']
  const codes=Object.keys(noticeNames)
  const [configs,defaults]=await Promise.all([Promise.all(sections.map(k=>request('/settings/'+k))),
    Promise.all(codes.map(k=>request('/notification-templates/'+k)))])
  const [brand,dict,params,mark]=configs.map(c=>c.data)
  const forms={
    branding:field('name','系统名称',brand.name,'maxlength="100"')+
      field('height','标识高度（16–60 像素）',brand.height,'type="number" min="16" max="60"')+
      field('logo','替换标识（PNG，最大 290 KB）','','type="file" accept="image/png"')+
      check('clear','恢复默认标识',false),
    dictionary:area('levels','职级，每行一项',dict.levels.join('\n'))+area('categories','能力维度，每行一项',dict.categories.join('\n')),
    parameters:field('min_sample','匿名统计最低人数（至少 3 人）',params.min_sample,'type="number" min="3" max="25"')+
      field('max_raters','新项目默认评价人数上限',params.max_raters,'type="number" min="2" max="25"')+
      field('autosave','问卷自动保存间隔（秒）',params.autosave,'type="number" min="2" max="120"'),
    watermark:field('text','统计导出水印',mark.text,'maxlength="100"')+'<p class="live-note">下载时附加经办人和导出时间。</p>'
  }
  action('saveSettings',async(key,el)=>{
    const values=dataFor(el)
    const data=Object.fromEntries(values)
    if(key==='branding'){
      data.logo=data.clear?'':data.logo?await base64(data.logo,296960):brand.logo
      delete data.clear
    }
    if(key==='dictionary')for(const k in data)data[k]=lines(data[k])
    const result=await request('/settings/'+key,'PUT',{revision:configs[sections.indexOf(key)].revision,data})
    if(key==='branding')return reload()
    configs[sections.indexOf(key)]=result
    el.closest('.card').querySelector('small').textContent='V'+result.revision
    toast('设置已保存')
  })
  action('saveNotice',async(key,el)=>{
    const data=Object.fromEntries(dataFor(el))
    const i=codes.indexOf(key)
    defaults[i]=await request('/notification-templates/'+key,'PUT',{revision:defaults[i].revision,data})
    el.closest('.card').querySelector('small').textContent='V'+defaults[i].revision
    toast('模板已保存，新建项目可使用')
  })
  action('checkService',async(key,el)=>{
    const result=await request('/integrations/'+key+'/check','POST')
    el.closest('.tools').querySelector('span').textContent=(result.configured?'已配置':'未配置')+' · '+date(result.checked_at)
  })
  const titles=['企业标识','系统字典','系统参数','水印设置']
  const controls=admin?'<div class="live-columns">'+sections.map((k,i)=>card(titles[i]+' <small>V'+configs[i].revision+'</small>',
    forms[k]+tools(b('保存设置','saveSettings',k,'primary')))).join('')+'</div>':card('系统参数',
      `匿名统计至少 ${params.min_sample} 人，新项目默认最多 ${params.max_raters} 位评价人，作答自动保存间隔 ${params.autosave} 秒。请联系超级管理员调整。`)
  const services=admin?card('渠道配置检查','<p>检查本机是否填写了所需配置。此操作不会向外部服务发送请求。</p>'+
    [['sso','单点登录'],['roster','组织同步'],['delivery','OA 待办'],['email','邮件'],['ai','报告模型']].map(([k,v])=>
      tools(b('检查'+v,'checkService',k),'<span aria-live="polite"></span>')).join('')):''
  const mode=(key,label,data)=>select(key,label,[['optional','显示 · 可选'],['required','显示 · 必填'],['hidden','隐藏 · 使用预设值']],data[key]||'optional')
  return tools(link('报告模板','templates','','','btn'),link('消息投递','deliveries','','','btn'),link('用户与权限','users','','','btn'))+
    controls+services+'<h2>默认通知模板</h2><p>这些设置用于新建项目。保存后，已有项目仍沿用原来的通知内容。</p><div class="live-columns">'+codes.map((k,i)=>card(noticeNames[k]+' <small>V'+defaults[i].revision+'</small>',
      field('title','标题',defaults[i].data.title,'maxlength="80"')+mode('title_mode','新建项目时的标题',defaults[i].data)+
      area('message','正文',defaults[i].data.message,500)+mode('message_mode','新建项目时的正文',defaults[i].data)+
      tools(b('保存模板','saveNotice',k,'primary')))).join('')+'</div>'
}

export async function users({id,user,roles,action,grid}){
  const [matrix,roster]=await Promise.all([request('/roles'),request('/people')])
  const permissions={'tasks.own':'本人任务','reports.read':'获授权报告','messages.own':'本人消息','relations.assign':'指定评价人',
    'people.read':'查看人员','projects.manage':'受托项目管理','relations.review':'关系审核','scores.manage':'计分','reports.grants':'报告授权',
    'reports.edit':'编辑报告','reports.review':'审核','reports.confirm':'确认','reports.send':'开放报告','deliveries.retry':'投递重试',
    'organization.import':'组织导入','people.role':'角色分配'}
  const rows=Array.isArray(roster)?roster:roster.items
  const person=rows.find(u=>u.id===id)
  let edit=''
  if(person&&user.role==='admin'){
    const result=await request('/people/'+enc(id)+'/permissions')
    action('saveLimit',async(_,el)=>{
      await request('/people/'+enc(id)+'/permissions','PUT',{revision:result.revision,export_disabled:dataFor(el).has('disabled')})
      reload()
    })
    edit=card(e(person.name)+' · '+e(roles[person.role]),check('disabled','禁止导出匿名统计',result.data.export_disabled)+
      tools(b('保存限制','saveLimit',null,'primary'),link('取消','users'))+'<p>取消限制后仍须持有对应项目的管理权限。</p>')
  }
  return tools(link('组织与人员 · 调整角色及项目经办人','people','','','btn primary'))+edit+
    card('角色权限',grid(['角色','基础权限'],Object.entries(matrix).map(([r,permissionsList])=>[e(roles[r]),permissionsList.map(i=>e(permissions[i]||i)).join('、')])))+
    card('人员权限',grid(['姓名','部门','角色','操作'],rows.map(u=>[e(u.name),e(u.department),e(roles[u.role]),user.role==='admin'?link('导出限制','users',u.id):'只读'])))
}

async function autoNotices(ctx, base, project) {
  const url=base+'/reminder-schedule'
  const [config,mail]=await Promise.all([request(url),request(base+'/mail-status')])
  const channels=channelOptions(ctx.flags)
  const scope={up:'上级',peer:'平级',down:'下属',self:'自评'}
  const keys=automaticNotices.map(([k])=>k+'_channel')
  const timingHint=project.status==='closed'?'项目已关闭，自动催办暂停。':
    !project.end_at?'当前项目没有截止时间。设置截止时间后，才能启用每日催办或提前提醒。':''
  ctx.main.addEventListener('input',ev=>{
    if(ev.target.closest('#autoNotices'))ctx.main.querySelector('[data-saved]').textContent='有未保存的修改'
  })
  ctx.action('saveAutoNotices',async(_,el)=>{
    const form=dataFor(el)
    const values={...mailValues(el.closest('.live-form')),...Object.fromEntries(keys.map(k=>[k,form.get(k)])),
      assignment_daily:form.has('assignment_daily'),answers_daily:form.has('answers_daily'),answers_overdue:form.has('answers_overdue'),
      days_before:reminderDays(form.get('days_before')),assignment_days_before:reminderDays(form.get('assignment_days_before')),
      local_hour:form.get('local_hour')===''?null:Number(form.get('local_hour')),
      cooldown_hours:Number(form.get('cooldown_hours')),answer_relations:form.getAll('answer_relations')}
    if(!values.answer_relations.length)throw new Error('请至少选择一种催作答关系')
    const panel=el.closest('.live-form')
    const invalid=panel.querySelector(':invalid')
    if(invalid)return invalid.reportValidity()
    panel.inert=true
    try{
      const saved=await request(url,'PUT',values)
      mailSaved(panel,saved)
      for(const key of ['days_before','assignment_days_before'])
        panel.querySelector('[name="'+key+'"]').value=saved[key].join(',')
      panel.querySelector('[data-saved]').textContent='策略已保存，后续触发时生效'
    }finally{panel.inert=false}
  })
  return card('自动通知策略','<p>'+channelHelp(ctx.flags)+'</p>'+
    '<div class="live-columns">'+automaticNotices.map(([k,title,scope])=>select(k+'_channel',title+' · '+scope,channels,currentChannel(config,k))).join('')+'</div>'+
    '<h4>自动催办时间与范围</h4>'+(timingHint?'<p class="live-note">'+timingHint+'</p>':'')+
    '<p>提前天数用逗号分隔，每类最多 10 个，范围为 1 至 30 天。留空且不勾选每日催办时，不自动催办。手动和自动催办共用同一间隔。</p>'+
    '<div class="live-columns">'+field('assignment_days_before','催指定 · 提前天数',(config.assignment_days_before||[]).join(','))+
    field('days_before','催作答 · 提前天数',config.days_before.join(','))+
    field('local_hour','北京时间（0–23 时，留空不限）',config.local_hour??'','type="number" min="0" max="23"')+
    field('cooldown_hours','催办间隔（24–168 小时）',config.cooldown_hours??24,'type="number" min="24" max="168" required')+'</div>'+
    tools(check('assignment_daily','每日催指定',config.assignment_daily),check('answers_daily','每日催作答',config.answers_daily))+
    check('answers_overdue','逾期后每日提醒未交卷人员联系 HR，项目关闭后停止',config.answers_overdue)+
    tools('自动催作答对象',...Object.entries(scope).map(([k,label])=>check('answer_relations',label,!config.answer_relations||config.answer_relations.includes(k),k)))+
    '<h4>邮件通知</h4><p>独立使用花名册企业邮箱。催指定和催作答在北京时间 9 点检查，运行包需保持开启。</p>'+
    (pendingMailHint(mail)?'<p class="live-note">'+e(pendingMailHint(mail))+'</p>':'')+
    select('email_sender','邮件发件人',mailOptions(mail),mail.sender)+
    field('email_days','邮件催作答 · 提前天数',(config.email_days??[7,2,1]).join(','))+
    tools(...mailEvents.map(([k,label])=>check('email_events',label,config.email_events?.includes(k),k)))+
    check('email_overdue','逾期仍未交卷时每日提醒',config.email_overdue??true)+
    tools(b('保存自动策略','saveAutoNotices',null,'primary'),'<span role="status" data-saved></span>'),'autoNotices')
}

export async function notify(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  const {action,flags}=ctx
  const nav=tools(link('投递记录','deliveries','',p?.id,'btn'),link('全局模板','settings','','','btn'),link('提醒时间','rules','',p?.id,'btn'))
  if(!p)return nav+menu
  const base='/projects/'+enc(p.id)
  const t=p.notice_templates
  const defaults=p.task_message_defaults||{}
  const relations={task_down:'下属评价上级',task_peer:'同级互评',task_up:'上级评价下属',task_self:'本人自评'}
  const relationFields=Object.entries(relations).map(([key,label])=>
    area(key,label,t[key]||defaults[key],500)).join('')
  let preview
  const payload=el=>{
    const f=dataFor(el)
    return {title:f.get('title'),message:f.get('message'),target:f.get('target'),people:f.getAll('person')}
  }
  action('previewNotice',async(_,el)=>{
    const body=payload(el)
    const result=await request(base+'/notifications','POST',body)
    preview={...result,body,key:operationKey()}
    el.closest('.card').querySelector('[data-preview]').innerHTML=`<p>共 ${result.count} 人，跳过 ${result.skipped} 人。${result.recipients.map(e).join('、')}</p>`+
      (result.count?b('确认发送站内通知','sendNotice',null,'primary'):'')
  })
  action('sendNotice',async(_,el)=>{
    if(!preview||JSON.stringify(preview.body)!==JSON.stringify(payload(el)))throw new Error('内容已变化，请重新预览')
    const sent=await request(base+'/notifications','POST',{...preview.body,snapshot:preview.snapshot},{idempotencyKey:preview.key})
    preview=null
    el.closest('[data-preview]').textContent='已发送 '+sent.sent+' 人，批次 '+sent.batch_id
  })
  action('saveProjectNotice',async(_,el)=>{
    const values=Object.fromEntries(dataFor(el))
    for(const key of Object.keys(relations)){
      values[key]=values[key].trim()
      if(values[key]===defaults[key])values[key]=''
    }
    const saved=await request(base+'/templates','PUT',values)
    for(const key of Object.keys(relations)){
      el.closest('.live-form').querySelector('[name="'+key+'"]').value=saved[key]||defaults[key]||''
    }
    toast('项目模板已保存，后续发送时生效')
  })
  action('remindAll',async(_,el)=>{
    const f=dataFor(el)
    if(!f.has('channel'))throw new Error('请至少选择一个催办渠道')
    if(!confirm('确认催办该项目仍未提交的答卷？项目催办间隔内已提醒的将跳过。'))return
    const result=await request(base+'/remind','POST',{note:f.get('note'),channels:f.getAll('channel')},{idempotencyKey:operationKey()})
    el.closest('.card').querySelector('[data-result]').textContent='已排队 '+result.queued+' 项，跳过 '+result.skipped+' 项'
  })
  return nav+menu+await autoNotices(ctx,base,p)+card('手工站内通知',
    select('target','发送范围',[['pending','未交卷评价人'],['managers','待指定的上级'],['subjects','所有被评人'],['selected','勾选的被评人']])+
    '<details><summary>勾选被评人</summary><div class="live-list">'+p.participants.map(u=>check('person',u.name+' · '+u.department,false,u.id)).join('')+'</div></details>'+
    field('title','标题',t.reminder_title||'测评提醒','maxlength="80"')+area('message','正文',t.reminder||'请在截止时间前处理待办。')+
    tools(b('预览收件人','previewNotice',null,'primary'))+'<div data-preview aria-live="polite"></div>')+
    card('答卷催办',tools(check('channel',manualChannel(flags),true,'oa'),check('channel','邮件（按项目发件配置发送）',false,'email'))+
      area('note','补充说明','',500)+tools(b('催办未交答卷','remindAll'),link('按人催办','progress','',p.id),'<span data-result></span>'))+
    card('当前项目通知模板','<h4>发卷与催答卷 · 按评价关系设置正文</h4>'+
      '<p>可插入 {被评价人}、{项目名}、{截止时间}。系统自动附上轮次。清空后保存可恢复默认正文，已发消息保持不变。</p>'+
      '<div class="live-columns">'+relationFields+'</div><h4>标题与通用内容</h4>'+
      '<div class="live-columns">'+Object.entries(noticeNames).map(([k,label])=>
      '<div>'+field(k+'_title',label+'标题',t[k+'_title'],'maxlength="80"')+area(noticeKey(k),
        k==='task'||k==='reminder'?'附加说明（接在关系正文后）':'正文',t[noticeKey(k)],500)+'</div>').join('')+
      '</div><details><summary>指定评价人、异常答卷、退回重填及分对象模板</summary><p>'+moreTemplateHelp+'</p>'+
      moreTemplates.map(([k,label])=>k.endsWith('_title')?field(k,label,t[k]||'','maxlength="80"'):area(k,label,t[k]||'',500)).join('')+
      '</details>'+tools(b('保存项目模板','saveProjectNotice',null,'primary')))
}
