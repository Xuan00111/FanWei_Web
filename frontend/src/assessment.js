import { projects } from './projects.js'
import { operationKey, request, relationName } from './api.ts'

const enc = encodeURIComponent

export async function assessment(ctx) {
  const { esc } = window.App
  const { page, status, link, grid, project } = ctx
  if (page === 'survey') return survey(ctx)
  if (page === 'todo' || page === 'rel-hr') return relationships(ctx)
  if (page === 'projects') {
    if (!project) return projects(ctx)
    const people = await request('/projects/' + enc(project) + '/progress')
    return grid(['被评人', '部门', '关系状态', '已提交 / 已发放', '操作'], people.map(u => [
      esc(u.name), esc(u.department), status(u.review), `${u.submitted} / ${u.assigned}`,
      link('评价关系', 'rel-hr', u.id, project)
    ]))
  }
  const [tasks, workspace] = await Promise.all([request('/tasks'), request('/tasks/workspace')])
  const assignments = workspace.assignments.map(a => `<div class="card">${esc(a.project)} · ${esc(a.name)}
    ${link('指定评价人', 'todo', a.subject_id, a.project_id)}</div>`).join('')
  const progress = workspace.progress.map(p => `<div class="card">${esc(p.project)} · 我的测评进度
    ${p.submitted} / ${p.assigned}</div>`).join('')
  const cards = tasks.map(t => `<div class="card"><h3>${esc(t.project)}</h3>
    <p>${esc(t.subject)} · ${esc(relationName[t.relation])} · ${status(t.status)}</p>
    ${link(t.status === 'pending' ? '进入作答' : '查看答卷', 'survey', t.id)}</div>`).join('')
  return assignments + progress + (cards || '<div class="card empty">暂无测评任务</div>')
}

async function survey({ id, action, guards, main, mobile }) {
  const { esc, btn, toast } = window.App
  const path = '/tasks/' + enc(id)
  let t = await request(path)
  if (t.writable && !t.started_at) {
    await request(path + '/start', 'POST')
    t = await request(path)
  }
  let position = Math.max(0, t.items.findIndex(q => !Object.hasOwn(t.answers, q.id)))
  if (!t.writable) position = 0
  const questions = t.items.map((q, i) => {
    const value = t.answers[q.id]
    const options = Object.entries(q.options || {})
    if (t.allow_na) options.push(['na', '无法评价'])
    const input = q.kind === 'text'
      ? `<textarea name="q${i}" maxlength="2000">${esc(value)}</textarea>`
      : options.map(([key, label]) => `<label><input type="radio" name="q${i}" value="${esc(key)}"
          ${(value === null ? 'na' : String(value)) === key ? 'checked' : ''}> ${esc(label)}</label>`).join('')
    return `<fieldset class="card" ${mobile && i !== position ? "hidden" : ""} ${t.writable ? '' : 'disabled'}>
      <legend>${i + 1}. ${esc(q.prompt)}${q.required ? ' *' : ''}</legend>${input}</fieldset>`
  }).join('')
  let dirty = false
  let busy = false
  function step() {
    return '第 ' + (position + 1) + ' / ' + t.items.length + ' 题'
  }
  const controls = mobile && t.items.length > 1 ? `<div class="tools">
    ${btn('上一题', 'step', '-1')}<span id="step">${step()}</span>${btn('下一题', 'step', '1')}
    </div>` : ''
  action('step', delta => {
    position = Math.max(0, Math.min(t.items.length - 1, position + Number(delta)))
    main.querySelectorAll('fieldset').forEach((field, i) => { field.hidden = i !== position })
    main.querySelector('#step').textContent = step()
    main.scrollTop = 0
  })
  if (t.writable) {
    let timer
    let edits = 0
    let submitKey
    guards.register(() => !dirty && !busy)
    main.addEventListener('input', () => {
      dirty = true
      edits++
      submitKey = undefined
      clearTimeout(timer)
      timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), 800)
    })
    action('saveAnswers', save)
    async function save(mode) {
      const submit = mode === 'submit'
      if (busy) {
        if (mode !== 'auto') toast('正在保存，请稍后再试')
        return
      }
      if (submit && !confirm('提交后无法修改，确认提交？')) return
      clearTimeout(timer)
      const version = edits
      const form = main.querySelector('form')
      const data = new FormData(form)
      const answers = Object.create(null)
      t.items.forEach((q, i) => {
        const value = data.get('q' + i)
        if (value !== null) answers[q.id] = q.kind === 'text' ? value : value === 'na' ? null : Number(value)
      })
      busy = true
      form.inert = submit
      try {
        if (submit) submitKey ??= operationKey()
        const result = await request(path + '/answers', 'PUT', { answers, submit, revision: t.revision, attempt: t.attempt },
          { idempotencyKey: submit ? submitKey : undefined })
        t.revision = result.revision
        dirty = edits !== version
        if (submit) location.replace('?page=tasks')
        else if (dirty) {
          clearTimeout(timer)
          timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), 800)
        } else toast('草稿已保存')
      } finally {
        busy = false
        form.inert = false
      }
    }
  }
  const instruction = t.rework_mode === 'SUBJECTIVE_ONLY' ? '请补填以下主观题，原评分和其他文字已保留。'
    : t.rework_mode === 'FULL_RETAKE' ? '请重新填写整份问卷。' : ''
  return `<div class="card">${esc(t.project)} · ${esc(t.subject)} · ${esc(relationName[t.relation])}
    ${instruction ? `<p>第 ${esc(t.attempt)} 轮 · ${instruction}</p>` : ''}</div>
    ${controls}<form>${questions}</form>${t.writable ? btn('保存草稿', 'saveAnswers', 'draft') +
      btn('提交答卷', 'saveAnswers', 'submit', 'primary') : ''}`
}

async function relationships({ id, project, staff, main, grid, action, status }) {
  const { esc, btn } = window.App
  let pid = project
  if (!pid) {
    const { assignments } = await request('/tasks/workspace')
    const matches = assignments.filter(a => a.subject_id === id)
    if (matches.length !== 1) throw new Error('请从我的测评任务中选择对应项目。')
    pid = matches[0].project_id
  }
  const path = `/projects/${enc(pid)}/relations/${enc(id)}`
  const data = await request(path)
  const editable = ['draft', 'returned'].includes(data.review)
  const selected = new Map(data.assignments.map(a => [a.rater_id, a.relation]))
  const rows = data.candidates.filter(u => editable || selected.has(u.id)).map(u => [
    esc(u.name), esc(u.department), editable ?
      `<select data-rater="${esc(u.id)}" aria-label="${esc(u.name)}的评价关系"><option value="">不参与</option>${
        Object.entries(relationName).map(([key, name]) =>
          `<option value="${key}" ${selected.get(u.id) === key ? 'selected' : ''}>${name}</option>`).join('')
      }</select>` : esc(relationName[selected.get(u.id)])
  ])
  action('assign', async mode => {
    const assignments = [...main.querySelectorAll('[data-rater]')].filter(el => el.value)
      .map(el => ({ rater_id: el.dataset.rater, relation: el.value }))
    if (mode === 'submit' && !confirm('确认提交评价关系？按项目规则可能直接发放任务。')) return
    await request(path + '?submit=' + (mode === 'submit'), 'PUT',
      { assignments, exemption_reason: main.querySelector('textarea').value })
    location.reload()
  })
  action('review', async decision => {
    if (!confirm(decision === 'approve' ? '确认通过并发放测评任务？' : '确认退回？')) return
    await request(path + '/' + decision, 'POST')
    location.reload()
  })
  const subject = data.candidates.find(u => u.id === id)
  return `<div class="card">${esc(subject?.name || id)} · ${status(data.review)}
    <textarea placeholder="申请豁免时填写原因" ${editable ? '' : 'disabled'}>${esc(data.exemption?.reason)}</textarea>
    ${editable ? btn('保存草稿', 'assign', 'draft') + btn('提交关系', 'assign', 'submit', 'primary') : ''}
    ${staff && data.review === 'review' ? btn('退回', 'review', 'reject') + btn('通过并发放', 'review', 'approve', 'primary') : ''}
    </div>` + grid(['评价人', '部门', '关系'], rows)
}
