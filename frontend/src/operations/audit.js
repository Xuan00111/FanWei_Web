import * as dom from '../shared/dom.js'
import {e,b,ico,badge,field,table,request,count} from '../shared/ui.js'
import {modal,params,route,anchor,has,stamp,time,info,identity,person,search,input,pages,shortcuts,submitSearch} from './common.js'

const segments=[
  ['all','全部',()=>true],
  ['relations','评价关系',r=>/评价关系|指定评价人|豁免/.test(r.action)],
  ['access','访问记录',r=>/查看|查阅|阅读|打开|访问|登录|下载/.test(r.action)],
  ['notice','通知与催办',r=>/催办|通知|投递|提醒/.test(r.action)],
  ['rights','权限与授权',r=>/权限|授权|角色|经办|开放|撤销/.test(r.action)],
  ['files','导入与导出',r=>/导入|导出|下载|同步/.test(r.action)]
]

// Use the server-authorized file as the only source of exported data. A new audit
// line can shift the server's cursor between opening the list and exporting it.
async function exportPage(filters,visible){
  if(!visible.length)throw Error('当前页没有可导出的记录。')
  const {parseCSV}=await import('../shared/workbook.js')
  const response=await fetch('/api'+route('/audit/export.csv',filters),{cache:'no-store'})
  if(!response.ok){
    const error=await response.json().catch(()=>({}))
    throw Error(typeof error.detail==='string'?error.detail:'暂时无法导出审计日志。')
  }
  if(!response.headers.get('content-type')?.includes('text/csv'))throw Error('没有收到审计文件，请重新登录后再试。')
  const [header,...rows]=parseCSV(await response.text(),true)
  if(header?.join(',')!=='时间,操作人,操作,对象,详情,水印'||rows.some(r=>r.length!==6||!r[5].trim()))throw Error('审计文件格式或水印不完整，已停止下载。')
  const safe=v=>/^\s*[=+@-]/.test(v)?"'"+v:String(v??'—')
  const picked=visible.map(r=>{
    const raw=[r.created_at,r.actor,r.action,r.reference,r.detail].map(safe)
    const i=rows.findIndex(c=>raw.every((x,j)=>x===c[j]))
    if(i<0)throw Error('日志范围已变化，请刷新后重新导出。')
    return rows.splice(i,1)[0]
  })
  const data=[header,...picked].map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
  const url=URL.createObjectURL(new Blob(['\uFEFF',data],{type:'text/csv;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download='审计日志-'+visible[0].id+'.csv';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

export async function audit(ctx){
  const {main,query,action,people,projects,roles}=ctx
  const filters=params(query,['actor','action','reference','before'])
  const records=await request(route('/audit',filters))
  const projectFor=ref=>projects.find(p=>p.id===ref||ref?.startsWith(p.id+'/'))
  const pid=projectFor(filters.reference)?.id
  const $=s=>main.querySelector(s)
  const object=r=>{
    const p=projectFor(r.reference)
    if(!p)return e(r.reference||'—')
    const user=people.get(r.reference.slice(p.id.length+1))
    return e(p.name+(user?' · '+user.name:''))+'<small>'+e(r.reference)+'</small>'
  }
  let category='all',newest=true,current=[],pager
  function draw(reset=false){
    const keyword=$('[name=keyword]').value
    const from=$('[name=from]').value,until=$('[name=until]').value
    const filtered=records.filter(r=>{
      const date=time(r.created_at).slice(0,10)
      return (!from||date>=from)&&(!until||date<=until)&&
        has(keyword,identity(people,r.actor),r.actor,r.action,r.reference,r.detail,projectFor(r.reference)?.name)
    })
    $('[data-segments]').innerHTML=segments.map(([k,title,test])=>
      `<button type="button" class="s-tab" data-segment="${k}" aria-pressed="${k===category}">${title}${count(filtered.filter(test).length)}</button>`).join('')
    const list=filtered.filter(segments.find(s=>s[0]===category)[2])
    list.sort((a,b)=>(newest?-1:1)*(Date.parse(a.created_at)-Date.parse(b.created_at)||a.id-b.id))
    current=pager(list,reset)
    $('[data-act=exportAudit]').disabled=!current.length
    $('[data-logs]').innerHTML=table(['时间','操作人','当前角色','操作类型','业务对象','备注','操作'],current.map(r=>[
      stamp(r.created_at),person(people,r.actor),e(roles[people.get(r.actor)?.role]||(r.actor?.startsWith('system')?'系统':'—')),
      '<b>'+e(r.action)+'</b>',object(r),`<span class="op-clamp">${e(r.detail||'—')}</span>`,b('查看详情','viewLog',r.id,'subtle')
    ]),from&&until&&from>until?'开始日期不能晚于结束日期。':'当前范围没有符合条件的日志。','keep op-logs')
    const th=$('[data-logs] th')
    if(th){
      th.setAttribute('aria-sort',newest?'descending':'ascending')
      th.innerHTML=`<button type="button" data-sort>时间 ${newest?'↓':'↑'}</button>`
    }
  }
  action('exportAudit',async()=>{
    const snapshot=current
    await exportPage(filters,snapshot)
    dom.toast('已导出本页 '+snapshot.length+' 条日志')
  })
  action('viewLog',id=>{
    const r=records.find(v=>String(v.id)===id),p=projectFor(r.reference)
    const batch=/\bbatch=([^\s]+)/.exec(r.detail||'')?.[1]
    const related=anchor('同一操作人','audit',{actor:r.actor})+
      (r.reference?anchor('同一业务对象','audit',{reference:r.reference}):'')+
      (p?anchor('项目详情','projects',{project:p.id})+anchor('项目投递记录','deliveries',{project:p.id,batch_id:batch}):'')
    modal(ctx,'审计详情',`<div class="s-row"><h3>${e(r.action)}</h3>${badge('日志 #'+r.id)}</div>`+
      info([['操作时间',time(r.created_at)+'（北京时间）'],['操作人',identity(people,r.actor)],['操作人 ID',r.actor],
        ['账号当前角色',roles[people.get(r.actor)?.role]],['业务对象',r.reference||'—'],['所属项目',p?.name],['备注',r.detail||'—']])+
      '<div class="s-tools">'+related+'</div>')
  })
  action('auditScope',()=>modal(ctx,'日志范围','<p>系统根据当前账号权限提供日志。操作人及对象按 ID 精确查询，操作类型可用关键词。每次最多读取 150 条，可继续查看更早记录。</p><p class="s-help">时间、分类和快速搜索在本次结果中筛选。账号名称和角色取自当前人员目录。导出只包含当前页，并保留服务端水印。</p>'))
  ctx.mounted=()=>{
    submitSearch(main,'audit')
    pager=pages(main,'[data-pager]',draw)
    const start=$('[name=from]'),end=$('[name=until]')
    const validate=()=>end.setCustomValidity(start.value&&end.value&&start.value>end.value?'结束日期不能早于开始日期。':'')
    start.oninput=end.oninput=validate
    validate()
    main.addEventListener('click',ev=>{
      const tab=ev.target.closest('[data-segment]')
      if(tab){category=tab.dataset.segment;draw(true)}
      if(ev.target.closest('[data-sort]')){newest=!newest;draw(true)}
    })
    main.addEventListener('input',ev=>{if(['keyword','from','until'].includes(ev.target.name))draw(true)})
    draw()
  }
  const earlier=records.length===150?anchor('更早记录','audit',{...filters,before:records.at(-1).id}):''
  return `<div class="s-row op-toolbar"><span>${ico('audit')} 审计日志只读</span>${b('留痕范围','auditScope','','subtle')}
    <span>北京时间（UTC+8）</span><div class="s-tools s-right">${b(ico('export')+' 导出当前页','exportAudit')}</div></div>
    ${shortcuts(pid,'audit')}
    <form class="op-filter op-audit-filter" data-query>
      ${field('操作时间',`<span class="op-range">${input('from','开始日期',query.get('from'),'type="date"')} 至 ${input('until','结束日期',query.get('until'),'type="date"')}</span>`)}
      ${field('操作人',input('actor','操作人 ID',filters.actor,'maxlength="100" list="op-actors"'))}
      <datalist id="op-actors">${[...new Set(records.map(r=>r.actor))].map(k=>`<option value="${e(k)}">${e(identity(people,k))}</option>`).join('')}</datalist>
      ${field('操作类型',input('action','操作关键词',filters.action,'maxlength="100" list="op-actions"'))}
      <datalist id="op-actions">${[...new Set(records.map(r=>r.action))].map(k=>`<option value="${e(k)}"></option>`).join('')}</datalist>
      ${field('业务对象',input('reference','对象或批次 ID',filters.reference,'maxlength="200"'))}
      <div class="s-tools"><button class="btn primary" type="submit">${ico('search')} 查询</button><a href="?page=audit">清空</a></div>
    </form>
    <div class="op-audit-tabs"><div class="s-tabs" data-segments></div>${search('keyword','搜索操作人、操作或对象')}</div>
    <div data-logs></div><div class="op-foot"><div class="op-pager" data-pager></div>
      ${filters.before?anchor('最新记录','audit',{...filters,before:''}):''}${earlier}</div>
    ${records.length===150?'<small>已载入 150 条，时间和快速筛选仅作用于这批记录。</small>':''}`
}
