import type { Action, Prototype, RecordData } from '../runtime.ts'
import { calculate } from './calculation.ts'
import { templateSnapshot } from './editor.ts'

export function projectId(app: Prototype, cmd: Action) {
  const { page, event } = cmd.binding
  const s = app.S
  if (['saveProjCycle','saveAnomalyRule','projCycle','openProject','projAdvance','runAutoNow','urgeAllProj'].includes(event)) return cmd.arg
  return ({ 'project-detail': s.params.id, progress:s.progPid, notify:s.notifyPid, 'report-list':s.repPid,
    'report-edit':s.repPid, 'rel-hr':s.relPid, scoring:s.scoringPid, anomaly:s.anomPid,
    'score-rule':s.projId, 'send-setting':s.projId } as RecordData)[page] || app.DB.PROJECT.id
}

export function validateWizard(wizard: RecordData, banks: RecordData[], models: RecordData[]) {
  const bank = banks.find(q => q.id === wizard.qbankId)
  if (!bank?.on || !bank.qbank.length) throw Error('请选择已启用且有量表题的题本。')
  if (!models.some(m => m.id === bank.modelId && m.on)) throw Error('该题本所用的能力模型已停用。')
  if (!wizard.name.trim() || !wizard.start || !wizard.end || wizard.end < wizard.start) throw Error('请检查项目名称和测评周期。')
  if (['self','up','peer','down'].reduce((sum,key) => sum + Number(wizard.scoreRule[key]), 0) !== 100) {
    throw Error('计分权重合计必须为 100%。')
  }
}

export function beforeProject(app: Prototype, cmd: Action) {
  const { DB, S } = app
  const { event } = cmd.binding
  if (event === 'wizDone') {
    validateWizard(S.wiz, DB.QBANKS, DB.MODELS)
    if (S.wiz.draftId && !S.projects.some((p:RecordData) => p.id === S.wiz.draftId && p.status === '草稿')) {
      throw Error('此草稿已发布，请返回项目列表。')
    }
  }
  if (event === 'saveProjCycle') {
    const pr = S.projects.find((p:RecordData) => p.id === cmd.arg)
    if (!pr) throw Error('找不到项目，请重新选择。')
    const start = (document.getElementById('cy-start') as HTMLInputElement).value
    const end = (document.getElementById('cy-end') as HTMLInputElement).value
    if (!start || !end || end < start) throw Error('请检查开始和结束日期。')
  }
  if (event === 'okBtn.onclick' && !cmd.channel?.length) throw Error('请至少选择一个催办渠道。')
  if ((event === 'doBatchGen' || event === 'batchGen') && !app.reportsOf(cmd.project!).some(r => r.status === '待生成')) {
    throw Error('本项目没有待生成的报告。')
  }
}

export function afterProject(app: Prototype, cmd: Action, meta: RecordData) {
  const { DB, S } = app
  const { event } = cmd.binding
  const pid = cmd.project!
  if (event === 'wizDone' || event === 'wizDraft') {
    const published = event === 'wizDone'
    const id = published ? S.wizDoneId : S.wizDraftId
    const pr = S.projects.find((p:RecordData) => p.id === id)
    if (!pr || !pr.name) throw Error('未生成项目记录，请重新检查配置。')
    pr.templates = structuredClone(S.wiz.tpls)
    return (published ? '预检通过，已模拟发布' : '草稿已保留，未发布') + ' · ' + pr.subjects + ' 人'
  }
  if (event === 'saveProjCycle') {
    const p = S.projects.find((r: RecordData) => r.id === pid)
    if (p.wiz) Object.assign(p.wiz, { start: p.start, end: p.end })
    if (meta.spaces?.[pid]) {
      const snap=meta.spaces[pid].database
      snap.PROJECT.end=p.end
      for (const task of snap.TASKS) if (!['已提交','已失效'].includes(task.status)) task.deadline=p.end
    }
    for (const t of DB.TASKS) if ((t.pid || DB.PROJECT.id) === pid && !['已提交','已失效'].includes(t.status)) t.deadline = p.end
    return p.start + ' 至 ' + p.end
  }
  if (event === 'okBtn.onclick' || event === 'urgeOne') {
    const record = S.notifyLogs[0]
    const delivery = { channels: cmd.channel || ['OA待办','企业邮件'], note: cmd.note || '', project: pid, scope: cmd.origin || event }
    if (record) Object.assign(record, delivery)
    meta.reminders = [delivery, ...(meta.reminders || [])].slice(0, 80)
    return delivery.channels.join('、') + ' · 仅写入模拟记录'
  }
  if (event === 'togglePolicy') {
    const policy = { ...meta.policies?.[pid], [cmd.arg]: (cmd.el as HTMLInputElement).checked }
    meta.policies = { ...meta.policies, [pid]:policy }
    return policy[cmd.arg] ? '已启用' : '已停用'
  }
  if (event === 'runScoring') {
    const weights = window.ScoreRule.of(pid)
    const results = S.scopeId ? Object.fromEntries(DB.PROJECT.pool.map((uid:string)=>[uid,calculate(app,uid).total]))
      : Object.fromEntries(Object.entries(DB.SCORES as Record<string,RecordData>)
        .filter(([,sc]) => Array.isArray(sc.items))
        .map(([uid,sc]) => [uid,window.ScoreRule.total(sc,weights)]))
    const batch = { at:app.nowTime(), weights:{...weights}, results }
    meta.scores = { ...meta.scores, [pid]: [batch, ...(meta.scores?.[pid] || [])].slice(0, 12) }
    return '本地试算 ' + Object.keys(results).length + ' 人'
  }
  if (['genOne','genReport','updReport','fallbackTpl','doBatchGen','doPublish','toggleGrant','pubOne','saveEdit'].includes(event)) {
    const reports = app.reportsOf(pid)
    if (['genOne','genReport','fallbackTpl'].includes(event)) {
      const record=app.repOf(pid,cmd.arg)
      if (record?.status==='已生成') record.templateSpec=templateSnapshot(meta)
    }
    if (event === 'fallbackTpl') {
      const r = app.repOf(pid, cmd.arg)
      if (r) r.source = 'template'
    }
    if (event === 'saveEdit') {
      const r = app.repOf(pid, cmd.arg)
      if (r) r.rev = (r.rev || 1) + 1
    }
    return reports.filter(r => r.status === '已生成').length + ' 份已生成 · ' + reports.filter(r => r.send === '已授权').length + ' 份已授权'
  }
}
