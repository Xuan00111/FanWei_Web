import {request,e,b,enc,link,select,table,empty,sec,tab,fmt,bar,dialog,uniq,ico} from './ui.js'
import {latestPublished} from '../../src/reportLogic.ts'
import {readable,entries} from './reading.js'
import {personPicker} from './selector.js'
import {bars,radar} from './visuals.js'
export {summary,history} from './reading.js'
export {team,teamBox} from './team.js'

const modes=['个体对比','团队对比','历史数据对比','个体自评与他评','个体与同职级均值']
export async function comparison(ctx){
  const {main,query,staff,action}=ctx
  const all=latestPublished(await readable())
  if(!all.length)return empty('当前没有已开放且有权查看的报告。')
  const periods=entries(all)
  const ids=query.getAll('project').filter(id=>periods.some(([k])=>id===k))
  let pid=ids[0]||periods[0][0],group=query.get('group')||'person'
  let mode=ids.length>1?2:group!=='person'?1:0
  let selectedPeriods=ids.length?ids:periods.slice(0,3).map(([k])=>k)
  let chosen=uniq([...query.getAll('person'),ctx.id].filter(Boolean)).slice(0,6)
  let dimensions=query.getAll('dimension'),generation=0,exportArgs=null
  const subjects=()=>all.filter(r=>r.project_id===pid)
  const inScope=()=>mode===2?all.filter(r=>selectedPeriods.includes(r.project_id)):subjects()
  const allowed=()=>uniq(inScope().map(r=>r.subject_id))
  const allCols=()=>uniq(inScope().flatMap(r=>Object.keys(r.score.dimensions)))
  const describe=id=>all.find(r=>r.subject_id===id)?.subject||''
  const build=()=>{
    const source=inScope()
    chosen=chosen.filter(id=>allowed().includes(id))
    if(group==='person'&&!chosen.length)chosen=allowed().slice(0,mode===0?2:1)
    if(mode>1&&group==='person')chosen=chosen.slice(0,1)
    const cols=allCols()
    dimensions=dimensions.filter(d=>cols.includes(d))
    main.innerHTML=`<div class="s-row"><h1>对比分析</h1><small>可选 ${allowed().length} 人</small><div class="s-tools s-right">
     ${mode!==2?select('period','测评项目',periods,pid):''}${b('计分口径','compareHelp',null,'subtle')}</div></div>
     <div class="s-tabs">${modes.map((m,i)=>tab(m,i,i===mode)).join('')}</div>
     ${mode===2?'<div class="s-row"><b>测评期次</b>'+periods.map(([id,name])=>`<label><input type="checkbox" name="periods" value="${e(id)}" ${selectedPeriods.includes(id)?'checked':''}> ${e(name)}</label>`).join('')+'</div>':''}
     <div class="s-row"><b>对比对象</b>
     ${[1,2].includes(mode)?select('group','统计分组',[...(mode===2?[['person','人员']]:[]),['department','部门'],['position','岗位'],['project','项目']],group):''}
     ${chosen.map(id=>`<button class="s-choice" type="button" data-remove="${e(id)}">${e(describe(id))} ×</button>`).join('')}
     ${b(ico('plus')+(group==='person'?' 选择人员':' 筛选成员'),'pickCompare')}
     ${b('重置筛选','resetCompare',null,'subtle')}<div class="s-tools s-right">${b(dimensions.length?'能力项 '+dimensions.length:'全部能力项','pickDims')}
     ${staff&&group!=='person'?b('生成匿名统计文件','compareExport',null,'primary'):''}</div></div>
     <div id="s-export"></div><section id="s-result" aria-live="polite">正在读取对比结果…</section>`
    exportArgs=null
    const ticket=++generation
    if(source.length)update(ticket)
    else main.querySelector('#s-result').innerHTML=empty('所选范围没有可用报告。')
  }
  async function update(ticket){
    const results=main.querySelector('#s-result')
    try{
      const args={projects:mode===2?selectedPeriods:[pid],people:chosen,dimensions,group}
      const data=await request('/analytics/comparisons','POST',args)
      if(ticket!==generation)return
      let rows=data.items
      const cols=data.columns.filter(n=>rows.some(r=>Number.isFinite(r.dimensions[n])))
      const base=subjects().find(r=>r.subject_id===chosen[0])
      if(mode===3&&base){
        rows=['self','other'].map((k,i)=>{
          const scores=Object.fromEntries(cols.map(n=>[n,base.score.dimensions[n]?.[k]]))
          const nums=Object.values(scores).filter(Number.isFinite)
          return {label:base.subject+(i?' · 他评':' · 自评'),overall:nums.length?nums.reduce((a,b)=>a+b,0)/nums.length:null,dimensions:scores,bank:base.bank_id,project:base.project,report:base.id}
        })
      }
      if(mode===4&&base){
        const peers=subjects().filter(r=>base.level&&r.level===base.level).map(r=>r.subject_id)
        if(peers.length>=data.minimum){
          const avg=await request('/analytics/comparisons','POST',{...args,group:'project',people:peers})
          if(ticket!==generation)return
          rows=rows.concat(avg.items.map(r=>({...r,label:base.level+' · 同职级均值'})))
        }else{results.innerHTML=empty('当前有权查看的同职级样本不足 '+data.minimum+' 人，无法显示均值。');return}
      }
      const series=rows.slice(0,6).map(r=>({label:mode===2?r.project+' · '+r.label:r.label,values:cols.map(k=>r.dimensions[k])}))
      const overview=rows.slice(0,6).map((r,i)=>`<div class="s-grade"><b>${e(series[i].label)}</b>${bar(r.overall||0,5,i%2?'green':'')}<strong>${fmt(r.overall)}</strong>${r.report?link('查看报告','my-report',r.report):''}</div>`).join('')
      const info=mode===3?'自评和他评按所选能力项的有效分数分别求均值。':mode===4?'均值范围为本项目中当前账号有权查阅的同职级报告。':
        group!=='person'?'有效样本少于 '+data.minimum+' 人的分组隐藏均分。':'仅对比已开放的最新授权报告。'
      exportArgs=args
      const canPlotRadar=cols.length>=3&&cols.length<=18
      results.innerHTML=`<div class="s-pair"><div>${sec(canPlotRadar?'雷达图对比':'柱状图对比')}${cols.length?radar(cols,series):empty('暂无达到显示条件的分数。')}</div><div>${sec('评估概览')}${overview}<p class="s-help">${info}${rows.length>6?'图表显示前 6 组，其余见明细。':''}${uniq(rows.map(r=>r.bank)).length>1?'所选期次题本版本不同，仅比较同名能力项。':''}</p></div></div>
        ${canPlotRadar?sec('柱状图对比')+bars(cols,series):''}${sec('明细数据')}
        ${table(['测评项目','题本','对象','样本数','综合分',...data.columns],rows.map(r=>[e(r.project),e(r.bank),e(r.label),r.count??'—',fmt(r.overall),...data.columns.map(k=>fmt(r.dimensions[k]))]),'暂无符合条件的报告','keep')}`
    }catch(err){if(ticket===generation)results.textContent=err.message}
  }
  action('compareHelp',()=>dialog(ctx,'计分口径','<p>各组和能力项以当期开放报告为准。统计按题本与项目分组，缺项留空。团队均值和匿名导出由服务端重新校验权限与有效样本量。</p>'))
  action('compareExport',async()=>{
    if(!exportArgs)throw Error('请等待本次计算完成')
    const current=generation
    const job=await request('/analytics/exports','POST',exportArgs)
    const info=await request('/exports/'+enc(job.id))
    if(current===generation)main.querySelector('#s-export').innerHTML=`<a href="/api/exports/${enc(job.id)}?download=true" download>下载 CSV</a> · ${e(info.watermark)}`
  })
  action('pickCompare',()=>personPicker(ctx,inScope(),chosen,ids=>{chosen=ids;build()},group!=='person'?500:mode===0?6:1))
  action('resetCompare',()=>{dimensions=[];chosen=[];build()})
  action('pickDims',()=>{
    const d=dialog(ctx,'选择能力项',allCols().map(n=>`<label class="s-checkbox"><input type="checkbox" value="${e(n)}" ${dimensions.includes(n)?'checked':''}> ${e(n)}</label>`).join('')+'<small>不勾选时显示全部能力项。</small>','<button class="btn primary" data-apply>应用</button>')
    d.querySelector('[data-apply]').onclick=()=>{dimensions=Array.from(d.querySelectorAll(':checked'),x=>x.value);d.close();build()}
  })
  main.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-tab],[data-remove]')
    if(!el)return
    if(el.hasAttribute('data-remove'))chosen=chosen.filter(k=>k!==el.dataset.remove)
    else {mode=Number(el.dataset.tab);group=mode===1?'department':'person';chosen=[];dimensions=[]}
    build()
  })
  main.addEventListener('change',({target:t})=>{
    if(t.name==='period')pid=t.value
    else if(t.name==='group'){group=t.value;chosen=[]}
    else if(t.name==='periods')selectedPeriods=Array.from(main.querySelectorAll('[name=periods]:checked'),el=>el.value)
    else return
    build()
  })
  ctx.mounted=build
  return ''
}
