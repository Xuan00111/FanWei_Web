import * as dom from '../shared/dom.js'
import {e,b,ico,enc,request,badge,select,field,sec,table,empty,uniq,count} from '../shared/ui.js'
import {personPicker} from '../analysis/selector.js'
import {anchor,modal,stamp,has} from './common.js'
import {downloadEvaluations} from './evaluations.js'
import './transfer.css'

const kinds=[
  ['raw','原始评价数据','逐份导出原始分数和开放题回答','compare'],
  ['reports','报告状态汇总','按项目统计各状态的报告数量','my-report']
]
const reportStatuses='未生成、草稿、待审核、待确认、待发送、已开放'

function projectPicker(projects,selected){
  const label=selected.length===1?projects.find(p=>p.id===selected[0]).name:'已选 '+selected.length+' 个项目'
  return `<div class="s-field"><span>测评项目（可多选）</span>
    <details class="op-periods"><summary class="btn op-picker" aria-label="选择测评项目"><span>${e(label)}</span>${ico('down')}</summary>
      <div class="op-period-panel">
        <input type="search" aria-label="搜索测评项目" placeholder="搜索项目名称或编号">
        <div class="op-period-list" role="group" aria-label="测评项目列表">
          ${projects.map(p=>`<label><input type="checkbox" value="${e(p.id)}" ${selected.includes(p.id)?'checked':''}>
            <span>${e(p.name)}</span>${ico('check')}</label>`).join('')}
          <small hidden>没有匹配的项目</small>
        </div>
        <div class="s-tools"><button type="button" data-all>全选匹配项</button><button type="button" data-none>清空</button>
          <small data-size></small><button class="btn sm primary s-right" type="button" data-apply>确认选择</button></div>
      </div>
    </details></div>`
}

function bindPicker(host,apply){
  const picker=host.querySelector('.op-periods'),search=picker.querySelector('input[type=search]')
  const inputs=Array.from(picker.querySelectorAll('[type=checkbox]'))
  const done=picker.querySelector('[data-apply]')
  const checked=()=>inputs.filter(el=>el.checked).map(el=>el.value)
  function update(){
    const n=checked().length
    picker.querySelector('[data-size]').textContent=n>100?'最多 100 项':'已选 '+n+' 项'
    done.disabled=!n||n>100
  }
  search.oninput=()=>{
    for(const el of inputs)el.parentElement.hidden=!has(search.value,el.value,el.parentElement.textContent)
    picker.querySelector('.op-period-list small').hidden=inputs.some(el=>!el.parentElement.hidden)
  }
  picker.onchange=update
  picker.ontoggle=()=>{
    if(picker.open){search.focus();return}
    for(const el of inputs)el.checked=el.defaultChecked
    search.value='';search.oninput();update()
  }
  picker.onkeydown=ev=>{
    if(ev.key==='Escape'){ev.preventDefault();picker.open=false;picker.querySelector('summary').focus()}
  }
  picker.querySelector('[data-all]').onclick=()=>{for(const el of inputs)if(!el.parentElement.hidden)el.checked=true;update()}
  picker.querySelector('[data-none]').onclick=()=>{for(const el of inputs)el.checked=false;update()}
  done.onclick=()=>apply(checked())
  update()
}

export async function render(ctx){
  const {query,main,action,projects}=ctx
  if(!projects.length)return empty('暂无可导出的测评项目。')
  const specified=uniq(query.getAll('project').filter(Boolean))
  if(specified.some(id=>!projects.some(p=>p.id===id)))return empty('项目不存在或当前账号没有项目权限。')
  const defaults=()=>[projects[0].id]
  let selected=specified.length?specified:defaults(),kind='raw',people=uniq(query.getAll('person').filter(Boolean))
  let dept='',generation=0,payload,minimum=3
  const jobs=[]
  const $=s=>main.querySelector(s)
  const scope=()=>projects.filter(p=>selected.includes(p.id))
  const roster=()=>scope().flatMap(p=>p.participants.map(u=>({...u,subject:u.name,subject_id:u.id})))
  const members=()=>roster().filter(r=>!dept||dept===r.department)
  function results(){
    $('[data-files]').innerHTML=sec('本次报告状态汇总 '+count(jobs.length),anchor('审计日志','audit',{action:'导出'}))+
      table(['生成时间','项目范围','水印','下载'],jobs.map(r=>[stamp(r.created_at),e(r.names),e(r.watermark),
        `<a href="/api/exports/${enc(r.id)}?download=true" download>下载 CSV</a>`]))
    $('[data-files]').scrollIntoView({block:'nearest'})
  }
  function controls(raw){
    const departments=uniq(roster().map(r=>r.department).filter(Boolean))
    const n=uniq(members().map(r=>r.subject_id)).length
    $('[data-scopes]').innerHTML=projectPicker(projects,selected)+(raw?
      field('部门 / 团队',select('department','部门范围',[['','全部部门'],...departments.map(k=>[k,k])],dept))+
      field('被评价者',b((people.length?'已选 '+people.length+' 人':'全部被评价者（'+n+'）')+ico('down'),'selectMembers','','op-picker')):
      '<small>按整个项目统计报告状态，不含个人分数。</small>')+b('重置筛选','resetExports','','subtle')
    bindPicker(main,ids=>{selected=ids;scopeChange()})
    $('[data-kinds]').innerHTML=kinds.map(([key,name,desc,icon])=>
      `<button type="button" aria-label="${name}" class="op-card" data-act="exportMode" data-arg="${key}" aria-pressed="${kind===key}">
      <span class="s-symbol">${ico(icon)}</span><span><b>${name}</b><small>${desc}</small></span><i>${ico('check')}</i></button>`).join('')
  }
  async function draw(){
    const rev=++generation,raw=kind==='raw',generate=$('[data-act=makeExport]')
    payload=null;generate.disabled=true;generate.setAttribute('aria-disabled','true')
    generate.innerHTML=ico('export')+' '+(raw?'导出原始评价数据（Excel）':'生成汇总文件')
    controls(raw)
    const host=$('[data-export-preview]')
    host.innerHTML='<small class="op-note">正在核对导出范围…</small>'
    $('[data-eligible]').textContent=''
    $('[data-format]').textContent=raw?'Excel · 每个项目一张明细表，附题目对照表':'CSV · 每个项目一行'
    try{
      if(!selected.length||selected.length>100)throw Error('请选择 1 至 100 个测评项目。')
      const body=raw?{projects:selected,people,department:dept}:{kind:'reports',projects:selected}
      let eligible
      if(raw){
        const permitted=new Set(members().map(r=>r.subject_id))
        if(people.some(id=>!permitted.has(id)))throw Error('所选人员不在当前项目范围内，请重新选择。')
        const data=await request('/exports/evaluations','POST',body)
        if(rev!==generation)return
        const names=new Map(projects.map(p=>[p.id,p.name]))
        eligible=data.items.reduce((n,p)=>n+p.submitted,0)
        $('[data-eligible]').textContent='共 '+eligible+' 份已提交答卷'
        host.innerHTML=table(['测评项目','已提交','有效','待复核','无效','导出状态'],data.items.map(p=>[
          e(names.get(p.project_id)),p.submitted,p.valid,p.pending,p.excluded,
          p.submitted?badge('可导出','ok'):badge('暂无提交','gray')]),'暂无项目','op-out-table')+
          '<small class="op-note">只导出当前已提交的答卷，无需等报告开放。待复核和无效答卷会标明状态。没有答卷的项目将跳过。</small>'
      }else{
        const settings=await request('/settings/parameters')
        if(rev!==generation)return
        minimum=Math.max(3,settings.data.min_sample||3)
        const current=scope(),qualified=p=>p.participants.length>=minimum
        eligible=current.filter(qualified).length
        $('[data-eligible]').textContent=eligible+' 个项目达到样本量要求'
        host.innerHTML=table(['测评项目','被评价者','导出指标','状态'],current.map(p=>[e(p.name),
          p.participants.length+' 人',reportStatuses,qualified(p)?badge('可导出','ok'):badge('样本不足','warn')]))+
          '<small class="op-note">被评价者少于 '+minimum+' 人的项目不导出。生成和下载时均会核验权限。</small>'
      }
      if(eligible)payload=body
      generate.disabled=!payload
      generate.setAttribute('aria-disabled',String(!payload))
    }catch(err){
      if(rev!==generation)return
      if(err.status===401)return location.reload()
      host.innerHTML=empty(e(err.message))
    }
  }
  function scopeChange(){dept='';people=[];void draw()}
  action('selectMembers',()=>{
    if(!members().length)throw Error('当前范围没有被评价者。')
    personPicker(ctx,members(),people,values=>{
      if(!values.length){dom.toast('未选择人员，已保留原筛选范围。');return}
      people=values;void draw()
    },500)
  })
  action('resetExports',()=>{selected=defaults();scopeChange()})
  action('exportMode',key=>{kind=key;void draw()})
  action('exportHelp',()=>modal(ctx,'导出规则',`<p><b>原始评价数据</b>　项目经办人可随时导出已提交的答卷，不受报告开放时间和匿名统计人数限制。可按项目、部门及被评价者筛选。</p>
    <p>每份答卷占一行，保留各题原始分数与开放题原文。文件标明被评价者、评价关系和答卷状态，不列出评价人的姓名或工号。未交卷、暂存及退回后尚未重交的答卷不导出。</p>
    <p><b>报告状态汇总</b>　按整个项目统计每名被评价者最新报告的状态，未生成报告的人员单独计数。人数不足的项目不导出。</p>
    <p class="s-help">文件含导出人和生成时间。请按授权范围保管，导出操作记入审计日志。</p>`))
  action('makeExport',async()=>{
    if(!payload)throw Error('请先核对预览范围。')
    const body=payload,rev=generation
    $('[data-scopes]').inert=true
    $('[data-kinds]').inert=true
    try{
      if(!body.kind){
        const result=await downloadEvaluations(body)
        dom.toast('已导出 '+result.projects+' 个项目的 '+result.count+' 份答卷')
      }else{
        const job=await request('/exports','POST',body)
        const ready=await request('/exports/'+enc(job.id))
        jobs.push({...ready,names:scope().filter(p=>p.participants.length>=minimum).map(p=>p.name).join('、')})
        results();dom.toast('已生成带水印的 CSV 文件')
      }
    }finally{
      $('[data-scopes]').inert=false
      $('[data-kinds]').inert=false
      if(rev===generation)await draw()
    }
  })
  ctx.mounted=()=>{
    main.addEventListener('change',ev=>{
      if(ev.target.name==='department'){dept=ev.target.value;people=[];void draw()}
    })
    main.addEventListener('click',ev=>{if(!ev.target.closest('.op-periods'))$('.op-periods').open=false})
    void draw()
  }
  return sec('选择导出范围',b('导出规则','exportHelp','','subtle')+anchor('审计日志','audit',{action:'导出'}))+
    `<div class="op-scopes" data-scopes></div>${sec('导出数据')}
    <div class="op-cards" data-kinds></div>
    ${sec('导出预览','<small data-eligible></small>')}<div data-export-preview aria-live="polite"></div>
    <div class="s-tools op-generate"><span>${ico('audit')} <span data-format></span>　·　水印含导出人和时间</span>
      <div class="s-right">${b('导出原始评价数据（Excel）','makeExport','','primary',' disabled')}</div></div>
    <div data-files></div>`
}
