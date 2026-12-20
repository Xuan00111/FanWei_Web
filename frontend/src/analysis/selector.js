import {e,dialog,uniq} from '../shared/ui.js'

// A single person may have reports under different departments in different periods.
export function personPicker(ctx,rows,current,commit,limit=Infinity,scope=null){
  const people=new Map(),tree=new Map(),branches=new Map()
  for(const r of rows){
    people.set(r.subject_id,r)
    let nodes=tree
    const path=r.org_path?.length?r.org_path:[{id:r.department,name:r.department||'未分部门'}]
    for(const {id,name} of path){
      if(!nodes.has(id))nodes.set(id,{id,name,ids:new Set(),children:new Map()})
      const node=nodes.get(id)
      node.ids.add(r.subject_id)
      branches.set(id,node)
      nodes=node.children
    }
  }
  const chosen=new Set([...current].filter(id=>people.has(id)))
  const branch=nodes=>[...nodes.values()].map(n=>{
    const title=`<label><input type="checkbox" data-dept="${e(n.id)}"> ${e(n.name)} <small>${n.ids.size}</small></label>`
    return n.children.size?`<details open><summary>${title}</summary>${branch(n.children)}</details>`:title
  }).join('')
  const d=dialog(ctx,'选择部门与人员',`<div class="s-row"><input type="search" placeholder="搜索姓名、部门、岗位" aria-label="搜索姓名、部门、岗位">
    <button class="btn subtle" data-all>全选匹配人员</button><button class="btn subtle" data-clear>清空已选</button><strong data-caption></strong></div>
    <div class="s-picker"><div>${scope?'<button type="button" class="btn subtle sm" data-show-all>显示全部部门</button>':''}${branch(tree)}</div><div data-choices></div></div><p role="alert"></p>`,'<button class="btn primary" data-apply>确认选择</button>')
  const search=d.querySelector('input[type=search]'),caption=d.querySelector('[data-caption]')
  function matches(){
    const key=search.value.trim().toLowerCase()
    const visible=scope?.departments.size?rows.filter(r=>scope.departments.has(scope.deptKey(r))):rows
    return uniq(visible.filter(r=>[r.subject,r.employee_no,r.department,r.position,r.level,...(r.org_path||[]).map(o=>o.name)].filter(Boolean).join(' ').toLowerCase().includes(key)).map(r=>r.subject_id))
  }
  function draw(){
    const options=matches()
    for(const el of d.querySelectorAll('[data-dept]')){
      const ids=branches.get(el.dataset.dept).ids
      const n=[...ids].filter(id=>chosen.has(id)).length
      el.indeterminate=n>0&&n<ids.size
      el.checked=n===ids.size
    }
    caption.textContent='已选 '+chosen.size+(Number.isFinite(limit)?' / '+limit:'')+' 人'
    if(scope)caption.textContent+=' · 当前显示 '+options.length+' 人'
    const list=d.querySelector('[data-choices]')
    const scroll=list.scrollTop
    list.innerHTML=options.map(id=>{
      const r=people.get(id)
      return `<label><input type="checkbox" data-person="${e(id)}" ${chosen.has(id)?'checked':''}> <b>${e(r.subject)}</b><small>${e([r.department,r.position].filter(Boolean).join(' · '))}</small></label>`
    }).join('')||'未找到匹配人员'
    list.scrollTop=scroll
    d.querySelector('[role=alert]').textContent=chosen.size>limit?'最多选择 '+limit+' 人，请减少所选人数。':''
    d.querySelector('[data-apply]').disabled=chosen.size>limit
  }
  d.addEventListener('change',({target:t})=>{
    if(!t.matches('[data-person],[data-dept]'))return
    if(scope&&t.hasAttribute('data-dept'))scope.toggle(t.dataset.dept,t.checked)
    const ids=t.hasAttribute('data-dept')?branches.get(t.dataset.dept).ids:[t.dataset.person]
    for(const id of ids)t.checked?chosen.add(id):chosen.delete(id)
    draw()
  })
  search.oninput=draw
  if(scope)d.querySelector('[data-show-all]').onclick=()=>{scope.departments.clear();draw()}
  d.querySelector('[data-clear]').onclick=()=>{chosen.clear();draw()}
  d.querySelector('[data-all]').onclick=()=>{matches().forEach(id=>chosen.add(id));draw()}
  d.querySelector('[data-apply]').onclick=()=>{commit([...chosen]);d.close()}
  draw()
  search.focus()
}
