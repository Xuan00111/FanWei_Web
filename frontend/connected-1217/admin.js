import {request,operationKey,enc,e,b,date,field,check,area,select,card,tools,link,lines,base64,reload,dataFor,toast,scoped} from './ui.js'

export const noticeNames={task:'发卷',assignment:'催指定',reminder:'催答卷',report:'报告开放'}
export const noticeKey=k=>k==='assignment'?'assignment_reminder':k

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
    controls+services+'<h2>默认通知模板</h2><div class="live-columns">'+codes.map((k,i)=>card(noticeNames[k]+' <small>V'+defaults[i].revision+'</small>',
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

export async function notify(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  const {action,flags}=ctx
  const nav=tools(link('投递记录','deliveries','',p?.id,'btn'),link('全局模板','settings','','','btn'),link('提醒时间','rules','',p?.id,'btn'))
  if(!p)return nav+menu
  const base='/projects/'+enc(p.id)
  const t=p.notice_templates
  const relations={task_down:'下属评价上级',task_peer:'同级互评',task_up:'上级评价下属',task_self:'本人自评'}
  const relationFields=Object.entries(relations).map(([key,label])=>
    area(key,label,t[key]||p.task_message_defaults[key],500)).join('')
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
      if(values[key]===p.task_message_defaults[key])values[key]=''
    }
    const saved=await request(base+'/templates','PUT',values)
    for(const key of Object.keys(relations)){
      el.closest('.live-form').querySelector('[name="'+key+'"]').value=saved[key]||p.task_message_defaults[key]
    }
    toast('项目模板已保存，后续发送时生效')
  })
  action('remindAll',async(_,el)=>{
    const f=dataFor(el)
    if(!confirm('确认催办该项目仍未提交的答卷？24 小时内已催办的将跳过。'))return
    const result=await request(base+'/remind','POST',{note:f.get('note'),channels:f.getAll('channel')},{idempotencyKey:operationKey()})
    el.closest('.card').querySelector('[data-result]').textContent='已排队 '+result.queued+' 项，跳过 '+result.skipped+' 项'
  })
  return nav+menu+card('手工站内通知',
    select('target','发送范围',[['pending','未交卷评价人'],['managers','待指定的上级'],['subjects','所有被评人'],['selected','勾选的被评人']])+
    '<details><summary>勾选被评人</summary><div class="live-list">'+p.participants.map(u=>check('person',u.name+' · '+u.department,false,u.id)).join('')+'</div></details>'+
    field('title','标题',t.reminder_title||'测评提醒','maxlength="80"')+area('message','正文',t.reminder||'请在截止时间前处理待办。')+
    tools(b('预览收件人','previewNotice',null,'primary'))+'<div data-preview aria-live="polite"></div>')+
    card('答卷催办',tools(check('channel','OA',true,'oa'),flags.demo?check('channel','邮件（仅演练）',false,'email'):'')+
      area('note','补充说明','',500)+tools(b('催办未交答卷','remindAll'),link('按人催办','progress','',p.id),'<span data-result></span>'))+
    card('当前项目通知模板','<h4>发卷与催答卷 · 按评价关系设置正文</h4>'+
      '<p>可插入 {被评价人}、{项目名}、{截止时间}。系统自动附上轮次。清空后保存可恢复默认正文，已发消息保持不变。</p>'+
      '<div class="live-columns">'+relationFields+'</div><h4>标题与通用内容</h4>'+
      '<div class="live-columns">'+Object.entries(noticeNames).map(([k,label])=>
      '<div>'+field(k+'_title',label+'标题',t[k+'_title'],'maxlength="80"')+area(noticeKey(k),
        k==='task'||k==='reminder'?'附加说明（接在关系正文后）':'正文',t[noticeKey(k)],500)+'</div>').join('')+
      '</div>'+tools(b('保存项目模板','saveProjectNotice',null,'primary')))
}
