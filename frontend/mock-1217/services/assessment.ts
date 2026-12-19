import type { Action, Prototype, RecordData } from '../runtime.ts'
import { autoReport, submitted } from './calculation.ts'

export type Answer = string | number
export type Task = {
  id: string, rater: string, subject: string, roleKey: string, pid?: string,
  status: string, attempt?: number, revision?: number, answered: number,
  lastSave: string, receipt?: string, started?: boolean, deadline?: string, role?: string
  firstAction?:number, review?:string
}
export type Responses = Record<string, Answer>
export type Relation = {
  subject: string, by: string, status: string, pid?: string,
  up: string[], peer: string[], down: string[], rule?: {max:number}
}

export function saveAnswers(task: Task, user: string, answers: Responses, required: string[], submit: boolean, time: string) {
  if (task.rater !== user) throw Error('只能保存本人收到的问卷。')
  if (task.status === '已提交') throw Error('已提交的问卷不能再次修改。')
  if (submit && required.some(id => answers[id] == null || String(answers[id]).trim() === '')) {
    throw Error('请先完成所有必答题。')
  }
  task.started = true
  task.attempt ??= 1
  task.revision = (task.revision ?? 0) + 1
  task.lastSave = time
  task.answered = Object.values(answers).filter(value => String(value ?? '').trim()).length
  task.status = submit ? '已提交' : '进行中'
  if (submit) task.receipt = ['mock', task.id, task.attempt].join(':')
  return { task_id: task.id, attempt: task.attempt, revision: task.revision, submit, answered_count: task.answered }
}

export function issueInvitations(tasks: Task[], relation: Relation, project: RecordData, roles: Record<string, string>) {
  const pid = relation.pid || project.id
  const groups = { self: [relation.subject], up: relation.up, peer: relation.peer, down: relation.down }
  let created = 0
  for (const [roleKey, people] of Object.entries(groups)) for (const rater of people) {
    if (tasks.some(t => t.rater === rater && t.subject === relation.subject && t.roleKey === roleKey &&
      (t.pid || project.id) === pid)) continue
    const key = [pid, relation.subject, roleKey, rater].join('-')
    tasks.push({ id: 'mock-' + key, pid, subject: relation.subject, rater, roleKey, role: roles[roleKey],
      lastSave: '', answered: 0, status: '未开始', deadline: project.end, attempt: 1, revision: 0 })
    created++
  }
  return created
}

export function checkRoster(r: Relation, user: string, limit: number) {
  if (user !== r.by || !['draft','rejected'].includes(r.status)) throw Error('当前名单不可编辑。')
  const list = [r.subject, ...r.up, ...r.peer, ...r.down]
  if (list.length !== new Set(list).size) throw Error('评价人重复，请检查各组名单。')
  if (list.length > limit) throw Error('评价人数量超过项目上限，请先调整名单。')
}

const draft = ['answer','mAnswer','openInput','mOpenInput','saveDraft','mSaveDraft']
const submit = ['submitSurvey','mSubmit']
const open = ['openSurvey','mOpenSurvey']
const relationWrites = ['submitRel','mSubmitRel','applyExempt','mApplyExempt','saveRel','mSaveRel']
export function taskFor(app: Prototype, id: string): Task {
  const task = (app.DB.TASKS as Task[]).find(t => t.id === id)
  if (!task || task.rater !== app.S.ident || task.status === '已失效') throw Error('问卷不存在或已不在当前账号的任务中。')
  return task
}

export function beforeAssessment(app: Prototype, cmd: Action) {
  const { event } = cmd.binding
  if ([...draft, ...submit, ...open].includes(event)) {
    const task = taskFor(app, cmd.arg.split('|')[0])
    if (task.status === '已提交' && !open.includes(event)) throw Error('问卷已提交，无法继续修改。')
    if (app.cycleState(task.pid) !== 'open' && !open.includes(event)) throw Error('当前不在作答周期内。')
  }
  if (relationWrites.includes(event)) {
    const r = app.rel(cmd.arg) as Relation | null
    if (!r) throw Error('找不到被评价人。')
    checkRoster(r, app.S.ident, r.rule?.max ?? app.DB.PROJECT.rule.max)
  }
  if (['approveExempt','rejectExempt'].includes(event) && app.rel(cmd.arg)?.status !== 'exempt') {
    throw Error('这份申请已经处理过，请重新查看名单。')
  }
  if (['keepSheet','doReturnSheet'].includes(event) && app.S.anomalies[cmd.arg]?.status !== '待处理') {
    throw Error('这份异常答卷已经处理过。')
  }
}

// Both renderers still own their validation and confirmation UI. This reducer
// runs only on a valid save, or inside the final confirmation callback.
export function afterAssessment(app: Prototype, cmd: Action, meta: RecordData) {
  const { S, DB } = app
  const { event, page } = cmd.binding
  const [id] = cmd.arg.split('|')
  if (event === 'readAll') {
    for (const m of app.inbox()) S.read[m.id] = true
    return '已读 ' + app.inbox().length + ' 条'
  }
  if (event === 'msgGo') S.read[id] = true
  if (page === 'm-msg') {
    const act = event === 'mOpenAssign' ? 'openAssign' : 'openSurvey'
    const message = app.inbox().find(m => m.arg === id && m.act === act)
    if (message) S.read[message.id] = true
  }
  if (open.includes(event)) {
    const task = taskFor(app, id)
    if (app.cycleState(task.pid) === 'open' && task.status !== '已提交') {
      task.started = true
      task.firstAction ??= Date.now()
      task.attempt ??= 1
    }
  }
  if (draft.includes(event) || submit.includes(event)) {
    const task = taskFor(app, id)
    const done = submit.includes(event)
    // The original confirmation has already changed status in the renderer.
    const current = { ...task, status: done ? '进行中' : task.status }
    const keys = [...app.questions(), ...DB.OPEN_Q.filter((q: RecordData) => q.required)].map(q => q.id)
    const state = saveAnswers(current, S.ident, S.answers[id] || {}, keys, done, app.today() + ' ' + app.nowTime().slice(0, 5))
    Object.assign(task, current)
    task.firstAction ??= Date.now()
    if (S.scopeId && done) {
      submitted(app,id)
      autoReport(app,task.subject)
    }
    const row = DB.RATER_PROGRESS[task.subject]?.find((x: RecordData) => x.uid === task.rater && x.roleKey === task.roleKey)
    if (row) row.status = done ? '已完成' : '进行中'
    return (done ? '已交卷' : '已暂存') + ' · ' + state.answered_count + ' 题 · 版本 ' + state.revision
  }
  if (relationWrites.includes(event) || ['approveExempt','rejectExempt','doReplace'].includes(event)) {
    const r = app.rel(id) as Relation
    const key = (r.pid || DB.PROJECT.id) + '/' + id
    const version = (meta.relations?.[key]?.version ?? 0) + 1
    meta.relations = { ...meta.relations, [key]: { version, status: r.status } }
    if (r.status === 'approved') {
      const n = issueInvitations(DB.TASKS, r, DB.PROJECT, DB.ROLE_NAME)
      if (n) S.notifyLogs.unshift({ t: app.today() + ' ' + app.nowTime(), type:'系统自动', tpl:'模拟作答邀请',
        target: app.uname(id), channel:'本地模拟', ok:n, fail:0 })
    }
    return '名单版本 ' + version + ' · ' + (1 + r.up.length + r.peer.length + r.down.length) + ' 人'
  }
  if (event==='keepSheet' && S.scopeId) {
    const review=S.anomalies[id]
    const task=DB.TASKS.find((t:Task)=>t.id===review.taskId && t.attempt===review.attempt)
    if (!task || task.review!=='pending') throw Error('此卷已重新发放，请检查当前轮次。')
    task.review='valid'
    autoReport(app,task.subject)
    app.render()
  }
  if (event === 'doReturnSheet') {
    const row = S.anomalies[id]
    const task = DB.TASKS.find((t: Task) => row.taskId ? t.id===row.taskId : t.id === row.id ||
      (t.rater === row.rater && t.subject === row.subject && (t.pid || DB.PROJECT.id) === (row.pid || DB.PROJECT.id)))
    if (row.taskId && (!task || task.attempt!==row.attempt || task.review!=='pending')) throw Error('当前答卷轮次不匹配。')
    if (!task && row.rater && row.subject) {
      DB.TASKS.push({ id:'redo-' + row.id, rater:row.rater, subject:row.subject, roleKey:row.roleKey,
        pid:row.pid || DB.PROJECT.id, role:DB.ROLE_NAME[row.roleKey], deadline:DB.PROJECT.end,
        status:'未开始', answered:0, lastSave:'', attempt:2, revision:0 })
    } else if (task && task.status === '已提交') {
      const key=(task.pid || DB.PROJECT.id)+'|'+task.id+'|'+(task.attempt || 1)
      meta.returned={...meta.returned,[key]:{receipt:task.receipt,answers:structuredClone(S.answers[task.id] || {}),note:row.note}}
      task.attempt = (task.attempt ?? 1) + 1
      Object.assign(task, { status: '未开始', answered: 0, started: false, revision: 0, lastSave: '' })
      delete task.receipt
      delete task.firstAction
      delete task.review
      S.answers[task.id] = {}
    }
  }
}
