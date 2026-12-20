import * as dom from '../shared/dom.js'
// Roster visibility and allowed relationships come from the server.
export function candidatePicker(main, people, limit, action, summarize) {
  const { esc, btn } = dom
  const departments = new Map()
  for (const p of people) departments.set(p.department_id, { name:p.department, parent:p.parent_id })
  const descendants = new Map()
  for (const [id, {parent}] of departments) {
    if (!descendants.has(parent)) descendants.set(parent, [])
    descendants.get(parent).push(id)
  }
  const visited = new Set()
  const branch = id => {
    if (visited.has(id)) return ''
    visited.add(id)
    const children = (descendants.get(id) || []).map(branch).join('')
    const label = `<label><input type="radio" name="pickOrg" value="${esc(id)}"> ${esc(departments.get(id).name)}</label>`
    return children ? `<details open><summary>${label}</summary><div>${children}</div></details>` : label
  }
  const roots = [...departments].filter(([,d]) => !departments.has(d.parent)).map(([id]) => branch(id))
  const tree = roots.concat([...departments.keys()].map(branch)).join('')
  const levels = [...new Set(people.map(p => p.level).filter(Boolean))]
  const get = selector => main.querySelector(selector)
  const byId = new Map(people.map(p => [p.id, p]))
  const controls = new Map()
  const relations = {peer:'平级',down:'下属',up:'上级',self:'自评'}
  function refresh(mode) {
    const org = get('[name=pickOrg]:checked').value
    const level = get('#pickLevel').value
    const terms = get('#bCandidate').value.toLowerCase().split(/\s+/).filter(Boolean)
    const visible = !!(org || level || terms.length || get('#pickAll').checked)
    if (mode && !visible) throw new Error('请选择部门、职级、输入关键词或勾选显示全部可选人员')
    const scope = new Set([org])
    if (org && get('#pickChildren').checked) {
      for (const id of scope) for (const child of descendants.get(id) || []) scope.add(child)
    }
    const matched = []
    controls.forEach((el,id) => {
      if (el.tagName !== 'SELECT') return
      const p = byId.get(id)
      const hit = visible && (!org || scope.has(p.department_id)) && (!level || level===p.level) &&
        terms.every(term => [p.name,p.employee_no,p.id,p.department,p.level].some(s => String(s ?? '').toLowerCase().includes(term)))
      if (hit) matched.push(el)
      el.closest('tr').hidden = !hit
    })
    for (const group of main.querySelectorAll('#bCandidates .relation-group'))
      group.hidden = !group.querySelector('tbody tr:not([hidden])')
    const relation = get('#pickRelation').value
    const targets = matched.filter(el => [...el.options].some(o => o.value===relation) && (!el.value || el.value===relation))
    const fields = [...controls.values()]
    if (mode) {
      if (!targets.length) throw new Error('当前筛选范围内没有可批量指定为'+relations[relation]+'的人员')
      const additions = targets.filter(el => !el.value).length
      const count = fields.filter(el=>el.value).length + additions - (mode==='invert'?targets.length-additions:0)
      if (count>limit) throw new Error('超过人数上限，请缩小筛选范围')
      for (const el of targets) el.value = mode==='invert' && el.value ? '' : relation
    }
    get('#pickCount').textContent = !visible ? '请选择部门、职级或搜索人员' : '匹配 '+matched.length+' 人，本组可选 '+targets.length+' 人'
    const selected = fields.filter(el=>el.value)
    for (const el of fields) el.closest('tr').classList.toggle('is-picked', !!el.value)
    get('#bShort').textContent = summarize(selected.map(el=>el.value))
    get('#pickPreview').innerHTML = selected.map(el=>{
      const p = byId.get(el.dataset.rater)
      const label = [p.name, p.employee_no, relations[el.value]].filter(Boolean).join(' · ')
      return '<span class="picked-person">'+esc(label)+(el.tagName==='SELECT'?btn('移除','unpick',p.id,'sm'):'（必选）')+'</span>'
    }).join('')
  }
  main.addEventListener('input',ev=>{
    if(ev.target.matches('#pickFilters input,#pickFilters select,#bCandidate,[data-rater]'))refresh()
  })
  action('pickBatch',refresh)
  action('unpick',id=>{
    const field = controls.get(id)
    if (field?.tagName !== 'SELECT') return
    field.value=''
    refresh()
  })
  return {
    mount(){
      for (const el of main.querySelectorAll('#bCandidates [data-rater]')) controls.set(el.dataset.rater, el)
      refresh()
    },
    html:`<section id="pickFilters"><details open><summary>按组织选择</summary>
      <div class="pick-tree"><label><input type="radio" name="pickOrg" value="" checked> 全部部门</label>${tree}</div>
      <label><input type="checkbox" id="pickChildren" checked> 包含下级部门</label></details>
      <div class="tools"><label>职级 <select id="pickLevel"><option value="">全部职级</option>${levels.map(s=>'<option>'+esc(s)+'</option>').join('')}</select></label>
      <label><input type="checkbox" id="pickAll"> 显示全部可选人员</label>
      <label>批量指定为 <select id="pickRelation"><option value="peer">平级评价</option><option value="down">下属评价</option></select></label>
      ${btn('选中本组','pickBatch','add')}${btn('反选本组','pickBatch','invert')}<span id="pickCount" role="status"></span></div>
      <strong>已选预览</strong><div id="pickPreview" class="tools"></div></section>`
  }
}
