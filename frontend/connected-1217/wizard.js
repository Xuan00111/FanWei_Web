import {request,e,b,enc,tools,field,area,check,date,card,reload,toast} from './ui.js'
import {noticeKey,noticeNames} from './admin.js'

const steps=['项目与题本','被评人','人数与权重','异常规则','通知','报告读者','核对发布']
const toggles={check_speed:'作答过快',check_uniform:'同分比例过高',check_missing:'无法评价比例过高'}
const inputs=el=>Array.from(el.querySelectorAll('input[name],select[name],textarea[name]'))
function snapshot(el){
  const data={}
  for(const field of inputs(el)){
    const key=field.name
    if(field.type==='checkbox'){
      data[key]??=[]
      if(field.checked)data[key].push(field.value)
    }else data[key]=field.value
  }
  return data
}

export async function wizard(ctx){
  const {main,action,guards}=ctx
  const [drafts,params,...notices]=await Promise.all([request('/project-drafts'),request('/settings/parameters'),
    ...Object.keys(noticeNames).map(k=>request('/notification-templates/'+k))])
  let selected, resume, step=1, current, baseline, pending=false, locked=false
  const form=()=>main.querySelector('#bProject')
  const version=()=>JSON.stringify(snapshot(form()))
  const dirty=()=>!!form() && baseline!==version()
  guards.register(()=>!pending&&!dirty())
  function show(n){
    step=Math.min(7,Math.max(1,Number(n)))
    current.querySelectorAll('[data-phase]').forEach(el=>el.hidden=Number(el.dataset.phase)!==step)
    current.querySelectorAll('.step-nav button').forEach((el,i)=>el.classList.toggle('primary',i+1===step))
    current.querySelector('[data-act=prevStep]').hidden=step===1
    current.querySelector('[data-act=nextStep]').hidden=step===7
    current.querySelector('[data-act=storePartial]').hidden=locked
    if(step===7){
      const node=form(), f=new FormData(node)
      const bank=node.querySelector('[name=bank]').selectedOptions[0]?.textContent
      current.querySelector('#finalReview').innerHTML=window.App.kv([
        ['项目名称',e(f.get('name'))||'未填'],['题本版本',e(bank)],['截止时间',e(f.get('end'))||'未填'],
        ['被评人数',f.getAll('person').length],['名单审核',f.has('auto')?'达标自动通过':'全部送审'],
        ['评分权重', ['up','self','peer','down'].map(k=>e(f.get(k+'Weight'))+'%').join(' / ')]])+
        '<p>权重按上级、自评、平级、下属排列。核对项目后，仍需单独确认发布。</p>'
    }
  }
  action('prevStep',()=>show(step-1))
  action('nextStep',()=>show(step+1))
  action('stepTo',n=>show(n))
  action('storePartial',async(_,el)=>{
    if(pending||locked)return
    const fields=snapshot(form())
    const body={step,fields,revision:selected?.revision||0}
    pending=true
    try{
      selected=await request('/project-drafts'+(selected?'/'+enc(selected.id):''),selected?'PATCH':'POST',body)
      baseline=JSON.stringify(fields)
      const i=drafts.findIndex(d=>d.id===selected.id)
      if(i<0)drafts.unshift(selected)
      else drafts[i]=selected
      main.querySelector('#savedDrafts').innerHTML=list()
      toast('已暂存到当前账号 · 第 '+step+' 步')
    }finally{pending=false}
  })
  action('resumeDraft',id=>{
    resume=drafts.find(d=>d.id===id)
    main.querySelector('[data-act=newProject]').click()
    resume=null
  })
  action('removeDraft',async id=>{
    const item=drafts.find(d=>d.id===id)
    if(!confirm('删除这份未完成的向导草稿？'))return
    await request('/project-drafts/'+enc(id)+'?revision='+item.revision,'DELETE')
    drafts.splice(drafts.indexOf(item),1)
    if(selected?.id===id)selected=null
    main.querySelector('#savedDrafts').innerHTML=list()
  })
  function list(){
    return drafts.length?card('未完成的向导',ctx.grid(['名称','进度','暂存时间','操作'],drafts.map(d=>[
      e(d.fields.name||'未命名项目'),e(steps[d.step-1]),date(d.updated),b('继续填写','resumeDraft',d.id)+b('删除草稿','removeDraft',d.id)]))):''
  }
  function open(container,mode,source){
    current=container
    locked=mode==='editProject'
    selected=resume
    const el=form()
    const dept=el.querySelector('#bDept')
    const syncTitle=()=>{dept.title=dept.selectedOptions[0]?.textContent||''}
    dept.addEventListener('change',syncTitle)
    syncTitle()
    const controls=el.nextElementSibling
    const headings=[...el.querySelectorAll(':scope > h3')]
    const noticesBox=el.querySelector('#readerSetup').previousElementSibling
    const reader=el.querySelector('#readerSetup')
    const taskLabel=noticesBox.querySelector('[name=task]').closest('label')
    taskLabel.insertAdjacentHTML('beforebegin',field('task_title','发卷标题','','maxlength="80"'))
    noticesBox.insertAdjacentHTML('beforeend',field('report_title','报告开放标题','','maxlength="80"')+area('report','报告开放正文','',500))
    const group=document.createElement('div')
    group.className='tools'
    group.innerHTML=Object.entries(toggles).map(([key,title])=>check(key,title,source?.rules?.[key]!==false)).join('')
    noticesBox.before(group)
    const tabs=[...headings,noticesBox,reader]
    const children=[...el.children]
    for(const [index,first] of tabs.entries()){
      const section=document.createElement('section')
      section.dataset.phase=String(index+1)
      const end=index+1<tabs.length?children.indexOf(tabs[index+1]):children.length
      section.append(...children.slice(children.indexOf(first),end))
      el.append(section)
    }
    headings.forEach((h,i)=>h.textContent=steps[i])
    reader.querySelector('summary').textContent='报告读者预设（可选）'
    reader.open=true
    controls.dataset.phase='7'
    el.insertAdjacentHTML('beforeend','<section data-phase="7" id="finalReview"></section>')
    el.insertAdjacentHTML('beforebegin','<div class="step-nav">'+steps.map((title,i)=>b((i+1)+' '+title,'stepTo',i+1)).join('')+'</div>')
    el.insertAdjacentHTML('afterend',tools(b('上一步','prevStep'),b('下一步','nextStep',null,'primary'),b('暂存并继续','storePartial')))
    if(!source)el.elements.namedItem('max').value=params.data.max_raters
    Object.keys(noticeNames).forEach((k,i)=>{
      for(const [key,value] of [[k+'_title',notices[i].data.title],[noticeKey(k),notices[i].data.message]]){
        const input=el.elements.namedItem(key)
        const mode=locked?'optional':notices[i].data[key.endsWith('_title')?'title_mode':'message_mode']
        input.value=source&&mode!=='hidden'?source.notice_templates[key]||'':value
        if(mode==='hidden')input.closest('label').hidden=true
        if(mode==='required'){
          input.required=true
          input.before('（必填）')
          const validate=()=>input.setCustomValidity(input.value.trim()?'':'请填写此通知字段')
          input.addEventListener('input',validate)
        }
      }
    })
    if(selected){
      for(const node of inputs(el)){
        if(node.closest('label')?.hidden)continue
        const val=selected.fields[node.name]
        if(node.type==='checkbox')node.checked=Array.isArray(val)&&val.includes(node.value)
        else if(typeof val==='string')node.value=val
      }
      el.querySelector('[name=readerAll]').dispatchEvent(new Event('input',{bubbles:true}))
      el.querySelector('[name=bank]').dispatchEvent(new Event('input',{bubbles:true}))
    }
    for(const node of noticesBox.querySelectorAll('[required]'))node.dispatchEvent(new Event('input'))
    if(!noticesBox.querySelector('label:not([hidden])'))noticesBox.insertAdjacentHTML('afterbegin','<p>本项目使用预设通知，无需填写。</p>')
    baseline=version()
    show(selected?.step||1)
  }
  return {open,html:'<div id="savedDrafts">'+list()+'</div>',
    showInvalid(el){show(el.querySelector(':invalid')?.closest('[data-phase]')?.dataset.phase||1)},
    complete(body,values){
      for(const key of Object.keys(toggles))body.rules[key]=values.has(key)
      for(const key of ['task_title','report_title','report'])body.templates[key]=values.get(key)
    },
    async saved(){
      baseline=version()
      locked=true
      current.querySelector('[data-act=storePartial]').hidden=true
      if(selected){
        const old=selected
        selected=null
        try{
          await request('/project-drafts/'+enc(old.id)+'?revision='+old.revision,'DELETE')
          drafts.splice(drafts.indexOf(old),1)
          main.querySelector('#savedDrafts').innerHTML=list()
        } catch {toast('项目已保存，旧向导草稿未删除，请核对版本。','err')}
      }
    }}
}
