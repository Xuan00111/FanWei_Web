import {e,b,ico,badge,dialog,options} from '../shared/ui.js'
import './assignment.css'

const names={up:'上级评价人',peer:'平级评价人',down:'下属评价人'}
const groupKeys=Object.keys(names)
const job=p=>p.position||p.level||'—'

function choosePeople(ctx,group,{data,people,selected,subject},commit){
  const fixed=group==='up'
  const list=people.filter(p=>p.id!==ctx.id&&p.active!==false&&(
    fixed?p.id===data.manager_id:selected.has(p.id)||(p.selectable!==false&&p['can_'+group]!==false)))
  const pending=new Set()
  const capacity=Math.max(0,data.max_raters-selected.size)
  const departments=new Map(),children=new Map()
  for(const p of people){
    if(!p.department_id||departments.has(p.department_id))continue
    departments.set(p.department_id,p.department)
    if(!children.has(p.parent_id))children.set(p.parent_id,[])
    children.get(p.parent_id).push(p.department_id)
  }
  const levels=[...new Set(list.map(p=>p.level).filter(Boolean))]
  const title='添加'+names[group]
  const filters=`<label class="ev-find"><span>搜索</span><input autofocus type="search" id="bCandidate" placeholder="姓名 / 工号 / 部门 / 岗位"></label>
    <div class="ev-find"><label for="pickOrg">组织筛选</label><div class="ev-org-filter">
      <select id="pickOrg"><option value="">全部组织</option>${options([...departments])}</select>
      <select id="pickLevel" aria-label="职级"><option value="">全部职级</option>${options(levels.map(l=>[l,l]))}</select>
      <label><input id="pickChildren" type="checkbox" checked> 包含下级部门</label>
    </div></div>`
  const info=`<div class="ev-pick-info">被评价者　<b>${e(subject?.name||ctx.id)}</b>${subject?'（'+e([subject.department,job(subject)].filter(Boolean).join(' · '))+'）':''}
    <span>当前添加　<b>${names[group]}</b></span></div>`
  const tools=fixed?'':`<div class="ev-pick-tools"><span data-matches></span>
    <button class="btn subtle" type="button" data-batch="all">选中本组</button>
    <button class="btn subtle" type="button" data-batch="invert">反选本组</button></div>`
  const body=filters+info+tools+`<div class="ev-pick-list" role="group" aria-label="候选评价人"></div>
    <div class="ev-pick-count" role="status"></div>`
  const d=dialog(ctx,title,body,'<button class="btn primary" type="button" data-confirm disabled>确认添加</button>')
  d.classList.add('ev-add-raters')
  const get=s=>d.querySelector(s)
  const rows=get('.ev-pick-list'),confirm=get('[data-confirm]'),status=get('.ev-pick-count')
  const find=get('#bCandidate'),org=get('#pickOrg'),level=get('#pickLevel'),include=get('#pickChildren')
  const terms=new Map(list.map(p=>[p.id,[p.name,p.employee_no,p.department,p.position,p.level,p.id].join(' ').toLowerCase()]))
  let available=[]
  function update(error=''){
    confirm.disabled=!pending.size
    status.classList.toggle('ev-limit',!!error)
    status.textContent=error||(fixed?'直属上级由系统自动指定，不可更换。':
      '已选 '+pending.size+' 人　｜　'+(capacity?'本次最多可添加 '+capacity+' 人':'已达到项目人数上限')+'　｜　离职人员不在列表中显示')
    for(const item of d.querySelectorAll('[data-batch]'))item.disabled=!available.length||!capacity
    for(const cb of rows.querySelectorAll('input')){
      cb.checked=selected.has(cb.value)||pending.has(cb.value)
      cb.disabled=selected.has(cb.value)||(!cb.checked&&pending.size>=capacity)
    }
  }
  function draw(){
    const keys=find.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const scope=new Set([org.value])
    if(org.value&&include.checked)for(const id of scope)for(const child of children.get(id)||[])scope.add(child)
    const matches=list.filter(p=>(!org.value||scope.has(p.department_id))&&(!level.value||level.value===p.level)&&
      keys.every(key=>terms.get(p.id).includes(key)))
    available=matches.filter(p=>!selected.has(p.id))
    if(!fixed)get('[data-matches]').textContent='匹配 '+matches.length+' 人'
    rows.innerHTML=matches.map(p=>`<label class="ev-pick-row">
      <input type="checkbox" value="${e(p.id)}" aria-label="${e(p.name+' '+(p.employee_no||p.id))}">
      <b>${e(p.name)}</b><span>${e([p.employee_no,p.department,p.position||p.level].filter(Boolean).join(' · '))}</span>
      </label>`).join('')||'<div class="empty">暂无匹配人员</div>'
    rows.scrollTop=0
    update()
  }
  find.addEventListener('input',draw)
  for(const filter of [org,level,include])filter.addEventListener('change',draw)
  rows.addEventListener('change',ev=>{
    const cb=ev.target
    if(cb.checked)pending.add(cb.value)
    else pending.delete(cb.value)
    update()
  })
  for(const button of d.querySelectorAll('[data-batch]'))button.onclick=()=>{
    const next=new Set(pending)
    for(const p of available){
      if(button.dataset.batch==='invert'&&next.has(p.id))next.delete(p.id)
      else next.add(p.id)
    }
    if(next.size>capacity)return update('最多还可添加 '+(capacity-pending.size)+' 人，请缩小范围或逐个勾选。')
    pending.clear()
    for(const id of next)pending.add(id)
    update()
  }
  confirm.onclick=()=>{
    if(!pending.size||pending.size>capacity)return
    d.close()
    commit(pending)
  }
  draw()
  find.focus()
}

export function assignmentRoster(ctx,{data,candidates:people,selected,editable,replacement,config,summary,gaps,allow}){
  const {main,id,action}=ctx
  const byId=new Map(people.map(p=>[p.id,p]))
  const subject=byId.get(id)
  if(editable){
    for(const [key,group] of selected){
      if(!byId.has(key)||(group==='up'&&key!==data.manager_id))selected.delete(key)
    }
    if(subject)selected.set(id,'self')
    if(byId.has(data.manager_id))selected.set(data.manager_id,'up')
  }
  const read=()=>Array.from(selected,([rater_id,relation])=>({rater_id,relation}))
  const required=k=>data.rule.groups[k]?.required||0
  const progress=(k,n,detail=false)=>{
    const need=required(k),ok=n>=need,waived=!ok&&data.exemption?.state==='approved'
    return `<span class="ev-progress ${ok?'met':waived?'waived':'short'}">${n}/${need}${ok?' ✓':waived?' 已豁免':' ✗'+(detail?' 还差 '+(need-n)+' 人':'')}</span>`
  }
  function groupBlock(k,rows){
    const title=names[k],add=editable?b(ico('plus')+'添加'+title,'addRaters',k,'sm'):''
    const header=`<header><h2>${title}</h2>${progress(k,rows.length,true)}${add}</header>`
    const body=rows.map(p=>{
      const fixed=k==='up'
      const source=fixed?badge('系统自动（直接上级）'):badge('上级添加','gray')
      const control=fixed?badge('不可移除','gray'):editable?b('移除','removeRater',p.id,'sm ev-remove'):replacement(p)||'—'
      const count=Number.isInteger(p.other_subject_count)?(p.other_subject_count+1)+' 人':'—'
      return `<tr><td>${e(p.name)}${p.id===ctx.user.id?' '+badge('我','gray'):''}</td><td>${e(p.department)}</td>
        <td>${e(job(p))}</td><td>${source}</td><td>${count}</td><td>${control}</td></tr>`
    }).join('')
    return `<section class="ev-rater-group" data-relation="${k}" aria-label="${title}">${header}
      <div class="s-scroll"><table class="s-table keep" aria-label="${title}名单">
        <thead><tr><th>姓名</th><th>部门</th><th>岗位</th><th>来源</th>
        <th title="本项目中已安排评价的人数，含本次名单，不含自评">本次已评价</th><th>操作</th></tr></thead>
        <tbody>${body||'<tr><td colspan="6">暂无'+title+'</td></tr>'}</tbody>
      </table></div></section>`
  }
  function render(){
    const roster=main.querySelector('#bCandidates')
    const groups={up:[],peer:[],down:[],self:[]}
    for(const [key,k] of selected)if(byId.has(key))groups[k].push(byId.get(key))
    const rules=`<div class="ev-rule-bar" role="status" id="bShort">
      <span>本项目评价规则　上级 ${required('up')}　自评 1（系统自动）　平级 ≥${required('peer')}　下属 ≥${required('down')}${data.rule.min_other>required('up')+required('peer')+required('down')?'　他评 ≥'+data.rule.min_other:''}</span>
      <span>当前进度　上级 ${progress('up',groups.up.length)}　平级 ${progress('peer',groups.peer.length)}　下属 ${progress('down',groups.down.length)}　自评 ${progress('self',groups.self.length)}</span>
      <span>合计 <b>${selected.size}</b> 人（上限 ${data.max_raters}）</span></div>`
    const self=`<section class="ev-self"><h2>自评</h2>
      <span>${e(subject?.name||id)}（本人）</span>${groups.self.length?badge('系统自动生成'):badge('未指定','warn')}
      <span>自评与他评使用相同题本。</span></section>`
    roster.innerHTML=rules+groupKeys.map(k=>groupBlock(k,groups[k])).join('')+self
    if(!editable)return
    const values=[...selected.values()]
    summary(values)
    const missing=gaps(values)
    const submit=main.querySelector('[data-act=assign][data-arg=submit]')
    const canApply=missing.length&&allow&&!missing.includes('up')&&!missing.includes('self')
    submit.textContent=canApply?'推送HR审核（申请豁免）':missing.length?'提交关系':
      config?.automatic_relationships===false?'提交审核':config?.automatic_relationships&&!data.central_release?'提交并生效':'提交关系'
  }
  function redraw(group){
    render()
    main.querySelector('[data-relation="'+group+'"] [data-act=addRaters]')?.focus({preventScroll:true})
  }
  if(editable){
    action('addRaters',group=>{
      if(!groupKeys.includes(group))return
      choosePeople(ctx,group,{data,people,selected,subject},ids=>{
        for(const key of ids)selected.set(key,group)
        redraw(group)
      })
    })
    action('removeRater',key=>{
      const k=selected.get(key)
      if(!['peer','down'].includes(k))return
      const d=dialog(ctx,'移除评价人',`确认将 <b>${e(byId.get(key).name)}</b> 从${names[k]}中移除？`,
        '<button type="button" data-confirm class="btn primary">确认移除</button>')
      d.classList.add('ev-remove-dialog')
      d.querySelector('[data-confirm]').onclick=()=>{
        selected.delete(key)
        d.close()
        redraw(k)
      }
    })
  }
  return {read,mount:render}
}
