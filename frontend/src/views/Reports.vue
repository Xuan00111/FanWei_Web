<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { request as apiRequest, RequestError, stateName } from '../api'
import { leaveGuardKey } from '../navigationGuard'
import type { Person, Project, Report, ReportContent, ScoreRow } from '../api'
import Radar from './ScoreRadar.vue'
import HistoryTrend from './HistoryTrend.vue'
import ReportSummary from './ReportSummary.vue'
import { applyReportAction, average, contentChanged, latestPublished, latestReports, spread, textLabels } from '../reports/reportLogic'
const props=defineProps<{page:string;detail:string;user:Person}>()
const labels:Record<string,string>={'report-list':'报告管理','my-report':'我的报告','team-report':'下属报告','team-result':'部门／团队结果',compare:'对比分析',history:'历史对比'}
const management=computed(()=>props.page==='report-list' && ['hr','admin'].includes(props.user.role))
const selected=ref<string[]>([]), compare=ref<string[]>([]), reports=ref<Report[]>([]), scoreRows=ref<ScoreRow[]>([])
const projects=ref<Project[]>([]), projectId=ref(''), subject=ref(''), focus=ref<Report|null>(null), department=ref('')
const mode=ref('manual'), open=ref(''), manual=ref<string[]>([]), draft=ref<ReportContent|null>(null)
const busy=ref(false), fault=ref(''), notice=ref(''), historyPerson=ref(''), printItems=ref<Report[]>([])
const historyDimension=ref(''), comparisonMode=ref('people'), pickedTeams=ref<string[]>([]), teamProject=ref(''), printingOverview=ref(false)
const project=computed(()=>projects.value.find(p=>p.id===projectId.value))
const showVersions=ref(false)
const dirty=computed(()=>!!focus.value && contentChanged(focus.value,draft.value))
const needsSync=ref(false)
const policyDirty=computed(()=>!!project.value&&(mode.value!==project.value.send_mode||open.value!==inputDate(project.value.open_at)
  ||JSON.stringify([...manual.value].sort())!==JSON.stringify(project.value.participants.filter(p=>p.manual_only).map(p=>p.id).sort())))
const unsaved=computed(()=>dirty.value||policyDirty.value)
const unregisterGuard=inject(leaveGuardKey)?.(()=>{
  if(busy.value){notice.value='操作正在处理中，请稍候再离开。';return false}
  return discardChanges()
})
const currentPublished=computed(()=>latestPublished(reports.value))
const available=computed(()=>management.value ? reports.value.filter(r=>r.project_id===projectId.value)
  : reports.value.filter(r=>r.status==='published' && (props.page!=='my-report'||r.subject_id===props.user.id)))
const listed=computed(()=>showVersions.value ? available.value : latestReports(available.value))
const reportVersions=computed(()=>focus.value ? reports.value.filter(r=>r.project_id===focus.value!.project_id&&r.subject_id===focus.value!.subject_id)
  .sort((a,b)=>b.version-a.version) : [])
const comparableProjects=computed(()=>[...new Map(currentPublished.value.map(r=>[r.project_id,r.project]))])
const projectReports=computed(()=>currentPublished.value.filter(r=>r.project_id===teamProject.value))
const comparison=computed(()=>projectReports.value.filter(r=>compare.value.includes(r.id)))
const comparisonDimensions=computed(()=>[...new Set(comparison.value.flatMap(r=>Object.keys(r.score.dimensions)))])
const departments=computed(()=>[...new Set(projectReports.value.map(r=>r.department))])
const teamDimensions=computed(()=>[...new Set(projectReports.value.flatMap(r=>Object.keys(r.score.dimensions)))])
const teams=computed(()=>pickedTeams.value.map(label=>{
  const members=projectReports.value.filter(r=>r.department===label)
  return {label, count:members.length, overall:average(members.map(r=>r.score.overall)), scores:Object.fromEntries(teamDimensions.value.map(dim=>[dim,{
    self:average(members.map(r=>r.score.dimensions[dim]?.self)),
    other:average(members.map(r=>r.score.dimensions[dim]?.other)),
    groups:{},
  }]))}
}))
const trend=computed(()=>currentPublished.value.filter(r=>!historyPerson.value||r.subject_id===historyPerson.value)
  .sort((a,b)=>(a.published_at??'').localeCompare(b.published_at??'')))
const filteredTeam=computed(()=>projectReports.value.filter(r=>!department.value||r.department===department.value))
const teamScore=computed(()=>average(filteredTeam.value.map(r=>r.score.overall)))
const teamValidCount=computed(()=>filteredTeam.value.filter(r=>r.score.overall!=null).length)
const editable=computed(()=>management.value&&focus.value&&!['published','superseded'].includes(focus.value.status))
const captions:Record<string,string>={queued:'已开放，通知已排队',already_sent:'已开放',not_confirmed:'尚未确认',not_open:'未到开放时间',unknown:'报告不在项目内'}
const fmt=(v:number|null|undefined)=>v==null?'样本不足':v.toFixed(2)
const date=(value:string|null)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—'
const sourceName:Record<string,string>={ai:'AI 生成',template:'模板生成',template_fallback:'AI 不可用，已使用模板'}
function isOldVersion(report:Report){
  const rows=report.status==='published'?currentPublished.value:latestReports(reports.value)
  return rows.some(r=>r.project_id===report.project_id&&r.subject_id===report.subject_id&&r.version>report.version)
}
function discardChanges(){return !unsaved.value||window.confirm('报告内容或发送配置尚未保存，确定放弃这些修改？')}
function leaveWarning(event:BeforeUnloadEvent){if(unsaved.value||busy.value){event.preventDefault();event.returnValue=''}}
function request<T>(url:string,method='GET',body?:unknown):Promise<T>{
  const timeoutMs=method==='POST'&&/\/projects\/[^/]+\/reports\//.test(url)?45000:15000
  return apiRequest<T>(url,method,body,{timeoutMs})
}
function inputDate(v:string|null){
  if(!v) return ''
  const time=new Date(v)
  return new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
async function run(op:()=>Promise<void>,mutating=false){
  if(busy.value) return
  if(mutating&&needsSync.value){fault.value='请先重新读取状态，确认上一次操作结果后再操作。';return}
  busy.value=true;fault.value='';notice.value=''
  try{await op()}catch(error){
    const uncertain=error instanceof RequestError&&(error.kind!=='http'||error.status===409||error.status>=500)
    if(mutating&&uncertain) needsSync.value=true
    fault.value=(error as Error).message+(mutating&&uncertain?' 操作结果需要确认，请重新读取状态；本地修订会保留。':'')
  }
  finally{busy.value=false}
}
async function reload(){
  reports.value=await request<Report[]>('/reports')
  if(!comparableProjects.value.some(([id])=>id===teamProject.value)) teamProject.value=comparableProjects.value[0]?.[0]||''
}
function setReport(report:Report){
  focus.value=report
  draft.value={...report.content,feedback:report.content.feedback||''}
  reports.value=reports.value.map(r=>r.id===report.id?report:r)
}
async function refresh(){
  if(!discardChanges()) return
  await reload()
  if(management.value){projects.value=await request<Project[]>('/projects');await loadProject()}
  if(focus.value) await openReport(focus.value.id,true)
  needsSync.value=false
}
async function recoverState(){
  if(management.value&&!projectId.value){await initialize();needsSync.value=false;return}
  const local=dirty.value&&draft.value?{...draft.value}:null, id=focus.value?.id, keepPolicy=policyDirty.value
  await reload()
  if(management.value){
    projects.value=await request<Project[]>('/projects')
    if(!keepPolicy&&project.value){
      mode.value=project.value.send_mode;open.value=inputDate(project.value.open_at)
      manual.value=project.value.participants.filter(p=>p.manual_only).map(p=>p.id)
    }
    if(!scoreRows.value.length){
      scoreRows.value=await request<ScoreRow[]>(`/projects/${projectId.value}/scores`)
      subject.value=scoreRows.value[0]?.subject_id||''
    }
  }
  if(id){setReport(await request<Report>(`/reports/${id}`));if(local) draft.value=local}
  needsSync.value=false
  notice.value=unsaved.value?'已读取最新状态，本地未保存的修改已保留。':'已读取最新状态，可以继续操作。'
}
async function loadProject() {
  if(!project.value||!management.value) return
  const id=projectId.value
  mode.value=project.value.send_mode;open.value=inputDate(project.value.open_at)
  manual.value=project.value.participants.filter(p=>p.manual_only).map(p=>p.id)
  const scores=await request<ScoreRow[]>(`/projects/${id}/scores`)
  if(id!==projectId.value) return
  scoreRows.value=scores
  subject.value=scoreRows.value[0]?.subject_id||''
}
async function initialize(){
  await reload()
  historyPerson.value=listed.value[0]?.subject_id||''
  teamProject.value=comparableProjects.value[0]?.[0]||''
  if(management.value){projects.value=await request<Project[]>('/projects');projectId.value=projects.value[0]?.id||'';await loadProject()}
  if(props.detail) await openReport(props.detail)
  else if(props.page==='my-report' && listed.value[0]) await openReport(listed.value[0].id)
}
onMounted(()=>{
  window.addEventListener('beforeunload',leaveWarning)
  void run(initialize)
})
watch(projectId,()=>{selected.value=[]; scoreRows.value=[]; subject.value=''; focus.value=null; draft.value=null; void run(loadProject)})
watch(teamProject,()=>{compare.value=[];pickedTeams.value=[];department.value=''})
watch(historyPerson,()=>historyDimension.value='')
onBeforeUnmount(()=>{window.removeEventListener('beforeunload',leaveWarning);unregisterGuard?.()})
watch(()=>props.detail,id=>{ if(id) void run(()=>openReport(id,true)) })
async function openReport(id:string,force=false){
  if(!force&&!discardChanges()) return
  setReport(await request<Report>(`/reports/${id}`))
  needsSync.value=false
}
function changeProject(event:Event){
  const input=event.target as HTMLSelectElement
  if(discardChanges()) projectId.value=input.value
  else input.value=projectId.value
}
function changeVersion(event:Event){
  const input=event.target as HTMLSelectElement, id=input.value
  input.value=focus.value?.id||''
  void run(()=>openReport(id))
}
async function savePolicy(){
  await run(async()=>{
    const updated=await request<Project>(`/projects/${projectId.value}/send-policy`,'PUT',{mode:mode.value,manual_people:manual.value,open_at:open.value?new Date(open.value).toISOString():null})
    projects.value=projects.value.map(p=>p.id===updated.id?updated:p)
    await reload(); notice.value='已保存报告发送策略。'
  },true)
}
async function generate(){
  if(!discardChanges()) return
  await run(async()=>{
    const result=await request<Report>(`/projects/${projectId.value}/reports/${subject.value}`,'POST')
    await reload();await openReport(result.id,true);notice.value=result.source==='ai'?'AI 报告草稿已生成，请复核后提交审核。':'报告草稿已按模板生成，请复核后提交审核。'
  },true)
}
async function update(action:string){
  if(!focus.value||!draft.value) return
  if(action!=='return'){
    for(const key of ['summary','strengths','development','actions'] as const){
      if(!draft.value[key].trim()){fault.value=`请填写${textLabels[key]}后再保存或审核。`;return}
    }
  }
  const report=focus.value, content={...draft.value}
  await run(async()=>{
    const result=await applyReportAction(report,content,action,request<Report>,setReport)
    setReport(result.report)
    notice.value=result.requiresReview?'修订已保存为草稿，请重新提交审核。'
      :action==='save'?'修订已保存为草稿。':'已更新报告。'
  },true)
}
async function send(ids:string[]){
  if(!ids.length) return
  if(dirty.value&&focus.value&&ids.includes(focus.value.id)){
    fault.value='该报告有未保存的修订，请先保存并重新完成审核。';return
  }
  const approved=listed.value.filter(r=>ids.includes(r.id)&&r.status==='confirmed').length
  if(!window.confirm(`已选 ${ids.length} 人，${approved} 份已确认。确认提交发送？`)) return
  await run(async()=>{
    const result=await request<Array<{id:string;status:string}>>(`/projects/${projectId.value}/send`,'POST',{report_ids:ids})
    await reload()
    if(focus.value&&!dirty.value) await openReport(focus.value.id,true)
    const summary=result.reduce<Record<string,number>>((acc,item)=>(acc[item.status]=(acc[item.status]||0)+1,acc),{})
    notice.value=Object.entries(summary).map(([state,count])=>`${captions[state]||state} ${count} 份`).join('；')
    selected.value=[]
  },true)
}
async function printReports(items:Report[]){
  if(dirty.value&&focus.value&&items.some(r=>r.id===focus.value!.id)){
    fault.value='请先保存报告修订，再打印。';return
  }
  await run(async()=>{
    await Promise.all(items.map(r=>request(`/reports/${r.id}/record-download`,'POST')))
    printingOverview.value=props.page==='compare'||props.page==='history';printItems.value=items
    await nextTick();window.print()
  })
}
function compareChange(id:string){
  if(compare.value.includes(id)) compare.value=compare.value.filter(x=>x!==id)
  else if(compare.value.length<3) compare.value=[...compare.value,id]
}
</script>

<template>
  <header class="page-head"><div><h1>{{labels[page]}}</h1><div v-if="management" class="sub">草稿 → 审核 → 客户确认 → 发布与通知</div></div>
    <div class="actions"><button class="btn" :disabled="busy" @click="run(refresh)">刷新</button></div>
  </header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}} <button class="btn sm" :disabled="busy" @click="run(recoverState)">重新读取状态</button></div>
  <div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <template v-if="management">
    <div class="toolbar"><label>测评项目 <select :value="projectId" :disabled="busy" @change="changeProject"><option value="">请选择</option><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
      <label>已计分人员 <select v-model="subject"><option value="">请选择</option><option v-for="s in scoreRows" :key="s.subject_id" :value="s.subject_id">{{s.subject}}</option></select></label>
      <button class="btn primary" :disabled="busy||needsSync||!subject" @click="generate">生成个人报告</button>
    </div>
    <details v-if="project" class="card" open>
      <summary><strong>报告发送配置</strong></summary>
      <form @submit.prevent="savePolicy">
        <div class="field-grid"><label>项目发送方式<select v-model="mode"><option value="manual">HR 手动发送（默认）</option><option value="auto">系统自动发送</option></select></label><label>最早开放时间<input type="datetime-local" v-model="open"></label></div>
        <fieldset v-if="mode==='auto'" class="people-picker"><legend>指定仅手动发送的人员</legend><label v-for="p in project.participants" :key="p.id"><input type="checkbox" v-model="manual" :value="p.id">{{p.name}}</label></fieldset>
        <p class="dim">报告通过审核并记录客户确认后才可发送。指定人员优先使用手动策略。</p><p v-if="policyDirty" role="status">发送配置有未保存的修改。</p><button class="btn primary" :disabled="busy||needsSync">保存发送配置</button>
      </form>
    </details>
  </template>
  <section v-if="page==='compare'||page==='history'||page==='team-result'" class="card">
    <div v-if="page!=='history'" class="toolbar"><label>测评项目 <select v-model="teamProject" :disabled="busy"><option v-if="!comparableProjects.length" value="">暂无已发布结果</option><option v-for="[id,name] in comparableProjects" :key="id" :value="id">{{name}}</option></select></label></div>
    <p v-if="page!=='history'" class="dim">仅统计所选项目中每人的最新已发布报告。样本不足的分数不参与均值。</p>
    <template v-if="page==='team-result'">
      <h3>团队整体结果</h3><label>车间／部门 <select v-model="department"><option value="">全部授权部门</option><option v-for="dep in departments" :key="dep">{{dep}}</option></select></label>
      <div class="toolbar"><span>已发布报告 {{filteredTeam.length}} 份</span><span>可用综合分 {{teamValidCount}} 人</span><span>他评均分 {{fmt(teamScore)}}</span><button class="btn" :disabled="!filteredTeam.length||busy" @click="printReports(filteredTeam)">打印团队报告</button></div>
      <table class="tbl"><thead><tr><th>被评人</th><th>部门</th><th>测评项目</th><th>他评综合分</th></tr></thead><tbody><tr v-for="r in filteredTeam" :key="r.id"><td>{{r.subject}}</td><td>{{r.department}}</td><td>{{r.project}}</td><td>{{fmt(r.score.overall)}}</td></tr></tbody></table>
    </template>
    <template v-else-if="page==='compare'">
      <h3>横向对比</h3><div class="toolbar"><label>对比类型 <select v-model="comparisonMode"><option value="people">个人对比</option><option value="teams">车间／部门对比</option></select></label></div>
      <div v-if="comparisonMode==='teams'">
        <div class="people-picker"><label v-for="dep in [...new Set(projectReports.map(r=>r.department))]" :key="dep"><input type="checkbox" v-model="pickedTeams" :value="dep" :disabled="pickedTeams.length>=3&&!pickedTeams.includes(dep)">{{dep}}</label></div>
        <div v-if="teams.length" class="comparison">
          <Radar :series="teams"/>
          <table class="tbl"><thead><tr><th>维度</th><th v-for="team in teams" :key="team.label">{{team.label}}（{{team.count}} 人）</th></tr></thead><tbody>
          <tr><td>综合分</td><td v-for="team in teams" :key="team.label">{{fmt(team.overall)}}</td></tr>
          <tr v-for="dim in teamDimensions" :key="dim"><td>{{dim}}</td><td v-for="team in teams" :key="team.label">{{fmt(team.scores[dim]?.other)}}</td></tr>
          </tbody></table>
        </div>
      </div>
      <template v-else><p class="dim">在同一项目中选择 2～3 人对比；分差为可用分数的最高值减最低值。</p>
      <div class="people-picker"><label v-for="r in projectReports" :key="r.id"><input type="checkbox" :checked="compare.includes(r.id)" :disabled="compare.length>=3&&!compare.includes(r.id)" @change="compareChange(r.id)">{{r.subject}} · V{{r.version}}</label></div>
      <p v-if="comparison.length<2" class="dim">请选择至少两人查看差异。</p>
      <div v-if="comparison.length" class="comparison">
        <Radar :series="comparison.map(r=>({label:r.subject,scores:r.score.dimensions}))"/>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>能力维度</th><th v-for="r in comparison" :key="r.id">{{r.subject}}</th><th>分差</th></tr></thead><tbody><tr><td>综合分</td><td v-for="r in comparison" :key="r.id">{{fmt(r.score.overall)}}</td><td>{{fmt(spread(comparison.map(r=>r.score.overall)))}}</td></tr>
          <tr v-for="dimension in comparisonDimensions" :key="dimension"><td>{{dimension}}</td><td v-for="r in comparison" :key="r.id">{{fmt(r.score.dimensions[dimension]?.other)}}</td><td>{{fmt(spread(comparison.map(r=>r.score.dimensions[dimension]?.other)))}}</td></tr>
        </tbody></table></div>
      </div><button class="btn" :disabled="comparison.length<2||busy" @click="printReports(comparison)">打印带水印对比</button></template>
    </template>
    <template v-else>
      <h3>个人历史记录</h3><label>被评人 <select v-model="historyPerson"><option value="">全部</option><option v-for="[id,name] in new Map(currentPublished.map(r=>[r.subject_id,r.subject]))" :key="id" :value="id">{{name}}</option></select></label>
      <p class="dim">按报告发布时间排列，每个项目保留最新已发布版本。不同项目的结果逐次展示，不直接判断升降。</p>
      <label v-if="historyPerson">趋势维度 <select v-model="historyDimension"><option value="">综合分</option><option v-for="name in [...new Set(trend.flatMap(r=>Object.keys(r.score.dimensions)))]" :key="name">{{name}}</option></select></label>
      <HistoryTrend v-if="historyPerson" :reports="trend" :dimension="historyDimension"/>
      <table class="tbl"><thead><tr><th>被评人</th><th>历史项目</th><th>发布时间</th><th>综合分</th><th>能力项分</th></tr></thead><tbody><tr v-for="r in trend" :key="r.id"><td>{{r.subject}}</td><td>{{r.project}} · V{{r.version}}</td><td>{{date(r.published_at)}}</td><td>{{fmt(r.score.overall)}}</td><td>{{Object.entries(r.score.dimensions).map(([k,v])=>k+' '+fmt(v.other)).join('、')}}</td></tr></tbody></table>
      <button class="btn" :disabled="!trend.length" @click="printReports(trend)">打印带水印历史报告</button>
    </template>
  </section>
  <section v-else class="card">
    <h3>{{management?'报告列表':'已开放报告'}} <template v-if="management"><button class="btn sm more" :disabled="!selected.length||busy||needsSync" @click="send(selected)">批量发送</button><button class="btn sm" :disabled="!selected.length||busy" @click="printReports(listed.filter(r=>selected.includes(r.id)))">批量打印报告</button></template></h3>
    <label><input type="checkbox" v-model="showVersions" :disabled="busy" @change="selected=[]"> 显示历史版本</label>
    <p class="dim">默认显示每人每个项目的最新{{management?'':'已发布'}}版本。历史版本保留供查阅。</p>
    <p v-if="!listed.length" class="dim">暂无可显示的报告</p>
    <div v-else class="table-wrap"><table class="tbl"><thead><tr><th v-if="management">选择</th><th>被评人</th><th>项目</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>
      <tr v-for="r in listed" :key="r.id"><td v-if="management"><input type="checkbox" v-model="selected" :value="r.id" :aria-label="'选择 '+r.subject"></td><td>{{r.subject}}</td><td>{{r.project}}</td><td>V{{r.version}} <span v-if="isOldVersion(r)" class="tag gray">历史版本</span></td><td>{{stateName[r.status]||r.status}} <span v-if="management&&r.manual_only" class="tag gray">仅手动</span> <small>{{r.notification_status?stateName[r.notification_status]||r.notification_status:''}}</small></td>
      <td><button class="btn sm" :disabled="busy" @click="run(()=>openReport(r.id))">查看</button> <button v-if="management&&r.status==='confirmed'" class="btn sm primary" :disabled="busy||needsSync" @click="send([r.id])">发送</button></td>
      </tr>
    </tbody></table></div>
  </section>
  <article v-if="focus" class="card report-view">
    <h3>{{focus.subject}} · 360° 个人报告 <span class="tag blue">V{{focus.version}}</span></h3>
    <p>{{focus.project}} · {{stateName[focus.status]||focus.status}} <span v-if="isOldVersion(focus)" class="tag gray">历史版本</span></p>
    <p v-if="management" class="dim">{{sourceName[focus.source]||focus.source}} · 客户确认 {{date(focus.confirmed_at)}} · 开放 {{date(focus.published_at)}}</p>
    <label v-if="reportVersions.length>1">报告版本 <select :value="focus.id" :disabled="busy" @change="changeVersion"><option v-for="r in reportVersions" :key="r.id" :value="r.id">V{{r.version}} · {{stateName[r.status]||r.status}}{{isOldVersion(r)?' · 历史版本':''}}</option></select></label>
    <ReportSummary :report="focus"/>
    <template v-if="editable&&draft">
      <p v-if="dirty" class="alert warn" role="status">有未保存的修订，请在离开页面前保存。修改审核中或已确认的报告后，需要重新审核。</p>
      <div class="field-grid"><label v-for="(label,key) in textLabels" :key="key">{{label}}<textarea v-model="draft[key]" :disabled="busy" :maxlength="4000" rows="4"></textarea></label></div>
      <div class="toolbar">
        <button class="btn" :disabled="busy||needsSync||!dirty" @click="update('save')">保存修订</button>
        <button v-if="focus.status==='draft'" class="btn primary" :disabled="busy||needsSync" @click="update('review')">提交审核</button>
        <button v-if="focus.status==='review'" class="btn primary" :disabled="busy||needsSync" @click="update('approve')">审核通过</button>
        <button v-if="focus.status==='customer'" class="btn primary" :disabled="busy||needsSync" @click="update('confirm')">记录客户确认</button>
        <button v-if="focus.status!=='draft'" class="btn" :disabled="busy||needsSync" @click="update('return')">退回草稿</button>
        <button v-if="focus.status==='confirmed'" class="btn primary" :disabled="busy||needsSync||dirty" @click="send([focus.id])">手动发送</button>
      </div>
    </template>
    <template v-else><div v-for="(label,key) in textLabels" :key="key" class="report-section"><h4>{{label}}</h4><p class="report-text">{{focus.content[key] || '暂无已审核的反馈摘要'}}</p></div></template>
    <section v-if="!editable&&dirty&&draft" class="local-revision"><p class="alert warn">报告已不可编辑，以下保留本地修订供复制。请在新版本中继续修订。</p><label v-for="(label,key) in textLabels" :key="key">本地{{label}}<textarea :value="draft[key]" readonly rows="4"></textarea></label></section>
    <button class="btn" :disabled="busy||dirty" @click="printReports([focus])">打印／另存 PDF（带水印）</button>
  </article>
  <div class="print-only">
    <div class="print-watermark">内部保密</div>
    <article v-if="printingOverview" class="print-page"><h1>{{page==='history'?'360° 个人历史记录':'360° 测评报告对比'}}</h1>
      <p v-if="page==='history'">按报告发布时间排列。不同项目结果逐次展示，不直接判断升降。</p>
      <HistoryTrend v-if="page==='history'&&historyPerson" :reports="printItems" :dimension="historyDimension"/>
      <Radar v-else-if="page==='compare'" :series="printItems.map(r=>({label:r.subject,scores:r.score.dimensions}))"/>
      <table class="tbl"><thead><tr><th>被评人</th><th>项目／版本</th><th>发布时间</th><th>综合分</th><th>各维度他评</th></tr></thead>
      <tbody><tr v-for="r in printItems" :key="r.id"><td>{{r.subject}}</td><td>{{r.project}} · V{{r.version}}</td><td>{{date(r.published_at)}}</td><td>{{fmt(r.score.overall)}}</td><td>{{Object.entries(r.score.dimensions).map(([k,v])=>k+' '+fmt(v.other)).join('、')}}</td></tr></tbody></table>
      <template v-if="page==='compare'"><h2>能力项差异</h2><p>分差为可用分数的最高值减最低值；少于两个有效分数时不计算。</p>
        <table class="tbl"><thead><tr><th>维度</th><th>分差</th></tr></thead><tbody>
          <tr><td>综合分</td><td>{{fmt(spread(printItems.map(r=>r.score.overall)))}}</td></tr>
          <tr v-for="dim in comparisonDimensions" :key="dim"><td>{{dim}}</td><td>{{fmt(spread(printItems.map(r=>r.score.dimensions[dim]?.other)))}}</td></tr>
        </tbody></table>
      </template>
    </article>
    <article v-else v-for="r in printItems" :key="r.id" class="print-page">
    <h1>{{r.subject}} · 360° 个人报告</h1><p>{{r.project}}　V{{r.version}} · {{stateName[r.status]||r.status}}</p>
    <p>部门：{{r.department}} · 开放时间：{{date(r.published_at)}}</p>
    <p v-if="r.status!=='published'" class="draft-label">审核草稿 · 尚未发布</p>
    <ReportSummary :report="r"/>
    <div v-for="(label,key) in textLabels" :key="key" class="report-section" :class="{'compact-section':(r.content[key]?.length||0)<400&&(r.content[key]?.split('\n').length||0)<=8}"><h2>{{label}}</h2><p class="report-text">{{r.content[key] || '暂无已审核的反馈摘要'}}</p></div>
  </article></div>
</template>

<style scoped>
.report-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8}
.draft-label{font-weight:700;color:#9a5714}
.report-view>label{display:flex;align-items:center;gap:8px;white-space:nowrap}
.report-view>label select{min-width:0;flex:1}
.local-revision label{display:block;margin:12px 0}
@page{size:A4;margin:16mm 14mm}
@media print{
  .print-page{font-size:12px;color:#172b42;overflow-wrap:anywhere}
  .print-watermark{left:20%;opacity:.16}
  .print-page p{orphans:3;widows:3;margin:6px 0}
  .print-page .report-text{line-height:1.65}
  .print-page .report-section{padding:6px 0}
  .print-page .compact-section{break-inside:avoid-page}
  .print-page h1{font-size:22px;margin:0 0 12px}
  .print-page h2{font-size:16px;break-after:avoid-page;margin:8px 0 5px}
  .print-page :deep(.comparison){display:grid;grid-template-columns:220px minmax(0,1fr);break-inside:avoid}
  .print-page :deep(.comparison.many-dimensions){display:block;break-inside:auto}
  .print-page :deep(.radar){max-width:220px;margin:0 auto 12px;break-inside:avoid}
  .print-page :deep(.table-wrap){overflow:visible}
  .print-page :deep(table){width:100%;table-layout:auto}
  .print-page :deep(thead){display:table-header-group}
  .print-page :deep(tr){break-inside:avoid}
  .print-page :deep(th),.print-page :deep(td){white-space:normal;overflow-wrap:anywhere;padding:7px}
  .print-page :deep(svg){print-color-adjust:exact;-webkit-print-color-adjust:exact}
}
</style>
