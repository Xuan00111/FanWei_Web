import type { Action, Prototype, RecordData } from '../runtime.ts'
import { field } from './preferences.ts'

// Keep samples consistent even when somebody opens a bookmarked demo page
// directly. This is a UI simulation only. It is not an authorization boundary.
const admin=new Set(['users','user-detail','roles','score-adjust'])
const staff=new Set(['org','org-sync','audit','settings','model','model-import','qbank',
  'qbank-import','qbank-preview','report-tpl','ninebox'])
const hr=new Set(['project','project-detail','score-rule','send-setting','rel-hr','progress','notify',
  'anomaly','scoring','report-list','report-view','report-edit','export','import'])
const managers=new Set(['team-result','compare','history','sub-report'])

export function available(app:Prototype,page:string) {
  if (admin.has(page)) return app.hasRole('admin')
  if (hr.has(page)) return app.hasRole('hr')
  if (staff.has(page)) return app.hasRole('admin') || app.hasRole('hr')
  if (managers.has(page)) return app.hasRole('up') || app.hasRole('hr') || page==='sub-report'
  return true
}

export function limitPage(app:Prototype) {
  const {route,params}=app.S
  const container=document.querySelector('.main')
  if (!container) return false
  const preview=route==='sub-report' && !app.hasRole('hr')
  const current=route==='assign' && params.subject && !app.hasRole('hr')
  if (available(app,route) &&
    (!preview || (params.subject && app.canView(params.cid,params.subject,'up').ok)) &&
    (!current || app.rel(params.subject)?.by===app.S.ident)) return true
  container.innerHTML=app.pageHead('当前身份无法查阅此页','请在右上角切换到对应的演示账号。',
    app.btn('返回首页','go',app.hasRole('admin')?'users':'workbench','primary'))
  return false
}

export function checkAction(app:Prototype,cmd:Action,meta:RecordData) {
  const {S,DB}=app
  const {event,page}=cmd.binding
  if (!available(app,page) && !['go','closeModal'].includes(event)) throw Error('当前演示身份不能操作此页面。')
  if (['syncNow','saveUser'].includes(event) && !app.hasRole('admin')) throw Error('请用超级管理员账号进行模拟配置。')
  if (['viewReport','openEdit'].includes(event)) {
    const report=app.repOf(cmd.project!,cmd.arg)
    if (!report || report.status!=='已生成') throw Error('本人的报告尚未生成。')
    if (!DB.SCORES[cmd.arg]) throw Error('没有该成员的计分样例，不能展示其他人的报告。')
  }
  if (event==='updReport' && app.repOf(cmd.project!,cmd.arg)?.send==='已授权') {
    throw Error('请先撤销授权。更新后核对新版本，再单独授权。')
  }
  if (event==='doReplace') {
    const relation=app.rel(cmd.arg)
    if (!relation || relation.by!==S.ident || relation.status!=='approved') throw Error('仅当前指定人可更换已生效的评价人。')
    const old=field('rp-old'), replacement=field('rp-new')
    if (!relation.peer.includes(old) && !relation.down.includes(old)) throw Error('直属上级不可替换。')
    if (DB.TASKS.some((t:RecordData)=>t.subject===cmd.arg && t.rater===old && t.status==='已提交')) {
      throw Error('这位评价人已交卷，原答卷和评价关系将保留。')
    }
    if (DB.TASKS.some((t:RecordData)=>t.subject===cmd.arg && t.rater===replacement) ||
        [...relation.up,...relation.peer,...relation.down,cmd.arg].includes(replacement) ||
        app.user(replacement).status!=='在职') throw Error('请另选一位未参与本次评价的在职成员。')
  }
  if (event==='saveProjCycle') {
    const project=S.projects.find((p:RecordData)=>p.id===cmd.arg)
    if (!project || project.status==='草稿') return
    if (field('cy-start')!==project.start || field('cy-end')<project.end) throw Error('已发布项目只能延期。')
    if (['已归档','已关闭'].includes(project.status) || meta.scores?.[project.id]?.length) throw Error('已归档、已关闭或已试算的项目不能调整周期。')
  }
  if (['urgeRater','urgeSubject','urgeUnfinished','urgeOne','urgeAll','urgeAllProj','urgeUp','okBtn.onclick'].includes(event)) {
    if (app.cycleState(cmd.project)!=='open') throw Error('项目不在作答期内，未模拟催办。')
    if (cmd.project!==DB.PROJECT.id) {
      throw Error('请先切换到目标模拟项目，再核对待办名单。')
    }
  }
}

export function prepareCycle(app:Prototype,pid:string) {
  const project=app.S.projects.find((p:RecordData)=>p.id===pid)
  const start=document.querySelector<HTMLInputElement>('#cy-start')
  const end=document.querySelector<HTMLInputElement>('#cy-end')
  if (!start || !end || !project || project.status==='草稿') return
  start.readOnly=true
  end.min=project.end
  const help=document.querySelector('.modal .alert')
  if (!help) return
  const count=app.DB.TASKS.filter((t:RecordData)=>(t.pid || app.DB.PROJECT.id)===pid && !['已提交','已失效'].includes(t.status)).length
  const affected=pid===app.DB.PROJECT.id ? '涉及 '+count+' 项未完成任务。':''
  const describe=()=>{
    help.textContent='已发布项目仅能延期。'+affected+'当前截止日 '+project.end+'，拟改为 '+end.value+'。'
  }
  end.oninput=describe
  describe()
}

function replaceValue(target:ParentNode|null, selector:string, content:string) {
  const row=target?.querySelector(selector)
  if (row) row.textContent=content
}

export function reviewFields(app:Prototype) {
  const {DB,S}=app
  const inReview = S.route==='anomaly'
  if (!inReview && !S.scopeId) return
  if (inReview) {
    for (const view of document.querySelectorAll<HTMLElement>('.main [data-act=viewSheet]')) {
      const tr = view.closest('tr')
      const sheet = S.anomalies[view.dataset.arg!]
      if (!tr || !sheet) continue
      tr.cells[1].textContent=DB.ROLE_NAME[sheet.roleKey] || '匿名'
      tr.cells[2].textContent=sheet.subject
      tr.cells[3].querySelectorAll('div').forEach(el=>{
        if (el.textContent?.includes('建议删除')) el.textContent='建议复核是否有效'
      })
      const header=tr.closest('table')?.querySelector('thead tr') as HTMLTableRowElement
      if (header) {
        header.cells[1].textContent='评价角色'
        header.cells[2].textContent='对象编号'
      }
      if (sheet.status==='已处理') {
        for (const el of tr.querySelectorAll<HTMLButtonElement>('button:not([data-act=viewSheet])')) {
          el.disabled=true
          el.classList.add('disabled')
          el.title='本轮答卷已有处理结论'
        }
      }
    }
    for (const hint of document.querySelectorAll('.main .stat .d')) {
      if (hint.textContent?.includes('已删除')) hint.textContent='判定有效 / 退回重答'
    }
    for (const hint of document.querySelectorAll('.main .alert')) {
      if (hint.textContent?.includes('谁作出') || hint.textContent?.includes('删除')) {
        hint.textContent='仅展示匿名答卷编号、评价角色和异常证据。判定有效后计入试算，退回后保留原卷并开始下一轮。申请判无效须另行确认。'
      }
    }
  }
  if (!S.scopeId) return
  const submitted=DB.TASKS.filter((t:RecordData)=>t.status==='已提交').length
  const stats=document.querySelectorAll('.main .stat')
  if (inReview && stats.length>=5) {
    replaceValue(stats[0],'.v',String(DB.PROJECT.pool.length))
    replaceValue(stats[1],'.v',String(DB.TASKS.filter((t:RecordData)=>t.status!=='已失效').length))
    replaceValue(stats[1],'.d','已提交 '+submitted)
    replaceValue(stats[4],'.v',String(DB.TASKS.filter((t:RecordData)=>t.review==='valid').length))
    replaceValue(stats[4],'.l','有效答卷')
    replaceValue(stats[4],'.d','已通过复核')
  }
  if (S.route==='progress') {
    const days=Math.ceil((Date.parse(DB.PROJECT.end)-Date.parse(app.today()))/86400000)
    replaceValue(document,'.page-head .sub','按当前项目统计 · 模拟日期 '+app.today())
    const left=[...stats].find(s=>s.textContent?.includes('距截止天数'))
    if (left) replaceValue(left,'.v',String(Math.max(0,days)))
    for (const val of document.querySelectorAll('.main .stat .v,.main .stat .d')) {
      if (val.textContent?.includes('NaN')) val.textContent='—'
      if (val.textContent?.includes('删除')) val.textContent='待复核或申请判无效'
    }
  }
}
export function anonymousDetail(app:Prototype,cmd:Action) {
  const {S,DB}=app
  const a=S.anomalies[cmd.arg]
  if (!a) throw Error('未找到本轮答卷。')
  const root=document.querySelector('#modal-root .mb')
  if (!root) return
  const person=app.user(a.rater), subject=app.user(a.subject)
  for (const el of root.querySelectorAll<HTMLElement>('b')) {
    if (el.textContent!==person.name && el.textContent!==subject.name) continue
    const who=el.textContent===person.name
    const text=who?'匿名 · '+(DB.ROLE_NAME[a.roleKey] || '评价人'):'对象编号 '+a.subject
    if (el.parentElement?.classList.contains('alert')) el.textContent='对应评价人'
    else if (el.parentElement) el.parentElement.textContent=text
  }
  if (cmd.binding.event==='viewSheet') {
    if (a.status==='已处理') {
      for (const el of document.querySelectorAll('#modal-root .mf [data-act]:not([data-act=closeModal])')) el.remove()
    }
    const task=a.taskId && DB.TASKS.find((t:RecordData)=>t.id===a.taskId)
    const data=task?.attempt===a.attempt && a.taskId ? S.answers[a.taskId] : undefined
    const questions=app.questions()
    const detail=document.createElement('details')
    detail.innerHTML='<summary>查看本轮题本和作答证据</summary>'+
      (data ? app.table(['题号','量表题','评分'].map(label=>({label})),questions.map(q=>[
        app.esc(q.id),app.esc(q.stem),app.esc(data[q.id] ?? '—')
      ])) : '<p class="mock-muted">该样例仅保留总体分布，未补造逐题记录。</p>')
    root.append(detail)
  }
}
