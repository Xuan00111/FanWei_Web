import * as dom from '../shared/dom.js'
import {e,b,ico,enc,request,badge,select,field,sec,table,empty,fmt,bar,uniq,count,dialog} from '../shared/ui.js'
import {personPicker} from '../analysis/selector.js'
import {readable} from '../analysis/reading.js'
import {answerExport} from '../management/answerExport.js'
import {anchor,button,modal,submit,stamp,has} from './common.js'
import './transfer.css'

const kinds=[
  ['scores','匿名统计','已开放的测评分数','compare'],
  ['reports','报告状态汇总','报告各状态数量','my-report']
]
const groups=[['project','按项目'],['department','按部门'],['position','按岗位']]
const reportStatuses='未生成、草稿、待审核、待确认、待发送、已开放'

function choose(ctx,title,values,ids,commit,max){
  const selected=new Set(ids.length?ids:values.map(([id])=>id))
  const {d,save,close}=modal(ctx,title,`<div class="s-row"><input aria-label="搜索选项" placeholder="搜索名称或编号" type="search">
    ${button('全选','data-all','subtle')}${button('清空','data-none','subtle')}<small data-size class="s-right"></small></div>
    <div class="op-options"></div>`,submit('确认选择'))
  function list(){
    d.querySelector('[data-size]').textContent='已选 '+selected.size+' / '+values.length
    const q=d.querySelector('[type=search]').value
    d.querySelector('.op-options').innerHTML=values.filter(([id,name])=>has(q,id,name)).map(([id,name])=>
      `<label><input type="checkbox" value="${e(id)}" ${selected.has(id)?'checked':''}> ${e(name)} ${name===id?'':'<small>'+e(id)+'</small>'}</label>`).join('')||empty('未找到选项。')
  }
  d.querySelector('[type=search]').oninput=list
  d.querySelector('[data-all]').onclick=()=>{values.forEach(([id])=>selected.add(id));list()}
  d.querySelector('[data-none]').onclick=()=>{selected.clear();list()}
  d.onchange=({target:t})=>{
    if(t.type!=='checkbox')return
    if(t.checked)selected.add(t.value);else selected.delete(t.value)
    d.querySelector('[data-size]').textContent='已选 '+selected.size+' / '+values.length
  }
  save(()=>{
    if(!selected.size||selected.size>max)throw Error('请选择 1 至 '+max+' 项。')
    close();commit([...selected])
  })
  list()
}

export async function render(ctx){
  const {query,main,action,projects}=ctx
  if(!projects.length)return empty('暂无可导出的测评项目。')
  const reports=(await readable()).filter(r=>projects.some(p=>p.id===r.project_id))
  const published=uniq(reports.map(r=>r.project_id))
  const specified=query.getAll('project').filter(Boolean)
  if(specified.some(id=>!projects.some(p=>p.id===id)))return empty('项目不存在或当前账号没有项目权限。')
  const $=s=>main.querySelector(s)
  const defaults=()=>published.length?published:projects.map(p=>p.id)
  let selected=specified.length?uniq(specified):defaults(),fullPreview=''
  let kind='scores',group=groups.some(([k])=>k===query.get('group'))?query.get('group'):'project'
  let people=query.getAll('person'),dims=query.getAll('dimension'),dept='',generation=0,payload,minimum=3
  const jobs=[]
  const scope=()=>projects.filter(p=>selected.includes(p.id))
  const members=()=>reports.filter(r=>selected.includes(r.project_id)&&(!dept||dept===r.department))
  const ids=()=>uniq(members().map(r=>r.subject_id))
  const columns=()=>uniq(members().flatMap(r=>Object.keys(r.score?.dimensions||{})))
  const actionLabel=()=>kind==='scores'?'生成匿名统计文件':'生成汇总文件'
  const dropdown=(title,act,text)=>field(title,b(e(text)+ico('down'),act,'','op-picker'))
  const limited=n=>n>=minimum?badge('可导出','ok'):badge('样本不足','warn')
  const fileLabel=k=>kinds.find(v=>v[0]===k)[1]
  const excel=answerExport(action,()=>$('[name=summaryPid]').value)
  function results(){
    $('[data-files]').innerHTML=jobs.length?sec('本次导出记录 '+count(jobs.length),anchor('审计日志','audit',{action:'导出'}))+
      table(['生成时间','类型','项目范围','水印','下载'],jobs.map(r=>[stamp(r.created_at),e(r.kind),e(r.names),e(r.watermark),
        `<a href="/api/exports/${enc(r.id)}?download=true" download>下载 CSV</a>`]),'','keep'):''
  }
  function controls(){
    const scores=kind==='scores'
    const current=scope(),allMembers=ids(),fields=columns()
    const departments=uniq(reports.filter(r=>selected.includes(r.project_id)).map(r=>r.department).filter(Boolean))
    const projectText=current.length===1?current[0].name:current.length===projects.length?'全部项目（'+current.length+'）':'已选 '+current.length+' 个项目'
    $('[data-scopes]').innerHTML=dropdown('测评项目（可多选）','selectPeriods',projectText)+
      (scores?field('部门 / 团队',select('department','部门范围',[['','全部部门'],...departments.map(k=>[k,k])],dept))+
        dropdown('被评价者','selectMembers',people.length?'已选 '+people.length+' 人':'全部被评价者（'+allMembers.length+'）'):
        '<small>按整个项目统计各状态的报告数量，不含个人分数。</small>')+b('重置筛选','resetExports','','subtle')
    $('[data-kinds]').innerHTML=kinds.map(([key,name,desc,icon])=>
      `<button type="button" aria-label="${name}" class="op-card" data-act="exportMode" data-arg="${key}" aria-pressed="${kind===key}">
      <span class="s-symbol">${ico(icon)}</span><span><b>${name}</b><small>${desc}</small></span><i>${ico('check')}</i></button>`).join('')
    $('[data-options]').innerHTML=scores?field('统计分组','<div class="op-segments">'+groups.map(([k,title])=>
      `<button type="button" data-act="exportGroup" data-arg="${k}" aria-pressed="${group===k}">${title}</button>`).join('')+'</div>')+
      dropdown('导出字段','selectFields',dims.length?'已选 '+dims.length+' 项':'全部能力项（'+fields.length+'）')+
      field('文件格式','<span class="op-format">'+ico('export')+' CSV（.csv）</span>'):''
    $('[data-options]').hidden=!scores
    if(current.length===1)$('[name=summaryPid]').value=current[0].id
  }
  async function draw(){
    const rev=++generation,generate=$('[data-act=makeExport]')
    payload=null;generate.disabled=true;generate.innerHTML=ico('export')+' '+actionLabel()
    controls()
    const host=$('[data-export-preview]')
    host.innerHTML='<small class="op-note">正在核对范围和最小样本量…</small>'
    $('[data-eligible]').textContent=''
    try{
      const scores=kind==='scores'
      if(!selected.length||selected.length>100)throw Error('请选择 1 至 100 个测评项目。')
      if(scores&&people.some(id=>!ids().includes(id)))throw Error('所选人员不在当前已开放报告范围内，请重新选择。')
      if(scores&&dims.some(k=>!columns().includes(k)))throw Error('所选能力项不在当前范围内，请重新选择。')
      const body=scores?{kind,group,projects:selected,people:people.length?people:dept?ids():[],dimensions:dims}:{kind,projects:selected}
      if(scores&&dept&&!body.people.length)throw Error('当前部门没有可用报告。')
      const data=await request('/analytics/comparisons','POST',scores?body:{projects:selected,group:'project'})
      if(rev!==generation)return
      minimum=data.minimum
      let eligible
      if(scores){
        eligible=data.items.filter(r=>r.count>=minimum).length
        const preview=columns=>table(['测评项目 / 分组','题本版本','样本数','综合分 / 5',...columns,'状态'],
          data.items.map(r=>[e(r.project+(group==='project'?'':' · '+r.label)),e(r.bank),r.count+' 人',
            `<div class="op-mean">${r.overall==null?'—':bar(r.overall,5)+' <b>'+fmt(r.overall)+'</b>'}</div>`,
            ...columns.map(k=>fmt(r.dimensions[k])),limited(r.count)]),'当前范围没有已开放且有权查看的报告。','keep op-out-table')
        fullPreview=preview(data.columns)
        const shown=window.innerWidth>=1350?4:2
        host.innerHTML=data.columns.length>shown?preview(data.columns.slice(0,shown))+
          '<div class="op-preview-more">'+b('完整预览（'+data.columns.length+' 个能力项）','fullExport','','subtle')+'</div>':fullPreview
      }else{
        const selectedProjects=scope()
        eligible=selectedProjects.filter(p=>p.participants.length>=minimum).length
        host.innerHTML=table(['测评项目','被评价者','导出指标','状态'],selectedProjects.map(p=>[e(p.name),
          p.participants.length+' 人',reportStatuses,limited(p.participants.length)]),'暂无项目','keep')
      }
      $('[data-eligible]').textContent=eligible+' 组达到样本量要求'
      const note=scores?'每组至少需要 '+minimum+' 名被评价者。人数不足的组不导出，单项有效人数不足时显示为“—”。':
        '被评价者少于 '+minimum+' 人的项目不导出。'
      host.insertAdjacentHTML('beforeend','<small class="op-note">'+note+'生成和下载时均会核验权限。</small>')
      if(eligible)payload=body
      generate.disabled=!payload
    }catch(err){
      if(rev!==generation)return
      if(err.status===401)return location.reload()
      host.innerHTML=empty(err.message)
    }
  }
  function scopeChange(){dept='';people=[];dims=[];void draw()}
  action('selectPeriods',()=>choose(ctx,'选择测评项目',projects.map(p=>[p.id,p.name]),selected,v=>{selected=v;scopeChange()},100))
  action('selectFields',()=>{
    const cols=columns()
    if(!cols.length)throw Error('当前范围没有可选的能力项。')
    choose(ctx,'选择能力项',cols.map(k=>[k,k]),dims,ids=>{dims=ids.length===cols.length?[]:ids;void draw()},100)
  })
  action('selectMembers',()=>{
    if(!members().length)throw Error('当前范围没有已开放的个人报告。')
    personPicker(ctx,members(),people,values=>{
      if(!values.length){dom.toast('未选择人员，已保留原筛选范围。');return}
      people=values;void draw()
    },500)
  })
  action('fullExport',()=>dialog(ctx,'导出预览',fullPreview))
  action('resetExports',()=>{group='project';selected=defaults();scopeChange()})
  action('exportMode',key=>{kind=key;void draw()})
  action('exportGroup',key=>{group=key;void draw()})
  action('exportHelp',()=>modal(ctx,'导出规则',`<p><b>匿名统计</b>　每个项目单独统计。同一名被评价者只计入你有权查看的最新一份已开放报告。可按项目、部门或岗位计算综合分和各能力项的平均分。</p>
    <p>人数按被评价者计算。分组人数低于预览所示门槛时，整组不导出。单项有效人数不足时，该项显示为“—”。统计文件不列出被评价者和评价人的姓名、工号或逐题答案。</p>
    <p><b>报告状态汇总</b>　按整个项目统计每名被评价者最新一份报告的状态，未生成报告的人员单独计数。</p>
    <p class="s-help">统计文件包含系统水印、导出人和时间。答卷原始数据单独按项目下载，含被评人编号，不含评价人身份。</p>`))
  action('makeExport',async()=>{
    if(!payload)throw Error('请先核对预览范围。')
    const body=payload,names=scope().map(p=>p.name).join('、'),label=fileLabel(body.kind)
    const job=await request(body.kind==='scores'?'/analytics/exports':'/exports','POST',body)
    const ready=await request('/exports/'+enc(job.id))
    jobs.push({...ready,names,kind:label})
    results();$('[data-files]').scrollIntoView({block:'nearest'})
    dom.toast('已生成带水印的 CSV 文件')
  })
  ctx.mounted=()=>{
    main.addEventListener('change',ev=>{
      if(ev.target.name==='department'){dept=ev.target.value;people=[];dims=[];void draw()}
    })
    void draw()
  }
  return sec('选择导出范围',b('导出规则','exportHelp','','subtle')+anchor('审计日志','audit',{action:'导出'}))+
    `<div class="op-scopes" data-scopes></div>${sec('导出数据')}
    <div class="op-cards" data-kinds></div><div class="op-export-options" data-options></div>
    ${sec('导出预览','<small data-eligible></small>')}<div data-export-preview></div>
    <div class="s-tools op-generate"><span>${ico('audit')} 系统水印　·　${e(ctx.user.name)}　·　生成时间</span>
      <div class="s-right">${b('生成匿名统计文件','makeExport','','primary',' disabled')}</div></div>
    <div data-files></div>
    ${sec('答卷原始数据')}<div class="s-tools op-original">${select('summaryPid','原始答卷项目',projects.map(p=>[p.id,p.name]),selected[0])}
      <small>已提交答卷的逐题明细，含被评人编号，不含评价人身份。</small><div class="s-right">${excel}</div></div>`
}
