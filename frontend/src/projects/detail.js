import * as dom from '../shared/dom.js'
import {extend} from './deadline.js'
import {e,enc,b,link,sec,ico,select,request,day,bar,table,dialog,badge,uniq,empty} from '../shared/ui.js'
import {operationKey,catalogVersion,relationName} from '../shared/api.ts'
import {describePreset} from '../reports/readerRules.js'
import {answerExport} from '../management/answerExport.js'
import {canRelease} from './projectRelease.js'

export async function projectDetail(ctx){
  const {action,main,project,user,status}=ctx
  const base='/projects/'+enc(project)
  if(user.role==='admin' && (await request('/projects?overview=true')).some(p=>p.id===project&&p.read_only))
    return (await import('../corrections/index.js')).corrections(ctx)
  const [projects,people,banks,schedule]=await Promise.all([request('/projects'),request(base+'/progress'),request('/banks'),request(base+'/reminder-schedule')])
  const p=projects.find(v=>v.id===project)
  if(!p)return empty('当前账号无权查看此项目。')
  const bank=banks.find(v=>v.id===p.bank_id)
  const total=k=>people.reduce((a,r)=>a+(r[k]||0),0)
  const issued=people.filter(r=>r.review==='approved').length
  const active=p.status==='active',draft=p.status==='draft'
  const r=p.rules
  const labels=['草稿','已发布','评价关系指定中','作答中','已关闭']
  const step=draft?0:p.status==='closed'?4:issued?3:people.length?2:1
  const go=(text,target,style='')=>link(text,target,'',project,style)
  const ratio=(title,value,n)=>`<div><small>${title}</small><b>${value}</b>${n!=null?' / '+n:''}${n?'　'+(value/n*100).toFixed(2)+'%':''}</div>`
  const kv=pairs=>'<dl class="s-kv">'+pairs.map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('')+'</dl>'
  const copy=mode=>`<a class="btn" href="?page=projects&amp;mode=${mode}&amp;source=${enc(p.id)}">${mode==='copy'?'复制项目':'继续编辑'}</a>`
  const stateText={valid:'有效',pending:'待审核',excluded:'无效',refill:'待重填',in_progress:'填写中',not_started:'未开始'}
  const deadlines=new Map()
  async function remind(params,label){
    if(!confirm('确认催办「'+p.name+'」中'+label+'？在 '+(schedule.cooldown_hours||24)+' 小时冷却期内的任务会跳过。'))return
    const result=await request(base+'/remind'+params,'POST',undefined,{idempotencyKey:operationKey()})
    const msg='已排队 '+result.queued+' 项，跳过 '+(result.skipped||0)+' 项'
    const dest=ctx.root.querySelector('dialog[open] [role=status]')
    if(dest)dest.textContent=msg
    else dom.toast(msg)
  }
  action('allDue',()=>remind('','全部未交和待重填问卷'))
  action('byPerson',id=>remind('?subject='+enc(id),people.find(r=>r.id===id).name+' 的待交问卷'))
  action('byTask',id=>remind('?task_id='+enc(id),deadlines.get(id).label+' 的这份问卷'))
  action('personTasks',async id=>{
    const tasks=await request(base+'/progress/'+enc(id))
    const name=people.find(r=>r.id===id).name
    dialog(ctx,name+' · 回收明细',table(['评价人','关系','作答状态','截止时间','操作'],tasks.map(t=>{
      deadlines.set(t.id,{label:t.name+' 评价 '+name,end:t.end_at})
      return [e(t.name),e(relationName[t.relation]),e(stateText[t.collection_state]||status(t.status)),day(t.end_at,false,true),
        active&&t.status==='pending'?b('单项催办','byTask',t.id,'sm')+(p.can_extend?b('单卷延期','extendOne',t.id,'sm'):''):'—']
    }))+'<p role="status"></p>')
  })
  action('collection',()=>{
    const d=dialog(ctx,'回收明细',`<div class="s-row"><input type="search" placeholder="搜索被评人或部门">
      ${select('dept','筛选部门',[['','全部部门'],...uniq(people.map(v=>v.department)).map(v=>[v,v])])}
      <label><input type="checkbox"> 仅看待补交</label></div><div data-members></div><p role="status"></p>`)
    function paint(){
      const key=d.querySelector('input').value.trim(),dept=d.querySelector('select').value
      const rows=people.filter(u=>(!dept||u.department===dept)&&(u.name+u.department).includes(key)&&
        (!d.querySelector('[type=checkbox]').checked||u.outstanding>0))
      d.querySelector('[data-members]').innerHTML=table(['被评人','名单状态','已交 / 应收','有效','操作'],rows.map(u=>[
        `<div><b>${e(u.name)}</b><small>${e(u.department)}</small></div>`,e(u.review==='ready'?'待发卷':status(u.review)),u.submitted+' / '+u.assigned,u.valid,
        `<div class="s-actions">${u.assigned?b('查看明细','personTasks',u.id,'subtle'):link('评价关系','rel-hr',u.id,project)}
        ${active&&u.outstanding?b('催答卷','byPerson',u.id,'subtle'):''}${p.can_extend&&u.assigned?b('按人延期','extendPerson',u.id,'subtle'):''}</div>`
      ]))
    }
    d.oninput=paint;paint()
  })
  action('extendProject',()=>extend(ctx,p,p.name,{}))
  action('extendPerson',id=>extend(ctx,p,people.find(r=>r.id===id).name,{subject_id:id}))
  action('extendOne',id=>extend(ctx,p,deadlines.get(id).label,{task_id:id},deadlines.get(id).end))
  action('scoreInfo',()=>dialog(ctx,'计分规则',kv([['上级最少人数',1],['计分所需他评总数',r.min_other_raters],['分组最低人数',Object.entries(r.relation_min||{}).map(([k,n])=>e(relationName[k])+' '+n).join(' · ')],['同分阈值',Math.round(r.uniform_ratio*100)+'%']])+'<p class="s-help">每题按有有效分数的评价组加权，再按题目汇总。实际结果以计分核对页为准。</p>'+go('查看计分核对','scores')))
  main.addEventListener('change',({target:t})=>{
    if(t.name==='detailProject')location.assign('?page=projects&project='+enc(t.value))
  })
  const back=link('返回列表','projects','','','btn')
  return `<div class="s-strip"><div>${select('detailProject','测评项目',projects.map(x=>[x.id,x.name]),project)}
      <small>负责人　${e(p.summary.staff.join('、')||'—')}　　 ${e(project)}</small></div>
     <div class="s-right s-tools">${b('计分规则','scoreInfo')}${go('报告授权设置','rules','btn primary')}</div></div>
    <div class="s-phases">${labels.map((label,i)=>`<div class="${i<step?'past':i===step?'current':''}"><span>${i<step?ico('check'):i+1}</span>${label}</div>`).join('')}</div>
    <div class="s-totals">${ratio('已发卷 / 被评价者',issued,people.length)}${ratio('曾提交',total('ever_submitted'),total('assigned'))}
    ${ratio('当前已交',total('submitted'),total('assigned'))}${ratio('有效答卷',total('valid'),total('assigned'))}${ratio('待补交',total('outstanding'))}${b('回收明细 '+ico('right'),'collection',null,'subtle')}</div>
    <div class="s-pair"><section>${sec('基础配置',p.can_extend?b('调整测评周期','extendProject',null,'subtle'):'')}
    ${kv([['测评目的',e(p.purpose||'—')],['测评周期',day(p.start_at)+' 至 '+day(p.end_at)+'　'+badge(labels[step])],
      ['被评价者',people.length+' 人'],['题本',bank?e(bank.name+' '+catalogVersion(bank))+' · '+bank.items.length+' 题':e(p.bank_id)],
      ['能力模型',bank?.model?e(bank.model.name+' '+catalogVersion(bank.model)):'—']])}</section>
    <section>${sec('计分规则',go('计分核对','scores'))}${['up','self','peer','down'].map(k=>`<div class="s-scale-row"><span>${relationName[k]}</span>${bar(r.weights?.[k]||0)}<b>${r.weights?.[k]??0}%</b></div>`).join('')}
      <div class="s-tools">权重合计　<b>${Number(Object.values(r.weights||{}).reduce((n,x)=>n+x,0).toFixed(2))}%</b>${b('查看公式','scoreInfo',null,'subtle')}</div>
    </section></div><div class="s-pair"><section>${sec('评价人规则',go('评价关系','relations'))}
    ${kv([['分组要求',Object.entries(r.relation_min||{}).map(([k,v])=>e(relationName[k])+' '+v+' 人').join('、')],['人数上限',(r.max_raters??25)+' 人（含自评）'],['发卷方式',r.central_release?'HR 统一发卷':'按被评人分批发卷']])}</section>
    <section>${sec('报告与授权',go('报告管理','reports'))}${kv([['授权对象预设',e(describePreset(p.reader_rule,p.participants))],['开放方式',p.send_mode==='auto'?'自动开放':'手动开放'],['开放时间',day(p.open_at,false,true)]])}</section></div>
    ${sec('快捷操作')}<div class="s-row s-quick">${user.role==='admin'?go('问卷与评分','corrections'):''}${go('评价关系处理','relations')}${go('异常答卷处理','scores')}${go('进度看板','progress')}
    ${active&&total('outstanding')?b('批量催办','allDue',null,'subtle'):''}
    ${go('数据导出','export')}${go('通知与提醒','notify')}${go('组织变动及申请','changes')}
    ${answerExport(action,p.id)}<a href="/api${e(base)}/answers.csv" download>已交答卷明细（CSV）</a></div>
    <footer class="s-form-footer">${back}${active&&!p.can_extend?'<small>仅可延期已设置截止时间、未关闭且未计分的项目。</small>':''}
    <div class="s-right s-tools">${user.role==='hr'?copy('copy')+(draft?copy('edit'):''):''}
    ${draft?'':canRelease(p,people)?go('前往统一发卷','progress','btn primary'):go(active?'回收与计分':'查看计分结果','scores','btn primary')}</div></footer>`
}
