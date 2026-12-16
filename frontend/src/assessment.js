import { projects, progress as projectProgress } from './projects.js'
import { request, relationName } from './api.ts'

const enc = encodeURIComponent

export async function assessment(ctx) {
  const { esc } = window.App
  const { page, status, link, project } = ctx
  if (page === 'survey') return survey(ctx)
  if (page === 'todo' || page === 'rel-hr') return relationships(ctx)
  if (page === 'projects') {
    if (!project) return projects(ctx)
    return projectProgress(ctx)
  }
  const [tasks, workspace] = await Promise.all([request('/tasks'), request('/tasks/workspace')])
  const assignments = workspace.assignments.map(a => `<div class="card">${esc(a.project)} · ${esc(a.name)}
    ${link('指定评价人', 'todo', a.subject_id, a.project_id)}</div>`).join('')
  const progress = workspace.progress.map(p => `<div class="card">${esc(p.project)} · 我的测评进度
    ${p.submitted} / ${p.assigned}</div>`).join('')
  function openTask(t) {
    if (t.status === 'submitted') return link('查看答卷','survey',t.id)
    if (t.project_status === 'closed' || (t.end_at && Date.parse(t.end_at) <= Date.now())) return '已截止'
    if (t.start_at && Date.parse(t.start_at) > Date.now()) return '未到作答时间'
    return link(t.started_at ? '继续作答' : '进入作答','survey',t.id)
  }
  const cards = tasks.map(t => `<div class="card"><h3>${esc(t.project)}</h3>
    <p>${esc(t.subject)} · ${esc(relationName[t.relation])} · ${status(t.status)}</p>
    ${openTask(t)} · 第 ${t.attempt} 轮 · ${t.end_at ? esc(new Date(t.end_at).toLocaleString()) + ' 截止' : '未设截止时间'}</div>`).join('')
  const managed = (workspace.managed || []).map(a => `<div class="card">${esc(a.project)} · ${esc(a.name)} · ${status(a.review)}
    ${link(a.review === 'approved' ? '查看关系与换人' : '查看待审名单','todo',a.subject_id,a.project_id)}</div>`).join('')
  const alerts = (workspace.anomaly_reviews || []).map(a => `<div class="card">${esc(a.project)} · 有 ${a.count} 份异常答卷待审核
    ${link('处理异常','scores','',a.project_id)}</div>`).join('')
  return alerts + assignments + managed + progress + (cards || '<div class="card empty">暂无测评任务</div>')
}

async function survey({ id, action, guards, main, mobile }) {
  const { esc, btn, toast } = window.App
  const path = '/tasks/' + enc(id)
  let t = await request(path)
  if (t.writable && !t.started_at) {
    await request(path + '/start', 'POST')
    t = await request(path)
  }
  const answered = (q, value) => q.kind === 'text' ? Boolean(value?.trim()) : value !== undefined
  const firstBlank = t.items.findIndex(q => !answered(q,t.answers[q.id]))
  const bookmark = 'survey:' + id + ':' + t.attempt
  const previous = Number(sessionStorage.getItem(bookmark))
  let position = Math.max(0, firstBlank)
  if (!t.writable) position = 0
  const questions = t.items.map((q, i) => {
    const value = t.answers[q.id]
    const options = Object.entries(q.options || {})
    if (t.allow_na) options.push(['na', '无法评价'])
    const input = q.kind === 'text'
      ? `<textarea name="q${i}" maxlength="${q.max_chars || 2000}">${esc(value)}</textarea>`
      : options.map(([key, label]) => `<label><input type="radio" name="q${i}" value="${esc(key)}"
          ${(value === null ? 'na' : String(value)) === key ? 'checked' : ''}> ${key === 'na' ? '' : esc(key) + ' · '}${esc(label)}</label>`).join('')
    return `<fieldset class="card" ${mobile && i !== position ? "hidden" : ""} ${t.writable ? '' : 'disabled'}>
      <legend>${i + 1}. ${esc(q.prompt)}${q.required ? ' *' : ''}</legend>${input}</fieldset>`
  }).join('')
  let dirty = false
  let busy = false
  function step() {
    return '第 ' + (position + 1) + ' / ' + t.items.length + ' 题'
  }
  const controls = mobile ? `<div class="tools">
    ${btn('上一题', 'step', '-1')}<span id="step">${step()}</span>${btn('下一题', 'step', '1')}
    </div>` : ''
  function jump(index) {
    position = index
    sessionStorage.setItem(bookmark,String(position))
    const fields = main.querySelectorAll('fieldset')
    if (mobile) {
      fields.forEach((field,i) => { field.hidden = i !== position })
      main.querySelector('#step').textContent = step()
    }
    fields[position].scrollIntoView({ block: 'center' })
  }
  action('jump', index => jump(Number(index)))
  action('step', delta => {
    position = Math.max(0, Math.min(t.items.length - 1, position + Number(delta)))
    jump(position)
  })
  if (t.writable) {
    let timer
    let edits = 0
    guards.register(() => !dirty && !busy)
    main.addEventListener('input', e => {
      if (!e.target.closest('.b-survey')) return
      const i = Number(e.target.name.slice(1))
      const done = answered(t.items[i], e.target.value)
      main.querySelector('#qNav' + i).classList.toggle('done', done)
      main.querySelector('#bDone').textContent = main.querySelectorAll('.b-number.done').length
      main.querySelector('#bConfirm').hidden = true
      main.querySelector('#bSaveState').textContent = '待保存'
      dirty = true
      edits++
      clearTimeout(timer)
      timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), 800)
    })
    action('cancelSubmit', () => { main.querySelector('#bConfirm').hidden = true })
    action('reloadDraft', () => {
      if (!confirm('放弃本页未保存的修改，重新读取服务器草稿？')) return
      dirty = false
      clearTimeout(timer)
      location.reload()
    })
    action('saveAnswers', save)
    async function save(mode) {
      const submit = mode === 'submit'
      if (busy) {
        if (mode !== 'auto') toast('正在保存，请稍后再试')
        return
      }

      const version = edits
      const form = main.querySelector('form')
      const data = new FormData(form)
      const answers = Object.create(null)
      t.items.forEach((q, i) => {
        const value = data.get('q' + i)
        if (value !== null) answers[q.id] = q.kind === 'text' ? value : value === 'na' ? null : Number(value)
      })
      if (submit || mode === 'check') {
        const missing = t.items.findIndex(q => q.required && !answered(q, answers[q.id]))
        if (missing >= 0) {
          jump(missing)
          toast('请先完成第 ' + (missing + 1) + ' 题', 'err')
          return
        }
        if (!submit) {
          const confirmBox = main.querySelector('#bConfirm')
          confirmBox.hidden = false
          confirmBox.scrollIntoView({ block: 'center' })
          return
        }
      }
      clearTimeout(timer)
      busy = true
      form.inert = submit
      try {
        const result = await request(path + '/answers', 'PUT', { answers, submit, revision: t.revision, attempt: t.attempt },
          { idempotencyKey: submit ? 'answer-' + id + '-' + t.attempt + '-' + t.revision : undefined })
        t.revision = result.revision
        dirty = edits !== version
        if (submit) {
          sessionStorage.removeItem(bookmark)
          busy = false
          location.replace('?page=tasks')
        }
        else if (dirty) {
          clearTimeout(timer)
          timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), 800)
        } else main.querySelector('#bSaveState').textContent = '草稿已保存'
      } catch (error) {
        main.querySelector('#bSaveState').textContent = '保存失败，请保留本页并重试'
        if (error.status === 409) main.querySelector('#bConflict').hidden = false
        throw error
      } finally {
        busy = false
        form.inert = false
      }
    }
  }
  const done = t.items.filter(q => answered(q,t.answers[q.id])).length
  return `<div class="card b-panel"><strong>${esc(t.project)} · ${esc(t.subject)} · ${esc(relationName[t.relation])}</strong>
    <p>被评人只能查看回收进度，不能查看你的身份和单份答卷。请按实际行为作答。带 * 为必答。</p>
    <div class="tools"><span>已答 <b id="bDone">${done}</b> / ${t.items.length}</span><span id="bSaveState">${t.writable ? '自动保存已开启' : '已提交 · 只读'}</span>
    ${mobile && previous > 0 && previous < t.items.length ? btn('回到上次浏览位置','jump',previous) : ''}</div>
    <details><summary>按维度跳题 · 绿色为已答</summary>${t.items.map((q,i) =>
      (i === 0 || q.dimension !== t.items[i-1].dimension ? `<h3>${esc(q.dimension)}</h3>` : '') +
      btn(String(i + 1),'jump',i,'b-number' + (answered(q,t.answers[q.id]) ? ' done' : ''),` id="qNav${i}"`)).join('')}</details></div>
    ${controls}<form class="b-survey">${questions}</form>${t.writable ? `<div class="tools">
      ${btn('保存草稿','saveAnswers','draft')}${btn('提交答卷','saveAnswers','check','primary')}</div>
      <div class="card b-panel" id="bConflict" hidden>服务器状态已变化，重新读取会丢弃本页修改。${btn('重新读取','reloadDraft')}</div>
      <div class="card" id="bConfirm" hidden>提交后不能修改，请确认已检查全部答案。
      ${btn('继续检查','cancelSubmit')}${btn('确认交卷','saveAnswers','submit','primary')}</div>` : ''}`
}

async function relationships({ id, project, staff, main, grid, action, status, link }) {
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
  const active = data.project_status === 'active'
  const editable = active && data.can_assign && ['draft','returned'].includes(data.review)
  const replaceable = active && data.can_assign && data.review === 'approved'
  const selected = new Map(data.assignments.map(a => [a.rater_id, a.relation]))
  const candidates = data.candidates.filter(u => (editable && u.active !== false) || (!editable && selected.has(u.id)))
  const choices = data.candidates.filter(u => u.active && !selected.has(u.id))
  const rows = candidates.map(u => {
    const fixed = u.id === id ? 'self' : u.id === data.manager_id ? 'up' : ''
    const current = fixed || (['peer','down'].includes(selected.get(u.id)) ? selected.get(u.id) : '')
    if (editable) selected.set(u.id, current)
    const field = fixed ? `<input type="hidden" data-rater="${esc(u.id)}" value="${fixed}">${relationName[fixed]} · 必选` :
      `<select data-rater="${esc(u.id)}" aria-label="${esc(u.name)}的评价关系"><option value="">不参与</option>${
        ['peer','down'].map(key => `<option value="${key}" ${current === key ? 'selected' : ''}>${relationName[key]}</option>`).join('')}</select>`
    const change = replaceable && Object.hasOwn(data.revisions,u.id) ? `<select aria-label="接替${esc(u.name)}">
      <option value="">选择接替人</option>${choices.map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.department)}</option>`).join('')}</select>${btn('换人','replaceRater',u.id)}` : ''
    return [esc(u.name), esc(u.department), editable ? field : esc(relationName[selected.get(u.id)]) + change]
  })
  const read = () => [...main.querySelectorAll('[data-rater]')].filter(el => el.value)
    .map(el => ({ rater_id: el.dataset.rater, relation: el.value }))
  function summary(relations) {
    const counts = Object.entries(data.rule.groups).map(([k,g]) => {
      const n = relations.filter(r => r === k).length
      return `${relationName[k]} ${n}/${g.required}${n < g.required ? '（缺 ' + (g.required-n) + '）' : ''}`
    })
    const short = Math.max(0,data.rule.min_other - relations.length + 1)
    return counts.join(' · ') + `　已选 ${relations.length}/${data.max_raters} 人${short ? '，他评还差 ' + short + ' 人' : ''}`
  }
  main.addEventListener('input', event => {
    if (event.target.matches('[data-rater]')) main.querySelector('#bShort').textContent = summary(read().map(a => a.relation))
    if (event.target.id === 'bCandidate') {
      const query = event.target.value.trim().toLowerCase()
      main.querySelectorAll('#bCandidates tbody tr').forEach((el,i) => {
        const u = candidates[i]
        if (u) el.hidden = !(u.name + u.department + u.id).toLowerCase().includes(query)
      })
    }
  })
  action('assign', async mode => {
    const assignments = read()
    if (assignments.length > data.max_raters) throw new Error('超过总人数上限')
    if (mode === 'submit' && !confirm('确认提交评价关系？按项目规则可能直接发放任务。')) return
    await request(path + '?submit=' + (mode === 'submit'), 'PUT',
      { assignments, exemption_reason: main.querySelector('textarea').value })
    location.reload()
  })
  action('replaceRater', async (previous, el) => {
    const replacement = el.previousElementSibling.value
    if (!replacement) throw new Error('请指定接替人')
    if (!confirm('旧轮次将作废并留档，接替人收到空白问卷，其他任务不变。确认更换？')) return
    const reason = window.prompt('请填写换人原因')
    if (!reason?.trim()) return
    await request(path + '/replacements','POST',{ previous, replacement, reason, revision: data.revisions[previous] })
    location.reload()
  })
  action('review', async decision => {
    if (!confirm(decision === 'approve' ? '确认通过并发放测评任务？' : '确认退回？')) return
    await request(path + '/' + decision, 'POST')
    location.reload()
  })
  const subject = data.candidates.find(u => u.id === id)
  return `<div class="card b-panel">${staff ? link('返回进度','projects','',pid) : link('返回任务','tasks')}
    <h3>${esc(subject?.name || id)} · ${status(data.review)}</h3>
    <p id="bShort">${summary(candidates.map(u => selected.get(u.id)).filter(Boolean))}</p>
    <textarea placeholder="人数不足时，填写豁免原因" maxlength="1000" ${editable ? '' : 'disabled'}>${esc(data.exemption?.reason)}</textarea>
    <div class="tools">${editable ? btn('保存草稿','assign','draft') + btn('提交关系','assign','submit','primary') : ''}
    ${active && staff && data.review === 'review' ? btn('退回','review','reject') + btn('通过并发放','review','approve','primary') : ''}
    <input id="bCandidate" type="search" placeholder="搜索姓名、部门或编号"></div>
    <div id="bCandidates">${grid(['评价人','部门','关系'],rows)}</div></div>`
}
