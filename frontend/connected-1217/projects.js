import {request,operationKey,enc,e,b,date,field,check,area,select,card,tools,link,reload,dataFor,scoped,empty,toast} from './ui.js'
import {bankEditor} from '../src/bankEditor.js'
import {projects,progress as showProgress} from '../src/projects.js'
import {readerControls,readPreset,readerInput} from '../src/readerRules.js'
import {scoring} from '../src/scoring.js'
import {wizard} from './wizard.js'
import {reminderDays} from './admin.js'
import {projectRows} from './overview.js'

export async function overview(ctx){
  if(ctx.project)return progress(ctx)
  ctx.projectRows=(rows,banks)=>projectRows(ctx,rows,banks)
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
    input.min=local(Math.ceil(earliest/60000)*60000)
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
  return window.App.pageHead('项目总览','每个项目独立配置题本、计分权重、异常判定和报告授权。',setup?b('新建项目','newProject',null,'primary'):'')+
    (setup?.html||'')+html+`<dialog id="reopenProject" class="c-review-dialog" aria-labelledby="reopenTitle"><h3 id="reopenTitle"></h3>
      <p></p><label>新截止时间<input type="datetime-local"></label>
      <p>仅恢复未交卷任务。已计分或已生成报告的项目不可重开。</p><p role="alert" class="c-error"></p>
      ${tools(b('取消','cancelReopen'),b('确认重新启用','confirmReopen',null,'primary'))}</dialog>`+window.App.alert('info','草稿保存后可核对并发布。主管指定评价人，HR 核准后统一发卷。回收结束后可计分、生成报告、审核和开放。复制配置会保留原项目及其答卷。')+
    tools(link('能力模型','model'),link('题本管理','qbank'),link('读者与提醒设置','rules'),link('待确认事项','changes'))
}
export async function catalog(ctx){
  const [banks,dict]=await Promise.all([request('/banks'),request('/settings/dictionary')])
  const {main,action}=ctx
  action('emptyBank',async()=>{
    const value=id=>main.querySelector('#'+id).value.trim()
    if(!value('bankName'))throw new Error('请填写题本名称')
    if(!ctx.guards.allow()&&!confirm('只暂存名称、版本和适用对象，不保存当前题目，继续？'))return
    await request('/banks','POST',{name:value('bankName'),audience:value('bankAudience'),version_label:value('bankLabel'),
      draft:true,staged:true,items:[],unified:true})
    reload()
  })
  ctx.mounted=()=>{
    const panels=main.querySelectorAll(':scope > details')
    panels[ctx.page==='model'?0:1].open=true
    main.querySelector('[data-act=loadModels]').click()
  }
  const suggestions=(id,rows)=>'<datalist id="'+id+'">'+rows.map(text=>'<option value="'+e(text)+'">').join('')+'</datalist>'
  return tools(link('能力模型','model','','',ctx.page==='model'?'btn primary':'btn'),
    link('题本管理','qbank','','',ctx.page==='qbank'?'btn primary':'btn'),link('返回项目','projects'))+
    suggestions('knownCategories',dict.data.categories)+suggestions('knownLevels',dict.data.levels)+bankEditor(ctx,banks)
}
export async function progress(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  if(!p)return menu
  return menu+tools(link('评价关系审核','relations','',p.id,'btn'),link('读者与提醒设置','rules','',p.id,'btn'),link('通知与提醒','notify','',p.id,'btn'),
    '<a class="btn" href="?page=audit&amp;action=催办&amp;reference='+enc(p.id)+'">催办记录</a>',
    '<a class="btn" href="?page=deliveries&amp;event=task_reminder&amp;project='+enc(p.id)+'">催办与延期投递结果</a>',
    link('组织变动及申请','changes','',p.id,'btn'),link('异常与计分','scores','',p.id,'btn'))+
    await showProgress({...ctx,project:p.id})
}
export async function reviewRelations(ctx){
  const {project,menu}=scoped(ctx,await request('/projects'))
  if(!project)return menu
  const rows=await request('/projects/'+enc(project.id)+'/relationship-status')
  const people=new Map(project.participants.map(u=>[u.id,u.name]))
  const order={review:0,returned:1,draft:2,ready:3,approved:4}
  rows.sort((a,b)=>(order[a.review]??5)-(order[b.review]??5))
  const count=rows.filter(row=>row.review==='review').length
  return menu+tools(link('前往进度看板与发卷','progress','',project.id,'btn'))+
    card('评价关系名单'+(count?' · '+count+' 项待审核':''),ctx.grid(
      ['被评人','指定主管','名单状态','豁免申请','操作'],rows.map(row=>[
        e(people.get(row.subject_id) || row.subject_id),e(row.manager || '未指定'),
        row.review==='ready'?'待统一发卷':ctx.status(row.review),
        row.exemption ? e(row.exemption.reason) : '—',
        link(row.review==='review'?'审核名单':'查看名单','rel-hr',row.subject_id,project.id,'btn'+(row.review==='review'?' primary':'')),
      ])))
}
function local(iso){
  if(!iso)return ''
  const t=new Date(iso)
  return new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
export async function rules(ctx){
  const {project:p,menu}=scoped(ctx,await request('/projects'))
  if(!p)return menu
  const base='/projects/'+enc(p.id)
  const [roster,schedule]=await Promise.all([request('/assignable'),request(base+'/reminder-schedule')])
  const {main,action}=ctx
  main.addEventListener('input',ev=>readerInput(ev,main))
  action('savePolicy',async(_,el)=>{
    const f=dataFor(el)
    if(!confirm('更新后续报告的读者预设和开放方式？已有授权记录的报告保留原范围。'))return
    await request(base+'/send-policy','PUT',{mode:f.get('mode'),open_at:f.get('open')?new Date(f.get('open')).toISOString():null,
      reader_rule:readPreset(f),manual_people:f.getAll('manual'),expected_policy_version:p.policy_version})
    reload()
  })
  action('saveWindow',async(_,el)=>{
    const f=dataFor(el)
    await request(base+'/reminder-schedule','PUT',{days_before:reminderDays(f.get('answers')),assignment_days_before:reminderDays(f.get('assign')),
      local_hour:f.get('hour')===''?null:Number(f.get('hour')),assignment_daily:f.has('assignment_daily'),answers_daily:f.has('answers_daily')})
    toast('提醒时间已保存')
  })
  return menu+tools(link('查看进度','progress','',p.id),link('通知与提醒','notify','',p.id),link('报告管理','reports','',p.id))+
    card('报告读者与开放方式',tools(select('mode','开放方式',[['manual','手动开放'],['auto','自动开放']],p.send_mode),
      field('open','计划开放时间',local(p.open_at),'type="datetime-local"'))+
      readerControls(p.reader_rule,roster,u=>u.name+' · '+u.department).replace('5　','').replace('发布后锁定可选范围。','已授权报告保留原预设。')+
      '<details><summary>只允许手动开放的被评人</summary><div class="live-list">'+p.participants.map(u=>check('manual',u.name,u.manual_only,u.id)).join('')+
      '</div></details>'+tools(b('保存开放设置','savePolicy',null,'primary')))+
    card('自动提醒','<p>填写距截止日的天数，多个数字用逗号分开。留空仅取消提前提醒，每日催办单独设置。发送时间按北京时间计算。</p>'+
      tools(field('assign','催指定（天）',(schedule.assignment_days_before||[]).join(',')),
        field('answers','催答卷（天）',schedule.days_before.join(',')),field('hour','每日开始小时',schedule.local_hour??'','type="number" min="0" max="23"'))+
      tools(check('assignment_daily','每天催指定',schedule.assignment_daily),check('answers_daily','每天催答卷',schedule.answers_daily))+
      tools(b('保存提醒时间','saveWindow',null,'primary'),link('设置通知渠道、催办间隔和评价人范围','notify','',p.id)))
}

export async function scores(ctx){
  if(!ctx.project)return scoring(ctx)
  const {main,action,grid}=ctx
  action('items',async subject=>{
    const [row]=await request('/projects/'+enc(ctx.project)+'/scores?detail='+enc(subject))
    if(!row)throw new Error('成绩已过期，请重新计分')
    const node=main.querySelector('#score-history')
    node.hidden=false
    node.innerHTML='<h3>'+e(row.subject)+' · 逐题核对</h3><p>不满足匿名条件或无有效评分时显示为 —。</p>'+
      grid(['能力项','题目','上级','自评','平级','下属'],Object.values(row.item_groups||{}).map(item=>[e(item.dimension),e(item.prompt),
        ...['up','self','peer','down'].map(k=>item.groups[k]?e(item.groups[k].score)+'（'+item.groups[k].count+'）':'—')]))
    node.scrollIntoView({block:'center'})
  })
  return tools(link('项目进度','progress','',ctx.project),link('计分调整申请','changes','',ctx.project),
    link('报告管理','reports','',ctx.project),link('生成记录','jobs','',ctx.project))+await scoring(ctx)
}
export async function inventory(){
  const rows=[['员工花名册','people','roster','导入组织、岗位、部门及上下级关系'],['能力模型','model','model','维护能力维度和 1、3、5 分的行为描述'],
    ['测评题本','qbank','questions','题干、锚点、题目顺序与模型绑定'],['历史数值和绩效','talent','','按项目核对人员和指标'],['外部报告','archives','','PDF 归档，不参与计分']]
  return '<div class="live-columns">'+rows.map(([name,page,file,about])=>card(name,'<p>'+about+'</p>'+
    tools(link('进入导入',''+page,'','','btn primary'),file?'<a download href="/templates/'+file+'.xlsx">下载模板</a>':''))).join('')+'</div>'
}
