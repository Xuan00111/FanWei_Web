import {request,operationKey,enc,b,date,tools,reload,localTime} from '../shared/forms.js'
import {projects} from './editor.js'
import {wizard} from './wizard.js'
import {projectRows} from './projects.js'

export async function overview(ctx){
  ctx.projectRows=(rows,banks)=>ctx.refreshProjects?ctx.refreshProjects():projectRows(ctx,rows,banks)
  ctx.action('closeProject',async id=>{
    if(!ctx.guards.allow())throw new Error('请先暂存或保存正在编辑的项目')
    const p=await request('/projects/'+enc(id))
    if(p.status!=='active')throw new Error('项目状态已变化，请刷新列表')
    if(!confirm('确认关闭「'+p.name+'」？关闭后停止收卷，已交答卷保留。计分或生成报告后不能重新启用。'))return
    await request('/projects/'+enc(id)+'/close','POST')
    reload()
  })
  let reopening
  const dialog=()=>ctx.main.querySelector('#reopenProject')
  ctx.action('showReopen',async id=>{
    if(!ctx.guards.allow())throw new Error('请先暂存或保存正在编辑的项目')
    const p=await request('/projects/'+enc(id))
    if(!p.can_reopen)throw new Error('该项目已无法重新启用，请刷新项目列表')
    reopening={id,key:operationKey(),name:p.name}
    dialog().querySelector('h3').textContent='重新启用 · '+p.name
    const input=dialog().querySelector('input')
    input.required=!!p.end_at&&Date.parse(p.end_at)<=Date.now()
    const earliest=Math.max(Date.now()+1,p.start_at?Date.parse(p.start_at)+1:0,p.end_at?Date.parse(p.end_at):0)
    input.min=localTime(Math.ceil(earliest/60000)*60000)
    input.value=''
    dialog().querySelector('p').textContent='原截止时间 '+date(p.end_at)+'。'+(input.required?'已过期，请指定新时间。':'留空沿用原期限，填写时不能早于原截止时间。')
    dialog().querySelector('[role=alert]').textContent=''
    dialog().showModal()
  })
  ctx.action('cancelReopen',()=>dialog().close())
  ctx.action('confirmReopen',async()=>{
    const input=dialog().querySelector('input')
    if(!input.reportValidity())return
    if(!confirm('确认重新启用「'+reopening.name+'」？系统会保留已提交的答卷和草稿，按发卷通知设置提醒未交卷人员。'))return
    try{
      await request('/projects/'+enc(reopening.id)+'/reopen','POST',
        {confirmed:true,end_at:input.value?new Date(input.value).toISOString():null},{idempotencyKey:reopening.key})
      reload()
    }catch(err){dialog().querySelector('[role=alert]').textContent=err.message}
  })
  const init=ctx.user.role==='hr'?wizard(ctx):null
  const [setup,html]=await Promise.all([init,projects(ctx)])
  ctx.wizard=setup
  return (setup?.html||'')+html+`<dialog id="reopenProject" class="c-review-dialog" aria-labelledby="reopenTitle"><h3 id="reopenTitle"></h3>
      <p></p><label>新截止时间<input type="datetime-local"></label>
      <p>仅恢复未交卷任务。已计分或已生成报告的项目不可重开。</p><p role="alert" class="c-error"></p>
      ${tools(b('取消','cancelReopen'),b('确认重新启用','confirmReopen',null,'primary'))}</dialog>`
}
