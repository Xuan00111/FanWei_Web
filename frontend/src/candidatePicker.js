// Roster visibility and allowed relationships come from the server.
export function candidatePicker(main, people, limit, action, summarize) {
  const { esc, btn } = window.App
  const departments = new Map()
  for (const p of people) departments.set(p.department_id, { name:p.department, parent:p.parent_id })
  const visited = new Set()
  const branch = id => {
    if (visited.has(id)) return ''
    visited.add(id)
    const children = [...departments].filter(([,d]) => d.parent === id).map(([key]) => branch(key)).join('')
    const label = `<label><input type="radio" name="pickOrg" value="${esc(id)}"> ${esc(departments.get(id).name)}</label>`
    return children ? `<details open><summary>${label}</summary><div style="padding-left:1rem">${children}</div></details>` : label
  }
  const roots = [...departments].filter(([,d]) => !departments.has(d.parent)).map(([id]) => branch(id))
  const tree = roots.concat([...departments.keys()].map(branch)).join('')
  const levels = [...new Set(people.map(p => p.level).filter(Boolean))]
  const get = selector => main.querySelector(selector)
  const eligible = (p, id) => {
    const seen = new Set()
    for (let key=p.department_id; key && !seen.has(key); key=departments.get(key)?.parent) {
      if (key===id) return true
      seen.add(key)
    }
    return !id
  }
  function refresh(mode) {
    const org = get('[name=pickOrg]:checked').value
    const level = get('#pickLevel').value
    const query = get('#bCandidate').value.trim().toLowerCase()
    const controls = [...main.querySelectorAll('#bCandidates [data-rater]')]
    const visible = !!(org || level || query || get('#pickAll').checked)
    const matched = []
    controls.forEach((el,i) => {
      const p = people[i]
      const hit = eligible(p,org) && (!level || level===p.level) &&
        [p.name,p.employee_no,p.id,p.department].some(s => s?.toLowerCase().includes(query))
      if (el.tagName==='SELECT' && visible && hit) matched.push(el)
      el.closest('tr').hidden = el.tagName==='SELECT' && (!hit || !visible)
    })
    const relation = get('#pickRelation').value
    const targets = matched.filter(el => [...el.options].some(o => o.value===relation) && (!el.value || el.value===relation))
    if (mode) {
      const additions = targets.filter(el => !el.value).length
      const count = controls.filter(el=>el.value).length + additions - (mode==='invert'?targets.length-additions:0)
      if (count>limit) throw new Error('超过人数上限，请缩小筛选范围')
      for (const el of targets) el.value = mode==='invert' && el.value ? '' : relation
    }
    get('#pickCount').textContent = !visible ? '请选择部门、职级或搜索人员' : '匹配 '+matched.length+' 人，本组可选 '+targets.length+' 人'
    const selected = controls.filter(el=>el.value)
    get('#bShort').textContent = summarize(selected.map(el=>el.value))
    get('#pickPreview').innerHTML = controls.map((el,i)=>el.value ?
      '<span>'+esc(people[i].name)+' · '+esc(({peer:'平级',down:'下属',up:'上级',self:'自评'})[el.value])+
      (el.tagName==='SELECT'?btn('移除','unpick',String(i),'sm'):'（必选）')+'</span>':'').join('')
  }
  main.addEventListener('input',ev=>{
    if(ev.target.matches('#pickFilters input,#pickFilters select,#bCandidate,[data-rater]'))refresh()
  })
  action('pickBatch',mode=>{
    if (!get('[name=pickOrg]:checked').value && !get('#pickLevel').value && !get('#bCandidate').value.trim() && !get('#pickAll').checked)
      throw new Error('请先选择部门、职级或输入关键词')
    refresh(mode)
  })
  action('unpick',i=>{
    main.querySelectorAll('#bCandidates [data-rater]')[Number(i)].value=''
    refresh()
  })
  return {
    mount:()=>refresh(),
    html:`<section id="pickFilters"><details open><summary>按组织选择（含下级部门）</summary>
      <div class="tools"><label><input type="radio" name="pickOrg" value="" checked> 全部部门</label>${tree}</div></details>
      <div class="tools"><label>职级 <select id="pickLevel"><option value="">全部职级</option>${levels.map(s=>'<option>'+esc(s)+'</option>').join('')}</select></label>
      <label><input type="checkbox" id="pickAll"> 显示全部可选人员</label>
      <label>批量指定为 <select id="pickRelation"><option value="peer">平级评价</option><option value="down">下属评价</option></select></label>
      ${btn('选中本组','pickBatch','add')}${btn('反选本组','pickBatch','invert')}<span id="pickCount"></span></div>
      <strong>已选预览</strong><div id="pickPreview" class="tools"></div></section>`
  }
}
