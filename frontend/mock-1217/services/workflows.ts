import type { Action, Prototype, RecordData } from '../runtime.ts'
import { beforeAssessment, afterAssessment } from './assessment.ts'
import { beforeProject, afterProject } from './project.ts'
import { saveAccess, exportAudit, importPreview, showImportDetail } from './admin.ts'
import { batchPicker, batchGenerate, showScores, editContent, preserveEdition } from './reports.ts'

// Keep baseline validation, editors, charts and page transitions. Substitute
// reducers where a baseline control used to display only a success toast.
export function applyAction(app: Prototype, cmd: Action, metadata: RecordData, original: () => void) {
  const { event } = cmd.binding
  beforeAssessment(app,cmd)
  beforeProject(app,cmd)
  if (event === 'saveUser') return saveAccess(app,cmd.arg,metadata)
  if (event === 'doBatchGen') return batchGenerate(app,cmd.project!)
  if (event === 'viewScore') return showScores(app,cmd,metadata,original)
  if (event === 'saveEdit') return editContent(app,cmd,original)
  if (event === 'updReport') preserveEdition(app,cmd,metadata)
  if (event === 'wizDone') {
    // The baseline temporarily shares one template array. Keep project settings isolated.
    const templates = app.DB.NOTIFY_TPL
    try { original() } finally { app.DB.NOTIFY_TPL = templates }
    return
  }
  if (event === 'exportAudit') return exportAudit(app)
  if (event === 'togglePolicy') {
    app.logAudit('修改模拟提醒策略',cmd.project + ' · 第 ' + (Number(cmd.arg)+1) + ' 项')
    app.toast((cmd.el as HTMLInputElement).checked ? '已启用本项目的提醒' : '已暂停本项目的提醒','ok')
    return
  }
  if (event === 'runScoring' && cmd.confirmed) {
    app.logAudit('本地模拟计分',cmd.project!)
    app.toast('已按当前项目权重试算，历史报告保持不变。','ok')
    return
  }
  if (event === 'syncNow' && cmd.confirmed) {
    metadata.lastSync = app.today() + ' ' + app.nowTime()
    app.logAudit('模拟组织同步','内置演示名册')
    app.toast('已读取内置组织差异样例，没有访问外部系统。','ok')
    app.go('org-sync')
    return
  }
  if (event === 'impDoData') {
    const preview = importPreview()
    const previous = app.S.importLogs?.[0]
    original()
    const current = app.S.importLogs?.[0]
    if (current && previous !== current && current.kind === '数据结果') current.details = preview
    return
  }
  if (event === 'saveProjCycle') {
    // The old editor changed every task. Preserve deadlines of other projects.
    const deadlines = app.DB.TASKS.map((t:RecordData) => t.deadline)
    original()
    app.DB.TASKS.forEach((t:RecordData,i:number) => {
      if ((t.pid || app.DB.PROJECT.id) !== cmd.arg) t.deadline = deadlines[i]
    })
    return
  }
  original()
  if (event === 'batchGen') batchPicker(app,cmd.project!)
  if (event === 'impDetail') showImportDetail(app,cmd.arg)
  if (event === 'auditKw') {
    const field = document.querySelector<HTMLInputElement>('[data-input="auditKw"]')
    field?.focus()
    field?.setSelectionRange(cmd.arg.length,cmd.arg.length)
  }
}

export function finishAction(app: Prototype, cmd: Action, metadata: RecordData) {
  const assessment = afterAssessment(app,cmd,metadata)
  const project = afterProject(app,cmd,metadata)
  return assessment || project || ''
}
