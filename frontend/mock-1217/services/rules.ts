import type { Action, Prototype, RecordData } from '../runtime.ts'
import { formatReport } from './editor.ts'

// The prototype includes commands with no agreed business rule. Model intent and
// impact separately. These records never feed the live assessment projections.
export const restricted = new Set(['dlMyReport','dlSubReport','exportReport','doExportTeamMembers',
  'exportCompare','exportComparePdf','exportHist','printWin','impDl'])
const sensitive = new Set([...restricted,'projAdvance','doReject','dropSheet','runAutoNow','saveScore',
  'restoreScore','adjSave','adjOne','doExport','doExportSel','impDel'])
export function guardUnmapped(app:Prototype, event:string) {
  if (!sensitive.has(event)) return false
  app.toast('这个入口不在当前页面的模拟范围内，操作未执行。','warn')
  return true
}

function value(id:string) {
  return (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || ''
}

type Delta = { code:string, key:string, before:number|null, after:number|null }
export function scoreDiff(items:RecordData[], input:{code:string,key:string,raw:string}[]) {
  const changes:Delta[] = []
  for (const {code,key,raw} of input) {
    const row = items.find(i=>i.code===code)
    if (!row || !['self','up','peer','down'].includes(key)) throw Error('找不到对应的能力项或评价组。')
    const before = row[key] ?? null
    const after = raw === '' ? null : Number(raw)
    if (before === after) continue
    if (before === null) throw Error('缺样项不能手工补分。')
    if (after === null || !Number.isFinite(after) || after<1 || after>5) throw Error('分数必须在 1 到 5 之间。')
    changes.push({code,key,before,after})
  }
  if (!changes.length) throw Error('没有分值变化，请先修改一项。')
  return changes
}

function proposal(app:Prototype, cmd:Action) {
  const { S,DB } = app
  const { event,id } = cmd.binding
  const pid = cmd.project!
  let subject = cmd.arg
  let impact = ''
  let reason = ''
  let changes:Delta[] = []
  if (['saveScore','restoreScore','adjOne','adjSave'].includes(event)) {
    const admin = event.startsWith('adj')
    if (!app.hasRole(admin ? 'admin' : 'hr')) throw Error('当前角色不可提出调分申请。')
    const uid = admin ? S.adjUid : cmd.arg
    const items = DB.SCORES[uid]?.items
    if (!items) throw Error('该人员没有可复核的分数。')
    subject = app.uname(uid) + ' · ' + pid
    reason = value('sc-reason')
    if (event==='restoreScore') {
      impact = '仅记录恢复申请。当前试算结果和报告版本保持不变。'
    } else {
      const inputs = event === 'adjOne'
        ? [{code:value('adj-one-code'),key:value('adj-one-key'),raw:value('adj-one-val')}]
        : [...document.querySelectorAll<HTMLInputElement>('.sc-in')].map(el => ({
          code:el.dataset.code || items[Number(el.dataset.idx)]?.code, key:el.dataset.key!, raw:el.value.trim()
        }))
      changes = scoreDiff(items,inputs)
      const groups:Record<string,string>={self:'自评',up:'上级',peer:'平级',down:'下属'}
      impact = changes.map(c=>c.code+' · '+ groups[c.key] + '　' + c.before + ' → ' + c.after).join('\n')
    }
  } else if (event === 'projAdvance') {
    const project = S.projects.find((p:RecordData)=>p.id===pid)
    if (!project) throw Error('找不到该项目。')
    subject = project.name
    impact = '当前为「'+project.status+'」。需核对评价名单、已发任务、未处理异常和报告授权，不会跳过审核。'
  } else if (event === 'doReject') {
    const relation = app.rel(cmd.arg)
    if (!relation) throw Error('未找到评价关系。')
    subject = app.uname(cmd.arg) + ' · ' + pid
    reason = value('audit-note')
    const tasks = DB.TASKS.filter((t:RecordData)=>(t.pid||DB.PROJECT.id)===pid && t.subject===cmd.arg)
    impact = '保留当前关系和已发任务。共 ' + tasks.length + ' 份，其中已交 ' +
      tasks.filter((t:RecordData)=>t.status==='已提交').length+' 份。'
  } else if (event === 'dropSheet') {
    const sheet = S.anomalies[cmd.arg]
    if (!sheet || sheet.status!=='待处理') throw Error('该答卷已处理或无法找到。')
    subject = sheet.id || '异常卷 ' + (Number(cmd.arg)+1)
    impact = '建议判为无效。原卷、已交状态、计分批次均保留，等待复核后决定。'
  } else if (event === 'impDel') {
    const row = S.importLogs.find((r:RecordData)=>r.id===cmd.arg)
    if (!row) throw Error('找不到这份档案。')
    subject = row.file + ' · ' + row.id
    impact = '仅记录删除申请。归档记录与材料保留，未执行删除。'
  } else if (id === 'B507' || id === 'B508') {
    subject = Array.from(cmd.el.closest('tr')?.cells || []).slice(0,3).map(c=>c.textContent).join(' · ')
    impact = '项目 ' + pid + ' 的名单快照和既有任务保持不变。'
  } else if (id === 'B334') {
    subject = app.uname(S.params.subject || 'u2') + ' · ' + (S.editSec || 'strength')
    impact = '仅记录候选版本，不替换已保存正文。\n' + (cmd.el.dataset.sample || '')
  } else throw Error('该操作的规则尚未确认。')
  return {subject,impact,changes,reason}
}

export function pending(app:Prototype, cmd:Action, meta:RecordData) {
  const {binding:b,project} = cmd
  const {esc} = app
  if (restricted.has(b.event) || b.event === 'doExport' || b.event === 'doExportSel') {
    const mixed = b.event==='doExportSel' && app.S.ex?.kinds?.raw
    const msg = mixed ? '选中内容包含个人报告，本次没有生成文件。取消勾选「360个人报告」后，可单独导出模拟元数据。' :
      '目前仅供页面查阅。下载、打印和对外导出的范围待确认，未生成文件。'
    app.modal('暂未开放', '<p>'+esc(msg)+'</p><p class="mock-muted">'+b.id+'　'+esc(b.title)+'</p>',
      app.btn('知道了','closeModal',null,'primary'),'narrow')
    cmd.result = '规则待确认，未触发下载'
    return
  }
  if (b.event === 'runAutoNow') {
    const due = app.reportsOf(project!).filter(r=>r.status==='已生成' && r.send!=='已授权' &&
      !r.autoOff && app.authDue(project!,r.subject))
    app.modal('到点授权预览', '<p>按样例日期 '+esc(app.today())+' 检查，共 '+due.length+' 份待核对。</p>'+
      '<p>'+esc(due.map(r=>app.uname(r.subject)).join('、'))+'</p>'+
      '<div class="mock-note">仅预览。未变更阅读权限，也未发送通知。</div>',app.btn('关闭','closeModal'))
    cmd.result = '只读预览 · '+due.length+' 份'
    return
  }
  if (!cmd.confirmed) {
    const draft = cmd.draft = proposal(app,cmd)
    cmd.prompt = {title:'待确认 · '+esc(b.title),button:'保存模拟申请',field:'申请原因',initial:draft.reason,
      body:'<b>'+esc(draft.subject)+'</b><div class="mock-preview">'+esc(draft.impact)+'</div>'+
        '<p class="mock-muted">申请只保存在本机，原记录保持不变。可在「本地模拟」的待确认记录里查看或撤回。</p>'}
    return
  }
  if (!cmd.input || !cmd.draft) throw Error('请补充申请原因。')
  const actor = app.S.ident
  const rows = meta.proposals || []
  const {subject,impact,changes} = cmd.draft
  if (rows.some((r:RecordData)=>r.actor===actor && r.subject===subject && r.id===b.id && r.impact===impact && !r.withdrawn)) {
    throw Error('本机已有相同申请，可在「本地模拟」中查看。')
  }
  meta.proposals = [{ref:crypto.randomUUID(),id:b.id,actor,title:b.title,project,subject,impact,changes,
    at:app.today()+' '+app.nowTime(),reason:cmd.input},...rows]
  app.logAudit('保存模拟申请 · '+b.title,subject,true,cmd.input)
  cmd.result = '已记录申请，未修改业务数据'
  app.toast(cmd.result,'ok')
  app.render()
}

export function refreshRules(app:Prototype, meta:RecordData) {
  const {route,ident} = app.S
  const rename:Record<string,string> = {
    adjOne:'申请调整该项',adjSave:'申请调整所选分数',saveScore:'申请调分',restoreScore:'申请恢复系统计分',
    dropSheet:'申请判无效',runAutoNow:'预览到点授权',projAdvance:'核对项目状态'
  }
  for (const el of document.querySelectorAll<HTMLElement>('.main [data-act],#modal-root [data-act]')) {
    const evt = el.dataset.act!
    if (rename[evt]) el.textContent = rename[evt]
    if (restricted.has(evt)) el.title = '仅供查看，暂未开放导出'
    if (evt==='impDel' && app.S.importLogs?.find((r:RecordData)=>r.id===el.dataset.arg)?.kind!=='数据结果') {
      el.textContent = '申请删除'
    }
  }
  if (route==='score-adjust' || (route==='report-edit' && app.S.editTab==='score')) {
    const sub = document.querySelector('.page-head .sub')
    if (sub && route==='score-adjust' && !app.S.scopeId) sub.textContent = '超级管理员专用 · 试算与申请'
    const warn = document.querySelector('.main .alert.warn')
    if (warn) warn.textContent = '仅供试算。申请须填写原因并保留原分，未复核前不会改动得分和已发布报告。'
  }
  if (route==='org-sync') {
    for (const row of document.querySelectorAll<HTMLTableRowElement>('.main tr:has([data-act="noop"])')) {
      const key = Array.from(row.cells).slice(0,3).map(c=>c.textContent).join(' · ')
      const pending = meta.proposals?.find((r:RecordData)=>!r.withdrawn && r.actor===ident && r.subject===key)
      if (pending) row.cells[row.cells.length-1].textContent = pending.title+' · 待确认'
    }
  }
}

// Keep the report layout and its own close button without the prototype's
// automatic print script or the simulated "download succeeded" message.
export function reportReader(app:Prototype) {
  return (id:string, viewer:string, cid?:string) => {
    if (!app.canView(cid,id,viewer).ok) return false
    const cycle = cid && window.Hist?.cycle(cid)
    const score = cycle ? window.Hist.scFor(id,cid!) : app.DB.SCORES[id]
    if (!score) {
      app.toast('本期暂无可查阅的报告。','warn')
      return true
    }
    const body = window.ReportView(app.user(id),score,viewer,cycle || undefined)
    const template = document.createElement('template')
    template.innerHTML = body
    if (!cycle || cid===app.DB.PROJECT.id) formatReport(template.content,app.repOf(app.DB.PROJECT.id,id)?.templateSpec)
    template.content.querySelectorAll('[data-act="exportReport"],[data-act="dlSubReport"]').forEach(b=>b.remove())
    const notice = template.content.querySelector('.alert.info')
    if (notice) notice.textContent = '本地模拟 · 仅供授权读者查阅，暂未开放下载和打印。'
    const win = window.open('','_blank')
    if (!win) {
      const container = document.createElement('div')
      container.append(template.content)
      app.modal('报告预览 · '+app.esc(app.uname(id)),container.innerHTML,app.btn('关闭','closeModal'),'wide')
      return true
    }
    const doc = win.document
    doc.title = '报告预览 · '+app.uname(id)
    for (const style of document.querySelectorAll('style,link[rel="stylesheet"]')) doc.head.append(style.cloneNode(true))
    doc.body.innerHTML = '<main style="max-width:1060px;margin:24px auto;padding:0 18px"><button class="btn" data-act="closeWin">关闭报告</button><span class="mock-muted">　仅供查阅，下载与打印未开放</span></main>'
    doc.querySelector('main')!.append(template.content)
    doc.addEventListener('click', ev => {
      const button = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')
      if (button?.dataset.act==='closeWin') win.close()
      if (button?.dataset.act==='scrollSec') doc.getElementById(button.dataset.arg!)?.scrollIntoView()
    })
    return true
  }
}
