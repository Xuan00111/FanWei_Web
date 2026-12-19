import {e,b,ico,enc,link,sec,stats,metric,count,table,request,badge,empty} from '../ui.js'
import {operationKey} from '../../../src/api.ts'
import {canRelease} from '../../../src/projectRelease.js'
import {submitReview} from '../../../src/relationReview.js'
import {tr,grid,ring,submitted,due,matching,filters,initFilters,paginate,panel,bind,submit,exportSummary,person} from './common.js'
import {reminders} from './reminders.js'

const names={up:'上级',peer:'平级',down:'下属',self:'自评'}
const keys=Object.keys(names)
const status={review:'待审核',draft:'待上级指定',returned:'已退回',ready:'待统一发卷',approved:'已生效'}
const order=['review','returned','draft','ready','approved']
const value=r=>r.rule?.groups||{}
const sum=r=>Object.values(value(r)).reduce((n,g)=>n+g.selected,0)
const label=r=>r.review==='review'&&r.exemption?'豁免待审核':status[r.review]||r.review
const shortage=r=>{
  const gaps=Object.entries(r.rule?.shortages||{}).map(([k,n])=>names[k]+'缺 '+n+' 人')
  if(r.rule?.other_needed)gaps.push('他评合计缺 '+r.rule.other_needed+' 人')
  return gaps.join('，')
}
function roster(data){
  const byId=new Map(data.candidates.map(u=>[u.id,u]))
  return table(['评价关系','已选 / 最少','评价人','缺额说明'],keys.map(k=>{
    const group=data.rule.groups[k]
    return [names[k],group?group.selected+' / '+group.required:'—',
      data.assignments.filter(a=>a.relation===k).map(a=>e(byId.get(a.rater_id)?.name||a.rater_id)).join('、')||'—',e(data.reasons?.[k]||'—')]
  }),'','keep')+(data.unavailable_count?'<p class="s-help">名单内有人员已超出当前可选范围，请先核对组织变动。</p>':'')+
  (data.exemption?'<p><b>豁免申请　</b>'+e(data.exemption.reason)+'</p>':'')+
  (data.feedback?'<p><b>退回原因　</b>'+e(data.feedback)+'</p>':'')
}
async function review(ctx,r){
  const path=ctx.base+'/relations/'+enc(r.id)
  const data=await request(path)
  if(!ctx.open||data.review!=='review'||r.review!=='review'||data.project_status!=='active')throw Error('名单已变动，请刷新后重新核对。')
  const central=data.central_release
  const missing=['peer','down'].filter(k=>data.rule.groups[k]?.required>0&&!data.rule.groups[k].selected)
  const adjust=central&&missing.length
  const form=adjust?`<fieldset class="mx-weights"><legend>整组豁免后重新分配权重</legend>${keys.map(k=>`<label>${names[k]}（%）<input type="number" required min="0" max="100" step="0.01" data-weight="${k}" value="${missing.includes(k)?0:data.weights[k]}" ${missing.includes(k)?'disabled':''}></label>`).join('')}<output></output></fieldset>`:''
  const exemption=data.exemption?.state==='pending'
  const title=exemption?'审核豁免':'审核名单'
  const approveText=exemption?'豁免通过':central?'核准名单':'通过并发放'
  const d=panel(ctx,title,`<h3>${e(r.name)}　<small>${e(r.department)} · 指定主管 ${e(data.manager||'—')}</small></h3>
    ${roster(data)}${form}
    <div data-reject hidden><label class="s-field">退回原因（主管可见）<textarea maxlength="500" rows="3" required></textarea></label></div>
    <p class="s-help">${central?'核准后仍需在进度看板统一发卷。':'通过后将立即发放 '+sum(data)+' 份问卷，包含自评。'}</p>`,
    '<button type="button" class="btn" data-return>退回修正</button>'+submit(approveText))
  const reason=d.querySelector('textarea'),approve=d.querySelector('[data-submit]')
  let reject=false
  const weights=()=>Object.fromEntries([...d.querySelectorAll('[data-weight]')].map(t=>[t.dataset.weight,Number(t.value)]))
  const total=()=>Number(Object.values(weights()).reduce((a,b)=>a+b,0).toFixed(6))
  if(adjust){
    const calc=()=>{const out=d.querySelector('output');out.textContent='合计 '+total()+'%';out.classList.toggle('s-down',total()!==100)}
    d.oninput=calc;calc()
  }
  d.querySelector('[data-return]').onclick=ev=>{
    reject=!reject;ev.currentTarget.textContent=reject?'返回审核':'退回修正'
    d.querySelector('[data-reject]').hidden=!reject
    if(adjust)d.querySelector('fieldset').hidden=reject
    d.querySelector('.s-help').hidden=reject
    approve.textContent=reject?'确认退回':approveText
    if(reject)reason.focus()
  }
  const key=operationKey()
  bind(d,async()=>{
    const body={feedback:reject?reason.value.trim():''}
    if(reject&&!body.feedback)throw Error('请填写退回原因。')
    if(!reject&&adjust){
      if(total()!==100||[...d.querySelectorAll('[data-weight]')].some(el=>!el.checkValidity()))throw Error('请将四组权重合计调至 100%。')
      body.weights=weights()
    }
    await submitReview(ctx.project,data,reject?'reject':'approve',body,key,
      '确认对「'+r.name+'」执行「'+approve.textContent+'」？')
  })
}
export async function relations(ctx){
  const {base,p,main,action,go,header,members,filter:f,open}=ctx
  const data=await request(base+'/relationship-status')
  const rows=data.map(r=>({...members.get(r.subject_id),...r,id:r.subject_id})).sort((a,b)=>order.indexOf(a.review)-order.indexOf(b.review))
  const pending=rows.filter(due),done=rows.filter(submitted).length,ready=rows.filter(r=>r.review==='ready').length
  const closed=p.status==='closed'
  const where=()=>rows.filter(r=>matching(f,r,[r.manager])&&(!f.state||r.review===f.state))
  const expanded=new Map()
  const buckets=new Map(rows.map(u=>[u.id,u]))
  const group=(u,k)=>{
    if(closed&&!p.summary.assigned)return '—'
    const n=value(u)[k]?.selected,gap=u.rule?.shortages?.[k]
    return n==null?'—':n+(gap?' '+(u.review==='approved'||u.review==='ready'?badge('豁免','gray'):badge('缺'+gap,u.review==='review'?'warn':'bad')):'')
  }
  function operations(r){
    const edit=open&&r.review==='review'
    return `<div class="s-tools">${edit?b(r.exemption?'审核豁免':'审核名单','reviewList',r.id,'sm primary'):
      open&&due(r)&&r.manager_id?b(ico('bell')+' 催办','urgeAssign',r.id,'subtle'):''}
      ${link('查看名单','rel-hr',r.id,p.id)}${ico('right')}</div>`
  }
  function redraw(){
    const list=where(),{rows:visible,footer}=paginate(ctx,list)
    main.querySelector('.s-count').textContent=list.length
    const labels=['被评价者','部门 / 岗位',...keys.map(k=>names[k]+(k==='self'?' 1':(k==='up'?' ':' ≥')+(p.rules.relation_min?.[k]??0))),'合计 ≤'+p.rules.max_raters,'名单状态','指定人','豁免申请','操作']
    const body=visible.map(r=>tr([
      b(ico(expanded.has(r.id)?'down':'right')+'<span><b>'+e(r.name)+'</b><small>'+e(r.employee_no||r.id)+'</small></span>','relationMore',r.id,'subtle mx-name',' aria-expanded="'+expanded.has(r.id)+'"'),
      e(r.department)+'<small>'+e(r.position||'')+'</small>',...keys.map(k=>group(r,k)),closed&&!p.summary.assigned?'—':sum(r)||'—',
      badge(label(r),({review:'warn',approved:'ok',returned:'bad'})[r.review]),e(r.manager||'—'),
      r.exemption?`<span class="mx-clip" title="${e(r.exemption.reason)}">${r.exemption.state==='approved'?'豁免已通过':e(shortage(r)||r.exemption.reason)}</span>`:'—',operations(r)
    ])+(expanded.has(r.id)?`<tr class="mx-extra"><td colspan="11">${closed&&!p.summary.assigned?'历史项目未保存分组名单。':roster(expanded.get(r.id))}</td></tr>`:'')).join('')
    main.querySelector('#mx-list').innerHTML=grid(labels,body,rows.length?'未找到符合条件的名单。':'该项目暂无可核对的指定记录。','mx-rels')+footer
  }
  action('relationMore',async id=>{
    if(expanded.has(id))expanded.delete(id)
    else expanded.set(id,await request(base+'/relations/'+enc(id)))
    redraw()
  })
  action('reviewList',id=>review(ctx,buckets.get(id)))
  action('urgeAssign',id=>reminders(ctx,id?[buckets.get(id)]:where(),'assignment'))
  action('checkList',()=>{
    const list=where()
    const d=panel(ctx,'批量核对',`<div class="s-tools"><label><input type="checkbox"> 仅看未解决缺口</label></div>
      <div data-check></div><p class="s-help">请逐人审核豁免。已发卷名单不能整份退回。</p>`,open?'<button class="btn primary" data-remind>催办待指定名单</button>':'')
    const draw=()=>{
      const shown=list.filter(r=>!d.querySelector('input').checked||(!['approved','ready'].includes(r.review)&&shortage(r)))
      d.querySelector('[data-check]').innerHTML=table(['被评价者','指定人','名单状态','缺口','办理'],shown.map(r=>[person(r),e(r.manager||'—'),e(label(r)),e(shortage(r)||'—'),operations(r)]),'没有需核对的名单','keep')
      const btn=d.querySelector('[data-remind]')
      if(btn)btn.onclick=()=>reminders(ctx,shown,'assignment')
    }
    d.onchange=draw;draw()
  })
  action('relationCsv',()=>exportSummary(ctx,'relations'))
  initFilters(ctx,rows,redraw)
  ctx.mounted=redraw
  const counters=stats(`<div class="s-metric mx-complete">${ring(done,rows.length)}<div><span>指定进度</span><strong>${done}</strong> / ${rows.length} 人已提交</div></div>`,
    metric('已生效',rows.filter(r=>r.review==='approved').length,' 人'+(ready?'　待发卷 '+ready:''),'check','ok'),
    metric('待审核',rows.filter(r=>r.review==='review').length,' 人','todo','warn'),metric('待上级指定',pending.length,' 人','person'))
  const release=canRelease(p)
  return header((release?go('前往统一发卷','progress','btn primary'):go('进度看板','progress'))+b(ico('export')+' 导出汇总','relationCsv')+
    (open&&pending.length?b(ico('bell')+' 批量催办','urgeAssign','','primary'):''),
    `<span>全项目 ${p.participants.length} 人</span><span>${p.rules.central_release?'统一发卷　全部名单核准后，由 HR 统一发卷。':p.automatic_relationships?'分批发卷　达标名单提交后生效，缺额须经 HR 审核。':'分批发卷　名单核准后生效并发卷。'}</span>${go('项目详情','projects')}`)+counters+
    sec('评价关系名单'+count(rows.length),filters(ctx,Object.entries(status),'姓名、工号、部门或指定人')+b(ico('todo')+' 批量核对','checkList',null,'subtle'))+
    '<div id="mx-list"></div><div class="mx-foot">上级负责指定评价人，HR 可审核待处理名单。'+go(p.rules.central_release?'前往进度看板与发卷':'前往进度看板','progress','s-right')+'</div>'
}
