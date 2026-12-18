import { projects, progress as projectProgress } from './projects.js'
import { frequencyLabels } from './bankTemplate.js'
import { operationKey, request, relationName } from './api.ts'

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
  const [tasks, workspace] = await (ctx.taskData || Promise.all([request('/tasks'), request('/tasks/workspace')]))
  const assignments = workspace.assignments.map(a => `<div class="card">${esc(a.project)} · ${esc(a.name)}
    ${a.reminded_at ? `<p>催办提醒 · ${esc(new Date(a.reminded_at).toLocaleString())} 请完成指定</p>` : ''}
    ${link('指定评价人', 'todo', a.subject_id, a.project_id)}</div>`).join('')
  const progress = workspace.progress.map(p => `<div class="card">${esc(p.project)} · ${
    p.review === 'approved' ? '还有 ' + p.other_pending + ' 份对我的评价未交' : '评价关系尚未生效'}</div>`).join('')
  const phase = t => {
    if (t.status === 'submitted') return 'submitted'
    if (t.project_status === 'closed') return 'closed'
    if (t.end_at && Date.parse(t.end_at) <= Date.now()) return 'expired'
    if (t.start_at && Date.parse(t.start_at) > Date.now()) return 'waiting'
    return t.status
  }
  function openTask(t, state) {
    if (state === 'submitted') return link('查看提交回执','survey',t.id,'','btn')
    if (state === 'closed') return '项目已关闭'
    if (state === 'expired') return '已截止，请联系测评管理员'
    if (state === 'waiting') return '开放时间 ' + esc(new Date(t.start_at).toLocaleString())
    if (state !== 'pending') return status(state)
    return link(t.started_at ? '继续作答' : '进入作答','survey',t.id,'','btn primary')
  }
  const rank = {pending: 0, waiting: 1, submitted: 2}
  const ordered = tasks.map(t => ({ t, state: phase(t) }))
    .sort((a,b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3))
  const count = ordered.filter(item => item.state === 'pending').length
  const cards = ordered.map(({t,state}) => `<div class="card task-card"><h3>${esc(t.project)}</h3>
    <p>${esc(t.subject)} · ${esc(relationName[t.relation])} · 第 ${t.attempt} 轮
    ${state === 'pending' && t.total_count ? ' · 已答 ' + t.answered_count + ' / ' + t.total_count : ''}</p>
    ${state === 'pending' && t.reminder ? `<p class="alert warn">催办提醒 · ${esc(new Date(t.reminder.created_at).toLocaleString())} · ${esc(t.reminder.message || '请及时完成作答')}</p>` : ''}
    <div class="tools">${openTask(t,state)}${state === 'pending' && t.end_at ? ' 截止 ' + esc(new Date(t.end_at).toLocaleString()) : ''}</div></div>`).join('')
  const relationCard = a => `<div class="card">${esc(a.project)} · ${esc(a.name)} · ${a.review === "ready" ? "待统一发卷" : status(a.review)}
    ${link(a.review === 'approved' ? '查看关系与换人' : '查看待审名单','todo',a.subject_id,a.project_id)}</div>`
  const managed = (workspace.managed || []).filter(a => a.review !== 'approved').map(relationCard).join('')
  const approved = (workspace.managed || []).filter(a => a.review === 'approved').map(relationCard).join('')
  const history = approved ? `<details class="card b-panel"><summary>已审核的评价关系</summary>${approved}</details>` : ''
  const alerts = (workspace.anomaly_reviews || []).map(a => `<div class="card">${esc(a.project)} · 有 ${a.count} 份异常答卷待审核
    ${link('处理异常','scores','',a.project_id)}</div>`).join('')
  if (ctx.renderTasks) return ctx.renderTasks({ordered, count, openTask, alerts, assignments, managed, history, progress, workspace})
  return alerts + (assignments ? '<h2>待指定评价人</h2>' + assignments : '') + managed + progress +
    `<h2>我当前还要填 ${count} 份</h2>` + (cards || '<div class="card empty">暂无测评任务</div>') + history
}

const frequencyScale = q => q.kind === 'scale' && Object.keys(q.options || {}).length === frequencyLabels.length
const surveyOptions = q => frequencyScale(q)
  ? frequencyLabels.map((label,i) => [String(i+1),label]) : Object.entries(q.options || {})

function surveyInstructions(t) {
  const { esc } = window.App
  const scales = t.items.filter(q => q.kind === 'scale')
  const openCount = t.items.length - scales.length
  const requiredCount = t.items.filter(q => q.required).length
  const subjectRelation = {down:'你的上级', up:'你的下属', peer:'你的同级', self:'你本人'}[t.relation] || ''
  const options = [...new Set(scales.map(q => surveyOptions(q)
    .map(([key, label]) => key + '＝' + label).join('、')))]
  const frequencyGuide = scales.length && scales.every(frequencyScale)
    ? '<div class="survey-frequency">' + frequencyLabels.map((label,i) => `<span><b>${i+1}</b>${label}</span>`).join('') + '</div>' : ''
  const scoring = !scales.length ? '请根据实际观察填写开放题，尽量举一个具体例子。'
    : '按你实际观察到的行为频率评分。可在题目下方展开「查看评分参考」。' +
      (frequencyGuide || (options.length === 1 ? '<div class="survey-scale-reference">' + esc(options[0]) + '</div>' : ''))
  const required = requiredCount === t.items.length ? '本轮所有题目均须作答。'
    : `本轮有 ${requiredCount} 道必答题，带 * 的题目必答，其余可留空。`
  const availability = scales.length ? (t.allow_na && scales.some(q=>!frequencyScale(q))
    ? '部分旧题提供「无法评价」，选项以题目显示为准。'
    : '本题本未设置「无法评价」，请依据你实际观察到的行为评分。') : ''
  const sections = [
    ['评价对象：', `${subjectRelation}【${esc(t.subject)}】`],
    ['匿名说明', t.relation === 'self' ? '本份问卷为本人自评。报告按授权范围开放。'
      : '他评结果按权限汇总展示。面向被评价者的报告不会列出你的姓名或逐份评分。'],
    ['评分标准', scoring],
    ['作答要求', required + availability],
    ['中途保存', '答题过程中系统会自动保存。离开前请确认草稿已保存，返回后可继续。交卷后可查看回执，答案将锁定。'],
    ['用途说明', esc(t.purpose || '本次测评用于人才发展反馈。')],
    ['题目数量', `共 ${t.items.length} 题（${scales.length} 道量表题、${openCount} 道开放题）。`],
  ]
  return '<ol class="survey-instructions-list">' + sections.map(([label, copy]) =>
    `<li><strong>${label}</strong><div>${copy}</div></li>`).join('') + '</ol>'
}

async function survey({ id, action, guards, main, mobile, link, live }) {
  const { esc, btn, toast } = window.App
  const path = '/tasks/' + enc(id)
  const [t, prefs] = await Promise.all([request(path),live ? request('/preferences') : null])
  const autosaveMs = prefs ? prefs.autosave * 1000 : 800
  const title = `<strong>${esc(t.project)} · ${esc(t.subject)} · ${esc(relationName[t.relation])}</strong>`
  if (!t.writable) return `<section class="card b-panel">${title}
    <h3>${t.status === 'submitted' ? '已提交' : '当前不可作答'}</h3>
    ${t.submitted_at ? esc(new Date(t.submitted_at).toLocaleString()) : ''}
    ${t.receipt_id ? `<p>提交回执 ${esc(t.receipt_id)}</p>` : ''}
    <p>交卷后不能查看或修改原答案。如需更正，请联系测评管理员。</p>${link('返回任务','tasks')}</section>`
  const instructions = surveyInstructions(t)
  const flags = (t.rework_mode === 'FULL_RETAKE' || t.full_retake ? '<p>本轮须重新填写整份问卷。提交后由 HR 复核。</p>' : '') + (t.return_flags?.length ? `<p class="alert warn">退回重填 · ${esc(t.return_flags.join('、'))}</p>` : '') +
    (t.return_reason ? `<p class="alert warn">退回原因：${esc(t.return_reason)}</p>` : '') +
    (t.return_comment ? `<p>管理员意见 · ${esc(t.return_comment)}</p><p>仅显示指定重填的题目，其余答案保持不变。</p>` : '')
  if (!t.started_at) {
    action('beginSurvey', async () => {
      await request(path + '/start','POST')
      location.reload()
    })
    return `<section class="card b-panel survey-instructions">
      <header class="survey-instructions-head"><h3>作答说明</h3>${link('返回任务','tasks')}</header>
      <div class="survey-instructions-body">${title}${flags}${instructions}</div>
      <footer class="survey-instructions-footer">
        <span>${t.end_at ? '截止时间 ' + esc(new Date(t.end_at).toLocaleString()) : '未设截止时间'}</span>
        ${btn('开始作答','beginSurvey',null,'primary')}</footer></section>`
  }
  action('showSurveyInstructions', () => main.querySelector('#survey-instructions-dialog').showModal())
  action('hideSurveyInstructions', () => main.querySelector('#survey-instructions-dialog').close())
  const answered = (q, value) => q.kind === 'text' ? Boolean(value?.trim())
    : value != null || (value === null && t.allow_na && !frequencyScale(q))
  const firstBlank = t.items.findIndex(q => !answered(q,t.answers[q.id]))
  const bookmark = 'survey:' + id + ':' + t.attempt
  const previous = Number(sessionStorage.getItem(bookmark))
  let position = Math.max(0, firstBlank)
  if (!t.writable) position = 0
  const questions = t.items.map((q, i) => {
    const value = t.answers[q.id]
    const options = surveyOptions(q)
    if (t.allow_na && !frequencyScale(q)) options.push(['na', '无法评价'])
    const input = q.kind === 'text'
      ? `<textarea name="q${i}" maxlength="${q.max_chars || 2000}">${esc(value)}</textarea>`
      : options.map(([key, label]) => `<label><input type="radio" name="q${i}" value="${esc(key)}"
          ${(value === null ? 'na' : String(value)) === key ? 'checked' : ''}> ${key === 'na' ? '' : esc(key) + ' · '}${esc(label)}</label>`).join('')
    return `<fieldset class="card ${q.kind === 'scale' ? 'scale-options' : ''}" ${mobile && i !== position ? "hidden" : ""} ${t.writable ? '' : 'disabled'}>
      <legend>${i + 1}. ${t.return_comment ? esc(q.id) + ' · ' : ''}${esc(q.prompt)}${q.required ? ' *' : ''}</legend>${input}
      ${q.kind === 'scale' ? `<details class="survey-item-reference"><summary>查看评分参考</summary>
        <p>${surveyOptions(q).map(([key,label]) => esc(key) + '＝' + esc(label)).join('、')}</p>
        ${q.benchmark ? '<p>' + esc(q.benchmark) + '</p>' : ''}</details>` : ''}</fieldset>`
  }).join('')
  if (t.active_clock) {
    const pulse = running => request(path + '/clock?attempt=' + t.attempt + '&running=' + running,'POST')
      .catch(error => {
        if (error.status === 409) {
          clearInterval(timer)
          const form = main.querySelector('form')
          if (form) form.inert = true
          toast('作答时限或任务已变化，请刷新页面', 'err')
        }
      })
    const timer = setInterval(() => { if (!document.hidden) pulse(true) },15000)
    document.addEventListener('visibilitychange', () => pulse(!document.hidden))
    window.addEventListener('pagehide', () => clearInterval(timer))
    pulse(!document.hidden)
  }
  let dirty = false
  let busy = false
  function step() {
    return '第 ' + (position + 1) + ' / ' + t.items.length + ' 题'
  }
  const controls = mobile && t.items.length > 1 ? `<div class="tools">
    ${btn('上一题', 'step', '-1', '', position === 0 ? ' disabled aria-disabled="true"' : '')}
    <span id="step" aria-live="polite">${step()}</span>
    ${btn('下一题', 'step', '1', '', position === t.items.length - 1 ? ' disabled aria-disabled="true"' : '')}
    </div>` : ''
  function jump(index) {
    position = index
    sessionStorage.setItem(bookmark,String(position))
    const fields = main.querySelectorAll('fieldset')
    if (mobile) {
      fields.forEach((field,i) => { field.hidden = i !== position })
      const label = main.querySelector('#step')
      if (label) label.textContent = step()
      main.querySelectorAll('[data-act=step]').forEach(button => {
        const target = position + Number(button.dataset.arg)
        button.disabled = target < 0 || target >= t.items.length
        button.setAttribute('aria-disabled', String(button.disabled))
      })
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
    let submitKey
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
      submitKey = undefined
      clearTimeout(timer)
      timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), autosaveMs)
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
        if (submit) submitKey ??= operationKey()
        const result = await request(path + '/answers', 'PUT', { answers, submit, revision: t.revision, attempt: t.attempt },
          { idempotencyKey: submit ? submitKey : undefined })
        t.revision = result.revision
        dirty = edits !== version
        if (submit) {
          sessionStorage.removeItem(bookmark)
          busy = false
          location.replace('?page=tasks')
        }
        else if (dirty) {
          clearTimeout(timer)
          timer = setTimeout(() => save('auto').catch(error => toast(error.message, 'err')), autosaveMs)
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
  return `<div class="card b-panel survey-head">${title}${flags}
    ${btn('查看作答说明','showSurveyInstructions')}
    <div class="tools"><span>已答 <b id="bDone">${done}</b> / ${t.items.length}</span><span id="bSaveState">${t.writable ? '自动保存已开启' : '已提交 · 只读'}</span>
    ${mobile && previous > 0 && previous < t.items.length ? btn('回到上次浏览位置','jump',previous) : ''}</div>
    <details><summary>按维度跳题 · 绿色为已答</summary>${t.items.map((q,i) =>
      (i === 0 || q.dimension !== t.items[i-1].dimension ? `<h3>${esc(q.dimension)}</h3>` : '') +
      btn(String(i + 1),'jump',i,'b-number' + (answered(q,t.answers[q.id]) ? ' done' : ''),` id="qNav${i}"`)).join('')}</details></div>
    ${controls}<form class="b-survey">${questions}</form>${t.writable ? `<div class="tools">
      ${btn('保存草稿','saveAnswers','draft')}${btn('提交答卷','saveAnswers','check','primary')}</div>
      <div class="card b-panel" id="bConflict" hidden>服务器状态已变化，重新读取会丢弃本页修改。${btn('重新读取','reloadDraft')}</div>
      <div class="card" id="bConfirm" hidden>提交后不能修改，请确认已检查全部答案。
      ${btn('继续检查','cancelSubmit')}${btn('确认交卷','saveAnswers','submit','primary')}</div>` : ''}
    <dialog class="survey-instructions" id="survey-instructions-dialog" aria-labelledby="survey-instructions-title">
      <header class="survey-instructions-head"><h3 id="survey-instructions-title">作答说明</h3>
        ${btn('关闭','hideSurveyInstructions')}</header>
      <div class="survey-instructions-body">${instructions}</div>
      <footer class="survey-instructions-footer">${btn('我知道了','hideSurveyInstructions',null,'primary')}</footer>
    </dialog>`
}

async function relationships(ctx) {
  const { id, project, staff, main, grid, action, status, link, live } = ctx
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
  const central = data.central_release
  const selected = new Map(data.assignments.map(a => [a.rater_id, a.relation]))
  const candidates = data.candidates.filter(u => editable
    ? u.active !== false && (!central || u.can_peer !== false || u.can_down !== false ||
      u.id === id || u.id === data.manager_id || selected.has(u.id))
    : selected.has(u.id))
  const choices = data.candidates.filter(u => u.active && !selected.has(u.id))
  const rows = new Map(candidates.map(u => {
    const fixed = u.id === id ? 'self' : u.id === data.manager_id ? 'up' : ''
    const current = fixed || (['peer','down'].includes(selected.get(u.id)) ? selected.get(u.id) : '')
    if (editable) selected.set(u.id, current)
    const field = fixed ? `<input type="hidden" data-rater="${esc(u.id)}" value="${fixed}">${relationName[fixed]} · 必选` :
      `<select data-rater="${esc(u.id)}" aria-label="${esc(u.name)}的评价关系"><option value="">不参与</option>${
        ['peer','down'].filter(key => u['can_'+key] !== false).map(key => `<option value="${key}" ${current === key ? 'selected' : ''}>${relationName[key]}</option>`).join('')}</select>`
    const change = replaceable && Object.hasOwn(data.revisions,u.id) ? `<select aria-label="接替${esc(u.name)}">
      <option value="">选择接替人</option>${choices.filter(c => c['can_'+selected.get(u.id)] !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.department)}</option>`).join('')}</select>${btn('换人','replaceRater',u.id)}` : ''
    const label = [u.name, u.employee_no, u.level].filter(Boolean).join(' · ')
    return [u.id, [esc(label), esc(u.department), editable ? field : esc(relationName[selected.get(u.id)]) + change]]
  }))
  const sections = new Map([
    ['up', ['上级评价人', []]], ['peer', ['平级评价人', []]], ['down', ['下属评价人', []]],
    ['self', ['自评', []]], ['other', ['其他候选人', []]],
  ])
  for (const u of candidates) {
    const key = u.id === id ? 'self' : u.id === data.manager_id ? 'up'
      : selected.get(u.id) || (u.can_down ? 'down' : u.can_peer ? 'peer' : u.org_relation) || 'other'
    sections.get(key)[1].push(u)
  }
  const ordered = [...sections.values()].flatMap(([, people]) => people)
  const groupedRows = [...sections.entries()].filter(([key, [, people]]) => key !== 'other' || people.length)
    .map(([, [label, people]]) => `<section class="relation-group"><h4>${label}</h4>${
      people.length ? grid(['评价人','部门','关系'],people.map(u => rows.get(u.id))) : '<p class="empty">暂无人员</p>'
    }</section>`).join('')
  const read = () => [...main.querySelectorAll('[data-rater]')].filter(el => el.value)
    .map(el => ({ rater_id: el.dataset.rater, relation: el.value }))
  function summary(relations) {
    const counts = Object.entries(data.rule.groups).map(([k,g]) => {
      const n = relations.filter(r => r === k).length
      return `${relationName[k]} ${n} 人（至少 ${g.required}）${n < g.required ? '（缺 ' + (g.required-n) + '）' : ''}`
    })
    const short = Math.max(0,data.rule.min_other - relations.length + 1)
    return counts.join(' · ') + `　已选 ${relations.length}/${data.max_raters} 人${short ? '，他评还差 ' + short + ' 人' : ''}`
  }
  main.addEventListener('input', event => {
    if (event.target.matches('[data-rater]')) main.querySelector('#bShort').textContent = summary(read().map(a => a.relation))
    if (!picker && event.target.id === 'bCandidate') {
      const query = event.target.value.trim().toLowerCase()
      main.querySelectorAll('#bCandidates tbody tr').forEach((el,i) => {
        const u = ordered[i]
        if (u) el.hidden = !(u.name + u.department + u.id).toLowerCase().includes(query)
      })
    }
  })
  let picker
  if(live && editable){
    const {candidatePicker}=await import('./candidatePicker.js')
    picker=candidatePicker(main,ordered,data.max_raters,action,summary)
    ctx.mounted=picker.mount
  }
  const empty = ['peer','down'].filter(k => data.rule.groups[k]?.required > 0 && data.rule.groups[k].selected === 0)
  const adjust = central && staff && data.review === 'review' && empty.length
  const reasons = {peer:'平级缺额',down:'下属缺额',other:'他评总数不足'}
  const fields = central ? `<div class="b-fields">${Object.entries(reasons).map(([k,label]) =>
    editable && data.allow_exemption ? `<label>${label}原因<textarea maxlength="300" data-reason="${k}">${esc(data.reasons[k])}</textarea></label>` :
      data.reasons[k] ? `<p>${label} · ${esc(data.reasons[k])}</p>` : '').join('')}</div>` :
    `<textarea placeholder="人数不足时，填写豁免原因" maxlength="1000" ${editable ? '' : 'disabled'}>${esc(data.exemption?.reason)}</textarea>`
  const weights = adjust ? `<h3>整组豁免 · 核准该被评人的权重</h3>
    <p>豁免组锁定为 0，其余组请手动调整到合计 100%。</p><div class="b-fields">
    ${Object.entries(relationName).map(([k,label]) => `<label>${label} %
      <input type="number" data-weight="${k}" min="0" max="100" step="0.01" value="${empty.includes(k) ? 0 : data.weights[k]}"
      ${empty.includes(k) ? 'disabled' : ''}></label>`).join('')}</div>` : ''
  action('assign', async mode => {
    const assignments = read()
    if (assignments.length > data.max_raters) throw new Error('超过总人数上限')
    if (mode === 'submit' && !confirm(central ? '提交名单，待全部核准后由 HR 发卷？' : '确认提交评价关系？按项目规则可能直接发放任务。')) return
    await request(path + '?submit=' + (mode === 'submit'), 'PUT',
      { assignments, ...(central ? {reasons: Object.fromEntries([...main.querySelectorAll('[data-reason]')].map(el => [el.dataset.reason,el.value]))}
        : {exemption_reason: main.querySelector('textarea').value}) })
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
    const feedback = central && decision !== 'approve' ? window.prompt('请填写退回补正要求') : ''
    if (central && decision !== 'approve' && !feedback?.trim()) return
    const body = {feedback}
    if (adjust && decision === 'approve') {
      body.weights = Object.fromEntries([...main.querySelectorAll('[data-weight]')].map(el => [el.dataset.weight,Number(el.value)]))
      if (Math.abs(Object.values(body.weights).reduce((a,b) => a+b,0)-100)>1e-8) throw new Error('个人权重合计必须为 100%')
    }
    if (!confirm(decision === 'approve' ? central ? '核准名单，等待统一发卷？' : '确认通过并发放测评任务？' : '确认退回？')) return
    await request(path + '/' + decision, 'POST', central ? body : undefined)
    location.reload()
  })
  const subject = data.candidates.find(u => u.id === id)
  return `<div class="card b-panel">${staff ? link(live ? '返回评价关系审核' : '返回进度',live ? 'relations' : 'projects','',pid) : link('返回任务','tasks')}
    <h3>${esc(subject?.name || id)} · ${data.review === "ready" ? "待统一发卷" : status(data.review)}</h3>
    ${data.feedback ? `<p class="alert warn">补正要求 · ${esc(data.feedback)}</p>` : ''}
    ${data.unavailable_count ? '<p class="alert warn">名单中有人员不在当前可选范围，请核对组织变动。</p>' : ''}
    ${editable && central ? `<p>平级限同部门，下属限直接下属。各组按最低人数检查，可在总人数上限内多选。${data.allow_exemption ? '缺额须逐组书面说明' : '本项目禁止豁免'}。</p>` : editable ? '<p>请手选熟悉被评人工作的同事。平级优先选择同一直属上级的同事，下属优先选择直接下属。以下仅为选人提示。</p>' : ''}
    ${staff && data.weights ? '<p>评价权重 · '+Object.entries(relationName).map(([k,v])=>esc(v)+' '+esc(data.weights[k])+'%').join(' · ')+'</p>' : ''}
    <p id="bShort">${summary(candidates.map(u => selected.get(u.id)).filter(Boolean))}</p>
    <div class="tools"><input id="bCandidate" type="search" aria-label="搜索评价人" placeholder="搜索姓名、工号、部门或编号"></div>
    ${picker?.html || ''}
    <div id="bCandidates">${groupedRows}</div>
    ${editable || data.exemption || Object.keys(data.reasons || {}).length ? '<h4>缺额与豁免原因</h4>' : ''}
    ${fields}${weights}
    <div class="tools">${editable ? btn('保存草稿','assign','draft') + btn('提交关系','assign','submit','primary') : ''}
    ${active && staff && data.review === 'review' ? btn('退回','review','reject') + btn(central ? '核准名单' : '通过并发放','review','approve','primary') : ''}
    ${central && active && staff && data.review === 'ready' ? btn('退回补正','review','reopen/list') : ''}</div></div>`
}
