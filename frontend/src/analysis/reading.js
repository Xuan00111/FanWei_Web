import * as dom from '../shared/dom.js'
import {e,b,request,link,sec,metric,stats,tab,day,table,fmt,dialog,select,reportFile,empty,badge,uniq,ico} from '../shared/ui.js'
import {average, latestPublished} from '../reports/reportLogic.ts'
import {personPicker} from './selector.js'
import {bars,delta,trend} from './visuals.js'

const year=r=>r.year||r.project.match(/\d{4}/)?.[0]||day(r.end_at||r.published_at).slice(0,4)
const period=r=>r.start_at&&r.end_at?day(r.start_at,true)+' 至 '+day(r.end_at,true):'—'
export const readable=async()=> (await request('/reports?context=true'))
 .filter(r=>r.status==='published'&&r.access?.can_view!==false)
 .sort((a,b)=>String(b.end_at||b.published_at).localeCompare(String(a.end_at||a.published_at))||b.version-a.version)
export const entries=(rows,k='project_id',title='project')=>[...new Map(rows.map(r=>[r[k],r[title]])).entries()]

export async function summary(ctx){
  const {main,user,project}=ctx
  const [list,work]=await Promise.all([readable(),request('/tasks/workspace')])
  const authorized=list.filter(r=>r.subject_id!==user.id)
  let me=(!project||list.some(r=>r.project_id===project&&r.subject_id===user.id)||!authorized.some(r=>r.project_id===project))&&
    !(ctx.query.get('tab')==='others'&&authorized.length)
  if(!list.some(r=>r.subject_id===user.id)&&!work.progress.length&&authorized.length)me=false
  // No scores, versions or authorization state may be inferred from a missing report.
  const own=list.filter(r=>r.subject_id===user.id)
  const missing=work.progress.filter(p=>!own.some(r=>r.project_id===p.project_id)).map(p=>({...p,subject:user.name,subject_id:user.id}))
  let ids=[],pid=project,query='',version=false,status=''
  const source=()=>me?own:authorized
  function update(){
    let rows=version?source():latestPublished(source())
    if(me)rows=[...rows,...missing].sort((a,b)=>String(b.end_at||b.published_at).localeCompare(String(a.end_at||a.published_at)))
    rows=rows.filter(r=>(!pid||pid===r.project_id)&&(!status||(status==='published')===!!r.id)&&
      (me||((!ids.length||ids.includes(r.subject_id))&&[r.subject,r.department,r.position].join(' ').toLowerCase().includes(query))))
    const headers=['年度',...(me?[]:['被评价者']),'测评项目','测评期间','版本','报告状态','操作']
    main.querySelector('[data-summary-count]').textContent='共 '+rows.length+' 份 · '+rows.filter(r=>r.id).length+' 份可查看'
    main.querySelector('#reportRows').innerHTML=table(headers,rows.map(r=>[
      '<b>'+e(year(r))+'</b>',...(me?[]:[`<div>${e(r.subject)}<small>${e(r.department)}</small></div>`]),
      r.id?`<details><summary>${e(r.project)}</summary><small>${e([r.department,r.position,r.bank_id].filter(Boolean).join(' · '))}</small><small>开放于 ${day(r.published_at)}</small></details>`:e(r.project),
      period(r),r.id?'V'+e(r.version):'—',r.id?badge('可查看','ok'):badge('暂无可读报告','gray'),
      r.id?'<div class="s-tools">'+link('查看报告','my-report',r.id,'','btn primary sm')+reportFile(r)+'</div>':'—'
    ]),'没有符合条件的报告')
  }
  function draw(){
    const options=entries(me?[...own,...missing]:authorized)
    if(!options.some(([id])=>pid===id))pid=''
    main.innerHTML=`<div class="s-strip"><h1>历年测评报告</h1><span class="s-note">${e(user.name)} · ${e(user.department)}</span>
    <div class="s-right"><a class="btn primary" href="?page=reports&amp;pdf=1">查看个人 PDF 报告</a>
      ${link('历史对比','history','','','btn')}</div></div>
    <div class="s-tabs">${tab('本人报告','self',me)}${authorized.length?tab('他人报告','others',!me):''}</div>
    <div class="s-row">${select('pid','测评项目',[['','全部项目'],...options],pid)}
      ${select('state','报告状态',[['','全部状态'],['published','可查看'],...(me?[['waiting','暂无可读报告']]:[])],status)}
      ${me?'':`<input type="search" name="search" placeholder="姓名、部门或岗位" value="${e(query)}">${b(ico('org')+(ids.length?' 已选 '+ids.length+' 人':' 组织筛选'),'readers')}`}
      <label><input type="checkbox" name="history" ${version?'checked':''}> 显示历史版本</label><small class="s-right" data-summary-count></small></div>
      <div id="reportRows"></div>${sec('报告说明')}<p class="s-help">这里只展示当前账号已获授权且已开放的报告。展开项目名称可核对当期信息。下载入口按报告权限显示。</p>`
    update()
  }
  ctx.action('readers',()=>personPicker(ctx,authorized.filter(r=>!pid||r.project_id===pid),ids,x=>{ids=x;draw()}))
  main.addEventListener('click',ev=>{
    const key=ev.target.closest('[data-tab]')?.dataset.tab
    if(key){me=key==='self';pid=status=query='';ids=[];draw()}
  })
  main.addEventListener('input',({target:t})=>{
    if(t.name==='pid'){pid=t.value;ids=[];draw();return}
    if(t.name==='state')status=t.value
    if(t.name==='search')query=t.value.trim().toLowerCase()
    if(t.name==='history')version=t.checked
    update()
  })
  ctx.mounted=draw
  return ''
}

export async function history(ctx){
  const {main,user}=ctx
  const [reports,data]=await Promise.all([readable(),request('/analytics/comparisons','POST',{group:'person',people:[user.id]})])
  const mine=latestPublished(reports.filter(r=>r.subject_id===user.id)).reverse()
  if(!mine.length)return empty('暂无已向本人开放的报告。')
  const periods=mine.map(r=>({...r,stats:data.items.find(a=>a.report===r.id)})).filter(r=>r.stats)
  if(!periods.length)return empty('暂无可对比的历史报告。')
  const chosen=new Set(periods.slice(-3).map(r=>r.id))
  let chart=false
  function render(){
    const active=periods.filter(r=>chosen.has(r.id))
    const last=active.at(-1)
    const names=uniq(active.flatMap(r=>Object.keys(r.score.dimensions)))
    const diff=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&active.length>1?Math.round((y-x)*100)/100:null
    const vals=names.map(n=>active.map(r=>r.stats.dimensions[n]))
    const deltas=vals.map(v=>diff(v[0],v.at(-1)))
    const matches=deltas.filter(Number.isFinite)
    const titles=active.map(r=>String(year(r)))
    const rows=names.map((n,i)=>[b(e(n),'historyItem',n,'subtle'),...vals[i].map(fmt),trend(vals[i]),delta(deltas[i])])
    const totals=active.map(r=>r.stats.overall)
    return `<div class="s-strip"><h1>我的历史对比</h1>${badge('本人')} ${e(user.name)} · ${e(user.department)}
      <div class="s-right s-tools">${b('对比说明','historyInfo')}${link('历次测评报告','reports','','','btn primary')}</div></div>
      <div class="s-row"><b>对比期次</b>${periods.map(r=>`<label class="s-choice" title="${e(r.project)}"><input name="period" type="checkbox" value="${e(r.id)}" ${chosen.has(r.id)?'checked':''}> ${e(year(r))} 年</label>`).join('')}<small>最多选 4 期</small></div>`+
      stats(metric('参评期次',active.length,' 期'),metric(year(last)+' 年综合分',fmt(last.stats.overall),' / 5.00'),metric('总分变化',active.length>1?delta(diff(totals[0],totals.at(-1)),true):'—'),
        metric('可比能力项',matches.length,' 项　提升 '+matches.filter(n=>n>0).length+' 项'))+
      `<div class="s-pair"><div>${sec('总分与自评对比')}${bars(['总分（加权）','自评均分'],active.map((r,i)=>{
        const values=Object.values(r.score.dimensions).map(x=>x.self)
        return {label:titles[i],values:[r.stats.overall,average(values)]}
      }))}<div class="s-tools">${active.map(r=>link(e(year(r))+' 年报告','my-report',r.id,'','btn sm')).join('')}</div></div>
      <div>${sec('各期能力趋势',b(chart?'查看明细':'查看柱形图','historyChart',null,'subtle'))}
      ${chart?bars(names,active.map((_,i)=>({label:titles[i],values:vals.map(v=>v[i])}))):table(['能力项',...titles,'趋势','首末变化'],rows,'暂无可比能力','keep')}</div></div>
      <p class="s-help">${uniq(active.map(r=>r.bank_id)).length>1?'所选期次的题本版本不同。':''}变化按首末两期都有分数的同名能力项计算，缺项留空。自评均分按本期有分数的能力项取平均。</p>`
  }
  main.addEventListener('change',({target:t})=>{
    if(t.name!=='period')return
    if(t.checked&&chosen.size>=4||!t.checked&&chosen.size===1){t.checked=!t.checked;dom.toast('请选择 1 至 4 期');return}
    t.checked?chosen.add(t.value):chosen.delete(t.value)
    main.innerHTML=render()
  })
  ctx.action('historyItem',name=>dialog(ctx,name,table(['期次','题本','自评','他评','综合分'],periods.filter(r=>chosen.has(r.id)).map(r=>{
    const d=r.score.dimensions[name]
    return [e(r.project),e(r.bank_id),fmt(d?.self),fmt(d?.other),fmt(r.stats.dimensions[name])]
  }))))
  ctx.action('historyChart',()=>{chart=!chart;main.innerHTML=render()})
  ctx.action('historyInfo',()=>dialog(ctx,'对比说明','<p>仅比较本人已开放的最新报告。综合分采用当期计分结果，各期使用的题本和权重可能不同。选择能力项可以查看自评和他评。</p>'))
  return render()
}
