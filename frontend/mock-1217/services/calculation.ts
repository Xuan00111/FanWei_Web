import type { Action, Prototype, RecordData } from '../runtime.ts'
import { requireRole } from './preferences.ts'

const groups=['self','up','peer','down'] as const
type Group = typeof groups[number]
type Scores = Record<Group, number|null>
const rounded=(n:number)=>Math.round(n*100)/100
const average=(values:number[])=>values.length?rounded(values.reduce((sum,n)=>sum+n,0)/values.length):null

export function weighted(values:Scores, weights:RecordData) {
  let sum=0,den=0
  for (const name of groups) {
    const v=values[name]
    if (v===null || !Number.isFinite(v)) continue
    const weight=Number(weights[name] || 0)
    sum+=v*weight
    den+=weight
  }
  return den>0?rounded(sum/den):null
}

// Calculate from submitted attempts only. Never fill a missing value from
// another project/person or from the demonstration score catalogue.
export function aggregate(questions: RecordData[], tasks:RecordData[], answers:RecordData, min:number, weights:RecordData) {
  const valid=tasks.filter(t=>t.status==='已提交' && t.review==='valid' && answers[t.id])
  const counts:RecordData={valid:valid.length,total:tasks.length}
  for (const key of groups) counts[key]=valid.filter(t=>t.roleKey===key).length
  const itemCodes=[...new Set<string>(questions.map(q=>q.comp))]
  const items=itemCodes.map(code=>{
    const qs=questions.flatMap((q,i)=>q.comp===code?['Q'+(i+1)]:[])
    const scores:Scores={self:null,up:null,peer:null,down:null}
    for (const key of groups) {
      const role=valid.filter(t=>t.roleKey===key)
      const threshold=key==='peer'||key==='down'?min:1
      if (role.length<threshold) continue
      const raw=role.flatMap(t=>qs.map(id=>Number(answers[t.id]?.[id]))).filter(v=>v>=1 && v<=5)
      if (raw.length>=threshold*qs.length) scores[key]=average(raw)
    }
    const other=average([scores.up,scores.peer,scores.down].filter((v):v is number=>v!==null))
    const diff=other===null || scores.self===null?null:rounded(scores.self-other)
    const flag=diff===null || Math.abs(diff)<0.5?'':diff>0?'盲区':'被低估'
    return {code,...scores,other,diff,flag,weighted:weighted(scores,weights)}
  })
  return {groups:counts,items,other:average(items.flatMap(i=>i.other===null?[]:[i.other])),
    total:average(items.flatMap(i=>i.weighted===null?[]:[i.weighted]))}
}

export function analyze(rules:RecordData, ratings:number[], open:string[], seconds:number, length:number) {
  const dist=[5,4,3,2,1].map(n=>ratings.filter(v=>v===n).length)
  const findings:string[]=[]
  if (rules.straight?.on && ratings.length && 100*Math.max(...dist)/ratings.length>=rules.straight.pct) findings.push('直线作答')
  if (rules.fast?.on && seconds<length*rules.fast.secPerQ) findings.push('作答过快')
  if (rules.open?.on && open.some(t=>!/[a-zA-Z0-9\u3400-\u9fff]/.test(t.trim()))) findings.push('开放题待核对')
  return {dist,findings}
}

export function submitted(app:Prototype,id:string) {
  const {S,DB}=app
  const task=DB.TASKS.find((t:RecordData)=>t.id===id)
  const values=S.answers[id] || {}
  const elapsed=Math.max(0,Math.floor((Date.now()-(task.firstAction || Date.now()))/1000))
  const assessments=DB.QBANK.map((_:unknown,i:number)=>Number(values['Q'+(i+1)]))
  const open=DB.OPEN_Q.filter((o:RecordData)=>o.required || values[o.id]).map((o:RecordData)=>String(values[o.id] || ''))
  const {findings,dist}=analyze(DB.PROJECT.anomalyRule || {},assessments,open,elapsed,app.qTotal())
  task.review=findings.length?'pending':'valid'
  task.duration=elapsed
  if (findings.length) {
    S.anomalies.unshift({id:'A-'+String(S.anomalies.length+1).padStart(3,'0'),pid:S.scopeId,taskId:id,
      attempt:task.attempt,subject:task.subject,rater:task.rater,roleKey:task.roleKey,type:findings[0],
      desc:findings.join('、')+' · 本轮 '+elapsed+' 秒',cost:elapsed+' 秒',submittedAt:task.lastSave,
      t:task.lastSave,dist,suggest:'请复核后再决定是否纳入。',status:'待处理',result:''})
  }
  const report=app.repOf(S.scopeId,task.subject)
  if (report?.status==='已生成') {
    const key=S.scopeId+'|'+task.subject
    S.repLate[key] ||= {}
    S.repLate[key][task.rater+'|'+task.roleKey]=task.lastSave
  }
}

export function calculate(app:Prototype,id:string) {
  const {DB,S}=app
  const tasks=DB.TASKS.filter((t:RecordData)=>t.subject===id && t.status!=='已失效')
  const weights=DB.PROJECT.scoreRule
  const current = aggregate(DB.QBANK,tasks,S.answers,Number(DB.PROJECT.rule.minSample || 1),weights)
  const summary=current.items.filter(i=>i.other!==null).sort((a,b)=>b.other!-a.other!)
  const ai={
    strength:summary.length?'他评较高的能力项为'+app.comp(summary[0].code).name+'。':'暂无可展示的他评结果。',
    improve:summary.length>1?'建议结合具体工作场景复盘'+app.comp(summary.at(-1)!.code).name+'。':'等待更多有效评价后再复盘。',
    actions:[{t:'选一项工作与上级核对目标和交付标准',owner:'本人',due:'下次反馈前'}]
  }
  return {...current,open:[],ai,reviewing:tasks.filter((t:RecordData)=>t.review==='pending').length,
    submitted:tasks.filter((t:RecordData)=>t.status==='已提交').length}
}

function scoreTable(app:Prototype) {
  const {DB,S,esc}=app
  const p=DB.PROJECT
  const rows=p.pool.map((id:string)=>{
    const score=calculate(app,id)
    return [esc(app.uname(id)),esc(app.user(id).org),String(score.groups.total),String(score.submitted),
      String(score.reviewing),String(score.groups.valid),score.other?.toFixed(2) || '—',score.total?.toFixed(2) || '—',
      app.btn('查看明细','viewScore',id,'sm')]
  })
  return app.pageHead('计分核对','按当前项目的有效答卷试算。已提交、待复核、有效分别统计。',
    app.btn('计分规则','openScoreRule',S.scopeId)+app.btn('重新计分','runScoring',null,'primary'))+
    app.repTabs('scoring')+window.ProjUtil.pick('scoringPid',[['题本',esc(p.qbank)],['测评周期',esc(p.start+' ~ '+p.end)]])+
    '<div class="alert info">平级、下属分别达到 '+p.rule.minSample+' 份有效答卷才显示组分。缺样记为“—”，其他组按可用权重折算。报告生成后分数按版本保留。</div>'+
    '<div class="card"><h3>被评价者计分结果</h3>'+app.table(['被评价者','部门','已发','已提交','待复核','有效','他评均分','加权总分','操作'].map(label=>({label})),rows)+'</div>'
}

function readable(app:Prototype,team:boolean) {
  return (app.S.reports as RecordData[]).filter(r=>(team?r.subject!==app.S.ident:r.subject===app.S.ident) &&
    r.send==='已授权' && r.status==='已生成' && app.canView(app.S.scopeId,r.subject,team?'up':'self').ok)
}

function localResults(app:Prototype,team:boolean) {
  const {DB,S,esc}=app
  const rows=readable(app,team)
  const values=rows.flatMap(r=>DB.SCORES[r.subject]?.total==null?[]:[DB.SCORES[r.subject].total])
  const min=Math.max(3,DB.PROJECT.rule.minSample)
  const note=team?(values.length>=min?'团队均分 '+average(values)?.toFixed(2):'团队样本不足 '+min+' 人，不显示均分。'):''
  return app.pageHead(team?'下属测评结果':'报告汇总',esc(DB.PROJECT.name)+' · 仅显示已授权报告')+
    '<div class="card"><h3>当前项目 · '+rows.length+' 份</h3>'+
    (note?'<p class="mock-muted">'+note+'</p>':'')+
    (rows.length?app.table(['被评价者','部门','版本','他评均分','加权总分','操作'].map(label=>({label})),rows.map(r=>{
      const s=DB.SCORES[r.subject]
      return [esc(app.uname(r.subject)),esc(app.user(r.subject).org),'V'+r.rev,s?.other?.toFixed(2) || '—',
        s?.total?.toFixed(2) || '—',app.btn('查看报告',team?'openSubReport':'openMyReport',r.subject+'|'+S.scopeId,'sm primary')]
    })):'<div class="empty">当前没有已授权的报告</div>')+'</div>'
}

function adjustmentPreview(app:Prototype) {
  const {S,DB,esc}=app
  const base=app.pageHead('计分调整','按本项目报告快照申请复核，保留原分和申请原因。')
  const people=DB.USERS.filter((p:RecordData)=>DB.SCORES[p.id])
  if (!people.length) return base+'<div class="card"><div class="empty">本项目还没有生成报告，暂无可复核的计分记录。</div></div>'
  const uid=S.adjUid=DB.SCORES[S.adjUid]?S.adjUid:people[0].id
  const score=DB.SCORES[uid]
  const picker=people.map((p:RecordData)=>app.btn(esc(p.name),'adjPick',p.id,p.id===uid?'primary':'')).join(' ')
  const rows=score.items.map((item:RecordData,i:number)=>{
    const cells=groups.map(k=>item[k]==null?'—':'<input class="adj-in sc-in" data-input="adjPreview" type="number" '+
      'min="1" max="5" step="0.01" style="width:72px" data-code="'+esc(item.code)+'" data-key="'+k+'" value="'+item[k]+'">')
    return [esc(app.comp(item.code).name),...cells,'<span id="adj-o-'+i+'">'+(item.other ?? '—')+'</span>']
  })
  const options=score.items.map((item:RecordData)=>'<option value="'+esc(item.code)+'">'+esc(app.comp(item.code).name)+'</option>').join('')
  const labels=['自评','上级','平级','下属']
  return base+'<div class="card"><div class="toolbar">'+picker+'</div>'+
    app.table(['能力项',...labels,'他评参考值'].map(label=>({label})),rows)+
    '<div class="toolbar">'+app.btn('申请调整所选分数','adjSave',null,'primary')+'</div></div>'+
    '<div class="card"><h3>单项复核</h3><div class="toolbar"><select id="adj-one-code">'+options+
    '</select><select id="adj-one-key">'+groups.map((k,i)=>'<option value="'+k+'">'+labels[i]+'</option>').join('')+
    '</select><input type="number" min="1" max="5" step="0.01" id="adj-one-val" placeholder="拟调整分数">'+
    app.btn('申请调整该项','adjOne',null,'primary')+'</div></div>'
}
export function installCalculations(app:Prototype) {
  if (!app.S.scopeId) return
  app.route('scoring',{render:()=>scoreTable(app)})
  app.route('score-adjust',{render:()=>adjustmentPreview(app)})
  app.route('my-report',{render:()=>localResults(app,false)})
  for (const page of ['team-result','compare','sub-report']) app.route(page,{render:()=>localResults(app,true)})
  for (const page of ['history','my-history']) app.route(page,{render:()=>app.pageHead('历史对比',app.esc(app.DB.PROJECT.name))+
    '<div class="card"><div class="empty">新建项目还没有同一题本的历史快照。可切换到样例项目查看历年对比。</div></div>'})
}

export function scoreDetails(app:Prototype,cmd:Action,meta:RecordData) {
  requireRole(app,'hr')
  const {esc}=app
  const score=calculate(app,cmd.arg)
  const rows=score.items.map(i=>[esc(app.comp(i.code).name),
    ...[i.self,i.up,i.peer,i.down,i.other,i.weighted].map(n=>n?.toFixed(2) || '—')])
  const batches=meta.scores?.[app.S.scopeId] || []
  app.modal('计分明细 · '+esc(app.uname(cmd.arg)),
    '<p class="mock-counts">有效样本 '+score.groups.valid+' / '+score.groups.total+'　待复核 '+score.reviewing+'</p>'+
    app.table(['能力项','自评','上级','平级','下属','他评均分','加权分'].map(label=>({label})),rows)+
    batches.map((b:RecordData)=>'<p>试算 '+esc(b.at)+'　加权总分 '+(b.results[cmd.arg]?.toFixed(2) || '—')+'</p>').join(''),
    app.btn('关闭','closeModal'),'wide')
}

export function draftScore(app:Prototype,uid:string) {
  const result=calculate(app,uid)
  if (result.reviewing) throw Error(app.uname(uid)+' 仍有待复核的答卷。')
  if (!result.groups.valid || result.total===null) throw Error(app.uname(uid)+' 暂无满足样本要求的有效分数。')
  return result
}

export function autoReport(app:Prototype,id:string) {
  const {S,DB}=app
  const r=app.repOf(S.scopeId,id)
  if (!DB.PROJECT.autoGen || !r || r.status!=='待生成' || app.rel(id)?.status!=='approved') return
  const result=calculate(app,id)
  if (!result.groups.total || result.groups.valid!==result.groups.total || result.total===null) return
  DB.SCORES[id]=result
  Object.assign(r,{status:'已生成',send:'待授权',rev:1,source:'local',updated:app.today()+' '+app.nowTime()})
  S.repLate[S.scopeId+'|'+id]={}
  app.logAudit('生成模拟报告',app.uname(id),true,'本轮全部答卷复核通过')
}
