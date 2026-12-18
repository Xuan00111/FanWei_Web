import type { Action, Prototype, RecordData } from '../runtime.ts'
import { draftScore } from './calculation.ts'
import { templateSnapshot } from './editor.ts'

function pending(app: Prototype, pid: string) {
  return app.reportsOf(pid).filter(r => r.status === '待生成')
}

// Keep the original dialog, and give its three scope options real local selections.
export function batchPicker(app: Prototype, pid: string) {
  const radios = [...document.querySelectorAll<HTMLInputElement>('#modal-root [name=bg]')]
  const host = radios[0]?.closest('.ctl')
  if (!host) return
  const rows = pending(app,pid)
  const departments = [...new Set(rows.map(r=>app.user(r.subject).org))]
  const options = document.createElement('div')
  options.className = 'mock-scope'
  host.append(options)
  function show() {
    options.replaceChildren()
    if (radios[1].checked) {
      const select = document.createElement('select')
      select.setAttribute('aria-label','选择生成报告的部门')
      for (const org of departments) select.add(new Option(org,org))
      options.append(select)
    }
    if (radios[2].checked) {
      for (const r of rows) {
        const label = document.createElement('label')
        label.className = 'inline'
        const check = document.createElement('input')
        check.type = 'checkbox'
        check.value = r.subject
        label.append(check,app.uname(r.subject))
        options.append(label)
      }
    }
  }
  radios.forEach(r => r.addEventListener('change',show))
}

export function batchGenerate(app: Prototype, pid: string, metadata:RecordData) {
  const modal = document.querySelector('#modal-root')!
  const [all,org] = modal.querySelectorAll<HTMLInputElement>('[name=bg]')
  const unit = modal.querySelector<HTMLSelectElement>('.mock-scope select')?.value
  const chosen = new Set([...modal.querySelectorAll<HTMLInputElement>('.mock-scope input:checked')].map(c=>c.value))
  const selected = pending(app,pid).filter(r => all.checked ||
    (org.checked ? app.user(r.subject).org === unit : chosen.has(r.subject)))
  if (!selected.length) throw Error('请选择至少一位待生成报告的人员。')
  const rows = selected.filter(row=>{
    if (!app.S.scopeId) return true
    try {
      app.DB.SCORES[row.subject]=draftScore(app,row.subject)
      return true
    } catch {
      return false
    }
  })
  if (!rows.length) throw Error('所选人员均无满足条件的有效答卷，请先核对答卷。')
  const template = modal.querySelector<HTMLSelectElement>('.form-row:nth-child(2) select')?.value
  const generated = modal.querySelector<HTMLInputElement>('input[type=checkbox]:not(.mock-scope input)')?.checked
  const now = app.today() + ' ' + app.nowTime().slice(0,5)
  app.S.repLate ||= {}
  for (const row of rows) {
    row.templateSpec=templateSnapshot(metadata)
    Object.assign(row, {status:'已生成', source:generated ? 'mock' : 'template', template, send:'待授权',
      issuedAt:now,updated:now,rev:row.rev || 1,err:''})
    app.S.repLate[pid+'|'+row.subject] = {}
  }
  app.logAudit('批量生成报告',rows.length + ' 份',true)
  app.closeModal()
  app.toast('已模拟生成 ' + rows.length + ' 份报告，等待授权。' +
    (rows.length<selected.length?'另有 '+(selected.length-rows.length)+' 人因样本不足或待复核而跳过。':''),'ok')
  app.render()
}

// Never substitute another person's result when a sample is unavailable.
export function showScores(app: Prototype, cmd: Action, metadata: RecordData, original: () => void) {
  const score = app.DB.SCORES[cmd.arg]
  if (!score) throw Error('当前人员没有可展示的模拟计分结果。')
  const previous = app.S.projId
  app.S.projId = cmd.project
  try { original() } finally { app.S.projId = previous }
  const content = document.querySelector('#modal-root .mb')
  if (!content) return
  const groups = score.groups
  const summary = document.createElement('p')
  summary.className = 'mock-counts'
  summary.textContent = '有效样本 ' + groups.valid + ' / ' + groups.total + '　上级 ' +
    groups.up + '　平级 ' + groups.peer + '　下属 ' + groups.down + '　自评 ' + groups.self
  content.prepend(summary)
  const batches = metadata.scores?.[cmd.project!]
  if (batches?.length) {
    const details = document.createElement('details')
    const label = document.createElement('summary')
    label.textContent = '本地试算记录（' + batches.length + '）'
    details.append(label)
    for (const batch of batches) {
      const row = document.createElement('p')
      row.textContent = batch.at + '　加权总分 ' + (batch.results[cmd.arg]?.toFixed(2) ?? '样本不足')
      details.append(row)
    }
    content.append(details)
  }
}

export function editContent(app: Prototype, cmd: Action, original: () => void) {
  const report = app.repOf(cmd.project!,cmd.arg)
  const editor = document.getElementById('edit-area')
  if (!report || report.status !== '已生成' || report.send === '已授权') throw Error('只能修改已生成且待授权的报告。')
  if (!editor || !editor.innerText.trim()) throw Error('请填写报告内容。')
  const content = editor.innerText.trim()
  const text = app.DB.SCORES[cmd.arg]?.ai
  if (!text) throw Error('当前报告缺少示例正文。')
  if (app.S.editSec === 'actions') {
    const lines = content.split(/\r?\n/).filter(s=>s.trim())
    text.actions = lines.map((line,i) => {
      const parts = line.replace(/^\d+[.、]\s*/,'').match(/^(.*?)(?:（责任人：(.*?)，完成时间：(.*?)）)?$/)!
      return { ...text.actions[i], t:parts[1], owner:parts[2] || text.actions[i]?.owner || '本人',
        due:parts[3] || text.actions[i]?.due || '待确定' }
    })
  }
  original()
}

export function preserveEdition(app: Prototype, cmd: Action, metadata: RecordData) {
  if (!cmd.confirmed) return
  const before = app.repOf(cmd.project!,cmd.arg)
  if (!before) return
  const key = cmd.project + '|' + cmd.arg
  const versions = metadata.reportVersions || {}
  const history = versions[key] || []
  const edition = { rev:before.rev || 1, send:before.send, updated:before.updated,
    content:structuredClone(app.DB.SCORES[cmd.arg]?.ai) }
  metadata.reportVersions = { ...versions, [key]: [...history,edition] }
}
