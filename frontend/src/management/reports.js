import {e,b,enc,request,table,stats,metric,ico,link,bar,badge,day} from '../shared/ui.js'
import {latestReports} from '../reports/reportLogic.ts'
import {describePreset} from '../reports/readerRules.js'
import {relationName} from '../shared/api.ts'
import {filters,initFilters,matching,exportSummary,panel,submit,bind,results,grid,tr,paginate} from './common.js'
import {singleRule,grantList,batchGrant,release,delivery} from './authorization.js'

const reviewStates={draft:'草稿',review:'审核中',customer:'待客户确认',confirmed:'已确认',published:'已开放',superseded:'历史版本'}
const noticeStates={queued:'排队中',sending:'发送中',sent:'已发送',accepted:'OA 已受理',skipped:'已跳过',failed:'通知失败',simulated:'模拟发送'}
const steps={draft:['提交审核','review'],review:['审核通过','approve'],customer:['确认客户已同意','confirm']}
const reason=(p,r)=>p.status!=='closed'?'须先关闭问卷回收':p.pending_anomalies?'请先处理待复核答卷':
  r.job!=='可生成'?(r.job||'暂无有效计分'):r.historical?'请使用最新版本':''
const authorization=r=>!r.report?'—':r.plan?'已定时':r.report.recipient_count?
  (r.report.status==='published'?'已授权':'拟授权'):r.report.grant_revision?'已撤权':r.historical?'—':'待授权'
const describe=r=>r.report?'V'+r.report.version:'待生成'
const notice=r=>r.report?noticeStates[r.report.notification_status]||'无记录':'—'
function generate(ctx,list,update){
  const {p,base}=ctx
  if(!list.length)throw Error('当前范围没有符合条件的被评价者。')
  const items=list.map(u=>({u,skip:reason(p,u)}))
  const ready=items.filter(x=>!x.skip)
  const preview=()=>table(['被评价者','当前版本','办理结果'],items.map(({u,skip,error,saved})=>[e(u.name),describe(u),skip?e(skip):
    saved?link('查看草稿 V'+saved.version,'my-report',saved.id):error?'<span class="s-down">'+e(error)+'</span>':badge('可以生成','ok')]),'','keep')
  const d=panel(ctx,update?'批量更新报告':'批量生成报告',
    `<p class="s-help">选中 ${items.length} 人，可生成 ${ready.length} 份。使用本地模板生成新草稿，保留已开放的历史版本，不自动授权或指定读者。</p>
    <div data-result>${preview()}</div>${!ready.length?ctx.go('前往异常答卷与计分核对','scores'):''}`,ready.length?submit('确认生成'):'')
  if(!ready.length)return
  let produced=false
  d.addEventListener('close',()=>{if(produced)location.reload()})
  bind(d,async(_,btn)=>{
    for(const item of ready.filter(x=>!x.saved)){
      try{
        item.saved=await request(base+'/reports/'+enc(item.u.id)+'?template_only=true','POST',undefined,{timeoutMs:30000})
        produced=true
      }catch(error){item.error=error.message}
      d.querySelector('[data-result]').innerHTML=preview()
    }
    const remaining=ready.filter(x=>!x.saved)
    if(!remaining.length)results(d,'生成完成',preview())
    else btn.textContent='重试失败的 '+remaining.length+' 份'
  })
}
async function transition(r,back){
  const [name,op]=back?['退回草稿','return']:steps[r.status]
  if(!confirm('确认将「'+r.subject+'」V'+r.version+' '+name+'？'+(back?'尚未生效的授权将被清除。':'')))return
  await request('/reports/'+enc(r.id)+'/'+op+'?revision='+r.revision,'POST')
  location.reload()
}
export async function reports(ctx){
  const {p,base,header,main,action,go,filter:f,members,roster}=ctx
  const [versions,progress,jobs,plans]=await Promise.all([
    request('/reports?project='+enc(p.id)),request(base+'/progress'),request(base+'/report-jobs?overview=true'),request(base+'/reader-plans')
  ])
  const latest=new Map(latestReports(versions).map(r=>[r.subject_id,r]))
  const jobMap=new Map(jobs.subjects.map(j=>[j.id,j.state]))
  const schedule=new Map(plans.filter(v=>v.status==='scheduled').map(v=>[v.id,v]))
  const byReport=new Map(versions.map(r=>[r.id,r]))
  const make=(u,report)=>({...members.get(u.id),...u,report,job:jobMap.get(u.id),key:report?'v'+report.id:'u'+u.id,
    plan:schedule.get(report?.id),historical:!!report&&latest.get(u.id)?.id!==report.id,...jobs.versions?.[report?.id]})
  const rows=progress.sort((a,b)=>b.assigned-a.assigned||String(members.get(a.id)?.employee_no||a.id)
    .localeCompare(String(members.get(b.id)?.employee_no||b.id),'zh-CN',{numeric:true})).flatMap(u=>{
    const list=versions.filter(r=>r.subject_id===u.id).sort((a,b)=>b.version-a.version)
    return list.length?list.map(r=>make(u,r)):[make(u,null)]
  })
  const latestRows=rows.filter(r=>!r.historical)
  const find=k=>rows.find(u=>u.key===k)
  const chosen=new Set()
  const matches=u=>!f.state||(f.state==='absent'?!u.report:f.state==='waiting'?authorization(u)==='待授权':
    f.state==='changed'?u.changed:f.state==='scheduled'?u.plan:u.report?.status===f.state)
  const visible=()=>rows.filter(u=>(f.history||!u.historical)&&matches(u)&&matching(f,u))
  const picked=()=>visible().filter(r=>chosen.has(r.key))
  const checkedReports=()=>picked().filter(u=>u.report&&!u.historical).map(u=>u.report)
  const rule=u=>u.override?u.rule:p.reader_rule
  const method=u=>u.manual_only?'仅手动':p.send_mode==='auto'?'自动':'手动'
  function actions(u){
    const r=u.report,progress=go('查看进度','progress','btn sm',u.id)
    if(!r)return progress+b('生成报告','generateOne',u.key,'sm mx-next')
    const edit=!u.historical&&r.access?.can_edit
    const items=[link('查看报告','my-report',r.id,'','btn sm')]
    if(edit&&steps[r.status])items.push(b(steps[r.status][0],'advanceReport',r.id,'sm mx-next'))
    if(!u.historical&&r.status==='published')items.push(b('更新报告','generateOne',u.key,'sm mx-next'))
    if(!u.historical&&r.status==='confirmed')items.push(b('开放并通知','sendOne',r.id,'sm mx-next'))
    if(edit&&r.status!=='draft')items.push(b('退回草稿','backToDraft',r.id,'sm'))
    if(!u.historical)items.push(b('单份授权设置','localReaders',r.id,'sm'))
    if(r.access?.can_manage_grants)items.push(b('授权名单','reportGrants',r.id,'sm'))
    return items.join('')+progress+go('通知记录','deliveries','btn sm')
  }
  function row(u){
    const r=u.report,auth=authorization(u),title=describePreset(rule(u),roster)
    const version=r?(u.historical?'历史版 ':'已生成 ')+describe(u):'待生成'
    const clock=r?.published_at||jobs.events.find(v=>v.report===r?.id&&v.section==='all')?.time
    const field=`<input type="checkbox" data-pick="${e(u.key)}" aria-label="选择${e(u.name)} ${describe(u)}" ${chosen.has(u.key)?'checked':''} ${u.historical?'disabled':''}>`
    const info=`<b>${e(u.name)}</b> <span class="mx-info">${e(u.employee_no||'')}</span><small>${e([u.department,u.position].filter(Boolean).join(' · '))}</small>`
    const authTag=auth==='—'?'—':badge(auth,['已授权','拟授权'].includes(auth)?'ok':auth==='待授权'?'warn':'gray')
    const access=r?.access?.can_manage_grants?b(authTag,'reportGrants',r.id,'subtle'):authTag
    return tr([field,info,`<span class="mx-version ${r?'generated':''}">${version}</span>
      <small>${u.changed?'计分有变化':clock?day(clock,true,true):r?e(r.source==='ai'?'AI 解读':'模板报告'):'尚无版本'}</small>`,
      `<div class="mx-mini">${u.submitted} / ${u.assigned}${u.assigned?bar(u.submitted,u.assigned):''}</div>`,
      r?badge(reviewStates[r.status]||r.status,r.status==='published'?'ok':r.status==='draft'?'gray':'blue'):'—',
      `<span class="mx-clip" title="${e(title)}">${e(title)}</span><small>${method(u)}${r?.recipient_count?' · '+r.recipient_count+' 人':''}</small>`,access,
      r?(r.status==='published'?'已开放':'未开放')+'<small>'+e(notice(u))+'</small>':'—',
      '<div class="mx-report-actions">'+actions(u)+'</div>'])
  }
  function sync(){
    const items=visible().filter(u=>!u.historical),n=picked().length
    const all=main.querySelector('[data-all-reports]')
    if(all){all.checked=n>0&&n===items.length;all.indeterminate=n>0&&n<items.length}
    main.querySelector('[data-selected]').textContent=n?'已勾选 '+n+' 人':''
  }
  function draw(){
    const list=visible(),{rows:current,footer}=paginate(ctx,list)
    main.querySelector('#reportRows').innerHTML=grid(['<input type="checkbox" aria-label="选择筛选范围内所有最新报告" data-all-reports>','被评价者','生成 / 版本','评价进度','审核状态','授权对象与方式','授权状态','开放 / 通知','操作'],
      current.map(row).join(''),'没有符合条件的报告。','mx-reports')+footer
    sync()
  }
  initFilters(ctx,latestRows,draw,()=>chosen.clear())
  main.addEventListener('change',({target:t})=>{
    if(t.hasAttribute('data-all-reports')){
      chosen.clear()
      if(t.checked)visible().filter(u=>!u.historical).forEach(u=>chosen.add(u.key))
      draw()
    }else if(t.hasAttribute('data-pick')){
      if(t.checked)chosen.add(t.dataset.pick);else chosen.delete(t.dataset.pick)
      sync()
    }
  })
  action('generateOne',k=>generate(ctx,[find(k)],!!find(k).report))
  action('generateBatch',mode=>{
    const update=mode==='update'
    const list=(chosen.size?picked():visible()).filter(u=>!u.historical&&!!u.report===update)
    generate(ctx,list,update)
  })
  action('advanceReport',id=>transition(byReport.get(id),false))
  action('backToDraft',id=>transition(byReport.get(id),true))
  action('localReaders',id=>singleRule(ctx,byReport.get(id)))
  action('reportGrants',id=>grantList(ctx,byReport.get(id)))
  action('sendOne',id=>release(ctx,[byReport.get(id)]))
  action('batchReports',()=>release(ctx,checkedReports()))
  action('batchGrant',()=>batchGrant(ctx,checkedReports()))
  action('delivery',()=>delivery(ctx,plans))
  action('reportCsv',()=>exportSummary(ctx,'reports'))
  const n=latestRows.filter(u=>u.report).length
  const opts=[['absent','待生成'],...Object.entries(reviewStates),['waiting','待授权'],['scheduled','已定时'],['changed','待更新']]
  const admin=header(link('报告模板与 AI 提示词','templates','','','btn')+go('报告授权设置','rules','btn')+b(ico('plus')+' 批量生成','generateBatch','new','primary'))
  ctx.mounted=draw
  return admin+stats(metric('报告总数',latestRows.length,' 份','report-list'),metric('已生成',n,' 份','check','ok'),
    metric('待生成',latestRows.length-n,' 份','project'),metric('待授权',latestRows.filter(u=>authorization(u)==='待授权').length,' 份','person','warn'),
    metric('待更新',latestRows.filter(u=>u.changed).length,' 份','score-adjust','bad'))+
    `<div class="mx-policy">${ico('settings')}项目默认 <b>${e(describePreset(p.reader_rule,roster))}</b>
    <span>开放方式　${p.send_mode==='auto'?'自动':'手动'}开放　${badge('仅手动 '+latestRows.filter(u=>u.manual_only).length+' 人','warn')}</span>
    <span>计分权重　${Object.entries(p.rules.weights||{}).map(([k,v])=>e(relationName[k])+' '+v+'%').join(' · ')}</span>
    ${go('项目规则','projects','s-right')}${b(ico('notify')+' 发送管理','delivery','','subtle')}</div>
    <div class="s-heading"><h2>报告列表</h2><a href="?page=scores&amp;project=${enc(p.id)}&amp;view=check">计分核对</a>
      <div class="s-tools">${go('生成记录','jobs')}${go('外部报告','archives')}${b(ico('export')+' 导出汇总','reportCsv','','subtle')}</div></div>
    <div class="s-row mx-filters">${filters(ctx,opts,'姓名、工号、部门或岗位','<label><input type="checkbox" name="history" '+(f.history?'checked':'')+'> 显示历史版本</label>')}
      <small data-selected></small><div class="s-tools s-right">${b('批量更新','generateBatch','update','sm')}${b('批量授权','batchGrant','','sm')}${b('开放并通知','batchReports','','sm')}</div></div>
    <div id="reportRows"></div>`
}
