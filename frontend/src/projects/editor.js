import {localTime} from '../shared/forms.js'
import * as dom from '../shared/dom.js'
import { catalogVersion, request, relationName, defaultWeights, operationKey } from '../shared/api.ts'
import { dimensionSummary } from '../catalog/bankTemplate.js'
import '../administration/admin.css'
import '../operations/operations.css'
import { readerFields, openingFields, bindReaders } from '../administration/rules.js'
import { readPreset, readerInput, describePreset } from '../reports/readerRules.js'
import '../assessment/assessment.css'
import { answerExport } from '../management/answerExport.js'
import { reviewFields, summarizeChecks } from './projectReview.js'
import { releasePanel } from './projectRelease.js'

const enc = encodeURIComponent
const dateText = date => date ? new Date(date).toLocaleString('zh-CN', { hour12: false }) : '未设置'
const toISO = value => value ? new Date(value).toISOString() : null
const noticeLabels = {task:'发卷通知',assignment_title:'催指定标题',assignment_reminder:'催指定补充说明',reminder_title:'催答卷标题',reminder:'催办通知'}
const templates = (current = {}) => Object.entries(noticeLabels).map(([k,label]) =>
  `<label>${label}${k.endsWith('_title') ? `<input name="${k}" maxlength="80" value="${dom.esc(current[k] || '')}">` :
    `<textarea name="${k}" maxlength="500">${dom.esc(current[k] || '')}</textarea>`}</label>`).join('')
const notices = (form, current = {}) => ({ ...current, ...Object.fromEntries(Object.keys(noticeLabels).map(k=>[k,form.get(k)])) })

export async function projects(ctx) {
  const { action, main } = ctx
  const canLaunch = ctx.user.role === 'hr'
  const { esc, btn } = dom
  const [list, banks, roster, departmentTree] = await Promise.all([
    request(ctx.user.role==='admin'?'/projects?overview=true':'/projects'), request('/banks'), request('/assignable'),
    request('/departments?flat=true').catch(() => [])
  ])
  const find = selector => main.querySelector(selector)
  if (![list, banks, roster].every(Array.isArray)) throw new Error('读取失败，项目、题本或人员列表格式异常，请重新读取。')
  const project = id => list.find(p => p.id === id)
  const version = id => banks.find(b => b.id === id)
  const deptKey = u => u.department_id || ('dept:' + (u.department || ''))
  const manual = new Set(), excluded = new Set()
  const filters = {position:new Set(), level:new Set()}
  function selectOne(id, on) {
    if (on) { manual.add(id); excluded.delete(id); chosen.add(id) }
    else { manual.delete(id); excluded.add(id); chosen.delete(id) }
  }
  const personLabel = u => [u.name, u.department, u.position && '岗位 ' + u.position,
    u.level && '职级 ' + u.level, u.employee_no && '工号 ' + u.employee_no, u.id].filter(Boolean).join(' · ')
  let editing, updateReaders
  let chosen = new Set()
  let people = new Map()
  let visible = []
  const treeNodes = new Map(), treeRoots = [], checkedOrgs = new Set(), expandedOrgs = new Set()
  for (const node of Array.isArray(departmentTree) ? departmentTree : []) {
    treeNodes.set(node.id, { ...node, children: [] })
  }
  // Older directories may return only a department name on the roster.
  for (const u of roster) {
    const id = deptKey(u)
    if (!treeNodes.has(id)) treeNodes.set(id, { id, name: u.department || '未分部门', children: [] })
  }
  for (const node of treeNodes.values()) {
    const parent = treeNodes.get(node.parent_id)
    if (parent) parent.children.push(node.id)
    else treeRoots.push(node.id)
  }
  function checkBranch(id, on, selection = checkedOrgs) {
    if (on) selection.add(id)
    else selection.delete(id)
    for (const child of treeNodes.get(id).children) checkBranch(child, on, selection)
  }
  function revealDepartment(id) {
    let parent = treeNodes.get(id)?.parent_id
    const seen = new Set()
    while (treeNodes.has(parent) && !seen.has(parent)) {
      seen.add(parent)
      expandedOrgs.add(parent)
      parent = treeNodes.get(parent).parent_id
    }
  }
  function nodeState(id) {
    const { children } = treeNodes.get(id)
    const self = checkedOrgs.has(id)
    if (!children.length) return self ? 'on' : 'off'
    const states = children.map(nodeState)
    if (self && states.every(state => state === 'on')) return 'on'
    if (!self && states.every(state => state === 'off')) return 'off'
    return 'ind'
  }
  function syncDepartmentFilters(confirmed, filtersOnly = false) {
    const pool = checkedOrgs.size ? roster.filter(u => checkedOrgs.has(deptKey(u))) : roster
    if (!filtersOnly) for (const [key, selected] of Object.entries(filters)) {
      const choices = new Set(pool.map(u => u[key]).filter(Boolean))
      for (const value of selected) if (!choices.has(value)) selected.delete(value)
      find('[data-filter-box="'+key+'"]').innerHTML = [...choices].map(v =>
        `<label><input type="checkbox" data-filter="${key}" value="${esc(v)}" ${selected.has(v)?'checked':''}> ${esc(v)}</label>`).join('') || '暂无数据'
    }
    visible = checkedOrgs.size || filters.position.size || filters.level.size
      ? pool.filter(u => Object.entries(filters).every(([key,set]) => !set.size || set.has(u[key]))) : []
    if (confirmed) {
      const batch = new Set(visible.map(u => u.id))
      for (const id of manual) if (!confirmed.has(id)) manual.delete(id)
      for (const id of confirmed) if (!batch.has(id)) manual.add(id)
      for (const id of batch) confirmed.has(id) ? excluded.delete(id) : excluded.add(id)
    }
    chosen = new Set([...manual, ...visible.map(u=>u.id).filter(id=>!excluded.has(id))])
    renderTree()
    renderList()
    resetPreview()
  }
  function renderTree() {
    const box = find('#bOrgTree')
    if (!box) return
    if (!treeRoots.length) { box.innerHTML = '<p class="hint">暂无部门数据，可直接搜索人员。</p>'; return }
    const rows = []
    const walk = (id, depth) => {
      const node = treeNodes.get(id)
      if (!node) return
      const children = node.children
      const expandable = children.length > 0
      const expanded = expandedOrgs.has(id)
      const state = nodeState(id)
      rows.push(`<div class="b-org-node" style="--depth:${depth}">
        ${expandable ? `<button type="button" class="b-org-toggle" data-org-toggle="${esc(id)}" aria-expanded="${expanded}" aria-label="${expanded ? '收起' : '展开'}${esc(node.name)}">${expanded ? '▾' : '▸'}</button>` :
          '<span class="b-org-toggle" aria-hidden="true"></span>'}
        <label><input type="checkbox" data-org="${esc(id)}" ${state === 'on' ? 'checked' : ''} ${state === 'ind' ? 'data-ind="1"' : ''}> ${esc(node.name)}</label></div>`)
      if (expanded) children.forEach(child => walk(child, depth + 1))
    }
    treeRoots.forEach(id => walk(id, 0))
    box.innerHTML = rows.join('')
    box.querySelectorAll('input[data-ind="1"]').forEach(el => { el.indeterminate = true })
  }
  function setSubjects(ids) {
    manual.clear()
    for (const id of ids) manual.add(id)
    chosen = new Set(manual)
    renderList()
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
      return `<div class="b-chip" title="${esc(title)}">${esc(name)}<button type="button" class="b-chip-remove" data-act="removePerson" data-arg="${esc(id)}" aria-label="移除 ${esc(name)}" title="移除">×</button></div>`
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
    updateReaders?.([...chosen].map(id=>people.get(id)).filter(Boolean))
  }
  function renderList() {
    const box = find('#bOptions')
    if (!box) return
    const keyword = find('#bSearch').value.trim().toLowerCase()
    const matches = find('#bMatches')
    matches.hidden = !keyword
    matches.innerHTML = keyword ? roster.filter(u => personLabel(u).toLowerCase().includes(keyword)).map(u =>
      `<div><span>${esc(personLabel(u))}</span><button type="button" class="btn sm" data-add-person="${esc(u.id)}" ${manual.has(u.id)?'disabled':''}>${manual.has(u.id)?'已加入':'加入'}</button></div>`
    ).join('') || '没有匹配的人员' : ''
    const filtering = checkedOrgs.size || filters.position.size || filters.level.size
    box.innerHTML = visible.length
      ? visible.map(u => `<label title="${esc(personLabel(u))}"><input type="checkbox" name="person" value="${esc(u.id)}" ${chosen.has(u.id) ? 'checked' : ''}>
        ${esc(u.name)}</label>`).join('')
      : `<p class="hint">${filtering ? '没有匹配的人员。' : '勾选部门、岗位或职级后自动加入匹配人员，可逐人取消。'}</p>`
    syncChosen()
  }
  function form(p = {}, copy = false) {
    const rules = p.rules || {}
    const central = !copy && !!rules.central_release
    const automatic = copy || p.automatic_relationships !== false
    const delivery = central ? '待全部名单核准后，由 HR 统一发卷。' : '按被评人自动发卷。'
    const review = automatic ? '人数达标自动通过。' : '此项目要求所有名单送审。'
    const gap = central && rules.allow_exemption === false ? '此项目不允许豁免。' : '人数不足时，主管填写原因，交 HR 审核。'
    const number = (name, title, value, min, max, step = 1) => `<label>${title}
      <input type="number" required name="${name}" value="${esc(value)}" min="${min}" max="${max}" step="${step}"></label>`
    return `<form id="bProject" data-source="${esc(p.id)}"><h3>1　项目与题本</h3><div class="b-fields">
      <label>项目名称<input required maxlength="150" name="name" value="${esc(p.name || '')}${copy ? ' 副本' : ''}"></label>
      <label>题本版本<select name="bank" required><option value="">请选择已发布题本</option>${banks.filter(b => b.published !== false && b.active !== false && b.model?.active !== false).map(b =>
        `<option value="${esc(b.id)}" ${p.bank_id === b.id ? 'selected' : ''}>${esc(b.name)} · ${esc(catalogVersion(b))} · ${b.items.length} 题${b.unified ? '' : '（旧规则）'}${b.model ? ' · ' + esc(b.model.name) + ' ' + esc(catalogVersion(b.model)) + ' · ' + esc(b.model.audience || '通用') : ''}</option>`).join('')}</select></label>
      <label>开始时间<input name="start" type="datetime-local" value="${copy ? '' : localTime(p.start_at)}"></label>
      <label>截止时间<input required name="end" type="datetime-local" value="${copy ? '' : localTime(p.end_at)}"></label></div>
      <p id="bBankBreakdown">${esc(dimensionSummary(version(p.bank_id)?.items || []))}</p>
      <label>测评目的<textarea maxlength="1500" name="purpose">${esc(p.purpose)}</textarea></label>
      <h3>2　被评人</h3><label>单独添加人员 <input type="search" aria-label="搜索人员" placeholder="姓名、工号或编号" id="bSearch"></label>
      <div id="bMatches" hidden></div>
      <p>批量选择 · 同类条件可多选，结果与单独添加的人员合并去重。</p>
      <div class="b-filters"><b>岗位</b><div id="bPosition" data-filter-box="position"></div>
        <b>职级</b><div id="bLevel" data-filter-box="level"></div></div>
      <div class="tools">
      ${ctx.wizard ? btn('按组织选择','chooseSubjects',null,'primary',' type="button"') : ''}
      ${btn('选中筛选结果','selectPeople','yes','', ' type="button"')}${btn('移除筛选结果','selectPeople','no','', ' type="button"')}</div>
      <div class="b-picker">
        <div id="bOrgTree" class="b-org-tree" role="group" aria-label="按组织选择部门"></div>
        <div class="b-roster" id="bOptions" role="group" aria-label="可选人员"></div>
      </div>
      <div id="bChosenHidden" hidden></div>
      <b id="bCount" role="status">已选 ${chosen.size} 人</b>
      <div id="bSelected" class="b-selected" aria-label="已选名单"></div>
      <h3>3　人数与评分规则</h3>
      <p class="b-policy">${review}${gap}${delivery}自评和直属上级各 1 人，不能豁免。</p>
      <div class="b-fields b-four"><label>上级最少人数<input type="number" name="upMinimum" value="1" readonly title="直属上级固定为 1 人"></label>
      ${number('peer','平级最少人数',rules.relation_min?.peer ?? 3,0,20)}
      ${number('down','下属最少人数',rules.relation_min?.down ?? 3,0,20)}
      ${number('max','总人数上限（含自评）',rules.max_raters ?? 12,2,25)}</div>
      <input type="hidden" name="minOther" value="${esc(rules.min_other_raters ?? 1)}">
      <p id="otherFloor" hidden></p>
      <p>各组权重合计须为 100%</p><div class="b-fields b-four">
      ${Object.entries(relationName).map(([k,v]) => number(k+'Weight', v+'权重 %', rules.weights?.[k] ?? defaultWeights[k],0,100,0.01)).join('')}</div>
      <div class="b-no-down">
        <h3>无下属管理者计分权重</h3>
        <p>按项目发布时的在职直属下属名单判断。下属未交卷或调岗不会改变适用规则。</p>
        <div class="b-fields">${Object.entries({up:40,self:30,peer:30}).map(([k,v]) =>
          number(k+'NoDown',relationName[k]+'权重 %',rules.no_down_weights?.[k] ?? v,0,100,0.01)).join('')}</div>
      </div>
      <h3>4　异常判定与通知</h3>${reviewFields(rules, !!p.id)}
      <div class="b-fields">${templates(p.notice_templates)}</div>
      <details id="readerSetup" class="adm-rules"><summary>授权对象预设</summary>
        ${readerFields(copy ? null : p.reader_rule)}
      </details>
      <div class="report-mode">${openingFields(copy ? {} : p,'reportMode','reportAt')}</div>
      <p class="b-policy">默认对象决定可授权的人员范围。报告经审核、客户确认并核对授权名单后，才按项目设置开放。自动开放时间留空时，满足条件即可开放。</p></form>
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
  function updateChecks(reset = false) {
    const el = find('#bProject')
    summarizeChecks(el, version(el.elements.bank.value)?.items || [], reset)
  }
  action('resetChecks', () => {
    updateChecks(true)
    resetPreview()
  })
  action('chooseSubjects', () => {
    const el = find('#bProject')
    // Keep the dialog's filter separate until the user confirms the selection.
    const departments = new Set(checkedOrgs)
    const scope = {
      departments, deptKey,
      toggle: (id, on) => checkBranch(id, on, departments)
    }
    ctx.wizard.pickSubjects(roster, treeNodes, chosen, scope, ids => {
      if (el !== find('#bProject')) return
      resetPreview()
      checkedOrgs.clear()
      for (const id of departments) {
        checkedOrgs.add(id)
        revealDepartment(id)
      }
      filters.position.clear()
      filters.level.clear()
      syncDepartmentFilters(new Set(ids))
    })
  })
  action('removePerson', id => {
    selectOne(String(id), false)
    resetPreview()
    renderList()
  })
  main.addEventListener('submit', event => event.preventDefault())
  main.addEventListener('input', e => {
    readerInput(e, main)
    if (e.target.matches('#bProject [name=bank]'))
      find('#bBankBreakdown').textContent = dimensionSummary(version(e.target.value)?.items || [])
    if (e.target.matches('#bProject [name=bank], .review-settings input')) updateChecks()
    if (e.target.matches('#bProject [name]')) resetPreview()
    if (e.target.matches('#bSearch')) renderList()
  })
  main.addEventListener('change', event => {
    const target = event.target
    if (target.matches('[data-filter]')) {
      const set = filters[target.dataset.filter]
      if (target.checked) set.add(target.value)
      else set.delete(target.value)
      syncDepartmentFilters(null, true)
      return
    }
    const org = target.closest?.('#bOrgTree input[data-org]')
    if (org) {
      checkBranch(org.dataset.org, org.checked)
      if (!checkedOrgs.size) {
        filters.position.clear()
        filters.level.clear()
      }
      syncDepartmentFilters()
      return
    }
    if (target.matches?.('#bOptions input[name=person]')) {
      selectOne(target.value, target.checked)
      resetPreview()
      renderList()
    }
  })
  main.addEventListener('click', event => {
    const add = event.target.closest('[data-add-person]')
    if (add) {
      selectOne(add.dataset.addPerson, true)
      resetPreview()
      renderList()
      return
    }
    const toggle = event.target.closest?.('[data-org-toggle]')
    if (!toggle) return
    const id = toggle.dataset.orgToggle
    if (expandedOrgs.has(id)) expandedOrgs.delete(id)
    else expandedOrgs.add(id)
    renderTree()
  })
  action('selectPeople', choice => {
    resetPreview()
    for (const person of visible) {
      selectOne(person.id, choice === 'yes')
    }
    renderList()
  })
  for (const name of ['editProject','copyProject','newProject']) action(name, async id => {
    const p = project(id)
    if (ctx.wizard && !ctx.guards.allow() && !confirm('切换项目将放弃尚未暂存的内容，继续？')) return
    const policy = ctx.wizard && name === 'editProject' ? await Promise.all(
      ['reminder-schedule','mail-status'].map(key=>request('/projects/'+enc(id)+'/'+key))) : null
    editing = name === 'editProject' ? p : null
    chosen = new Set(name === 'copyProject' ? [] : (p?.participants || []).map(u => u.id))
    people = new Map([...(p?.participants || []), ...roster].map(u => [u.id, u]))
    checkedOrgs.clear()
    expandedOrgs.clear()
    manual.clear()
    for (const id of chosen) manual.add(id)
    excluded.clear()
    filters.position.clear()
    filters.level.clear()
    const el = find('#bDraft')
    updateReaders = null
    el.innerHTML = form(p, name === 'copyProject')
    syncDepartmentFilters()
    const restored = ctx.wizard?.open(el, name, p, setSubjects, policy)
    const manualIds = new Set(restored?.manual || editing?.participants.filter(u=>u.manual_only).map(u=>u.id))
    updateReaders = bindReaders(ctx,find('#bProject'),roster,{
      reader_rule: restored ? {specified_ids:restored.readerId} : editing?.reader_rule,
      participants:[...chosen].map(id=>({...people.get(id),id,manual_only:manualIds.has(id)}))
    },resetPreview)
    ctx.wizard?.markReady()
    el.hidden = false
    resetPreview()
    updateChecks()
    const floor = Number(find('[name=minOther]').value)
    if (floor > 1) {
      find('#otherFloor').hidden = false
      find('#otherFloor').textContent = '原配置另要求他评合计至少 ' + floor + ' 人，包含上级、平级和下属。'
    }
    if (ctx.wizard) window.scrollTo(0,0)
    else el.scrollIntoView({ block: 'start' })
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
    if (participants.length > 500) throw new Error('每个项目最多选择 500 位被评人')
    if (1 + Math.max(1 + n('peer') + n('down'), n('minOther')) > n('max'))
      throw new Error('人数上限须容纳自评、直属上级及各组最低人数')
    const weights = Object.fromEntries(Object.keys(relationName).map(k => [k, n(k+'Weight')]))
    if (Math.abs(Object.values(weights).reduce((a,b) => a+b,0) - 100) > 1e-8) throw new Error('四组权重合计须为 100%')
    const no_down_weights = Object.fromEntries(['up','self','peer'].map(k => [k, n(k+'NoDown')]))
    if (Math.abs(Object.values(no_down_weights).reduce((a,b) => a+b,0) - 100) > 1e-8) throw new Error('无下属权重合计须为 100%')
    const source = editing || project(el.dataset.source)
    const body = {
      expected_rules_version: editing?.rules_version,
      name: data.get('name').trim(), bank_id: data.get('bank'), participants, purpose: data.get('purpose'),
      start_at: toISO(data.get('start')), end_at: toISO(data.get('end')), automatic_relationships: editing?.automatic_relationships ?? true,
      templates: notices(data, source?.notice_templates), reader_rule: readPreset(data),
      rules: { ...source?.rules, central_release: !!editing?.rules.central_release,
        allow_exemption: editing?.rules.allow_exemption ?? true, weights, no_down_weights, min_other_raters: n('minOther'), max_raters: n('max'),
        relation_min: { up: 1, peer: n('peer'), down: n('down') }, uniform_ratio: n('ratio')/100,
        check_speed: data.has('check_speed'), check_uniform: data.has('check_uniform'),
        check_missing: data.has('check_missing'), missing_ratio: n('missingRatio')/100,
        ...(data.has('per') ? { seconds_per_question: n('per') <= 60 && Number.isInteger(n('per')) ? n('per') : null,
          min_seconds_per_item: n('per') || null, ...(n('per') ? {} : { min_seconds: 0 }) } : { min_seconds: n('seconds') }),
        flag_empty_feedback: data.has('feedback') }
    }
    saving = true
    find('#bDraft').inert = true
    try {
      ctx.wizard?.complete(body, data)
      let saved = await request(editing ? '/projects/' + enc(editing.id) : '/projects', editing ? 'PATCH' : 'POST', body)
      // Creation and send-policy are separate endpoints. Keep the new draft ID
      // even if the second request fails, so a retry cannot create a duplicate.
      if (editing) list.splice(list.indexOf(editing), 1, saved)
      else list.unshift(saved)
      editing = saved
      el.dataset.source = saved.id
      const mode = data.get('reportMode'), open = data.get('reportAt')
      const openAt = open ? new Date(open+'+08:00').toISOString() : null
      const manualPeople = data.getAll('manual')
      const changed = saved.participants.some(u => !!u.manual_only !== manualPeople.includes(u.id))
      const timeChanged = (openAt || saved.open_at) && Date.parse(openAt) !== Date.parse(saved.open_at)
      if (changed || mode !== (saved.send_mode || 'manual') || timeChanged) {
        try {
          if (!saved.policy_version) throw Error('未返回授权版本，请刷新后核对')
          const configured = await request('/projects/' + enc(saved.id) + '/send-policy','PUT',{
            mode, open_at: openAt, expected_policy_version: saved.policy_version,
            manual_people: manualPeople
          })
          list[list.indexOf(saved)] = editing = saved = configured
        } catch (err) {
          find('#bList').innerHTML = projectRows()
          throw Error('项目草稿已保存，报告开放方式未确认，已停止发布。' + err.message)
        }
      }
      await ctx.wizard?.saved(saved)
      if (!check) return location.reload()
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
      <p>${esc(bank.name)} ${esc(catalogVersion(bank))} · ${bank.items.length} 题
      ${bank.model ? ' · 模型 ' + esc(bank.model.name) + ' ' + esc(catalogVersion(bank.model)) + ' · ' + esc(bank.model.audience || '通用') : ' · 未绑定能力模型'}</p>
      <p>${esc(dimensionSummary(bank.items))}</p><p>${dateText(p.start_at)} 至 ${dateText(p.end_at)}</p>
      <p>${r.central_release ? 'HR 统一发卷' : '分批发卷'} · ${p.automatic_relationships ? '达标免审' : '全部送审'} · 自评和直属上级各 1 人，平级至少 ${r.relation_min.peer ?? 0} 人，
      下属至少 ${r.relation_min.down ?? 0} 人，他评至少 ${r.min_other_raters} 人，共不超过 ${r.max_raters ?? 25} 人</p>
      <p>${esc(weights)} · 同分阈值 ${Number((r.uniform_ratio*100).toFixed(2))}% ·
      ${(r.min_seconds_per_item ?? r.seconds_per_question) == null ? '全卷 ' + r.min_seconds : '每道量表题 ' + (r.min_seconds_per_item ?? r.seconds_per_question)} 秒</p>
      <p>授权对象 · ${esc(describePreset(p.reader_rule, roster))}　${p.send_mode === 'auto' ? '满足条件后自动开放' : 'HR 手动开放'}${p.open_at ? ' · ' + dateText(p.open_at) : ''}</p>
      <p>共 ${p.participants.length} 位被评人，符合条件 ${plan.expected} 人，预计排队 ${blocked ? 0 : plan.expected} 条指定待办</p>
      ${plan.issues?.length ? '<div class="alert warn">请核对组织关系<ul>' +
        plan.issues.map(i => `<li>${esc(i.subject)}（${esc(i.subject_id)}） · ${esc(i.manager || '无上级')} · ${esc(i.reason)}</li>`).join('') +
        '</ul></div>' : plan.needs_hr.length ? '<p class="alert warn">缺少有效主管 · ' + esc(plan.needs_hr.join('、')) + '</p>' : ''}
      <div class="b-roster">${p.participants.map(u => `<span title="${esc(u.department)} · ${esc(u.id)}">${esc(u.name)}</span>`).join('')}</div>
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
  return `<div class="tools">${canLaunch ? '' : '可在下方编辑任一项目的问卷和评分。新建和发起项目由测评管理员办理。'}</div>
    <section id="bReview" class="card b-panel" hidden></section><section id="bDraft" class="card b-panel" hidden></section>` +
    '<div id="bList">' + projectRows() + '</div>'

  function projectRows() {
    return ctx.projectRows(list, banks)
  }
}

export async function progress({ project, main, grid, link, action, status }) {
  const { esc, btn, toast } = dom
  const base = '/projects/' + enc(project)
  const [p, people, schedule, relations] = await Promise.all(['','/progress','/reminder-schedule','/relationship-status'].map(path => request(base + path)))
  const active = p.status === 'active'
  const find = s => main.querySelector(s)
  const assigned = people.reduce((n,u) => n + u.assigned, 0)
  const total = field => people.reduce((n,u) => n + (u[field] || 0), 0)
  const submitted = people.reduce((n,u) => n + (u.ever_submitted ?? u.submitted), 0)
  const rate = value => assigned ? (100 * value / assigned).toFixed(2) + '%' : '暂无应收任务'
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
    if (!confirm(`项目「${p.name}」· ${actionText}。范围为 ${list.length} 位被评人，${schedule.cooldown_hours || 24} 小时内跳过重复项。\n${list.map(u=>u.name+'（'+u.id+'）').join('、')}`)) return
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
      (`<a class="btn sm" href="?page=audit&amp;action=催办&amp;reference=${enc(project+'/'+u.id)}">催指定记录</a>`) +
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
    if (!confirm(`项目「${p.name}」 · ${scope}。仅催办未完成事项，同一条任务 ${schedule.cooldown_hours || 24} 小时内不重复通知。确认继续？`)) return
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
    await request(base + '/templates','PUT',notices(new FormData(find('#bTemplate'))))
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
  return `<section class="card b-panel">${releasePanel(p,people,action,link)}
    <div class="tools">${link('返回项目','projects')}<b>${esc(p.name)}</b>${status(p.status)}
    ${link('异常与计分（待审 ' + (p.pending_anomalies || 0) + '）','scores','',project)}${link('导出项目统计','export','',project,'btn')}
    ${answerExport(action,project)}<a class="btn" href="/api${esc(base)}/answers.csv" download>已交答卷明细（CSV）</a></div>
    <p>已发卷 ${approved} / ${people.length} 人 · 待审 ${total('under_review')} · 待重填 ${total('refill')} · 无效 ${total('excluded')} · 待补交 ${total('outstanding')}</p>
    <div class="tools"><span class="b-metric">曾提交 ${submitted} / ${assigned} · ${rate(submitted)}</span>
    <span class="b-metric">当前已交 ${total('submitted')} / ${assigned} · ${rate(total('submitted'))}</span>
    <span class="b-metric">有效 ${total('valid')} / ${assigned} · ${rate(total('valid'))}</span>
    <progress value="${submitted}" max="${assigned || 1}"></progress>共 ${people.length} 位被评人 · 截止 ${dateText(p.end_at)}
    ${active ? btn('催办全部未交','remindAll',null,'primary') : ''}</div>
    ${p.status !== 'closed' ? `<details><summary>通知模板、自动提醒与延期</summary>
      <form class="b-fields" id="bTemplate">${templates(p.notice_templates)}</form>${btn('保存通知模板','saveTemplates')}
      <p>分别设置截止前天数，逗号分隔，留空取消提前提醒。仅提醒未完成事项，${schedule.cooldown_hours || 24} 小时内不重复。
      ${link('设置通知渠道、每日催办和分关系模板','notify','',project)}</p>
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
