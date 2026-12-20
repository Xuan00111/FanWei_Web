import { projects, progress as projectProgress } from './projects.js'
import { operationKey, request, relationName } from './api.ts'
import { canRelease } from './projectRelease.js'
import { submitReview } from './relationReview.js'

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
  const [tasks, work] = await Promise.all([request('/tasks'), request('/tasks/workspace')])
  const workspace = ctx.user.role === 'employee' ? {...work, assignments: [], managed: []} : work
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
  const managed = (workspace.managed || []).map(a => `<div class="card">${esc(a.project)} · ${esc(a.name)} · ${a.review === "ready" ? "待统一发卷" : status(a.review)}
    ${link(a.review === 'approved' ? '查看关系与换人' : '查看待审名单','todo',a.subject_id,a.project_id)}</div>`).join('')
  const alerts = (ctx.staff && workspace.anomaly_reviews || []).map(a => `<div class="card">${esc(a.project)} · 有 ${a.count} 份异常答卷待审核
    ${link('处理异常','scores','',a.project_id)}</div>`).join('')
  if (ctx.renderTasks) return ctx.renderTasks({ordered, count, openTask, alerts, assignments, managed, progress, workspace})
  return alerts + (assignments ? '<h2>待指定评价人</h2>' + assignments : '') + managed + progress +
    `<h2>我当前还要填 ${count} 份</h2>` + (cards || '<div class="card empty">暂无测评任务</div>')
}

async function survey({ id, action, guards, main, mobile, link, live }) {
  const { esc, btn, toast } = window.App
  const path = '/tasks/' + enc(id)
  const [t, prefs] = await Promise.all([request(path),live ? request('/preferences') : null])
  const autosaveMs = prefs ? prefs.autosave * 1000 : 800
  const profile = [t.subject_department, t.subject_position].filter(Boolean).join(' · ')
  const title = `<strong>${esc(t.project)} · ${esc(t.subject)} · ${esc(relationName[t.relation])}</strong>` +
    (profile ? `<p class="live-note">被评人所在部门及岗位 · ${esc(profile)}</p>` : '')
  if (!t.writable) return `<section class="card b-panel">${title}
    <h3>${t.status === 'submitted' ? '已提交' : '当前不可作答'}</h3>
    ${t.submitted_at ? esc(new Date(t.submitted_at).toLocaleString()) : ''}
    ${t.receipt_id ? `<p>提交回执 ${esc(t.receipt_id)}</p>` : ''}
    <p>交卷后不能查看或修改原答案。如需更正，请联系测评管理员。</p>${link('返回任务','tasks')}</section>`
  const instructions = '按实际观察作答，带 * 为必答。被评人只能看到他评未交数量。提交后不能自行查看或修改答案。'
  const flags = (t.rework_mode === 'FULL_RETAKE' || t.full_retake ? '<p>本轮须重新填写整份问卷。提交后由 HR 复核。</p>' : '') + (t.return_flags?.length ? `<p class="alert warn">退回重填 · ${esc(t.return_flags.join('、'))}</p>` : '') +
    (t.return_reason ? `<p class="alert warn return-reason">退回原因 · ${esc(t.return_reason)}</p>` : '') +
    (t.return_comment ? `<p>管理员意见 · ${esc(t.return_comment)}</p><p>仅显示指定重填的题目，其余答案保持不变。</p>` : '')
  if (!t.started_at) {
    const scales = [...new Set(t.items.filter(q => q.kind === 'scale').map(q =>
      Object.entries(q.options).map(([key,label]) => key + ' · ' + label).join('　')))]
    action('beginSurvey', async () => {
      await request(path + '/start','POST')
      location.reload()
    })
    return `<section class="card b-panel">${title}${flags}<h3>作答说明 · 共 ${t.items.length} 题</h3>
      <p>${instructions}</p>${scales.map(scale => `<p>${esc(scale)}</p>`).join('')}
      <p>${t.end_at ? '截止时间 ' + esc(new Date(t.end_at).toLocaleString()) : '未设截止时间'}</p>
      <div class="tools">${btn('开始作答','beginSurvey',null,'primary')}${link('返回任务','tasks')}</div></section>`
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
    const columns = options.length
    if (t.allow_na) options.push(['na', '无法评价'])
    const input = q.kind === 'text'
      ? `<textarea name="q${i}" maxlength="${q.max_chars || 2000}">${esc(value)}</textarea>`
      : `<div class="rating-grid" style="--choices:${columns}">${options.map(([key, label]) =>
        `<label class="rating-choice${key === 'na' ? ' rating-na' : ''}">
          <input type="radio" name="q${i}" value="${esc(key)}" ${(value === null ? 'na' : String(value)) === key ? 'checked' : ''}>
          ${key === 'na' ? '' : '<b>' + esc(key) + '</b>'}<span>${esc(label)}</span></label>`).join('')}</div>`
    return `<fieldset class="card ${q.kind === 'scale' ? 'scale-options' : ''}" ${mobile && i !== position ? "hidden" : ""} ${t.writable ? '' : 'disabled'}>
      <legend>${i + 1}. ${t.return_comment ? esc(q.id) + ' · ' : ''}${esc(q.prompt)}${q.required ? '&nbsp;*' : ''}</legend>${input}</fieldset>`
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
    ${mobile ? '<details><summary>作答说明</summary><p>' + instructions + '</p></details>' : '<p>' + instructions + '</p>'}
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
  // The relation endpoint omits automatic_relationships. A supervisor may
  // have assignment access without project-detail access.
  let config
  if (data.project_status === 'active' && (data.can_assign || staff)) {
    config = await request('/projects/' + enc(pid)).catch(error => {
      if (![403,404].includes(error.status)) throw error
    })
  }
  const active = data.project_status === 'active' && (!config?.end_at || Date.parse(config.end_at) > Date.now())
  const canReview = active && staff && data.review === 'review' && data.weights != null
  const editable = active && data.can_assign && ['draft','returned'].includes(data.review)
  const replaceable = active && data.can_assign && data.review === 'approved'
  const central = data.central_release
  const selected = new Map(data.assignments.map(a => [a.rater_id, a.relation]))
  const candidates = data.candidates.filter(u => editable
    ? u.active !== false && (!central || u.can_peer !== false || u.can_down !== false ||
      u.id === id || u.id === data.manager_id || selected.has(u.id))
    : selected.has(u.id))
  const choices = data.candidates.filter(u => u.active && !selected.has(u.id))
  const replacement = u => replaceable && Object.hasOwn(data.revisions,u.id) ? `<select aria-label="接替${esc(u.name)}">
      <option value="">选择接替人</option>${choices.filter(c => c['can_'+selected.get(u.id)] !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.department)}</option>`).join('')}</select>${btn('换人','replaceRater',u.id)}` : ''
  const read = () => groups ? groups.read() : [...main.querySelectorAll('[data-rater]')].filter(el => el.value)
    .map(el => ({ rater_id: el.dataset.rater, relation: el.value }))
  function gaps(relations) {
    const missing = Object.entries(data.rule.groups)
      .filter(([key, group]) => relations.filter(r => r === key).length < group.required)
      .map(([key]) => key)
    if (relations.filter(r => r !== 'self').length < data.rule.min_other) missing.push('other')
    return missing
  }
  const allow = !central || data.allow_exemption !== false
  function outcome(missing) {
    if (missing.includes('up') || missing.includes('self')) return '请先补齐本人和直属上级，不能申请豁免。'
    if (missing.length && !allow) return '此项目未开放人数豁免，请补齐评价人。'
    if (missing.length) return '当前问卷评价人不足，待 HR 豁免后' + (central ? '由 HR 统一发放问卷。' : '发送问卷。')
    if (config?.automatic_relationships === false) return '人数已达标，此项目仍须 HR 审核。' + (central ? '核准后统一发卷。' : '通过后发卷。')
    if (config?.automatic_relationships !== true) return '人数已达标，审核与发卷以项目设置及提交结果为准。'
    return '人数已达标，提交后自动通过' + (central ? '，待全部名单核准后由 HR 统一发卷。' : '并发送问卷。')
  }
  function summary(relations) {
    const waived = data.exemption?.state === 'approved'
    const counts = Object.entries(data.rule.groups).map(([k,g]) => {
      const n = relations.filter(r => r === k).length
      const gap = n < g.required ? (waived ? '已豁免 ' : '缺 ') + (g.required-n) + ' 人' : ''
      return `${relationName[k]} ${n} 人（至少 ${g.required}）${gap}`
    })
    const short = Math.max(0,data.rule.min_other - relations.filter(r => r !== 'self').length)
    if (editable) {
      const missing = gaps(relations)
      const hint = main.querySelector('#relationOutcome')
      if (hint) {
        hint.textContent = outcome(missing)
        hint.classList.toggle('warn', !!missing.length)
        const box = main.querySelector('#exemptionFields')
        box.hidden = !allow || !missing.length
        box.querySelectorAll('[data-reason]').forEach(field => {
          field.closest('label').hidden = !missing.includes(field.dataset.reason)
        })
      }
    }
    const shortfall = short ? (waived ? '，他评总数已豁免 ' : '，他评还差 ') + short + ' 人' : ''
    return counts.join('　\n') + `　\n已选 ${relations.length}/${data.max_raters} 人${shortfall}`
  }
  let groupedRows, picker
  const groups = ctx.assignmentRoster?.({ data, candidates, selected, editable, replacement, config, summary, gaps, allow })
  if (groups) {
    ctx.mounted = groups.mount
  } else {
    const rows = new Map(candidates.map(u => {
      const fixed = u.id === id ? 'self' : u.id === data.manager_id ? 'up' : ''
      const current = fixed || (['peer','down'].includes(selected.get(u.id)) ? selected.get(u.id) : '')
      if (editable) selected.set(u.id, current)
      const field = fixed ? `<input type="hidden" data-rater="${esc(u.id)}" value="${fixed}">${relationName[fixed]} · 必选` :
        `<select data-rater="${esc(u.id)}" aria-label="${esc(u.name)}的评价关系"><option value="">不参与</option>${
          ['peer','down'].filter(key => u['can_'+key] !== false).map(key => `<option value="${key}" ${current === key ? 'selected' : ''}>${relationName[key]}</option>`).join('')}</select>`
      const change = replacement(u)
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
    const roster = people => grid(['评价人','部门','关系'],people.map(u => rows.get(u.id)))
    groupedRows = editable ? [...sections.values()].filter(([,people]) => people.length)
      .map(([label,people]) => `<section class="relation-group"><h4>${label}</h4>${roster(people)}</section>`).join('')
      : roster(ordered)
    if (editable) {
      const { candidatePicker } = await import('./candidatePicker.js')
      picker = candidatePicker(main, ordered, data.max_raters, action, summary)
      ctx.mounted = picker.mount
    } else {
      main.addEventListener('input', event => {
        if (event.target.matches('[data-rater]')) main.querySelector('#bShort').textContent = summary(read().map(a => a.relation))
        if (event.target.id !== 'bCandidate') return
        const query = event.target.value.trim().toLowerCase()
        main.querySelectorAll('#bCandidates tbody tr').forEach((el,i) => {
          const u = ordered[i]
          if (u) el.hidden = ![u.name,u.department,u.id,u.employee_no,u.level].join(' ').toLowerCase().includes(query)
        })
      })
    }
  }
  const empty = ['peer','down'].filter(k => data.rule.groups[k]?.required > 0 && data.rule.groups[k].selected === 0)
  const adjust = central && canReview && empty.length
  const reasons = {peer:'平级缺额',down:'下属缺额',other:'他评总数不足'}
  const fields = central ? `<div class="b-fields">${Object.entries(reasons).map(([k,label]) =>
    editable && allow ? `<label>${label}原因<textarea maxlength="300" data-reason="${k}">${esc(data.reasons?.[k])}</textarea></label>` :
      data.reasons?.[k] ? `<p>${label} · ${esc(data.reasons[k])}</p>` : '').join('')}</div>` :
    (editable ? `<label>人数豁免原因<textarea id="exemptionReason" maxlength="1000" placeholder="请说明各组人数不足的原因">${esc(data.exemption?.reason)}</textarea></label>` :
      data.exemption ? `<p>${esc(data.exemption.reason)}</p>` : '')
  const weights = adjust ? `<h3>整组豁免 · 核准该被评人的权重</h3>
    <p>豁免组锁定为 0，其余组请手动调整到合计 100%。</p><div class="b-fields">
    ${Object.entries(relationName).map(([k,label]) => `<label>${label} %
      <input type="number" data-weight="${k}" min="0" max="100" step="0.01" value="${empty.includes(k) ? 0 : data.weights[k]}"
      ${empty.includes(k) ? 'disabled' : ''}></label>`).join('')}</div>` : ''
  action('assign', async mode => {
    const assignments = read()
    if (assignments.length > data.max_raters) throw new Error('超过总人数上限')
    const missing = gaps(assignments.map(a => a.relation))
    const parts = [...main.querySelectorAll('[data-reason]')].filter(el => missing.includes(el.dataset.reason))
    const reason = missing.length ? main.querySelector('#exemptionReason')?.value.trim() : ''
    if (mode === 'submit') {
      if (missing.some(k => k === 'self' || k === 'up') || (missing.length && !allow)) throw Error(outcome(missing))
      const blank = central ? parts.find(el => !el.value.trim()) : missing.length && !reason && main.querySelector('#exemptionReason')
      if (blank) {
        blank.focus()
        throw Error(central ? '请逐组填写缺额原因' : '请填写人数豁免原因')
      }
      if (!confirm(outcome(missing) + (missing.length ? '确认提交豁免申请？' : '确认提交名单？'))) return
    }
    await request(path + '?submit=' + (mode === 'submit'), 'PUT', {
      assignments, ...(central ? {reasons: Object.fromEntries(parts.map(el => [el.dataset.reason,el.value.trim()]))}
        : {exemption_reason: reason})
    })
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
  const reviewKey = canReview ? operationKey() : null
  action('review', async decision => {
    if (!canReview || !['approve','reject'].includes(decision)) return
    const feedback = decision === 'reject' ? window.prompt('请填写退回修正原因（主管可见）')?.trim() : ''
    if (decision === 'reject' && !feedback) return
    const body = {feedback}
    if (adjust && decision === 'approve') {
      body.weights = Object.fromEntries([...main.querySelectorAll('[data-weight]')].map(el => [el.dataset.weight,Number(el.value)]))
      if (Math.abs(Object.values(body.weights).reduce((a,b) => a+b,0)-100)>1e-8) throw new Error('个人权重合计必须为 100%')
    }
    const prompt = decision === 'approve' ? central ? '核准名单，等待统一发卷？' : '确认通过并发放测评任务？' : '确认退回？'
    await submitReview(pid,data,decision,body,reviewKey,prompt)
  })
  const subject = data.candidates.find(u => u.id === id)
  if (ctx.relationLayout) return ctx.relationLayout({
    data,subject,pid,config,editable,canReview,replaceable,summary,read,groupedRows,fields,weights,groups,
    picker:picker?.html,central,canIssue:staff && data.weights && data.review === 'ready' && canRelease(config)
  })
  return `<div class="card b-panel">${staff ? link(live ? '返回评价关系审核' : '返回进度',live ? 'relations' : 'projects','',pid) : link('返回任务','tasks')}
    <h3>${esc(subject?.name || id)} · ${data.exemption?.state === 'approved' ? '豁免已通过 · ' : ''}${data.review === "ready" ? "待统一发卷" : data.review === 'approved' ? '已发卷' : status(data.review)}</h3>
    ${staff && data.weights && data.review === 'ready' && canRelease(config) ? link('前往统一发卷',live ? 'progress' : 'projects','',pid,'btn primary') : ''}
    ${data.feedback ? `<p class="alert warn">补正要求 · ${esc(data.feedback)}</p>` : ''}
    ${data.unavailable_count ? '<p class="alert warn">名单中有人员不在当前可选范围，请核对组织变动。</p>' : ''}
    ${editable && central ? `<p>平级限同部门，下属限直接下属。各组按最低人数检查，可在总人数上限内多选。${data.allow_exemption ? '缺额须逐组书面说明' : '本项目禁止豁免'}。</p>` : editable ? '<p>请手选熟悉被评人工作的同事。平级优先选择同一直属上级的同事，下属优先选择直接下属。以下仅为选人提示。</p>' : ''}
    ${staff && data.weights ? '<p class="relation-weights">'+(['approved','ready'].includes(data.review) ? '核准评价权重' : '当前评价权重')+' · '+
      Object.entries(relationName).map(([k,v])=>esc(v)+' '+esc(data.weights[k])+'%').join(' · ')+'</p>' : ''}
    <p id="bShort" role="status">${summary(candidates.map(u => selected.get(u.id)).filter(Boolean))}</p>
    <div class="tools"><input id="bCandidate" type="search" aria-label="搜索评价人" placeholder="搜索姓名、工号、部门或编号"></div>
    ${picker?.html || ''}
    <div id="bCandidates">${groupedRows}</div>
    ${editable || data.exemption || Object.keys(data.reasons || {}).length ? `<section id="exemptionFields"><h4>缺额与豁免原因</h4>${fields}</section>` : ''}
    ${weights}
    ${editable ? '<p class="alert" role="status" id="relationOutcome"></p>' : ''}
    <div class="tools">${editable ? btn('保存草稿','assign','draft') + btn('提交关系','assign','submit','primary') : ''}
    ${canReview ? btn('退回修正','review','reject') + btn(data.exemption?.state === 'pending' ? '豁免通过' : central ? '核准名单' : '通过并发放','review','approve','primary') : ''}</div></div>`
}
