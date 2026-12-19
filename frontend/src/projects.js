import { request, relationName, defaultWeights, operationKey } from './api.ts'
import { bankEditor } from './bankEditor.js'
import { dimensionSummary } from './bankTemplate.js'
import { readerControls, readPreset, readerInput, describePreset } from './readerRules.js'
import './assessment.css'

const enc = encodeURIComponent
const dateText = date => date ? new Date(date).toLocaleString('zh-CN', { hour12: false }) : '未设置'
const localTime = value => {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16)
}
const toISO = value => value ? new Date(value).toISOString() : null
const noticeLabels = {task:'发卷通知',assignment_title:'催指定标题',assignment_reminder:'催指定补充说明',reminder_title:'催答卷标题',reminder:'催办通知'}
const templates = (current = {}) => Object.entries(noticeLabels).map(([k,label]) =>
  `<label>${label}${k.endsWith('_title') ? `<input name="${k}" maxlength="80" value="${window.App.esc(current[k] || '')}">` :
    `<textarea name="${k}" maxlength="500">${window.App.esc(current[k] || '')}</textarea>`}</label>`).join('')
const notices = (form, current = {}) => ({ ...current, ...Object.fromEntries(Object.keys(noticeLabels).map(k=>[k,form.get(k)])) })

export async function projects(ctx) {
  const { grid, status, link, action, main } = ctx
  const canLaunch = ctx.user.role === 'hr'
  const { esc, btn } = window.App
  const [list, banks, roster, departmentTree] = await Promise.all([
    request('/projects'), request('/banks'), request('/assignable'),
    request('/departments').catch(() => null)
  ])
  const find = selector => main.querySelector(selector)
  if (![list, banks, roster].every(Array.isArray)) throw new Error('读取失败，项目、题本或人员列表格式异常，请重新读取。')
  const project = id => list.find(p => p.id === id)
  const version = id => banks.find(b => b.id === id)
  const departmentRoots = Array.isArray(departmentTree) ? departmentTree : null
  const deptKey = u => u.department_id || ('dept:' + (u.department || ''))
  const positions = [...new Set(roster.map(u => u.position).filter(Boolean))]
  const personLabel = u => [u.name, u.department, u.position && '岗位 ' + u.position,
    u.level && '职级 ' + u.level, u.employee_no && '工号 ' + u.employee_no, u.id].filter(Boolean).join(' · ')
  let editing
  let chosen = new Set()
  let people = new Map()
  let visible = []
  let treeNodes = new Map(), treeRoots = [], treeReady = false, checkedOrgs = new Set(), expandedOrgs = new Set(), treeSequence = 0
  function setPeople(extra = []) {
    people = new Map()
    for (const u of [...roster, ...extra]) {
      if (u?.id) people.set(u.id, { ...(people.get(u.id) || {}), ...u })
    }
  }
  function fallbackRoots() {
    const map = new Map()
    for (const u of roster) {
      const id = deptKey(u)
      if (!map.has(id)) map.set(id, { id, name: u.department || id, parent_id: null })
    }
    return [...map.values()]
  }
  function resetTree() {
    treeNodes = new Map(); treeRoots = []; treeReady = false; checkedOrgs = new Set(); expandedOrgs = new Set()
  }
  function addTreeNodes(nodes) {
    for (const node of nodes) {
      if (!node || node.id == null) continue
      const existing = treeNodes.get(node.id)
      treeNodes.set(node.id, { id: node.id, name: node.name || node.id, parent_id: node.parent_id ?? null,
        children: existing?.children ?? null })
    }
  }
  async function loadChildren(id) {
    const node = treeNodes.get(id)
    if (!node || node.children !== null) return node
    node.children = []
    try {
      const children = await request('/departments?parent_id=' + enc(id))
      if (Array.isArray(children)) {
        addTreeNodes(children)
        node.children = children.map(child => child.id)
      }
    } catch {
      node.children = []
    }
    return node
  }
  async function loadSubtree(id) {
    const node = treeNodes.get(id)
    if (!node) return
    if (node.children === null) await loadChildren(id)
    if (node.children?.length) await Promise.all(node.children.map(loadSubtree))
  }
  function subtreeIds(id) {
    const ids = []
    const walk = current => {
      if (ids.includes(current)) return
      ids.push(current)
      const node = treeNodes.get(current)
      if (node?.children) node.children.forEach(walk)
    }
    walk(id)
    return ids
  }
  function nodeState(id) {
    const node = treeNodes.get(id)
    const children = node?.children || []
    const self = checkedOrgs.has(id)
    if (!children.length) return self ? 'on' : 'off'
    const states = children.map(nodeState)
    if (self && states.every(state => state === 'on')) return 'on'
    if (!self && states.every(state => state === 'off')) return 'off'
    return 'ind'
  }
  function renderTree() {
    const box = find('#bOrgTree')
    if (!box) return
    if (!treeReady) { box.innerHTML = '<p class="hint">正在读取组织架构…</p>'; return }
    if (!treeRoots.length) { box.innerHTML = '<p class="hint">暂无部门数据，可直接搜索人员。</p>'; return }
    const rows = []
    const walk = (id, depth) => {
      const node = treeNodes.get(id)
      if (!node) return
      const children = node.children
      const expandable = children === null || children.length > 0
      const expanded = expandedOrgs.has(id)
      const state = nodeState(id)
      rows.push(`<div class="b-org-node" style="--depth:${depth}">
        ${expandable ? `<button type="button" class="b-org-toggle" data-org-toggle="${esc(id)}" aria-expanded="${expanded}" aria-label="${expanded ? '收起' : '展开'}${esc(node.name)}">${expanded ? '▾' : '▸'}</button>` :
          '<span class="b-org-toggle" aria-hidden="true"></span>'}
        <label><input type="checkbox" data-org="${esc(id)}" ${state === 'on' ? 'checked' : ''} ${state === 'ind' ? 'data-ind="1"' : ''}> ${esc(node.name)}</label></div>`)
      if (expanded && Array.isArray(children)) children.forEach(child => walk(child, depth + 1))
    }
    treeRoots.forEach(id => walk(id, 0))
    box.innerHTML = rows.join('')
    box.querySelectorAll('input[data-ind="1"]').forEach(el => { el.indeterminate = true })
  }
  async function initTree() {
    const sequence = ++treeSequence
    resetTree()
    renderTree()
    if (!departmentRoots) {
      const roots = fallbackRoots()
      addTreeNodes(roots)
      for (const node of roots) treeNodes.get(node.id).children = []
      treeRoots = roots.map(node => node.id)
      treeReady = true
      renderTree(); renderList()
      return
    }
    addTreeNodes(departmentRoots)
    treeRoots = departmentRoots.filter(node => node?.id != null).map(node => node.id)
    await Promise.all(treeRoots.map(id => loadChildren(id)))
    if (sequence !== treeSequence) return
    treeReady = true
    renderTree(); renderList()
  }
  function filteredPeople() {
    if (!form()) return []
    const keyword = (find('#bSearch')?.value || '').trim().toLowerCase()
    const position = find('#bPosition')?.value || ''
    if (!checkedOrgs.size && !position && !keyword) return []
    return roster.filter(u => {
      if (checkedOrgs.size && !checkedOrgs.has(deptKey(u))) return false
      if (position && (u.position || '') !== position) return false
      if (keyword && !personLabel(u).toLowerCase().includes(keyword)) return false
      return true
    })
  }
  function renderSelected() {
    const count = find('#bCount')
    if (count) count.textContent = '已选 ' + chosen.size + ' 人'
    const box = find('#bSelected')
    if (!box) return
    box.innerHTML = [...chosen].map(id => {
      const person = people.get(id)
      const name = person?.name || id
      const title = person ? personLabel(person) : id
      return `<span class="b-chip" title="${esc(title)}">${esc(name)}<button type="button" class="b-chip-remove" data-act="removePerson" data-arg="${esc(id)}" aria-label="移除 ${esc(name)}" title="移除">×</button></span>`
    }).join('') || '<span class="b-none">尚未选择被评人</span>'
  }
  function syncChosen() {
    const box = find('#bOptions')
    const hidden = find('#bChosenHidden')
    if (!box || !hidden) return
    const shown = new Set(Array.from(box.querySelectorAll('input[name=person]'), input => input.value))
    hidden.innerHTML = [...chosen].filter(id => !shown.has(id)).map(id =>
      `<input type="checkbox" name="person" value="${esc(id)}" checked hidden>`).join('')
    renderSelected()
  }
  function renderList() {
    const box = find('#bOptions')
    if (!box) return
    const keyword = (find('#bSearch')?.value || '').trim()
    const position = find('#bPosition')?.value || ''
    const filtered = filteredPeople()
    visible = filtered
    box.innerHTML = filtered.length
      ? filtered.map(u => `<label><input type="checkbox" name="person" value="${esc(u.id)}" ${chosen.has(u.id) ? 'checked' : ''}>
        ${esc(personLabel(u))}</label>`).join('')
      : `<p class="hint">${!checkedOrgs.size && !position && !keyword
        ? '请先勾选左侧部门，或输入姓名、岗位等关键词。' : '没有匹配的人员。'}</p>`
    syncChosen()
  }
  function form(p = {}, copy = false) {
    const rules = p.rules || {}
    const central = !p.id || copy || !!rules.central_release
    const number = (name, title, value, min, max, step = 1) => `<label>${title}
      <input type="number" required name="${name}" value="${esc(value)}" min="${min}" max="${max}" step="${step}"></label>`
    return `<form id="bProject" data-source="${esc(p.id)}"><h3>1　项目与题本</h3><div class="b-fields">
      <label>项目名称<input required maxlength="150" name="name" value="${esc(p.name || '')}${copy ? ' 副本' : ''}"></label>
      <label>题本版本<select name="bank" required><option value="">请选择已发布题本</option>${banks.filter(b => b.published !== false && b.active !== false && b.model?.active !== false).map(b =>
        `<option value="${esc(b.id)}" ${p.bank_id === b.id ? 'selected' : ''}>${esc(b.name)} · V${b.version} · ${b.items.length} 题${b.unified ? '' : '（旧规则）'}${b.model ? ' · ' + esc(b.model.name) + ' V' + b.model.version + ' · ' + esc(b.model.audience || '通用') : ''}</option>`).join('')}</select></label>
      <label>开始时间<input name="start" type="datetime-local" value="${copy ? '' : localTime(p.start_at)}"></label>
      <label>截止时间<input required name="end" type="datetime-local" value="${copy ? '' : localTime(p.end_at)}"></label></div>
      <p id="bBankBreakdown">${esc(dimensionSummary(version(p.bank_id)?.items || []))}</p>
      <label>测评目的<textarea maxlength="1500" name="purpose">${esc(p.purpose)}</textarea></label>
      <h3>2　被评人</h3><div class="tools"><input type="search" aria-label="搜索人员" placeholder="姓名、岗位、职级或编号" id="bSearch">
      <select id="bPosition" aria-label="筛选岗位"><option value="">全部岗位</option>${positions.map(d => `<option>${esc(d)}</option>`).join('')}</select>
      ${btn('选中筛选结果','selectPeople','yes','', ' type="button"')}${btn('移除筛选结果','selectPeople','no','', ' type="button"')}
      <b id="bCount">已选 ${chosen.size} 人</b></div>
      <div class="b-picker">
        <div id="bOrgTree" class="b-org-tree" role="group" aria-label="按组织选择部门"><p class="hint">正在读取组织架构…</p></div>
        <div class="b-roster" id="bOptions" role="group" aria-label="可选人员"></div>
      </div>
      <div id="bSelected" class="b-selected" aria-label="已选名单"></div>
      <div id="bChosenHidden" hidden></div>
      <h3>3　人数与评分规则</h3><p>自评和直属上级各 1 人。${central ? '统一发卷 · 主管按各组最低人数选人，HR 核准名单后统一下发。' : '历史项目 · 按被评人分批发卷。'}</p>
      <div class="b-fields b-four">${number('peer','平级最少人数',rules.relation_min?.peer ?? 3,0,20)}
      ${number('down','下属最少人数',rules.relation_min?.down ?? 3,0,20)}
      ${number('minOther','他评最少人数',rules.min_other_raters ?? 1,1,20)}
      ${number('max','总人数上限（含自评）',rules.max_raters ?? 12,2,25)}</div>
      <p>各组权重合计须为 100%</p><div class="b-fields b-four">
      ${Object.entries(relationName).map(([k,v]) => number(k+'Weight', v+'权重 %', rules.weights?.[k] ?? defaultWeights[k],0,100,0.01)).join('')}</div>
      <label><input type="checkbox" name="auto" ${p.automatic_relationships === false ? '' : 'checked'}> 达标名单自动通过，仅缺额送审（取消则全部送审）</label>
      ${central ? `<label><input type="checkbox" name="allowExemption" ${rules.allow_exemption !== false ? 'checked' : ''}> 允许主管按组申请人数豁免</label>` : ''}
      <h3>4　异常判定与通知</h3><div class="b-fields">
      ${(rules.min_seconds_per_item ?? rules.seconds_per_question) == null && p.id ? number('seconds','全卷最少秒数',rules.min_seconds ?? 20,0,600) : number('per','每道量表题最少秒数',rules.min_seconds_per_item ?? rules.seconds_per_question ?? 3,0,600,'any')}
      ${number('ratio','同分占比达到 %（至少 5 题）',Number(((rules.uniform_ratio ?? 0.95)*100).toFixed(2)),0.01,100,0.01)}</div>
      <label><input type="checkbox" name="feedback" ${rules.flag_empty_feedback ? 'checked' : ''}> 标记开放题仅填符号、无、没有、暂无或不知道</label>
      <div class="b-fields">${templates(p.notice_templates)}</div>
      ${readerControls(copy ? null : p.reader_rule, roster, personLabel)}</form>
      <div class="tools">${btn('保存项目草稿','createProject')}${btn('保存并核对发布','reviewDraft',null,'primary')}</div>`
  }
  let previewFromDraft = false
  function resetPreview() {
    pending = null
    find('#bReview').hidden = true
    if (previewFromDraft) {
      find('#bDraft').hidden = false
      previewFromDraft = false
    }
  }
  action('removePerson', id => {
    chosen.delete(String(id))
    resetPreview()
    renderList()
  })
  main.addEventListener('submit', event => event.preventDefault())
  main.addEventListener('input', e => {
    readerInput(e, main)
    if (e.target.matches('#bProject [name=bank]'))
      find('#bBankBreakdown').textContent = dimensionSummary(version(e.target.value)?.items || [])
    if (e.target.matches('#bProject [name]')) resetPreview()
    if (e.target.matches('#bSearch,#bPosition')) renderList()
  })
  main.addEventListener('change', event => {
    const target = event.target
    const org = target.closest?.('#bOrgTree input[data-org]')
    if (org) {
      resetPreview()
      toggleOrg(org.dataset.org, org.checked)
      return
    }
    if (target.matches?.('#bOptions input[name=person]')) {
      if (target.checked) chosen.add(target.value)
      else chosen.delete(target.value)
      resetPreview()
      syncChosen()
    }
  })
  main.addEventListener('click', event => {
    const toggle = event.target.closest?.('[data-org-toggle]')
    if (!toggle) return
    const id = toggle.dataset.orgToggle
    if (expandedOrgs.has(id)) expandedOrgs.delete(id)
    else {
      expandedOrgs.add(id)
      loadChildren(id).then(renderTree)
    }
    renderTree()
  })
  async function toggleOrg(id, on) {
    await loadSubtree(id)
    for (const nodeId of subtreeIds(id)) {
      if (on) checkedOrgs.add(nodeId)
      else checkedOrgs.delete(nodeId)
    }
    resetPreview()
    renderTree()
    renderList()
  }
  action('selectPeople', choice => {
    resetPreview()
    for (const person of visible) {
      if (choice === 'yes') chosen.add(person.id)
      else chosen.delete(person.id)
    }
    renderList()
  })
  for (const name of ['editProject','copyProject','newProject']) action(name, id => {
    const p = project(id)
    if (ctx.wizard && !ctx.guards.allow() && !confirm('切换项目将放弃尚未暂存的内容，继续？')) return
    editing = name === 'editProject' ? p : null
    chosen = new Set(name === 'copyProject' ? [] : (p?.participants || []).map(u => u.id))
    setPeople(p?.participants || [])
    treeSequence++
    resetTree()
    const el = find('#bDraft')
    el.innerHTML = form(p, name === 'copyProject')
    ctx.wizard?.open(el, name, p)
    el.hidden = false
    resetPreview()
    renderList()
    initTree()
    el.scrollIntoView({ block: 'start' })
  })
  let saving = false
  async function saveDraft(check) {
    if (saving) return
    const el = find('#bProject')
    if (ctx.wizard && !el.checkValidity()) ctx.wizard.showInvalid(el)
    if (!el.reportValidity()) return
    const data = new FormData(el)
    const n = name => Number(data.get(name))
    const participants = data.getAll('person')
    if (!participants.length) throw new Error('请至少选择一位被评人')
    const weights = Object.fromEntries(Object.keys(relationName).map(k => [k, n(k+'Weight')]))
    if (Math.abs(Object.values(weights).reduce((a,b) => a+b,0) - 100) > 1e-8) throw new Error('四组权重合计须为 100%')
    const source = editing || project(el.dataset.source)
    const body = {
      expected_rules_version: editing?.rules_version,
      name: data.get('name').trim(), bank_id: data.get('bank'), participants, purpose: data.get('purpose'),
      start_at: toISO(data.get('start')), end_at: toISO(data.get('end')), automatic_relationships: data.has('auto'),
      templates: notices(data, source?.notice_templates), reader_rule: readPreset(data),
      rules: { ...source?.rules, central_release: !editing || !!editing.rules.central_release, allow_exemption:data.has("allowExemption"), weights, min_other_raters: n('minOther'), max_raters: n('max'),
        relation_min: { up: 1, peer: n('peer'), down: n('down') }, uniform_ratio: n('ratio')/100,
        ...(data.has('per') ? { seconds_per_question: n('per') <= 60 && Number.isInteger(n('per')) ? n('per') : null,
          min_seconds_per_item: n('per') || null, ...(n('per') ? {} : { min_seconds: 0 }) } : { min_seconds: n('seconds') }),
        flag_empty_feedback: data.has('feedback') }
    }
    saving = true
    find('#bDraft').inert = true
    try {
      ctx.wizard?.complete(body, data)
      const saved = await request(editing ? '/projects/' + enc(editing.id) : '/projects', editing ? 'PATCH' : 'POST', body)
      await ctx.wizard?.saved(saved)
      if (!check) return location.reload()
      if (editing) list.splice(list.indexOf(editing), 1, saved)
      else list.unshift(saved)
      editing = saved
      el.dataset.source = saved.id
      find('#bList').innerHTML = projectRows()
      await previewProject(saved.id)
    } finally {
      saving = false
      find('#bDraft').inert = false
    }
  }
  action('createProject', () => saveDraft(false))
  action('reviewDraft', () => saveDraft(true))
  let pending
  async function previewProject(id) {
    const base = '/projects/' + enc(id)
    const [p,plan] = await Promise.all([request(base),request(base + '/precheck','POST')])
    const bank = version(p.bank_id)
    if (!bank) throw new Error('题本已变化，请刷新页面后再试')
    const r = p.rules
    const preview = find('#bReview')
    const blocked = r.central_release && plan.needs_hr.length > 0
    const weights = Object.entries(r.weights).map(([k,n]) => relationName[k] + ' ' + n + '%').join('、')
    preview.innerHTML = `<h3>发布前核对 · ${esc(p.name)}</h3>
      <p>${esc(bank.name)} V${bank.version} · ${bank.items.length} 题
      ${bank.model ? ' · 模型 ' + esc(bank.model.name) + ' V' + bank.model.version + ' · ' + esc(bank.model.audience || '通用') : ' · 未绑定能力模型'}</p>
      <p>${esc(dimensionSummary(bank.items))}</p><p>${dateText(p.start_at)} 至 ${dateText(p.end_at)}</p>
      <p>${r.central_release ? 'HR 统一发卷' : '分批发卷'} · ${p.automatic_relationships ? '达标免审' : '全部送审'} · 自评和直属上级各 1 人，平级至少 ${r.relation_min.peer ?? 0} 人，
      下属至少 ${r.relation_min.down ?? 0} 人，他评至少 ${r.min_other_raters} 人，共不超过 ${r.max_raters ?? 25} 人</p>
      <p>${esc(weights)} · 同分阈值 ${Number((r.uniform_ratio*100).toFixed(2))}% ·
      ${(r.min_seconds_per_item ?? r.seconds_per_question) == null ? '全卷 ' + r.min_seconds : '每道量表题 ' + (r.min_seconds_per_item ?? r.seconds_per_question)} 秒</p>
      <p>报告读者 · ${esc(describePreset(p.reader_rule, roster))}</p>
      <p>共 ${p.participants.length} 位被评人，符合条件 ${plan.expected} 人，预计排队 ${blocked ? 0 : plan.expected} 条指定待办</p>
      ${plan.issues?.length ? '<div class="alert warn">请核对组织关系<ul>' +
        plan.issues.map(i => `<li>${esc(i.subject)}（${esc(i.subject_id)}） · ${esc(i.manager || '无上级')} · ${esc(i.reason)}</li>`).join('') +
        '</ul></div>' : plan.needs_hr.length ? '<p class="alert warn">缺少有效主管 · ' + esc(plan.needs_hr.join('、')) + '</p>' : ''}
      <div class="b-roster">${p.participants.map(u => `<span>${esc(u.name)} · ${esc(u.department)} · ${esc(u.id)}</span>`).join('')}</div>
      <div class="tools">${btn('取消发布','cancelPublish')}${blocked ? '请先更正人员名单或主管权限' : btn('确认发布并锁定题本','confirmPublish',id,'primary')}</div>`
    pending = p
    const draft = find('#bDraft')
    if (draft && !draft.hidden) {
      draft.hidden = true
      previewFromDraft = true
    }
    preview.hidden = false
    preview.scrollIntoView({block:'start'})
  }
  action('publish', previewProject)
  action('cancelPublish', resetPreview)
  action('confirmPublish', async id => {
    const current = await request('/projects/' + enc(id))
    if (!pending || JSON.stringify(current) !== JSON.stringify(pending))
      throw new Error('项目已更新，请重新核对后发布')
    const result = await request('/projects/' + enc(id) + '/publish', 'POST')
    window.alert(`已排队 ${result.queued} 条指定待办` + (result.needs_hr.length ? '\n以下人员缺少有效主管，请核对组织关系：' + result.needs_hr.join('、') : ''))
    location.reload()
  })
  return (ctx.live ? '' : bankEditor(ctx,banks)) + `<div class="tools">${canLaunch ? (ctx.live ? '' : btn('新建项目','newProject',null,'primary')) : '请由测评管理员新建或发起项目。'}</div>
    <section id="bReview" class="card b-panel" hidden></section><section id="bDraft" class="card b-panel" hidden></section>` +
    '<div id="bList">' + projectRows() + '</div>'

  function projectRows() {
    if(ctx.projectRows) return ctx.projectRows(list,banks)
    return grid(['项目 / 题本','被评人数','状态','截止时间','操作'], list.map(p => [
      esc(p.name) + '<br>' + esc(version(p.bank_id)?.name) + ' · V' + version(p.bank_id)?.version, p.participants.length,
      status(p.status), dateText(p.end_at),
      (canLaunch && p.status === 'draft' ? btn('续编','editProject',p.id) + btn('发布项目','publish',p.id) : '') +
      (canLaunch ? btn('复制配置','copyProject',p.id) : '') +
      [link('测评进度','projects','',p.id), link(p.pending_anomalies ? '待审异常 ' + p.pending_anomalies : '计分','scores','',p.id), link('报告','reports','',p.id)].join(' · ')
    ]))
  }
}

export async function progress({ project, main, grid, link, action, status, live }) {
  const { esc, btn, toast } = window.App
  const base = '/projects/' + enc(project)
  const [p, people, schedule, relations] = await Promise.all(['','/progress','/reminder-schedule','/relationship-status'].map(path => request(base + path)))
  const active = p.status === 'active'
  const find = s => main.querySelector(s)
  const assigned = people.reduce((n,u) => n + u.assigned, 0)
  const total = field => people.reduce((n,u) => n + (u[field] || 0), 0)
  const submitted = people.reduce((n,u) => n + (u.ever_submitted ?? u.submitted), 0)
  const rate = value => assigned ? (100 * value / assigned).toFixed(2) + '%' : '暂无应收任务'
  const ready = people.filter(u => u.review === 'ready').length
  let issueKey
  action('releaseBatch', async () => {
    if (!confirm(`确认向 ${ready} 位被评人的全部评价人发放问卷？发放后调整须走换人或延期流程。`)) return
    issueKey ??= operationKey()
    const result = await request(base + '/issue', 'POST', undefined, { idempotencyKey: issueKey })
    window.alert('已排队 ' + result.queued + ' 份问卷')
    location.reload()
  })
  const approved = people.filter(u => u.review === 'approved').length
  const breakdown = group => `有效 ${group.valid} · 待审 ${group.under_review} · 重填 ${group.refill} · 无效 ${group.excluded} · 待补交 ${group.outstanding}`
  const groups = new Map(relations.map(r => [r.subject_id,r]))
  const departments = [...new Set(people.map(u => u.department))]
  const selectPeople = (keyword, state, department) => people.filter(u =>
    (!department || u.department === department) && (u.name + ' ' + u.department + ' ' + u.id).includes(keyword) &&
    (!state || (state === 'missing' ? u.submitted < u.assigned : u.review === state)))
  const selection = () => selectPeople(find('#bFilter').value.trim(), find('#bState').value, find('#bScopeDept').value)
  function scope(list) {
    const counts = new Map()
    for (const u of list) {
      const info = groups.get(u.id)
      if (!info?.manager_id || !['draft','returned'].includes(u.review)) continue
      if (!counts.has(info.manager_id)) counts.set(info.manager_id,{name:info.manager,subjects:[]})
      counts.get(info.manager_id).subjects.push(u.name)
    }
    const outstanding = list.reduce((n,u)=>n+(u.outstanding ?? Math.max(0,u.assigned-u.submitted)),0)
    const managers = [...counts].map(([id,item])=>`<label><input type="checkbox" name="bSupervisor" value="${esc(id)}">
      ${esc(item.name)}（${esc(id)}）· 待指定 ${item.subjects.length} 人 · ${esc(item.subjects.join('、'))}</label>`)
    return `<div class="tools">当前范围 ${list.length} 位被评人 · 待补交 ${outstanding} 份
      ${active && outstanding ? btn('催当前范围未交答卷','remindFiltered') : ''}</div>
      ${active && managers.length ? `<details><summary>按主管催指定（${managers.length} 位主管）</summary>
        <div class="b-roster">${managers.join('')}</div>
        <div class="tools">${btn('全选当前主管','selectManagers')}${btn('催选中主管','remindSelected')}</div></details>` : ''}`
  }
  action('selectManagers', () => main.querySelectorAll('[name=bSupervisor]').forEach(el => { el.checked = true }))
  async function sendFor(kind) {
    const chosen = new Set(Array.from(main.querySelectorAll('[name=bSupervisor]:checked'), el => el.value))
    const list = selection().filter(u=>kind === 'answers' ? u.submitted < u.assigned :
      ['draft','returned'].includes(u.review) && chosen.has(groups.get(u.id)?.manager_id))
    if (!list.length) throw new Error(kind === 'answers' ? '当前范围没有待交答卷' : '请先选择主管')
    if (list.length>250) throw new Error('每次最多 250 位被评人，请继续按部门或姓名缩小范围')
    const subjects = Object.fromEntries(list.map(u => [u.id,kind === 'answers' ? null : groups.get(u.id).manager_id]))
    const actionText = kind === 'answers' ? '只催未交和待重填答卷' : '催 '+chosen.size+' 位主管完成指定'
    if (!confirm(`项目「${p.name}」· ${actionText}。范围为 ${list.length} 位被评人，24 小时内跳过重复项。\n${list.map(u=>u.name+'（'+u.id+'）').join('、')}`)) return
    const result = await request(base + '/reminders/scoped','POST',{kind,subjects},{idempotencyKey:operationKey()})
    const issues = list.filter(u=>result.results[u.id] && !['queued','recent'].includes(result.results[u.id]))
    find('#bScopeResult').textContent = `已排队 ${result.queued} 项，跳过 ${result.skipped} 项。` +
      issues.map(u=>u.name+' · '+result.results[u.id]).join('。')
  }
  action('remindSelected', () => sendFor('assignment'))
  action('remindFiltered', () => sendFor('answers'))
  function rows(list) {
    return grid(['被评人 / 部门','指定人','关系','曾提交 / 应收','操作'],list.map(u => [
      esc(u.name) + ' · ' + esc(u.department), esc(groups.get(u.id)?.manager || '待核对'),
      u.review === 'ready' ? '待统一发卷' : status(u.review), `${u.ever_submitted ?? u.submitted} / ${u.assigned}${u.valid == null ? '' :
        `<details><summary>${breakdown(u)}</summary>${Object.entries(u.groups).map(([k,g]) =>
          `<p>${relationName[k]} · ${g.ever_submitted} / ${g.assigned} · ${breakdown(g)}</p>`).join('')}</details>`}`,
      link('评价关系','rel-hr',u.id,project) +
      (u.assigned ? btn('回收明细','showProgress',u.id) : '') +
      (active && ['draft','returned'].includes(u.review) ? btn('催指定','remindManager',u.id) : '') +
      (active && u.submitted < u.assigned ? btn('催答卷','remindSubject',u.id) : '') +
      (active && p.end_at && u.assigned ? btn('按人延期','extendSubject',u.id) : '')
    ]))
  }
  main.addEventListener('input', e => {
    if (e.target.matches('#bFilter,#bState,#bScopeDept')) {
      const list = selection()
      find('#bRows').innerHTML = rows(list)
      find('#bScope').innerHTML = scope(list)
      find('#bScopeResult').textContent = ''
      find('#bDetails').textContent = ''
    }
  })
  action('showProgress', async id => {
    const tasks = await request(base + '/progress/' + enc(id))
    const el = find('#bDetails')
    el.innerHTML = `<h3>${esc(people.find(u => u.id === id).name)} · 回收明细</h3>` +
      grid(['评价人','关系','进度','截止时间','操作'], tasks.map(t => [
        esc(t.name), esc(relationName[t.relation]), ({valid:'有效',pending:'待审核',excluded:'无效',refill:'待重填',in_progress:'填写中',not_started:'未开始'})[t.collection_state] || status(t.status),
        dateText(t.end_at), (active && t.status === 'pending' ? btn('单项催办','remindTask',t.id) : '') +
        (active && p.end_at ? btn('单卷延期','extendTask',t.id) : '')
      ]))
    el.scrollIntoView({ block: 'center' })
  })
  async function remind(path, scope) {
    if (!confirm(`项目「${p.name}」 · ${scope}。仅催办未完成事项，同一条任务 24 小时内不重复通知。确认继续？`)) return
    const result = await request(base + path,'POST')
    toast(`已排队 ${result.queued} 项，跳过 ${result.skipped || 0} 项`)
  }
  const subjectName = id => people.find(u => u.id === id).name
  action('remindAll', () => remind('/remind','全部未交及待重填答卷，共 ' + total('outstanding') + ' 项'))
  action('remindSubject', id => remind('/remind?subject=' + enc(id),subjectName(id) + ' 的全部待交答卷'))
  action('remindTask', (id,el) => remind('/remind?task_id=' + enc(id),find('#bDetails h3').textContent + ' · ' + el.closest('tr').cells[0].textContent + ' 的单份答卷'))
  action('remindManager', id => remind('/relations/' + enc(id) + '/reminders/queue','请 ' + (groups.get(id)?.manager || '主管') + ' 为 ' + subjectName(id) + ' 指定评价人'))
  async function extend(scope, label) {
    const end_at = toISO(find('#bEnd').value)
    if (!end_at) throw new Error('请先设置新的截止时间')
    const preview = await request(base + '/deadline','PATCH',{ ...scope, end_at, preview:true, previous_end_at:p.end_at })
    if (!confirm(`${label} 延期至 ${dateText(end_at)}，影响 ${preview.affected} 份，通知 ${preview.pending} 份待交。确认继续？`)) return
    const reason = window.prompt('请填写延期原因')
    if (!reason?.trim()) return
    const result = await request(base + '/deadline','PATCH',{ ...scope, end_at, reason, previous_end_at:p.end_at })
    window.alert('已延期，重新排队 ' + result.queued + ' 项')
    location.reload()
  }
  action('extend', () => extend({},'全项目'))
  action('extendSubject', id => extend({subject_id:id},subjectName(id)))
  action('extendTask', (id,el) => extend({task_id:id},el.closest('tr').cells[0].textContent + ' 的单份答卷'))
  action('saveTemplates', async () => {
    await request(base + '/templates','PUT',notices(new FormData(find('#bTemplate')),p.notice_templates))
    toast('已更新后续通知模板')
  })
  action('saveSchedule', async () => {
    const days = field => [...new Set(find(field).value.split(/[,，\s]+/).filter(Boolean).map(Number))]
    const days_before = days('#bDays'), assignment_days_before = days('#bAssignmentDays')
    for (const values of [days_before,assignment_days_before]) {
      if (values.length > 10 || values.some(n => !Number.isInteger(n) || n < 1 || n > 30)) throw new Error('每类最多 10 项，请填 1 至 30 之间的整数')
    }
    const result = await request(base + '/reminder-schedule','PUT',{days_before,assignment_days_before})
    find('#bDays').value = result.days_before.join(',')
    find('#bAssignmentDays').value = (result.assignment_days_before || []).join(',')
    toast('已更新自动提醒')
  })
  action('exportBasic', async () => {
    const scores = await request(base + '/scores')
    if (!scores.length) throw new Error('还没有计分结果，请先在异常与计分中完成计分')
    const dims = [...new Set(scores.flatMap(s => Object.keys(s.dimensions)))]
    const lines = [['被评人','被评人编号','题本ID','四组加权分','他评均分','有效份数', ...dims],
      ...scores.map(s => [s.subject,s.subject_id,p.bank_id,s.overall,s.other_overall,s.valid_count,...dims.map(d => s.dimensions[d]?.weighted)])]
    const cell = value => '"' + String(value ?? '').replace(/^\s*[=+@-]/, "'$&").replaceAll('"','""') + '"'
    const a = document.createElement('a')
    a.download = p.name + '-基础分值.csv'
    a.href = URL.createObjectURL(new Blob(['\ufeff',lines.map(line => line.map(cell).join(',')).join('\r\n')],{ type:'text/csv;charset=utf-8' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href),1000)
  })
  return `<section class="card b-panel"><div class="tools">${link('返回项目','projects')}<b>${esc(p.name)}</b>${status(p.status)}
    ${link('异常与计分（待审 ' + (p.pending_anomalies || 0) + '）','scores','',project)}${live ? link('导出项目统计','export','',project,'btn') : btn('导出基础分值','exportBasic')}
    <a class="btn" href="/api${esc(base)}/answers.csv" download>导出已交答卷（匿名明细）</a></div>
    ${active && p.rules?.central_release && !approved ? `<div class="tools"><b>名单已核准 ${ready} / ${people.length} 人</b>
    ${ready === people.length ? btn('统一发卷','releaseBatch',null,'primary') : '请完成全部指定、豁免和调权后统一发卷。'}</div>` : ''}
    <p>已发卷 ${approved} / ${people.length} 人 · 待审 ${total('under_review')} · 待重填 ${total('refill')} · 无效 ${total('excluded')} · 待补交 ${total('outstanding')}</p>
    <div class="tools"><span class="b-metric">曾提交 ${submitted} / ${assigned} · ${rate(submitted)}</span>
    <span class="b-metric">当前已交 ${total('submitted')} / ${assigned} · ${rate(total('submitted'))}</span>
    <span class="b-metric">有效 ${total('valid')} / ${assigned} · ${rate(total('valid'))}</span>
    <progress value="${submitted}" max="${assigned || 1}"></progress>共 ${people.length} 位被评人 · 截止 ${dateText(p.end_at)}
    ${active ? btn('催办全部未交','remindAll',null,'primary') : ''}</div>
    ${p.status !== 'closed' ? `<details><summary>通知模板、自动提醒与延期</summary>
      <form class="b-fields" id="bTemplate">${templates(p.notice_templates)}</form>${btn('保存通知模板','saveTemplates')}
      <p>分别设置截止前天数，逗号分隔，留空停用。仅提醒未完成事项，24 小时内不重复。</p>
      <div class="tools"><label>自动催指定（截止前天数）<input id="bAssignmentDays" placeholder="5,3" value="${esc((schedule.assignment_days_before || []).join(','))}"></label>
      <label>自动催答卷（截止前天数）<input id="bDays" placeholder="7,2" value="${esc(schedule.days_before.join(','))}"></label>
      ${btn('保存自动提醒','saveSchedule')}</div></details>` : ''}
    ${active && p.end_at ? `<div class="tools"><label>新截止时间 <input id="bEnd" type="datetime-local" value="${localTime(p.end_at)}"></label>
    ${btn('全项目延期','extend')}也可设置时间后在下方按人或按单卷延期</div>` : ''}
    <div class="tools"><input type="search" id="bFilter" placeholder="搜索被评人或部门">
    <select id="bScopeDept" aria-label="按被评人部门筛选"><option value="">全部部门</option>${departments.map(d=>`<option>${esc(d)}</option>`).join('')}</select>
    <select id="bState" aria-label="按进度筛选">
    <option value="">全部状态</option><option value="draft">待指定</option><option value="review">待审核</option>
    <option value="ready">待统一发卷</option><option value="returned">已退回</option><option value="missing">有未交答卷</option></select></div>
    <div id="bScope">${scope(people)}</div><div id="bScopeResult" role="status"></div>
    <div id="bDetails"></div><div id="bRows">${rows(people)}</div></section>`
}
