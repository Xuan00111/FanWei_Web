import * as dom from '../shared/dom.js'
import {request,e,b,enc,field,area,date,card,toast} from '../shared/forms.js'
import {noticeKey,noticeNames,moreTemplates} from '../shared/notices.js'
import {strategies,strategyValues,relationFields,otherTemplates} from '../operations/policies.js'
import {personPicker} from '../analysis/selector.js'

const steps=['基本信息','对象与题本','评价规则与通知模板','计分规则','异常问卷判定规则','报告与授权']
const lastStep=steps.length
const inputs=el=>Array.from(el.querySelectorAll('input[name],select[name],textarea[name]'))
function snapshot(el){
  const data={person:[]}
  for(const field of inputs(el)){
    const key=field.name
    if(field.type==='radio'){
      if(field.checked)data[key]=field.value
    }else if(field.type==='checkbox'){
      data[key]??=[]
      if(field.checked)data[key].push(field.value)
    }else data[key]=field.value
  }
  // Filtering only changes the order of the visible and hidden checkboxes.
  data.person.sort()
  return data
}

export async function wizard(ctx){
  const {main,action,guards}=ctx
  const [defaults,drafts,params,...notices]=await Promise.all([request('/project-notification-defaults'),request('/project-drafts'),request('/settings/parameters'),
    ...Object.keys(noticeNames).map(k=>request('/notification-templates/'+k))])
  let selected, resume, step=1, current, baseline, pending=false, locked=false
  const form=()=>main.querySelector('#bProject')
  const version=()=>JSON.stringify(snapshot(form()))
  const dirty=()=>!!form() && baseline!==version()
  guards.register(()=>!pending&&!dirty())
  function show(n){
    step=Math.min(lastStep,Math.max(1,Number(n)))
    current.querySelectorAll('[data-phase]').forEach(el=>el.hidden=Number(el.dataset.phase)!==step)
    current.querySelectorAll('.step-nav button').forEach((el,i)=>el.classList.toggle('primary',i+1===step))
    current.querySelector('[data-act=prevStep]').hidden=step===1
    current.querySelector('[data-act=nextStep]').hidden=step===lastStep
    current.querySelector('[data-act=storePartial]').hidden=locked
    current.querySelector('[data-step]').textContent='第 '+step+' 步 / 共 '+lastStep+' 步'
    window.scrollTo(0,0)
    if(step===lastStep)reviewSummary()
  }
  function reviewSummary(){
    const node=form(), f=new FormData(node)
    const bank=node.querySelector('[name=bank]').selectedOptions[0]?.textContent
    current.querySelector('#finalReview').innerHTML=dom.kv([
      ['项目名称',e(f.get('name'))||'未填'],['题本版本',e(bank)],['截止时间',e(f.get('end'))||'未填'],
      ['被评人数',f.getAll('person').length],['名单与发卷',e(node.querySelector('.b-policy').textContent)],
      ['报告开放',f.get('reportMode')==='auto'?'满足条件后自动开放':'HR 手动开放'],['开放时间',e(f.get('reportAt'))||'未指定'],
      ['无下属权重（上级 / 自评 / 平级）', ['up','self','peer'].map(k=>e(f.get(k+'NoDown'))+'%').join(' / ')],
      ['评分权重', ['up','self','peer','down'].map(k=>e(f.get(k+'Weight'))+'%').join(' / ')]])+
      '<p>权重按上级、自评、平级、下属排列。核对项目后，仍需单独确认发布。</p>'
  }
  action('cancelWizard',()=>{
    if(pending||dirty()&&!confirm('放弃未保存的修改并返回项目总览？'))return
    baseline=version()
    current.hidden=true
    main.querySelector('#bReview').hidden=true
    current.innerHTML=''
    ctx.root.classList.remove('s-editing')
    ctx.root.querySelector('[data-crumb]').textContent='项目总览'
    if(ctx.query.has('mode'))history.replaceState(null,'','?page=projects')
  })
  action('prevStep',()=>show(step-1))
  action('nextStep',()=>{
    const phase=current.querySelector('section[data-phase="'+step+'"]')
    const invalid=phase.querySelector(':invalid')
    if(invalid)return invalid.reportValidity()
    if(step===2&&!phase.querySelector('[name=person]:checked'))throw Error('请至少选择一位被评价者')
    if(step===4&&phase.querySelector('.s-down'))throw Error('常规权重和无下属权重须分别合计为 100%')
    show(step+1)
  })
  action('stepTo',n=>show(n))
  action('storePartial',async()=>{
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
      e(d.fields.name||'未命名项目'),e(steps[Math.min(d.step,lastStep)-1]),date(d.updated),b('继续填写','resumeDraft',d.id)+b('删除草稿','removeDraft',d.id)]))):''
  }
  function open(container,mode,source,setSubjects,policy){
    current=container
    locked=mode==='editProject'
    selected=resume
    const el=form()
    const controls=el.nextElementSibling
    const headings=[...el.querySelectorAll(':scope > h3')]
    const noticesBox=el.querySelector('#readerSetup').previousElementSibling
    const reader=el.querySelector('#readerSetup')
    const taskLabel=noticesBox.querySelector('[name=task]').closest('label')
    taskLabel.insertAdjacentHTML('beforebegin',field('task_title','发卷标题','','maxlength="80"'))
    noticesBox.insertAdjacentHTML('beforeend',field('report_title','报告开放标题','','maxlength="80"')+area('report','报告开放正文','',500))
    const tabs=[...headings,noticesBox,reader]
    const children=[...el.children]
    const phases=tabs.map((first,index)=>{
      const section=document.createElement('section')
      const end=index+1<tabs.length?children.indexOf(tabs[index+1]):children.length
      section.append(...children.slice(children.indexOf(first),end))
      return section
    })
    const [basic,people,relation,anomaly,templates,access]=phases
    const bank=basic.querySelector('[name=bank]').closest('label')
    const purpose=basic.querySelector('textarea').closest('label')
    const title=basic.querySelector('[name=name]').closest('label')
    const dates=basic.querySelector('.b-fields')
    title.querySelector('input').placeholder='请输入测评项目名称'
    dates.before(title,purpose)
    dates.insertAdjacentHTML('beforebegin','<h3>测评周期</h3>')
    basic.append(Object.assign(document.createElement('h3'),{textContent:'发卷与收卷'}))
    basic.insertAdjacentHTML('beforeend','<div class="s-pair s-help"><div><b>主管指定评价人</b><p>发布后，直属主管收到指定待办。保存草稿不会发出通知。</p></div><div><b>问卷回收</b><p>开始时间可留空。截止后停止作答，收卷后可计分。</p></div></div>')
    people.querySelector('h3').after(bank,basic.querySelector('#bBankBreakdown'))
    const weights=relation.querySelector('[name=selfWeight]').closest('.b-fields')
    const score=document.createElement('section')
    score.innerHTML='<h3>计分规则</h3>'
    score.append(weights.previousElementSibling,weights)
    const noDown=relation.querySelector('.b-no-down')
    score.append(noDown)
    const total=()=>{
      for(const group of [weights,noDown]){
        const n=[...group.querySelectorAll('input')].reduce((v,el)=>v+Number(el.value),0)
        const status=group.nextElementSibling
        status.textContent='合计 '+Number(n.toFixed(2))+'%'
        status.className=Math.abs(n-100)<1e-8?'s-up':'s-down'
      }
    }
    for(const group of [weights,noDown])group.after(document.createElement('p'))
    score.oninput=total
    relation.insertAdjacentHTML('beforeend','<h3>通知模板</h3>')
    relation.classList.add('op')
    access.classList.add('adm')
    relation.append(templates)
    const schedule=policy?.[0]??{days_before:[7,2,1],assignment_daily:true,answers_overdue:true,local_hour:9}
    relation.insertAdjacentHTML('beforeend',`<details class="op-config"><summary>按评价关系设置发卷与催作答正文</summary>
      <p>可使用 {被评价人}、{项目名}、{截止时间}。留空使用默认正文。</p>
      ${relationFields(source?.notice_templates||{},defaults.messages)}</details>
      ${otherTemplates(source?.notice_templates)}
      <h3>自动通知策略</h3>
      <p>发布时通知主管在 3 个工作日内指定评价人，实际发卷时邀请作答。仅催办未完成的任务。</p>
      <p>异常答卷通知项目 HR，退回时告知评价人原因。报告开放后仅通知已授权的对象。</p>
      ${strategies({flags:ctx.flags||{},p:{status:'draft',end_at:true}},schedule,policy?.[1]??defaults.mail,true)}`)
    reader.querySelector('summary').textContent='授权对象（可组合）'
    reader.open=true
    access.insertAdjacentHTML('afterbegin','<h3>报告与授权</h3>')
    access.insertAdjacentHTML('beforeend','<h3>核对发布</h3><div id="finalReview"></div>')
    access.querySelector('.report-mode').addEventListener('input',reviewSummary)
    ;[basic,people,relation,score,anomaly,access].forEach((section,i)=>{
      section.dataset.phase=String(i+1)
      const h=section.querySelector('h3')
      if(h)h.textContent=steps[i]
      el.append(section)
    })
    const nav=steps.map((title,i)=>b('<span>'+(i+1)+'</span> '+title,'stepTo',i+1)).join('')
    el.insertAdjacentHTML('beforebegin','<div class="step-nav">'+nav+'</div>')
    const foot=document.createElement('footer')
    foot.className='s-form-footer'
    foot.innerHTML=b('取消','cancelWizard')+b('暂存并继续','storePartial')+b('上一步','prevStep')+b('下一步','nextStep',null,'primary')
    controls.dataset.phase=String(lastStep)
    foot.append(controls)
    foot.insertAdjacentHTML('beforeend','<small class="s-right" data-step></small>')
    el.after(foot)
    ctx.root.querySelector('[data-crumb]').textContent=locked?'编辑项目':mode==='copyProject'?'复制项目':'新建测评项目'
    ctx.root.classList.add('s-editing')
    window.scrollTo(0,0)
    if(!source)el.elements.namedItem('max').value=params.data.max_raters
    const presets=new Map()
    Object.keys(noticeNames).forEach((k,i)=>{
      for(const [key,value] of [[k+'_title',notices[i].data.title],[noticeKey(k),notices[i].data.message]]){
        const input=el.elements.namedItem(key)
        const mode=locked?'optional':notices[i].data[key.endsWith('_title')?'title_mode':'message_mode']
        input.value=source&&mode!=='hidden'?source.notice_templates?.[key]||'':value??''
        if(mode==='hidden')input.closest('label').hidden=true
        else if(value)presets.set(input,value)
        if(mode==='required'){
          input.required=true
          input.before('（必填）')
          const validate=()=>input.setCustomValidity(input.value.trim()?'':'请填写此通知字段')
          input.addEventListener('input',validate)
        }
      }
    })
    if(selected){
      setSubjects(selected.fields.person||[])
      for(const node of inputs(el)){
        if(node.closest('label')?.hidden)continue
        const val=selected.fields[node.name]
        if(val===undefined&&node.closest('#autoNotices'))continue
        if(node.type==='checkbox')node.checked=Array.isArray(val)&&val.includes(node.value)
        else if(node.type==='radio')node.checked=node.value===(val||'manual')
        else if(typeof val==='string')node.value=val
      }
      el.querySelector('[name=readerAll]').dispatchEvent(new Event('input',{bubbles:true}))
      el.querySelector('[name=bank]').dispatchEvent(new Event('input',{bubbles:true}))
    }
    for(const node of noticesBox.querySelectorAll('[required]'))node.dispatchEvent(new Event('input'))
    if(!noticesBox.querySelector('label:not([hidden])')){
      noticesBox.insertAdjacentHTML('afterbegin','<p>本项目使用预设通知，无需填写。</p>')
    }else{
      noticesBox.classList.add('b-notices')
      noticesBox.insertAdjacentHTML('beforebegin',`<div class="b-notice-help">
        <span>标题和正文可直接修改。系统会在发送时替换双花括号中的字段，发卷和催答卷时还会注明评价对象和截止时间。</span>
        <button type="button" class="btn subtle sm" hidden>补全空白项</button></div>`)
      const fill=noticesBox.previousElementSibling.querySelector('button')
      const blanks=()=>[...presets.keys()].filter(input=>!input.value.trim())
      const refresh=()=>{fill.hidden=!blanks().length}
      fill.onclick=()=>{
        for(const input of blanks()){
          input.value=presets.get(input)
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }
      }
      noticesBox.addEventListener('input',refresh)
      refresh()
    }
    total()
    baseline=version()
    show(selected?.step||1)
    return selected?.fields
  }
  return {open,markReady(){baseline=version()},html:'<div id="savedDrafts">'+list()+'</div>',
    pickSubjects(roster,tree,chosen,scope,commit){
      const rows=roster.map(u=>{
        const path=[], seen=new Set()
        let unit=tree.get(scope.deptKey(u))
        while(unit&&!seen.has(unit.id)){
          seen.add(unit.id)
          path.unshift(unit)
          unit=tree.get(unit.parent_id)
        }
        return {...u,subject_id:u.id,subject:u.name,org_path:path}
      })
      personPicker(ctx,rows,chosen,commit,500,scope)
    },
    showInvalid(el){show(el.querySelector(':invalid')?.closest('[data-phase]')?.dataset.phase||1)},
    complete(body,values){
      for(const key of ['task_title','report_title','report'])body.templates[key]=values.get(key)
      for(const [key] of moreTemplates)body.templates[key]=values.get(key).trim()
      for(const [key,value] of Object.entries(defaults.messages)){
        body.templates[key]=values.get(key)===value?'':values.get(key)
      }
      body.notification_schedule=strategyValues(form().querySelector('#autoNotices'))
    },
    async saved(project){
      history.replaceState(null,'','?page=projects&focus='+enc(project.id))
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
