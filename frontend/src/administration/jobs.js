import {e,enc,b,ico,link,sec,badge,table,request,stats,metric} from '../shared/ui.js'
import {latestReports} from '../reports/reportLogic.ts'
import {stateName} from '../shared/api.ts'
import {projectHeader,anchor,info,search,selectAll,input,modal,stamp,time,has,index} from '../operations/common.js'
import {check,paginated,filters,listHost,note,countedTab,reset} from './common.js'

const source={correction:'超管更正同步',template:'本地模板',original:'恢复初稿',template_fallback:'回退模板',ai:'已配置模型',prototype:'演示样例',failed:'生成失败'}
const section={all:'整份报告',summary:'总体结果',strengths:'优势',development:'待发展项',feedback:'开放反馈',actions:'发展建议'}
const display=s=>s==='failed'?'生成失败':s==='template_fallback'?'已回退生成':'已生成'
const review=r=>r?.status==='superseded'?'历史版本':stateName[r?.status]||r?.status||'—'
const opened=r=>!r?'—':r.status==='published'?'已开放':r.status==='superseded'?'历史版本':'未开放'
const result=s=>badge(display(s),s==='failed'?'bad':s==='template_fallback'?'warn':'ok')
const pickState=s=>badge(s,s==='可生成'?'ok':s==='待计分'?'warn':'blue')
const can=row=>row.state==='可生成'

export async function render(ctx){
  const {main,p,base,action,people}=ctx
  const read=()=>Promise.all([request(base+'/report-jobs'),request('/reports?project='+enc(p.id))])
  let [jobs,versions]=await read()
  let reports=index(versions),mode=jobs.events.length?'logs':'subjects',draw,busy=false
  const selected=new Set()
  const reportLink=id=>link('查看报告','my-report',id)
  const go=(name,page)=>anchor(name,page,{project:p.id})
  const find=r=>people.get(r.id)||{}
  const person=(name,u)=>`<b>${e(name)}</b><small>${e([u.department,u.position].filter(Boolean).join(' · '))}</small>`
  const generate=key=>request(base+'/reports/'+enc(key)+'?template_only=true','POST')
  const logPerson=ev=>people.get(reports.get(ev.report)?.subject_id)||{}
  function renderStats(){
    const latest=latestReports(versions)
    const size=s=>jobs.subjects.filter(r=>r.state===s).length
    main.querySelector('[data-totals]').innerHTML=stats(metric('已生成报告',latest.length,'/ '+jobs.subjects.length+' 人','my-report'),
      metric('可生成',size('可生成'),'人','todo','ok'),metric('已有待发送版本',size('已有待发送版本'),'人','notify','warn'),
      metric('待计分',size('待计分'),'人','my-history'))
    main.querySelector('[data-modes]').innerHTML=countedTab('生成记录',jobs.events.length,'logs',mode==='logs','mode')+
      countedTab('可生成状态',jobs.subjects.length,'subjects',mode==='subjects','mode')
  }
  function filter(f){
    const logs=mode==='logs'
    const items=logs?jobs.events:jobs.subjects
    const rows=items.filter(r=>{
      const u=logs?logPerson(r):find(r)
      if(!has(f.q,r.subject,u.employee_no,u.department,u.position,u.id))return false
      if(!logs)return !f.status||r.state===f.status
      return (!f.outcome||display(r.source)===f.outcome)&&(!f.date||time(r.time).startsWith(f.date))&&
        (!f.source||r.source===f.source)
    })
    if(logs&&f.first)rows.sort((a,b)=>Number(b.source==='failed')-Number(a.source==='failed'))
    return rows
  }
  function paint(rows){
    if(mode==='logs')return table(['生成时间 ↓','被评人','内容 / 来源','版本','生成结果','审核状态','开放状态','操作'],rows.map(event=>{
      const r=reports.get(event.report)
      return [stamp(event.time),person(event.subject,logPerson(event)),e(section[event.section]||event.section)+
        '<small>'+e(source[event.source]||event.source)+' · '+e(event.elapsed_ms)+' ms</small>',r?'V'+e(r.version):'—',
        result(event.source),e(review(r)),opened(r),b('详情','jobInfo',event.id,'subtle')+
          (event.report?'<i class="adm-divider"></i>'+reportLink(event.report):'')]
    }),jobs.events.length?'没有符合条件的生成记录。':'暂无生成记录。可在“可生成状态”中选择人员，按本地模板生成报告草稿。','keep adm-logs')
    return table(['被评人','部门','岗位','当前状态','操作'],rows.map(row=>[
      can(row)?check('generate',row.subject,selected.has(row.id),row.id):e(row.subject),e(find(row).department||'—'),
      e(find(row).position||'—'),pickState(row.state),can(row)?b('按本地模板生成','localReport',row.id,'subtle'):
        row.state==='待计分'?go('计分核对','scores'):go('查看结果','reports')
    ]),'没有符合条件的被评人。','keep')
  }
  function updateCount(){
    main.querySelector('[data-selected]').textContent='已选 '+selected.size+' 人'
    const btn=main.querySelector('[data-act=generateBatch]')
    btn.disabled=busy||!selected.size
    btn.setAttribute('aria-disabled',String(btn.disabled))
  }
  function show(){
    const logs=mode==='logs'
    for(const el of main.querySelectorAll('[data-only]'))el.hidden=el.dataset.only!==mode
    main.querySelector('[data-filter]').innerHTML=filtersHtml(logs)+reset
    renderStats()
    if(draw)draw(true)
    else draw=paginated(main,filter,paint)
    updateCount()
  }
  const filtersHtml=logs=>search('q','姓名、工号、部门或岗位')+(logs?selectAll('source','来源',source)+
    selectAll('outcome','结果',{'已生成':'已生成','生成失败':'生成失败','已回退生成':'已回退生成'})+
    input('date','生成日期','','type="date"')+check('first','失败优先'):selectAll('status','状态',Object.fromEntries(
      ['可生成','已有待发送版本','待计分'].map(s=>[s,s]))))
  action('jobInfo',key=>{
    const item=jobs.events.find(r=>r.id===key),r=reports.get(item.report)
    modal(ctx,'生成详情',sec(e(item.subject),result(item.source))+info([['生成时间',time(item.time)],['内容',section[item.section]||item.section],
      ['来源',source[item.source]||item.source],['耗时',item.elapsed_ms+' ms'],['版本',r?'V'+r.version:'—'],['审核状态',review(r)],
      ['开放状态',opened(r)],['记录编号',item.id]])+(item.reason?note(e(item.reason)):''),
      item.report?link('查看报告','my-report',item.report,'','btn primary'):'')
  })
  action('localReport',async key=>{
    if(busy||!jobs.subjects.some(r=>r.id===key&&can(r)))return
    const item=jobs.subjects.find(r=>r.id===key)
    if(!confirm('为「'+item.subject+'」生成本地模板草稿？不会自动发送。'))return
    busy=true;main.inert=true
    try{
      const row=await generate(key)
      location.assign('?page=my-report&id='+enc(row.id))
    }finally{busy=false;main.inert=false}
  })
  action('generateBatch',async()=>{
    const chosen=jobs.subjects.filter(r=>selected.has(r.id)&&can(r))
    if(busy||!chosen.length||!confirm('使用本地模板为 '+chosen.length+' 人生成新草稿？不会自动发送。'))return
    const box=main.querySelector('#batchResult')
    const messages=[]
    busy=true;main.inert=true
    try{
      for(const item of chosen){
        try{
          const row=await generate(item.id)
          messages.push(link(item.subject+' · 已生成 V'+row.version,'my-report',row.id))
          selected.delete(item.id)
          item.state='已有待发送版本'
        }catch(error){messages.push(e(item.subject+' · '+error.message))}
        box.innerHTML='<b>生成进度 '+messages.length+' / '+chosen.length+'</b>'+messages.join('　')
      }
      ;[jobs,versions]=await read()
      reports=index(versions)
    }finally{busy=false;main.inert=false;renderStats();draw();updateCount()}
  })
  action('refreshJobs',()=>location.reload())
  action('clearJobs',()=>{selected.clear();draw();updateCount()})
  ctx.mounted=()=>{
    main.querySelector('[data-modes]').onclick=ev=>{
      const next=ev.target.closest('[data-mode]')?.dataset.mode
      if(next&&mode!==next){mode=next;show()}
    }
    main.onchange=ev=>{
      const el=ev.target
      if(el.name!=='generate')return
      if(el.checked)selected.add(el.value)
      else selected.delete(el.value)
      updateCount()
    }
    show()
  }
  return projectHeader(ctx,go('计分核对','scores')+link('报告模板与 AI 提示词','templates')+go('报告管理','reports'))+
    `<div data-totals></div><div class="s-tabs"><div class="s-row" data-modes></div>
      ${b(ico('my-history')+' 刷新','refreshJobs','','subtle s-right')}</div>
      ${filters('')}<div data-only="subjects" class="s-row adm-batch"><span>按本地模板生成草稿，不会自动发送</span>
      <span data-selected class="s-right"></span>${b('清空选择','clearJobs','','subtle')}${b('批量生成所选报告','generateBatch','','primary')}</div>
      <div id="batchResult" aria-live="polite"></div>${listHost}${note('生成记录最多显示最近 500 条。审核和开放状态以对应版本的当前状态为准。')}`
}
