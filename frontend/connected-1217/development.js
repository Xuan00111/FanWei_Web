import {request,enc,e,b,date,field,check,area,select,card,tools,link,base64,reload,dataFor,scoped,empty,lines} from './ui.js'

async function material(el,pid,sid){
  const f=dataFor(el), file=f.get('file')
  if(!file)throw new Error('请选择材料文件')
  const content=(await base64(file)).split(',')[1]
  return {project:pid,subject:sid,name:file.name,label:f.get('label')||file.name,content}
}
const attachment=(file,external=false)=>`<a href="/api/${external?'external-reports':'idp/attachments'}/${enc(file.id)}/content" target="_blank" rel="noopener">${e(file.label)} · ${e(file.name)}</a>`

export async function plans(ctx){
  const {user,action,project,id}=ctx
  const people=await request('/idp/people')
  const active=people.find(p=>(!project||project===p.project)&&(!id||id===p.subject))
  const menu=tools(...people.map(p=>link(p.name+' · '+p.person,'idp',p.subject,p.project,p===active?'btn primary':'btn')))
  if(!active)return menu+empty('没有可管理的个人发展计划。项目发布后，本人和直属上级可以在这里制定计划。')
  const base='/projects/'+enc(active.project)+'/idp/'+enc(active.subject)+'/plans'
  const records=await request(base)
  const path=row=>'/idp/plans/'+enc(row.id)
  const save=async(url,body,method='POST')=>{await request(url,method,body);reload()}
  action('createPlan',(_,el)=>save(base,Object.fromEntries(dataFor(el))))
  action('addGoal',(i,el)=>{
    const f=dataFor(el)
    return save(path(records[i])+'/goals',{title:f.get('goal'),due:f.get('due'),actions:lines(f.get('actions')),revision:records[i].revision})
  })
  action('markProgress',key=>{
    const [i,j,k]=key.split('-'), row=records[i], a=row.goals[j].actions[k]
    return save(path(row)+'/actions/'+enc(a.id),{done:!a.done,revision:row.revision},'PATCH')
  })
  action('uploadFile',async(i,el)=>save(path(records[i])+'/attachments',await material(el,active.project,active.subject)))
  action('removeFile',async key=>{
    if(confirm('移除这份尚未被引用的材料？'))await save('/idp/attachments/'+enc(key),undefined,'DELETE')
  })
  action('addFeedback',(i,el)=>{
    const f=dataFor(el)
    return save(path(records[i])+'/feedback',{kind:f.get('kind'),note:f.get('feedback'),attachments:f.getAll('attachment'),revision:records[i].revision})
  })
  return menu+card('新建个人发展计划',field('title','计划名称','','maxlength="100"')+area('reason','发展方向或报告建议','',600)+
    tools(b('创建计划','createPlan',null,'primary'),link('查看已有报告','reports')))+records.map((r,i)=>{
    const used=new Set(r.feedback.flatMap(row=>row.attachments))
    const owned=r.materials.filter(m=>m.owner===user.id)
    const actions=r.goals.map((g,j)=>`<div><b>${e(g.title)}</b> · 负责人 ${e(active.person)} · 截止 ${e(g.due)}
      ${g.actions.map((a,k)=>tools(b(a.done?'已完成 · 撤销':'标记完成','markProgress',[i,j,k].join('-'),a.done?'':'primary'),e(a.text))).join('')}</div>`).join('')
    const feedback=r.feedback.map(f=>`<div><b>${e(f.author)} · ${e(f.kind)}</b> · ${date(f.at)}<p class="narrative">${e(f.note)}</p>
      ${r.materials.filter(m=>f.attachments.includes(m.id)).map(m=>attachment(m)).join(' · ')}</div>`).join('')
    return card(e(r.title)+' · '+r.progress+'%',window.App.progress(r.progress)+'<p>'+e(r.reason)+'</p>'+actions+
      '<div class="live-columns"><div class="live-form"><h4>补充目标</h4>'+field('goal','目标')+field('due','完成日期','','type="date"')+
      area('actions','行动，每行一项')+tools(b('添加目标','addGoal',i,'primary'))+'</div><div class="live-form"><h4>发展反馈</h4>'+
      select('kind','反馈类型',[['进展','进展'],['辅导','辅导'],['复盘','复盘']])+area('feedback','反馈内容')+
      owned.map(m=>check('attachment',m.label,false,m.id)).join('')+tools(b('提交反馈','addFeedback',i,'primary'))+'</div></div>'+
      '<details><summary>发展材料 · '+r.materials.length+'</summary><div class="live-form">'+
      r.materials.map(m=>tools(attachment(m),!used.has(m.id)&&m.owner===user.id?b('移除','removeFile',m.id):'')).join('')+
      field('label','材料说明')+field('file','PDF、DOCX 或 XLSX，最大 2 MB','','type="file" accept=".pdf,.docx,.xlsx"')+
      tools(b('上传材料','uploadFile',i))+'</div></details>'+feedback)
  }).join('')
}

export async function archives(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  if(!p)return menu
  const path='/projects/'+enc(p.id)+'/external-reports'
  const files=await request(path)
  const people=new Map(p.participants.map(u=>[u.id,u.name]))
  ctx.action('archive',async(_,el)=>{
    await request(path,'POST',await material(el,p.id,dataFor(el).get('subject')))
    reload()
  })
  ctx.action('askDeletion',async id=>{
    const reason=prompt('请输入申请删除的原因。审批规则确认前将保留原文件。')
    if(!reason)return
    await request('/external-reports/'+enc(id),'DELETE',{kind:'archive',reason})
    location.assign('?page=changes&project='+enc(p.id))
  })
  return menu+card('归档外部报告',
    select('subject','关联被评人',[...people])+field('label','外部项目及报告名称')+
    field('file','PDF 文件，最大 2 MB','','type="file" accept=".pdf"')+tools(b('确认归档','archive',null,'primary'),
      link('查看申请','changes','',p.id))+'<p>仅限本项目经办人查阅。归档文件不会参与计分。</p>')+
    ctx.grid(['被评人','报告','归档时间','操作'],files.map(f=>[e(people.get(f.subject)),attachment(f,true),date(f.created_at),b('申请删除','askDeletion',f.id)]))
}

export async function changes(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  if(!p)return menu
  const base='/projects/'+enc(p.id)
  const [items,diff]=await Promise.all([request(base+'/requests'),p.org_snapshot_id?request(base+'/organization-changes'):null])
  const types={score:'人工调分',organization:'发布后组织变动',reopen:'重新开放项目',review:'审核规则',delivery:'发送规则',access:'授权范围',other:'其他'}
  const names={...types,archive:'删除外部报告'}
  ctx.action('createRequest',async(_,el)=>{
    const f=dataFor(el)
    const kind=f.get('kind'),target=f.get('target')||null
    const body={kind,reason:f.get('reason'),subject:f.get('subject')||null,target,value:f.get('value')?Number(f.get('value')):null}
    const path=kind==='score'?'/score-adjustments':kind==='organization'&&target?'/organization-changes/'+enc(target)+'/decision':'/requests'
    await request(base+path,'POST',body)
    reload()
  })
  ctx.action('withdrawRequest',async i=>{
    const item=items[i]
    if(confirm('撤回这项申请？')){
      await request(base+'/requests/'+enc(item.id)+'?revision='+item.revision,'DELETE')
      reload()
    }
  })
  return menu+card('提交待确认事项',
    '<p>申请会保留原始记录和理由。规则确认前，不修改成绩、项目状态或读者权限。</p>'+
    (diff?.items.length?'<p>组织差异 · '+diff.items.map(i=>e(i.user_id)+'（'+e(i.fields.join('、'))+'）').join('，')+'</p>':'')+
    tools(select('kind','事项',Object.entries(types)),select('subject','关联被评人',[['','整个项目'],...p.participants.map(u=>[u.id,u.name])] ),
      field('target','指标名称或组织差异人员编号'),field('value','建议分值','','type="number" step="0.01"'))+
    area('reason','申请理由')+tools(b('提交申请','createRequest',null,'primary'),link('外部报告归档','archives','',p.id)))+
    ctx.grid(['时间','事项','对象','申请内容','状态','操作'],items.map((r,i)=>[date(r.created_at),e(names[r.details.kind]),e(r.before.name||r.before.file||r.details.target||p.name),
      (r.details.value!=null?e(r.before.value??'—')+' → '+e(r.details.value)+' · ':'')+e(r.details.reason),r.state==='pending'?'待确认':'已撤回',
      r.state==='pending'&&r.author===ctx.user.id?b('撤回','withdrawRequest',i):'—']))
}
