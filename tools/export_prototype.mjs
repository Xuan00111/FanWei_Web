// Refresh the portable demo snapshot from the archived 12/17 prototype.
// The Python application and the offline packages do not need Node at runtime.
import { readFileSync, writeFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { strict as assert } from 'node:assert'

const window = { addEventListener() {} }
const context = { window, document: { addEventListener() {} } }
for (const name of ['data', 'data-compare', 'data-history', 'data-talent', 'core', 'views-hr']) {
  const url = new URL('../frontend/prototype-1217/js/' + name + '.js', import.meta.url)
  runInNewContext(readFileSync(url, 'utf8'), context, { filename: name + '.js' })
}

const { DB, Hist, App } = window
const { ORG, USERS, MGR, ACCOUNTS, MODELS, QBANKS, PROJECT, RELATIONS, TASKS, ANSWERS,
  ANOMALIES, REPORTS, TALENT, NINEBOX, IDP } = DB
const people = new Set(USERS.map(u => u.id))
assert.equal(people.size, USERS.length)
for (const r of RELATIONS) {
  assert.equal(MGR[r.subject], r.by)
  for (const id of [r.subject, ...r.up, ...r.peer, ...r.down]) assert(people.has(id), id)
}
for (const t of [...TASKS, ...ANOMALIES]) assert(people.has(t.rater) && people.has(t.subject), t.id)

const projects = App.S.projects.map(({ id, name, start, end, status, qbank, reportOpen, scoreRule }) => {
  // P2025's display label and history both specify V0.9, but the view's qbankId points at V1.0.
  const bank = QBANKS.find(b => b.name + ' ' + b.ver === qbank)
  assert(bank, qbank)
  return { id, name, start, end, status, bank: bank.id, reportOpen, scoreRule }
})
const scores = []
for (const cycle of Hist.CYCLES) {
  const pid = cycle.id
  if (!projects.some(p => p.id === pid)) {
    const [start, end] = cycle.period.split(' ~ ')
    // The registry has no 0.8 bank. Keep only the actual 2023 dimensions in its imported scores.
    projects.push({ id: pid, name: cycle.name, start, end, status: '已归档',
      bank: 'QB-LEAD-V09', scoreRule: PROJECT.scoreRule })
  }
  for (const { id } of Hist.participants(pid)) {
    const score = Hist.scFor(id, pid)
    const weighted = Hist.vec(id, pid, 'both')
    const report = REPORTS.find(r => r.pid === pid && r.subject === id)
    const generated = report?.status === '已生成' || (!report && !cycle.current)
    const dimensions = {}
    for (const item of score.items) {
      if (item.na) continue
      const { code, self, other, up, peer, down } = item
      dimensions[code] = [self, up, peer, down, other, weighted[code]]
    }
    scores.push({ pid, id, dimensions, overall: Hist.total(weighted),
      other: Hist.total(Hist.vec(id, pid, 'other')), valid: score.groups.valid,
      published: report ? report.send === '已授权' : !cycle.current,
      manual: Boolean(report?.autoOff), updated: report?.updated, error: report?.err,
      ...(generated && { ai: score.ai, open: score.open }) })
  }
}

const banks = QBANKS.map(({ id, name, ver, modelId, on, scope, updated, qbank, openQ }) =>
  ({ id, name, ver, modelId, on, scope, updated, qbank, openQ }))
const data = { org: ORG, people: USERS, managers: MGR, accounts: ACCOUNTS.map(a => a.user),
  models: MODELS, banks, project: PROJECT, projects, relations: RELATIONS,
  tasks: TASKS, answers: ANSWERS, progress: DB.RATER_PROGRESS, anomalies: ANOMALIES,
  scores, talent: TALENT.values, boxes: NINEBOX, idp: IDP }
const file = new URL('../backend/app/demo/prototype.json', import.meta.url)
// Keep one record per line so changes to the source are easy to compare.
const text = '{\n' + Object.entries(data).map(([k, v]) => '  "' + k + '": ' +
  (Array.isArray(v) ? '[\n    ' + v.map(row => JSON.stringify(row)).join(',\n    ') + '\n  ]'
                    : JSON.stringify(v))).join(',\n') + '\n}\n'
if (process.argv.includes('--check')) {
  assert(readFileSync(file, 'utf8').replaceAll('\r\n', '\n') === text, 'Run node tools/export_prototype.mjs')
} else {
  writeFileSync(file, text)
}
console.log(people.size, 'people,', RELATIONS.length, 'rosters,', TASKS.length, 'tasks,', scores.length, 'scores')
