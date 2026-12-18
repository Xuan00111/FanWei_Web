import type { Action, Prototype, RecordData } from '../runtime.ts'
import { field, requireRole } from './preferences.ts'

function allowed(app:Prototype,uid:string) {
  return uid === app.S.ident || app.DB.MGR[uid]===app.S.ident
}

export function developmentPicker(app:Prototype) {
  const {S, DB} = app
  const current = S.params.subject || S.ident
  const users = DB.USERS.filter((u:RecordData)=>allowed(app,u.id))
  const head = document.querySelector('.main .page-head .actions')
  if (head && users.length>1) {
    const picker = document.createElement('select')
    picker.setAttribute('aria-label','发展计划人员')
    for (const u of users) picker.add(new Option(u.name+(u.id===S.ident?'（本人）':'（直属下属）'),u.id,false,u.id===current))
    picker.onchange=()=>app.go('idp',{subject:picker.value})
    head.prepend(picker)
  }
  const note = document.querySelector('.main .alert.info')
  if (note) note.insertAdjacentHTML('beforeend','<div class="mock-muted">本机只保留材料名称、大小和添加人，不保存文件正文。</div>')
}

export function progress(plan:RecordData) {
  if (!plan?.made) return
  const actions = plan.goals.flatMap((g:RecordData)=>g.actions)
  const completed = actions.filter((a:RecordData)=>a.done).length
  plan.progress = actions.length ? Math.round(100*completed/actions.length) : 0
  plan.status = !completed ? '未开始' : completed===actions.length?'已完成':'进行中'
}

export function development(app:Prototype,cmd:Action,original:()=>void) {
  const {S,DB} = app
  const {event} = cmd.binding
  const uid = S.params.subject || S.ident
  const [target,id] = cmd.arg.split('|')
  const data=DB.IDP[uid]
  if (!data || !allowed(app,uid) || (['saveGoal','toggleAction','saveFeedback','viewPlan','savePlan'].includes(event) &&
    target!==uid)) throw Error('仅本人或直属上级可查看和维护此计划。')
  if (event==='addPlan') S.planPendingFile=null
  if (['planFile','fbFile','idpFile'].includes(event)) {
    const input = cmd.el as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    if (!/\.(docx?|xlsx?|pdf)$/i.test(file.name) || !file.size || file.size>20*1024*1024) {
      input.value=''
      throw Error('请选择 20 MB 以内的非空 Word、Excel 或 PDF 样例。')
    }
  }
  const cycle = event==='savePlan' ? field('p-cid') : id
  const getPlan = ()=>data.plans.find((p:RecordData)=>p.cid===cycle)
  if (event==='savePlan' && getPlan()?.made && document.querySelector<HTMLInputElement>('[name=p-made]:checked')?.value==='0') {
    throw Error('本期已有计划，不能通过“不制订”清空原有记录。')
  }
  if (event==='idpFileDel' && !cmd.confirmed) {
    app.confirm('移除材料记录','只从当前计划或反馈移除这条记录。','移除',original)
    return
  }
  original()
  if (['saveGoal','savePlan','toggleAction'].includes(event)) {
    if (document.getElementById('p-cid') || document.getElementById('g-name')) return
    const plan = getPlan()
    if (plan) {
      plan.revision=(plan.revision||0)+1
      progress(plan)
    }
    app.logAudit('更新发展计划',app.uname(uid)+' · '+cycle,false,plan?.made ? plan.progress+'%' : '本期不制订')
    app.render()
  }
  if (event==='idpFileDel') app.logAudit('移除材料记录',app.uname(uid),true)
}

export function team(app:Prototype,cmd:Action,original:()=>void) {
  requireRole(app,'up','hr')
  const { S }=app
  if (cmd.binding.event==='teamCidSel') {
    if (!window.Hist.cycle(cmd.arg)) throw Error('未找到该期次。')
  } else {
    const scope = app.canView(S.tr?.cid,cmd.arg,'up')
    if (!scope.ok) throw Error(scope.why)
    if (S.cmp?.multi) S.cmp.multi=S.cmp.multi.filter((id:string)=>app.canView(S.tr?.cid,id,'up').ok)
  }
  original()
}

export function archive(app:Prototype,cmd:Action,original:()=>void) {
  requireRole(app,'hr','admin')
  const st=app.S.imp
  if (cmd.binding.event==='impDoReport') {
    if (!st?.file || !/\.(docx?|pdf)$/i.test(st.file.name) || !st.file.size) throw Error('请先选择 Word 或 PDF 样例。')
    if (!st.subject || !st.project.trim()) throw Error('请选择关联人员并填写外部项目名称。')
    const preview = (st.preview || []).slice(0,40).map((s:string)=>s.slice(0,400))
    // Leave the selected file in the user's file system. The archive models
    // its association and an optional excerpt, never a downloadable binary.
    const demo=!st.raw && !preview.length
    original()
    const row = app.S.importLogs[0]
    if (!row || row.kind!=='测评报告') throw Error('未生成报告记录。')
    delete row.raw
    row.preview=demo?['演示报告样例','发展方向　明确任务交接标准，按月复盘。','建议行动　每两周开展一次团队反馈。']:preview
    row.demo=demo
    row.owner=app.S.ident
    row.revision=1
    app.render()
    return
  }
  const entry = app.S.importLogs?.find((r:RecordData)=>r.id===cmd.arg && r.kind==='测评报告')
  if (!entry) throw Error('找不到这份外部报告。')
  const {esc}=app
  app.modal('外部归档 · '+esc(entry.target),'<p><b>'+esc(entry.project)+'</b></p><p>'+esc(entry.file)+' · '+
    esc(entry.t)+'</p><div class="mock-preview">'+esc((entry.preview || []).join('\n') || '仅保存归档信息，无正文摘录。')+
    '</div><p class="mock-muted">本地模拟不保存原文件。DOCX 最多展示前 40 段摘录，PDF 与 DOC 只提供归档信息。</p>',
    app.btn('关闭','closeModal')+app.btn('下载','impDl',entry.id,'primary'),'wide')
}

export function archiveFields(app:Prototype) {
  for (const btn of document.querySelectorAll<HTMLElement>('[data-act="impDel"]')) {
    const r=app.S.importLogs.find((r:RecordData)=>r.id===btn.dataset.arg)
    const label=btn.parentElement?.querySelector('span')
    if (!label || r?.kind!=='测评报告') continue
    label.outerHTML=app.btn('查看','impView',r.id,'sm')
  }
  if (app.S.imp?.kind==='report') {
    const note = document.querySelector('.main .alert.info')
    if (note) note.textContent='本机归档只保存关联信息和 DOCX 正文摘录，PDF、DOC 不保存正文。请使用虚构样例。'
  }
}
