import * as dom from '../shared/dom.js'
import {reports} from './reports.js'
import {answerExport} from '../management/answerExport.js'
import {readerControls,readPreset,readerInput} from './readerRules.js'
import {request,enc,e,b,date,field,check,area,select,card,tools,link,reload,dataFor,scoped,empty,toast} from '../shared/forms.js'

function heading(t){
  return t?`<section class="card live-hero" style="border-color:${e(t.color)}"><h3 style="color:${e(t.color)}">${e(t.title)}</h3><p class="narrative">${e(t.intro)}</p></section>`:''
}
export async function templates(ctx){
  const code=ctx.id==='team'?'team':'personal'
  const path='/report-templates/'+code
  const data=await request(path)
  const current=data.history.find(v=>String(v.revision)===ctx.query.get('version'))||data
  const t=current.data
  const body=el=>{
    const values=dataFor(el)
    return {...Object.fromEntries(values),published:values.has('published')}
  }
  ctx.action('previewTemplate',async(_,el)=>{
    const example=await request('/report-templates/preview','POST',body(el))
    ctx.main.querySelector('#sample').innerHTML=heading(example)+card('虚构样本',e(example.sample))
  })
  ctx.action('publishTemplate',async(_,el)=>{
    await request(path,'PUT',{data:body(el),revision:data.revision})
    location.assign('?page=templates&id='+code)
  })
  return tools(link('个人报告','templates','personal','',code==='personal'?'btn primary':'btn'),
    link('团队对比','templates','team','',code==='team'?'btn primary':'btn'),link('返回报告管理','reports'))+
    card('模板编辑 · 编辑 V'+current.revision+' · 生效中 V'+data.active.revision,
      tools(field('title','报告标题',t.title,'maxlength="100"'),field('color','标题色',t.color,'type="color"'))+
      area('intro','导语',t.intro,500)+area('instructions','撰写提示词（仅存档，不调用外部模型）',t.instructions,3000)+
      check('published','启用新版本，保留已生成个人报告的原样式',t.published)+
      tools(b('预览样本','previewTemplate'),b('保存为新版本','publishTemplate',null,'primary')))+
    '<div id="sample"></div>'+ctx.grid(['版本','时间','标题','保存状态','操作'],data.history.map(v=>['V'+v.revision,date(v.updated),e(v.data.title),v.data.published?'发布':'草稿',
      `<a href="?page=templates&id=${code}&version=${v.revision}">以此版编辑</a>`]))
}

function events(ctx,rows){
  const sections={all:'整份报告',summary:'总体结果',strengths:'优势',development:'待发展项',feedback:'开放反馈',actions:'发展建议'}
  return ctx.grid(['时间','被评人','内容','来源','耗时','查看'],rows.map(v=>[date(v.time),e(v.subject),e(sections[v.section]),
    e(({template:'本地模板',original:'恢复初稿',template_fallback:'回退模板',ai:'已配置模型'})[v.source]||v.source),v.elapsed_ms+' ms',
    (v.report?link('报告','my-report',v.report):'')+e(v.reason)]))
}
export async function jobs(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  if(!p)return menu
  const base='/projects/'+enc(p.id)
  const result=await request(base+'/report-jobs')
  ctx.action('localReport',async id=>{
    const row=await request(base+'/reports/'+enc(id)+'?template_only=true','POST')
    location.assign('?page=my-report&id='+enc(row.id))
  })
  ctx.action('generateBatch',async(_,el)=>{
    const ids=dataFor(el).getAll('generate')
    if(!ids.length)throw new Error('请勾选可生成的被评人')
    if(!confirm('使用本地模板为 '+ids.length+' 人生成新草稿？不会自动发送。'))return
    const box=ctx.main.querySelector('#batchResult')
    const messages=[]
    for(const key of ids){
      const item=result.subjects.find(s=>s.id===key)
      try{
        const row=await request(base+'/reports/'+enc(key)+'?template_only=true','POST')
        messages.push(link(item.subject+' · 已生成 V'+row.version,'my-report',row.id))
        for(const input of ctx.main.querySelectorAll('[name=generate]'))if(input.value===key){input.disabled=true;input.checked=false}
      }catch(error){messages.push(e(item.subject+' · '+error.message))}
      box.innerHTML=messages.join('<br>')
    }
  })
  return menu+tools(link('计分核对','scores','',p.id),link('报告管理','reports','',p.id),link('报告模板','templates'))+
    card('可生成状态',ctx.grid(['被评人','当前状态','操作'],result.subjects.map(s=>[
      s.state==='可生成'?check('generate',s.subject,false,s.id):e(s.subject),e(s.state),
      s.state==='可生成'?b('按本地模板生成','localReport',s.id):link('查看结果','reports','',p.id)]))+
      tools(b('批量生成所选报告','generateBatch',null,'primary'))+'<div id="batchResult" aria-live="polite"></div>')+card('生成记录',events(ctx,result.events))
}
export async function listing(ctx) {
  const nav=ctx.staff?tools(link('计分核对','scores','',ctx.project,'btn'),link('模板设置','templates','','','btn'),
    link('生成记录','jobs','',ctx.project,'btn'),link('外部报告','archives','',ctx.project,'btn')):''
  return nav+await reports(ctx)
}

export async function detail(ctx){
  const path='/reports/'+enc(ctx.id)
  const report=await request(path)
  const managing=ctx.staff&&report.access.can_manage_delivery
  const html=await reports({...ctx,staff:managing,selectedReport:report})
  if(!managing&&ctx.reportLayout)return html
  if(!managing)return heading(report.template)+html+tools(link('反馈与IDP','idp',report.subject_id,report.project_id),link('返回列表','reports'))
  const [rule,diff,logs,roster]=await Promise.all([request(path+'/reader-rule'),request(path+'/changes'),
    request(path+'/generation-logs'),request('/assignable')])
  const {main,action}=ctx
  if(rule.editable)main.addEventListener('input',ev=>readerInput(ev,main))
  action('sectionPreview',async arg=>{
    const [section,op]=arg.split('/')
    const candidate=await request(path+'/sections/'+enc(section)+'/generate','POST',{revision:report.revision,restore:op==='restore'})
    const text=main.querySelector('#report-'+section)
    if(!confirm('候选正文\n\n'+(candidate.value||'（空白）')+'\n\n替换编辑区内容？保存修订后才会生效。'))return
    text.value=candidate.value
    text.dispatchEvent(new Event('input',{bubbles:true}))
    toast('已放入编辑区，请核对并保存')
  })
  if(!ctx.reportLayout)ctx.mounted=()=>{
    for(const area of main.querySelectorAll('textarea[id^=report-]')){
      const key=area.id.slice(7)
      area.closest('label').insertAdjacentHTML('afterend','<div class="section-actions">'+b('分节生成','sectionPreview',key+'/new','sm')+
        b('恢复初稿','sectionPreview',key+'/restore','sm')+'</div>')
    }
  }
  action('setLocalRule',async(mode,el)=>{
    if(!ctx.guards.allow())throw new Error('请先保存报告或授权名单')
    const rule=readPreset(dataFor(el))
    if(mode==='set'&&!rule)throw new Error('请选择读者范围，或恢复项目预设')
    await request(path+'/reader-rule?revision='+report.revision,mode==='set'?'PUT':'DELETE',mode==='set'?rule:undefined)
    reload()
  })
  const status=diff.needs_recalculation?'当前计分待核对':diff.changed?'计分依据已变化，请核对新旧结果':'与当前计分一致'
  if(ctx.reportLayout)return ctx.managementPanel(html,{rule,diff,logs,roster,status})
  return heading(report.template)+tools(link('返回报告管理','reports','',report.project_id),
    link('计分核对','scores','',report.project_id),e(status)+' · 原分 '+e(diff.original??'—')+' · 现分 '+e(diff.current??'—'))+html+
    card('单份读者范围 · '+(rule.override?'独立预设':'继承项目'),
      '<p>候选读者 '+rule.readers.map(u=>e(u.name)).join('、')+'　'+rule.issues.map(e).join('、')+'</p>'+
      (rule.editable?readerControls(rule.rule,roster,u=>u.name+' · '+u.department).replace('5　','').replace('发布后锁定可选范围。','变更不会自动授予权限。')+
        tools(b('设为独立预设','setLocalRule','set'),rule.override?b('恢复继承','setLocalRule','inherit'):''):
        '<p>已存在授权记录或报告已开放。如需变更，请核对授权名单。</p>'))+card('生成记录',events(ctx,logs))
}

export async function compare(ctx){
  const {query,page,staff,user,action,grid}=ctx
  const history=page==='history', exporting=page==='export'
  const [all,managed]=await Promise.all([request('/reports'),exporting?request('/projects'):[]])
  const published=all.filter(r=>r.status==='published'&&(!history||r.subject_id===user.id))
  const names=new Map(published.map(r=>[r.project_id,r.project]))
  const subjects=new Map(published.map(r=>[r.subject_id,r.subject]))
  const chosen=query.getAll('project').filter(Boolean)
  const included=chosen.length?chosen:[...names.keys()]
  const group=history?'person':query.get('group')||(page==='team'?'department':'project')
  const people=history?[user.id]:query.getAll('person')
  const payload={group,people,projects:included,dimensions:query.getAll('dimension')}
  const data=await request('/analytics/comparisons','POST',payload)
  const title={project:'项目',department:'部门',position:'岗位',person:'人员'}
  if(exporting)delete title.person
  const filter=history?'':`<form class="card live-form"><input type="hidden" name="page" value="${e(page)}">
    <div class="tools">${select('group','统计分组',Object.entries(title),group)}
    <button class="btn primary" type="submit">更新对比</button>${link('重置筛选',page)}</div>
    <details><summary>选择项目、人员及能力项</summary><div class="live-columns">
    ${[['project','项目',names,chosen],['person','被评人',subjects,people],
      ['dimension','能力项',new Map(published.flatMap(r=>Object.keys(r.score.dimensions).map(k=>[k,k]))),payload.dimensions]]
      .map(([key,label,list,current])=>'<div><h4>'+label+'</h4><div class="live-list">'+
        [...list].map(([v,text])=>check(key,text,current.includes(v),v)).join('')+'</div></div>').join('')}</div></details></form>`
  action('exportStats',async(kind,el)=>{
    const summary=kind&&kind!=='scores'
    const body=summary?{kind,projects:[dataFor(el).get('summaryPid')]}:payload
    const row=await request(summary?'/exports':'/analytics/exports','POST',body)
    const result=await request('/exports/'+enc(row.id))
    el.closest('.tools').querySelector('span').innerHTML=`<a href="/api/exports/${enc(row.id)}?download=true" download>下载 CSV</a> · ${e(result.watermark)}`
  })
  const format=value=>value==null?'—':Number(value).toFixed(2)
  const summary=exporting&&managed.length?card('项目统计',select('summaryPid','选择项目',managed.map(p=>[p.id,p.name]),ctx.project)+
    tools(answerExport(action,el=>dataFor(el).get('summaryPid'),'primary'),'<small>已提交答卷的逐题明细，含被评人编号，不含评价人身份。</small>')+
    tools(b('关系汇总','exportStats','relations'),b('进度汇总','exportStats','progress'),b('报告状态汇总','exportStats','reports'),
      '<span aria-live="polite"></span>')+'<p class="live-note">项目汇总仅列人数和数量。提交下载时会重新校验经办权限与样本量。</p>'):''
  const nav=staff&&group!=='person'?tools(b('生成匿名统计文件','exportStats','scores','primary'),'<span aria-live="polite"></span>'):''
  if(!data.items.length)return summary+filter+empty('当前范围没有已开放且有权查看的报告。')
  const bands=[...new Set(data.items.map(i=>i.bank))]
  return summary+(group==='person'?'':heading(data.template))+filter+nav+
    `<p class="live-note">按题本版本分别展示。${group==='person'?'仅显示已获授权的个人报告。':'有效样本少于 '+data.minimum+' 人或缺少数据的项目显示为 —。'}</p>`+
    bands.map((bank,index)=>{
      const items=data.items.filter(r=>r.bank===bank)
      const labels=items.map(item=>item.project+(group==='project'?'':' · '+item.label))
      return card('题本 '+(index+1)+' · '+e(bank),items.map((r,i)=>`<div class="live-chart"><b>${e(labels[i])}</b>
        ${dom.progress((r.overall||0)*20)}<span>${format(r.overall)}</span></div>`).join('')+
        grid(['项目 / 分组','样本数','综合分',...data.columns.map(e)],items.map((r,i)=>[
          r.report?link(labels[i],'my-report',r.report):e(labels[i]),r.count,format(r.overall),...data.columns.map(k=>format(r.dimensions[k]))])))
    }).join('')
}
