import {b,e,enc,request,ico,link,sec,tab,field,select,badge,bar,fmt,pct,table,empty,uniq,dialog,day} from '../shared/ui.js'
import {latestPublished} from '../reports/reportLogic.ts'
import {readable,entries} from './reading.js'
import {personPicker} from './selector.js'
import {radar} from './visuals.js'

function matrix(box,data,rows,cell,showList,showLabels,compact=false){
  const located=rows.filter(r=>r.cell!=null),focus=located.filter(r=>r.cell===cell)
  const names=box.showNames
  const levels=uniq(located.map(r=>r.level||'未配置'))
  const title=box.cells[cell]
  const tiles=[6,7,8,3,4,5,0,1,2].map(i=>{
    const group=located.filter(r=>r.cell===i)
    return `<button type="button" data-cell="${i}" aria-pressed="${i===cell}" class="cell-${i}">
      <b>${e(box.cells[i])}</b><span><strong>${group.length}</strong> 人　${pct(group.length,located.length)}</span>
      ${names?'<small>'+group.slice(0,4).map(r=>e(r.name)).join('、')+(group.length>4?'…':'')+'</small>':''}</button>`
  }).join('')
  const grid=`<div class="s-plot"><span class="s-y">${e(data.y.split('（')[0])}</span>
    <div class="s-scale"><span>高</span><span>中</span><span>低</span></div>
    <div class="s-boxes">${tiles}</div><div class="s-x"><span>低</span><span>中</span><span>高</span></div>
    <small>${e(data.x)}</small></div>`
  const distribution=table(['落位','人数','占比'],box.cells.map((n,i)=>{
    const total=located.filter(r=>r.cell===i).length
    return [b(e(n),'chooseCell',i,'subtle'),total,pct(total,located.length)]
  }),'','keep')
  const cuts=levels.map(l=>[l,box.cutsByLevel[l]||box.cuts])
  if(!cuts.length)cuts.push(['默认',box.cuts])
  const range=(pair,i)=>['< '+pair[0],pair[0]+' – '+pair[1],'≥ '+pair[1]][i]
  return `<div class="s-split"><section>
    ${sec('团队分布','<small>当前共 '+rows.length+' 人　已落位 '+located.length+' 人　未落位 '+(rows.length-located.length)+' 人</small>')}
    ${located.length?(showList?distribution:grid):empty('本期没有同时具备两项分值的成员。可切换项目或方案。')}
    </section><section>${sec('落位详情',!names?'<small>仅显示汇总</small>':'')}
    <div class="s-row s-focus"><div class="s-ring" style="--ratio:${located.length?focus.length/located.length*100:0}%"><b>${pct(focus.length,located.length)}</b></div>
    <div><h3>${e(title)}</h3><small>${focus.length} 人 · 横轴${['低','中','高'][cell%3]} / 纵轴${['低','中','高'][Math.floor(cell/3)]}</small></div></div>
    ${names&&focus.length?table(['姓名','部门','横轴','纵轴'],focus.map(r=>[e(r.name),e(r.department),fmt(r.x),fmt(r.y)]),'','keep'):''}
    ${showLabels?sec('职级分布')+levels.map(l=>{
      const n=focus.filter(r=>(r.level||'未配置')===l).length
      return `<div class="s-scale-row"><span>${e(l)}</span>${bar(n,focus.length)}<b>${n} 人</b></div>`
    }).join('')+sec('落位分值范围')+table(['职级','横轴','纵轴'],cuts.map(([l,c])=>[e(l),range(c.x,cell%3),range(c.y,Math.floor(cell/3))]),'','keep'):''}
    ${compact?'':`<p class="s-help">横轴 · ${e(data.x)}<br>纵轴 · ${e(data.y)}<br>中档含下限，不含上限。仅统计两项分值均有效的成员。</p>`}
    </section></div>`
}
async function workspace(ctx,teamView){
  const {main,action,query,user,staff}=ctx
  const [projects,boxes,all]=await Promise.all([request('/projects'),request('/talent/boxes'),teamView?readable():[]])
  const p=ctx.project?projects.find(r=>r.id===ctx.project):projects[0]
  if(!p)return empty(ctx.project?'项目不存在或当前账号无权查看。':'暂无获授权的项目。')
  const box=boxes.find(x=>x.id===query.get('box')||x.id===ctx.id)||boxes[0]
  const linkFor=(pid=p.id,bid=box?.id,view=mode)=>'?'+new URLSearchParams({page:ctx.page,project:pid,...(bid?{id:bid}:{}),view})
  let data={rows:[]},issue=''
  if(box){
    try{data=await request('/talent/boxes/'+enc(box.id)+'/grid?project='+enc(p.id))}
    catch(error){if(![404,409,422,403].includes(error.status))throw error;issue=error.message}
  }
  const people=p.participants.filter(v=>v.id!==user.id||staff)
  const peopleIds=new Set(people.map(x=>x.id))
  const permitted=latestPublished(all.filter(r=>r.project_id===p.id&&peopleIds.has(r.subject_id)))
  const bySubject=new Map(data.rows.map(r=>[r.id,r]))
  const members=people.map(v=>{
    const r=permitted.find(x=>x.subject_id===v.id)
    const snapshot=bySubject.get(v.id)
    return {subject:v.name,subject_id:v.id,...r,department:snapshot?.department||r?.department||v.department,level:snapshot?.level||r?.level}
  })
  const rows=teamView?data.rows.filter(x=>peopleIds.has(x.id)):data.rows
  const modes=['人才九宫格','详细结果','团队整体分析','成员雷达图']
  let mode=modes.includes(query.get('view'))?query.get('view'):modes[0]
  let cell=4,dept='',level='',ids=[],chart=false,selected=''
  const filtered=r=>(!dept||r.department===dept)&&(!level||(r.level||'未配置')===level)&&(!ids.length||ids.includes(r.id))
  const matched=()=>members.filter(r=>filtered({...r,id:r.subject_id}))
  const visibleReports=()=>matched().filter(r=>r.id)
  const options=a=>uniq(a.filter(Boolean)).map(x=>[x,x])
  const periods=()=>field('测评项目',select('project','测评项目',projects.map(r=>[r.id,r.name]),p.id))
  const picker=()=>tabGroup(boxes.map(r=>[r.name,r.id]),box?.id,'box')
  const tabGroup=(items,active,key)=>'<div class="s-tabs">'+items.map(([name,id])=>tab(name,id,id===active,key)).join('')+'</div>'
  const grid=()=>issue?empty(e(issue)):box?matrix(box,data,rows.filter(filtered),cell,chart,true,teamView):empty('暂无已授权的九宫格。')
  const filterPanel=()=>{
    const source=teamView?members:rows
    return `<div class="s-row s-filters">${periods()}${field('部门',select('dept','部门',[['','全部部门'],...options(source.map(r=>r.department))],dept))}
       ${field('职级',select('level','职级',[['','全部职级'],...options(source.map(r=>r.level||'未配置'))],level))}
       ${teamView?b(ico('search')+(ids.length?' 已选 '+ids.length+' 人':' 选择人员'),'pickMembers'):''}${b('重置筛选','resetTeam',null,'subtle')}
       ${!teamView?'<span class="s-right">'+b(chart?'九宫格':'数据表','switchGrid')+'</span>':''}</div>`
  }
  function detailList(){
    const list=matched()
    return table(['姓名','部门 / 职级','综合分','他评均分','报告','操作'],list.map(r=>[
      '<b>'+e(r.subject)+'</b>',e([r.department,r.level].filter(Boolean).join(' · ')),fmt(r.score?.overall),
      fmt(r.score?.other_overall),r.id?badge('可查看','ok'):badge('暂无可读报告','gray'),
      r.id?`<div class="s-tools">${link('查看报告','my-report',r.id)} ${link('对比','compare',r.subject_id,p.id)} ${b('历次报告','memberHistory',r.subject_id,'subtle')}</div>`:
        b('历次报告','memberHistory',r.subject_id,'subtle')
    ]))
  }
  function member(){
    const list=visibleReports()
    if(!list.length)return empty('当前范围没有已开放且有权查看的成员报告。')
    const r=list.find(x=>x.id===selected)||list[0]
    const ds=r.score.dimensions,labels=Object.keys(ds)
    return `<div class="s-row">${select('member','成员',entries(list,'id','subject'),r.id)}${link('查看报告','my-report',r.id)}</div>
      <div class="s-pair"><div>${radar(labels,[{label:'自评',values:labels.map(n=>ds[n].self)},{label:'他评',values:labels.map(n=>ds[n].other)}])}</div>
      ${table(['能力项','自评','他评','加权'],labels.map(n=>[e(n),fmt(ds[n].self),fmt(ds[n].other),fmt(ds[n].weighted)]),'','keep')}</div>`
  }
  let generation=0
  async function aggregate(ticket){
    const subset=matched().map(r=>r.subject_id)
    const dest=main.querySelector('[data-aggregate]')
    if(!subset.length){dest.innerHTML=empty('没有符合条件的成员。');return}
    try{
      const report=await request('/analytics/comparisons','POST',{projects:[p.id],people:subset,group:'department'})
      if(generation!==ticket)return
      const cols=report.columns
      dest.innerHTML=`<p class="s-help">仅统计当前账号有权查看的开放报告。分组不足 ${report.minimum} 人时不显示均分。</p>`+
        table(['部门','人数','综合分',...cols],report.items.map(r=>[e(r.label),r.count,fmt(r.overall),...cols.map(k=>fmt(r.dimensions[k]))]),'当前范围没有可统计的报告','keep')
    }catch(err){if(generation===ticket)dest.textContent=err.message}
  }
  function render(){
    generation++
    if(!teamView){
      main.innerHTML=picker()+filterPanel()+grid()
      return
    }
    const cmp=new URLSearchParams({page:'compare',project:p.id})
    if(ids.length)visibleReports().slice(0,6).forEach(r=>cmp.append('person',r.subject_id))
    main.innerHTML=`<div class="s-row"><h2>筛选条件</h2><small>${staff?'项目范围':'本人管理范围'} · ${people.length} 人</small>
    <div class="s-tools s-right">${staff?`<a class="btn" href="?page=compare&amp;group=project&amp;project=${enc(p.id)}">导出匿名统计</a>`:''}<a class="btn primary" href="?${e(cmp)}">进入对比分析</a></div></div>
    ${filterPanel()}<div class="s-row"><b>符合条件 ${matched().length} 人</b>${matched().slice(0,6).map(r=>badge(r.subject,'gray')).join(' ')}
    <small>${day(p.start_at)} 至 ${day(p.end_at)}　·　${e(p.bank_id)}</small>${staff?link('项目详情','projects','',p.id,'s-right'):''}</div>
    ${tabGroup(modes.map(k=>[k,k]),mode,'mode')}
    ${mode===modes[0]?`<div class="s-tools">${select('box','九宫格配置',boxes.map(r=>[r.id,r.name]),box?.id)}${b(chart?'九宫格':'数据表','switchGrid')}<small>本期可查看 ${visibleReports().length} 份报告</small></div>`+grid():
       mode===modes[1]?detailList():mode===modes[2]?'<div data-aggregate>正在计算…</div>':member()}`
    if(mode===modes[2])aggregate(generation)
  }
  action('chooseCell',i=>{cell=Number(i);render()})
  action('switchGrid',()=>{chart=!chart;render()})
  action('resetTeam',()=>{dept=level=selected='';ids=[];cell=4;render()})
  action('pickMembers',()=>personPicker(ctx,members,ids,val=>{ids=val;render()}))
  action('memberHistory',id=>dialog(ctx,'历次测评与报告',table(['测评项目','版本','操作'],latestPublished(all.filter(r=>r.subject_id===id)).map(r=>[e(r.project),'V'+e(r.version),link('查看报告','my-report',r.id)]),'暂无可读的历史报告。')))
  main.addEventListener('change',({target:t})=>{
    if(t.name==='project'){location.assign(linkFor(t.value));return}
    if(t.name==='box'){location.assign(linkFor(p.id,t.value));return}
    if(t.name==='dept')dept=t.value
    else if(t.name==='level')level=t.value
    else if(t.name==='member')selected=t.value
    else return
    render()
  })
  main.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-box],[data-mode],[data-cell]')
    if(!el)return
    if(el.dataset.box){location.assign(linkFor(p.id,el.dataset.box));return}
    if(el.dataset.mode)mode=el.dataset.mode
    if(el.hasAttribute('data-cell'))cell=Number(el.dataset.cell)
    render()
  })
  ctx.mounted=render
  return ''
}
export const team=ctx=>workspace(ctx,true)
export const teamBox=ctx=>workspace(ctx,false)
