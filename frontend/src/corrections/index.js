import {request,operationKey} from '../shared/forms.js'
import {dialog,e,empty,enc,fmt} from '../shared/ui.js'
import {questions,taskPayload} from './questions.js'
import {projectPayload,projectChanges} from './project.js'
import {scorePayload,scoreChanges} from './scores.js'
import {workspace,directory} from './views.js'
import './corrections.css'

const api=pid=>'/admin/projects/'+enc(pid)
const read=url=>request(url,'GET',undefined,{timeoutMs:30000})

async function load(target,projects,filter=''){
  const pid=target.pid||projects[0].id
  if(!projects.some(p=>p.id===pid))throw new Error('找不到所选项目，请从项目总览重新进入')
  const base=api(pid),project=await read(base)
  const state={project,projects,base,filter,banks:[]}
  const members=project.people
  const subject=target.subject?members.find(p=>p.id===target.subject):members.find(p=>p.tasks.length)||members[0]
  if(target.subject&&!subject)throw new Error('被评人不在当前项目中，请重新读取项目')
  state.subject=subject
  state.view=target.view||(subject&&!subject.tasks.length?'scores':'tasks')
  if(state.view==='project'){
    if(project.can_switch_bank){
      const banks=(await read('/banks')).filter(b=>b.published&&b.active!==false&&b.model?.active!==false)
      state.banks=banks.some(b=>b.id===project.config.bank_id)?banks:[{...project.bank,id:project.config.bank_id},...banks]
    }
    state.bank=project.bank
  }else if(state.view==='history')state.records=await read(base+'/history')
  else if(subject){
    state.person=await read(base+'/people/'+enc(subject.id))
    if(target.task&&state.view==='tasks'){
      if(!subject.tasks.some(r=>r.id===target.task))throw new Error('所选答卷不属于当前被评人')
      state.task=await read(base+'/tasks/'+enc(target.task))
      const rater=subject.tasks.find(r=>r.id===target.task)
      if(state.task.rater_id!==rater.rater_id||state.task.subject_id!==subject.id)
        throw new Error('评价人已经变化，请重新读取项目')
    }
  }
  return state
}

function targetOf(state){
  return {pid:state.project.id,view:state.view,subject:state.subject?.id,task:state.task?.id}
}

function setAddress(state){
  const {pid,view,subject,task}=targetOf(state)
  const url=new URL(location.href)
  const keys={page:'corrections',project:pid,tab:view,subject,task,id:null}
  for(const [key,value] of Object.entries(keys)){
    if(value)url.searchParams.set(key,value)
    else url.searchParams.delete(key)
  }
  history.replaceState(null,'',url)
}

function command(form,state){
  const {project,person,subject,task,base,view,bank}=state
  const reason=form.elements.reason.value.trim()
  if(!reason)throw new Error('请填写修改原因')
  let body,url,changes,title
  if(view==='project'){
    title='保存项目'
    body=projectPayload(form,project,bank)
    url=base
    changes=projectChanges(project.config,body)
    if(changes.some(c=>c.includes('权重')))changes.push('重新计算该项目有关成绩，更新对应报告')
  }else if(view==='scores'){
    title='保存个人评分'
    body=scorePayload(form,person)
    url=base+'/people/'+enc(subject.id)+'/scores'
    changes=scoreChanges(person,body.values)
  }else{
    title='保存个人问卷'
    body=taskPayload(form,task)
    url=base+'/tasks/'+enc(task.id)
    changes=[]
    const keys=[...Object.keys(body.answers),...body.clear]
    if(keys.length)changes.push('修改 '+keys.length+' 道题的答案')
    if(Object.keys(body.prompts).length)changes.push('修改 '+Object.keys(body.prompts).length+' 道题的题干')
    if(body.confirm_valid)changes.push(task.status==='pending'?'提交答卷并计为有效，评价人将不能再填写':'将本份答卷纳入有效样本')
    if(changes.length&&body.incomplete_action)changes.push(body.incomplete_action==='preserve'?'保留原有导入成绩':'有效评分变化时，用现有样本替换原有导入成绩')
  }
  if(form.elements.editFeedback?.checked){
    body.feedback=form.elements.feedback.value.trim()
    if(person.reports.some(r=>r.feedback!==body.feedback))changes.push(body.feedback?'替换报告中的匿名反馈':'清空报告中的匿名反馈')
  }
  if(!changes.length)throw new Error('没有需要保存的修改')
  return {body:{...body,reason},url,changes,title}
}

function confirmSave(ctx,state,cmd){
  const {project,subject,person,task}=state
  const rater=task&&subject.tasks.find(r=>r.id===task.id)
  const names=[project.config.name,person&&'被评人 '+subject.name,rater&&'评价人 '+rater.name].filter(Boolean)
  const message=person?.reports.length?'更正将同步到关联报告，已发布报告的原读者将直接看到更新。':'保存后立即生效。'
  const body=`<div class="cx-confirm"><b>${names.map(e).join(' / ')}</b>
    <ul>${cmd.changes.map(text=>'<li>'+e(text)+'</li>').join('')}</ul>
    <p>修改原因　${e(cmd.body.reason)}</p><p>${message}</p></div>`
  const d=dialog(ctx,cmd.title,body,'<button type="button" data-confirm class="btn primary">确认保存</button>')
  return new Promise(resolve=>{
    d.querySelector('[data-confirm]').onclick=()=>d.close('commit')
    d.addEventListener('close',()=>resolve(d.returnValue==='commit'),{once:true})
  })
}

export async function corrections(ctx){
  const {main,query,guards}=ctx
  const projects=await read('/projects?overview=true')
  if(!projects.length)return empty('暂无测评项目。')
  const view=query.get('tab')
  let state=await load({pid:ctx.project,subject:query.get('subject'),task:query.get('task'),
    view:['history','project','tasks','scores'].includes(view)?view:null},projects)
  let dirty=false,busy=false,retry=null
  guards.register(()=>!dirty&&!busy)
  const find=selector=>main.querySelector(selector)
  const notice=message=>{
    const bar=find('[data-notice]')
    bar.textContent=message
    bar.className='cx-error'
    bar.hidden=false
    bar.scrollIntoView({block:'nearest'})
  }
  const invalid=message=>{
    const error=find('[data-save-error]')
    error.textContent=message
    error.hidden=false
    error.scrollIntoView({block:'nearest'})
  }
  function lock(flag){
    busy=flag
    main.inert=flag
    main.setAttribute('aria-busy',String(flag))
  }
  function locate(){
    setAddress(state)
    const list=find('.cx-people'),selected=find('.cx-person[aria-pressed=true]')
    if(list&&selected){
      const delta=selected.getBoundingClientRect().top-list.getBoundingClientRect().top
      if(delta<0||delta+selected.offsetHeight>list.clientHeight)
        list.scrollTop+=delta-(list.clientHeight-selected.offsetHeight)/2
    }
  }
  function show(next,message){
    const sameProject=next.project.id===state.project.id
    state=next
    dirty=false
    retry=null
    const previous=find('.cx-people')?.scrollTop||0
    main.innerHTML=workspace(state,message)
    if(find('.cx-people'))find('.cx-people').scrollTop=previous
    locate()
    if(!message&&sameProject&&next.subject&&innerWidth<=1030&&find('.cx-personal')){
      find('.cx-personal').scrollIntoView({block:'start'})
    }else window.scrollTo(0,0)
  }
  async function go(target,refresh=false){
    if(busy||dirty&&!confirm('当前修改尚未保存，确定放弃并继续？'))return
    lock(true)
    try{
      const list=refresh?await read('/projects?overview=true'):state.projects
      const next=await load(target,list,target.pid===state.project.id?state.filter:'')
      show(next)
    }catch(err){notice(err.message)}
    finally{lock(false)}
  }

  async function save(form){
    if(busy)return
    const cmd=command(form,state)
    if(!await confirmSave(ctx,state,cmd))return
    lock(true)
    const signature=JSON.stringify([cmd.url,cmd.body])
    if(retry?.signature!==signature)retry={signature,key:operationKey()}
    try{
      const receipt=await request(cmd.url,'PUT',cmd.body,{idempotencyKey:retry.key,timeoutMs:60000})
      dirty=false
      const result=`已保存 · 更正记录 #${receipt.id} · 已同步 ${receipt.synced} 份报告`
      try{
        const list=await read('/projects?overview=true')
        const next=await load(targetOf(state),list,state.filter)
        show(next,result+(next.person?' · 当前综合分 '+fmt(next.person.result.overall):''))
      }catch(err){
        form.inert=true
        notice(result+'。重新读取失败，请点击“重新读取”核对。'+err.message)
      }
    }catch(err){
      invalid(err.message+(err.status===409?' 请核对最新记录后再试。':err.status?'':' 可用同一内容重试，系统会核对保存记录。'))
    }finally{lock(false)}
  }

  const items=()=>state.task?.items||state.bank?.items
  function filterQuestions(query){
    const value=query.trim().toLowerCase()
    let count=0
    for(const row of main.querySelectorAll('[data-question]')){
      const index=Number(row.dataset.question),q=items()[index]
      const match=!value||(/^\d+$/.test(value)?Number(value)===index+1:
        [q.id,q.dimension,row.querySelector('textarea[name^="prompt-"]').value].some(text=>text.toLowerCase().includes(value)))
      row.hidden=!match
      if(match)count++
    }
    find('[data-search-count]').textContent=value?'找到 '+count+' 题':'共 '+count+' 题'
  }
  main.addEventListener('invalid',ev=>{
    const row=ev.target.closest('[data-question]')
    if(!row)return
    find('[data-q-search]').value=''
    filterQuestions('')
    for(const parent of [row.closest('details'),ev.target.closest('details')])if(parent)parent.open=true
  },true)
  main.addEventListener('submit',ev=>{
    ev.preventDefault()
    save(ev.target).catch(err=>invalid(err.message))
  })
  main.addEventListener('input',ev=>{
    const el=ev.target
    if(el.hasAttribute('data-q-search'))return filterQuestions(el.value)
    if(el.name==='filter'){
      state.filter=el.value
      find('.cx-people').innerHTML=directory(state)
      return
    }
    if(el.form){
      dirty=true
      find('[data-save-error]').hidden=true
      if(el.name.startsWith('prompt-')){
        const label=el.closest('[data-question]').querySelector('[data-prompt-label]')
        if(label)label.textContent=el.value
      }
    }
  })
  main.addEventListener('change',ev=>{
    const el=ev.target
    if(el.name==='project'){
      const pid=el.value
      el.value=state.project.id
      if(pid!==state.project.id)go({pid,view:state.view==='project'||state.view==='history'?state.view:null})
    }else if(el.name==='editFeedback')find('[data-feedback]').hidden=!el.checked
    else if(el.name==='alternative'){
      const alt=find('[data-alt]')
      alt.disabled=alt.hidden=!el.checked
    }else if(el.name==='bank'){
      const section=find('.cx-questions')
      const prior=state.bank.id||state.project.config.bank_id
      if([...section.querySelectorAll('textarea')].some(q=>q.value!==q.defaultValue)&&!confirm('更换题本会丢弃未保存的题干，确定更换？')){
        el.value=prior
        return
      }
      state.bank=state.banks.find(b=>b.id===el.value)
      find('[data-count]').textContent=state.bank.items.length
      section.innerHTML=questions(items(),el.value===state.project.config.bank_id?state.project.config.prompts:{})
      find('[data-q-search]').value=''
      filterQuestions('')
    }
  })
  main.addEventListener('click',ev=>{
    const button=ev.target.closest('button[type=button]')
    if(!button||busy)return
    const data=button.dataset,current=targetOf(state)
    if('refresh' in data)go(current,true)
    else if(data.tab)go({...current,view:data.tab,task:null})
    else if(data.person)go({pid:current.pid,subject:data.person,view:state.view==='scores'?'scores':null})
    else if(data.task)go({...current,view:'tasks',task:data.task})
    else if('back' in data)go({...current,view:'tasks',task:null})
    else if('resetPrompt' in data){
      const i=Number(data.resetPrompt),input=button.form.elements['prompt-'+i]
      input.value=items()[i].prompt
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }else if('resetScores' in data){
      for(const input of button.form.querySelectorAll('input[type=number]')){
        input.value=''
        input.placeholder=input.dataset.base
        input.parentElement.querySelector('small').textContent=''
      }
      dirty=true
    }
  })
  ctx.mounted=locate
  return workspace(state)
}
