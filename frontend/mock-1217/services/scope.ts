import type { Action, Device, Prototype, RecordData } from '../runtime.ts'
import { requireRole } from './preferences.ts'

export const baseProject='P2026'
const pickerKeys = ['repPid','progPid','scoringPid','anomPid','relPid','notifyPid']
const selectable = new Set(['workbench','todo','project','rel-hr','progress','anomaly','scoring',
  'report-list','notify','export','my-report','score-rule','send-setting','users','audit'])

export function publishProject(app:Prototype,meta:RecordData,original:()=>void) {
  requireRole(app,'hr')
  const {DB,S}=app
  const bank = DB.QBANKS.find((q:RecordData)=>q.id===S.wiz.qbankId)
  const model = DB.MODELS.find((m:RecordData)=>m.id===bank.modelId)
  // The frozen wizard treats an existing employee as a shared relation. Run
  // the publish step in its own empty roster so the same manager can nominate
  // different colleagues for two cycles without changing the first cycle.
  const previous={relations:S.relations,notifyLogs:S.notifyLogs,policies:S.policies}
  const tasks=DB.TASKS,templates=DB.NOTIFY_TPL
  S.relations=[]
  S.notifyLogs=[]
  S.policies=[]
  DB.TASKS=[]
  const previousId=S.wizDoneId
  try {
    S.wizDoneId=undefined
    original()
    const id=S.wizDoneId
    if (!id) { S.wizDoneId=previousId; return }
    if (Object.hasOwn(meta.spaces || {},id)) throw Error('这个项目已发布，请返回列表核对。')
    const record=S.projects.find((p:RecordData)=>p.id===id)
    const project=structuredClone({...record,rule:{...record.rule,minSample:record.minSample || record.rule.minSample}})
    const people=project.pool as string[]
    for (const row of S.notifyLogs) row.project=id
    const state={
      relations:S.relations,notifyLogs:S.notifyLogs,policies:S.policies,answers:{},repUpdates:[],
      repLate:{},grants:{},anomalies:[],reports:people.map(subject=>({
        subject,pid:id,status:'待生成',send:'待授权',updated:'-',rev:0,err:''
      }))
    }
    const database={
      PROJECT:project,TASKS:DB.TASKS,SCORES:{},RATER_PROGRESS:{},PROGRESS:[],UNFINISHED:[],
      MODEL:model.dims,BARS:model.bars,QBANK:bank.qbank,OPEN_Q:bank.openQ,
      RELATIONS:state.relations,REPORTS:state.reports,ANSWERS:{},ANOMALIES:[]
    }
    meta.spaces={...meta.spaces,[id]:structuredClone({state,database})}
    const status=document.querySelector('#modal-root .alert.ok')
    if (status) {
      const p=document.createElement('p')
      p.textContent='模拟项目已独立保存。可在「本地模拟」切换项目，使用同一浏览器在两端作答。'
      status.append(p)
    }
  } finally {
    DB.NOTIFY_TPL=templates
    DB.TASKS=tasks
    Object.assign(S,previous)
  }
}

export function changeProject(app:Prototype,pid:string,page:string) {
  const url=new URL(location.href)
  url.search=''
  if (pid!==baseProject) url.searchParams.set('project',pid)
  url.searchParams.set('account',app.S.ident)
  if (!app.S.m) url.searchParams.set('page',selectable.has(page) ? page : 'workbench')
  location.assign(url.href)
}

export function routeScope(app:Prototype,cmd:Action,metadata:RecordData) {
  const {event}=cmd.binding
  let page=app.S.route
  let id=''
  if (event==='projPick') id=(cmd.el as HTMLSelectElement).value
  if (event==='repProj' || event==='srProj') id=cmd.arg
  if (event==='projGo') [page,id]=cmd.arg.split('|')
  if (event==='projRelHandle' || event==='projUrgeRel' || event==='projAnomaly') {
    page=event==='projAnomaly'?'anomaly':'rel-hr'
    id=cmd.arg
  }
  if (event==='wizGo' && !['detail','close'].includes(cmd.arg)) {
    page=cmd.arg
    id=app.S.wizDoneId
  }
  if (event==='openSendSetting' || event==='openScoreRule') {
    id=cmd.arg
    page=event==='openSendSetting'?'send-setting':'score-rule'
  }
  if (!id || id===app.DB.PROJECT.id || !(id===baseProject || Object.hasOwn(metadata.spaces || {},id))) return false
  changeProject(app,id,page)
  return true
}

export function scopeControl(app:Prototype,device:Device,meta:RecordData) {
  const spaceIds=Object.keys(meta.spaces || {})
  if (!spaceIds.length) return
  const options=(app.S.projects||[]).filter((p:RecordData)=>p.id===baseProject || spaceIds.includes(p.id))
  const host=document.querySelector('.mock-review main')
  if (!host) return
  let label=host.querySelector<HTMLElement>('[data-project-label]')
  if (!label) {
    label=document.createElement('label')
    label.dataset.projectLabel=''
    label.className='mock-project'
    label.append('模拟项目')
    const picker=document.createElement('select')
    picker.setAttribute('aria-label','切换模拟项目')
    picker.onchange=()=>changeProject(app,picker.value,app.S.route)
    label.append(picker)
    host.querySelector('.mock-tools')!.before(label)
  }
  const picker=label.querySelector('select')!
  picker.replaceChildren()
  for (const p of options) picker.add(new Option(p.name,p.id,false,p.id===app.DB.PROJECT.id))
  if (device==='mobile' || !app.S.scopeId) return
  const top=document.querySelector('.topbar')
  if (!top || top.querySelector('[data-scope]')) return
  const text=document.createElement('button')
  text.type='button'
  text.dataset.scope=''
  text.title='切换模拟项目'
  text.textContent=app.DB.PROJECT.name
  text.onclick=()=>document.querySelector<HTMLButtonElement>('.mock-entry')?.click()
  top.append(text)
}

export function initScope(app:Prototype,device:Device) {
  const {S,DB}=app
  const params=new URL(location.href).searchParams
  const requested=params.get('account')
  if (device==='mobile') {
    if (requested && DB.ACCOUNTS.some((a:RecordData)=>a.key===requested)) S.ident=requested
    const tab=params.get('tab')
    if (tab==='login') S.mLoggedOut=true
    else if (tab && ['msg','task','me'].includes(tab)) S.m.tab=tab
    const pending=DB.TASKS.find((t:RecordData)=>t.rater===S.ident && !['已提交','已失效'].includes(t.status))
    if (tab==='survey' && pending) Object.assign(S.m,{page:'survey',tid:pending.id,idx:0})
    if (tab==='assign' || tab==='pick' || tab==='confirm') {
      const row=S.relations.find((r:RecordData)=>r.by===S.ident && ['draft','rejected'].includes(r.status))
      if (row) {
        Object.assign(S.m,{page:'assign',sid:row.subject})
        if (tab==='pick') Object.assign(S.m,{page:'pick',g:'peer',sel:[],kw:'',org:''})
        if (tab==='confirm' && row.peer?.length) {
          app.actions.mRemove([row.subject,'peer',row.peer[0]].join('|'),document.body)
        }
      }
    }
  }
  if (device==='pc' && !S.scopeId) {
    if (S.route==='assign') {
      const row=S.relations.find((r:RecordData)=>r.by===S.ident)
      if (row) S.params.subject=row.subject
      else if (!app.hasRole('hr')) S.route='todo'
    }
    if (S.route==='sub-report') {
      const row=S.reports.find((r:RecordData)=>r.status==='已生成' && app.canView(r.pid,r.subject,'up').ok && r.subject!==S.ident)
      if (row) S.params.subject=row.subject
      else S.route='team-result'
    }
  }
  if (!S.scopeId) return
  const p=DB.PROJECT
  for (const key of pickerKeys) S[key]=p.id
  if (device==='pc' && ['report-view','report-edit','survey','assign','sub-report'].includes(S.route)) S.route='workbench'
  // The calendar in the December prototype is fixed. A new project can use a
  // later date. Start its local scenario on day one and disclose the date.
  S.today=p.start
  if (S.scopeId && S.route==='project-detail') S.params={id:S.scopeId}
  app.S.localDay=p.start
}

export function refreshProgress(app:Prototype) {
  const {DB,S}=app
  const pid=S.scopeId
  if (!pid) return
  const project=S.projects.find((r:RecordData)=>r.id===pid)
  const current=DB.RATER_PROGRESS || {}
  const tasks=DB.TASKS.filter((t:RecordData)=>t.status!=='已失效' && t.pid===pid)
  const progress:Record<string,RecordData[]>={}
  const pending:RecordData[]=[]
  const stats:Record<string,RecordData>={}
  for (const id of project.pool) {
    const org=app.user(id).org
    const row=stats[org] ??= {org,subjects:0,relDone:0,relTotal:0,ans:0,ansTotal:0,rate:0}
    progress[id]=[]
    const rel=app.rel(id)
    row.subjects++
    row.relTotal++
    if (rel?.status==='approved') row.relDone++
    for (const task of tasks.filter((t:RecordData)=>t.subject===id)) {
      const prior=current[id]?.find((r:RecordData)=>r.uid===task.rater && r.roleKey===task.roleKey)
      const sent=prior?.sent || 0
      const complete=task.status==='已提交'
      row.ansTotal++
      if (complete) row.ans++
      else pending.push({who:task.rater,subject:id,role:task.role,answered:task.answered,sent,days:0})
      progress[id].push({uid:task.rater,roleKey:task.roleKey,role:task.role,status:complete?'已完成':task.status,
        answered:task.answered,sent,lastSave:task.lastSave,taskId:task.id})
    }
    row.rate=row.ansTotal ? Math.round(100*row.ans/row.ansTotal) : 0
  }
  project.relRate=Math.round(100*S.relations.filter((r:RecordData)=>r.status==='approved').length/project.pool.length)
  project.ansRate=tasks.length?Math.round(100*(1-pending.length/tasks.length)):0
  DB.RATER_PROGRESS=progress
  DB.UNFINISHED=pending
  DB.PROGRESS=Object.values(stats)
}
