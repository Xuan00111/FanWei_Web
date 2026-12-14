<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { request, stateName } from '../api'
import type { Person, Project, Report, ReportContent, ScoreRow } from '../api'
import Radar from './ScoreRadar.vue'
import HistoryTrend from './HistoryTrend.vue'
const props=defineProps<{page:string;detail:string;user:Person}>()
const labels:Record<string,string>={'report-list':'报告管理','my-report':'我的报告','team-report':'下属报告','team-result':'部门／团队结果',compare:'对比分析',history:'历史对比'}
const textLabels:Record<keyof ReportContent,string>={summary:'总体解读',strengths:'优势',development:'待发展项',actions:'发展建议',feedback:'匿名开放题反馈摘要'}
const management=computed(()=>props.page==='report-list' && ['hr','admin'].includes(props.user.role))
const selected=ref<string[]>([]), compare=ref<string[]>([]), reports=ref<Report[]>([]), scoreRows=ref<ScoreRow[]>([])
const projects=ref<Project[]>([]), projectId=ref(''), subject=ref(''), focus=ref<Report|null>(null), department=ref('')
const mode=ref('manual'), open=ref(''), manual=ref<string[]>([]), draft=ref<ReportContent|null>(null)
const busy=ref(false), fault=ref(''), notice=ref(''), historyPerson=ref(''), printItems=ref<Report[]>([])
const historyDimension=ref(''), comparisonMode=ref('people'), pickedTeams=ref<string[]>([]), teamProject=ref(''), printingOverview=ref(false)
const project=computed(()=>projects.value.find(p=>p.id===projectId.value))
const staff=computed(()=>['admin','hr'].includes(props.user.role))
const listed=computed(()=>reports.value.filter(r=>management.value ? r.project_id===projectId.value : props.page==='my-report' ? r.subject_id===props.user.id && r.status==='published' : r.status==='published'))
const comparison=computed(()=>listed.value.filter(r=>compare.value.includes(r.id)))
const departments=computed(()=>[...new Set(listed.value.map(r=>r.department))])
const comparableProjects=computed(()=>[...new Map(listed.value.map(r=>[r.project_id,r.project]))])
const projectReports=computed(()=>listed.value.filter(r=>r.project_id===teamProject.value).filter((r,i,rows)=>rows.findIndex(x=>x.subject_id===r.subject_id)===i))
function average(values:Array<number|null|undefined>){
  const valid=values.filter((v):v is number=>v!=null)
  return valid.length ? valid.reduce((a,b)=>a+b,0)/valid.length : null
}
const teamDimensions=computed(()=>[...new Set(projectReports.value.flatMap(r=>Object.keys(r.score.dimensions)))])
const teams=computed(()=>pickedTeams.value.map(label=>{
  const members=projectReports.value.filter(r=>r.department===label)
  return {label, count:members.length, overall:average(members.map(r=>r.score.overall)), scores:Object.fromEntries(teamDimensions.value.map(dim=>[dim,{
    self:average(members.map(r=>r.score.dimensions[dim]?.self)),
    other:average(members.map(r=>r.score.dimensions[dim]?.other)),
    groups:{},
  }]))}
}))
const trend=computed(()=>listed.value.filter(r=>!historyPerson.value||r.subject_id===historyPerson.value)
  .filter((r,i,all)=>all.findIndex(x=>x.project_id===r.project_id&&x.subject_id===r.subject_id)===i)
  .sort((a,b)=>(a.published_at??'').localeCompare(b.published_at??'')))
const filteredTeam=computed(()=>listed.value.filter(r=>(!department.value||r.department===department.value))
  .filter((r,i,all)=>all.findIndex(x=>x.subject_id===r.subject_id&&x.project_id===r.project_id)===i))
const teamScore=computed(()=>{
  const scores=filteredTeam.value.flatMap(r=>r.score.overall==null?[]:[r.score.overall])
  return scores.length ? (scores.reduce((a,b)=>a+b,0)/scores.length).toFixed(2) : '—'
})
const captions:Record<string,string>={queued:'已排队',already_sent:'已发送',not_confirmed:'尚未确认',not_open:'未到开放时间',unknown:'报告不在项目内'}
const fmt=(v:number|null|undefined)=>v==null?'样本不足':v.toFixed(2)
function inputDate(v:string|null){
  if(!v) return ''
  const time=new Date(v)
  return new Date(time.getTime()-time.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
async function run(op:()=>Promise<void>){
  if(busy.value) return
  busy.value=true;fault.value='';notice.value=''
  try{await op()}catch(error){fault.value=(error as Error).message}
  finally{busy.value=false}
}
async function reload(){reports.value=await request<Report[]>('/reports')}
async function loadProject() {
  if(!project.value||!management.value) return
  mode.value=project.value.send_mode;open.value=inputDate(project.value.open_at)
  manual.value=project.value.participants.filter(p=>p.manual_only).map(p=>p.id)
  scoreRows.value=await request<ScoreRow[]>(`/projects/${projectId.value}/scores`)
  subject.value=scoreRows.value[0]?.subject_id||''
}
onMounted(()=>void run(async()=>{
  await reload()
  historyPerson.value=listed.value[0]?.subject_id||''
  teamProject.value=comparableProjects.value[0]?.[0]||''
  if(management.value){projects.value=await request<Project[]>('/projects');projectId.value=projects.value[0]?.id||'';await loadProject()}
  if(props.detail) await openReport(props.detail)
  else if(props.page==='my-report' && listed.value[0]) await openReport(listed.value[0].id)
}))
watch(projectId,()=>{selected.value=[]; focus.value=null; draft.value=null; void loadProject().catch(error=>fault.value=error.message)})
watch(()=>props.detail,id=>{ if(id) void run(()=>openReport(id)) })
async function openReport(id:string){
  focus.value=await request<Report>(`/reports/${id}`)
  draft.value={...focus.value.content, feedback:focus.value.content.feedback || ''}
}
async function savePolicy(){
  await run(async()=>{
    const updated=await request<Project>(`/projects/${projectId.value}/send-policy`,'PUT',{mode:mode.value,manual_people:manual.value,open_at:open.value?new Date(open.value).toISOString():null})
    projects.value=projects.value.map(p=>p.id===updated.id?updated:p)
    await reload(); notice.value='已保存报告发送策略。'
  })
}
async function generate(){
  await run(async()=>{
    const result=await request<Report>(`/projects/${projectId.value}/reports/${subject.value}`,'POST')
    await reload();await openReport(result.id);notice.value=result.source==='ai'?'AI 报告草稿已生成。':'报告草稿已按模板生成。'
  })
}
async function update(action:string){
  if(!focus.value) return
  const id=focus.value.id
  await run(async()=>{
    if(action==='save') await request(`/reports/${id}`,'PUT',draft.value)
    else await request(`/reports/${id}/${action}`,'POST')
    await reload();await openReport(id);notice.value='已更新报告。'
  })
}
async function send(ids:string[]){
  if(!ids.length) return
  const approved=listed.value.filter(r=>ids.includes(r.id)&&r.status==='confirmed').length
  if(!window.confirm(`已选 ${ids.length} 人，${approved} 份已确认。确认提交发送？`)) return
  await run(async()=>{
    const result=await request<Array<{id:string;status:string}>>(`/projects/${projectId.value}/send`,'POST',{report_ids:ids})
    await reload()
    if(focus.value) await openReport(focus.value.id)
    const summary=result.reduce<Record<string,number>>((acc,item)=>(acc[item.status]=(acc[item.status]||0)+1,acc),{})
    notice.value=Object.entries(summary).map(([state,count])=>`${captions[state]||state} ${count} 份`).join('；')
    selected.value=[]
  })
}
async function printReports(items:Report[]){
  await run(async()=>{
    await Promise.all(items.map(r=>request(`/reports/${r.id}/record-download`,'POST')))
    printingOverview.value=props.page==='compare'||props.page==='history';printItems.value=items;window.setTimeout(()=>window.print(),60)
  })
}
function compareChange(id:string){
  if(compare.value.includes(id)) compare.value=compare.value.filter(x=>x!==id)
  else if(compare.value.length<3) compare.value=[...compare.value,id]
}
</script>

<template>
  <header class="page-head"><div><h1>{{labels[page]}}</h1><div v-if="management" class="sub">草稿 → 审核 → 客户确认 → 发布与通知</div></div>
    <div class="actions"><button class="btn" @click="run(reload)">刷新</button></div>
  </header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}}</div>
  <div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <template v-if="management">
    <div class="toolbar"><label>测评项目 <select v-model="projectId"><option value="">请选择</option><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option></select></label>
      <label>已计分人员 <select v-model="subject"><option value="">请选择</option><option v-for="s in scoreRows" :key="s.subject_id" :value="s.subject_id">{{s.subject}}</option></select></label>
      <button class="btn primary" :disabled="busy||!subject" @click="generate">生成个人报告</button>
    </div>
    <details v-if="project" class="card" open>
      <summary><strong>报告发送配置</strong></summary>
      <form @submit.prevent="savePolicy">
        <div class="field-grid"><label>项目发送方式<select v-model="mode"><option value="manual">HR 手动发送（默认）</option><option value="auto">系统自动发送</option></select></label><label>最早开放时间<input type="datetime-local" v-model="open"></label></div>
        <fieldset v-if="mode==='auto'" class="people-picker"><legend>指定仅手动发送的人员</legend><label v-for="p in project.participants" :key="p.id"><input type="checkbox" v-model="manual" :value="p.id">{{p.name}}</label></fieldset>
        <p class="dim">报告通过审核并记录客户确认后才可发送。指定人员优先使用手动策略。</p><button class="btn primary" :disabled="busy">保存发送配置</button>
      </form>
    </details>
  </template>
  <section v-if="page==='compare'||page==='history'||page==='team-result'" class="card">
    <template v-if="page==='team-result'">
      <div class="toolbar"><h3>团队整体结果</h3><a class="btn" :href="(user.role==='manager'?'#team-grid':'#ninebox')+'/'+(project?.id||'')">查看九宫格</a></div><label>车间／部门 <select v-model="department"><option value="">全部授权部门</option><option v-for="dep in departments" :key="dep">{{dep}}</option></select></label>
      <div class="toolbar"><span>已发布报告 {{filteredTeam.length}} 份</span><span>综合分均值 {{teamScore}}</span><button class="btn" :disabled="!filteredTeam.length" @click="printReports(filteredTeam)">打印团队报告</button></div>
      <table class="tbl"><thead><tr><th>被评人</th><th>部门</th><th>测评项目</th><th>综合分</th></tr></thead><tbody><tr v-for="r in filteredTeam" :key="r.id"><td>{{r.subject}}</td><td>{{r.department}}</td><td>{{r.project}}</td><td>{{fmt(r.score.overall)}}</td></tr></tbody></table>
    </template>
    <template v-else-if="page==='compare'">
      <h3>横向对比</h3><div class="toolbar"><label>对比类型 <select v-model="comparisonMode"><option value="people">个人对比</option><option value="teams">车间／部门对比</option></select></label></div>
      <div v-if="comparisonMode==='teams'">
        <label>测评项目 <select v-model="teamProject" @change="pickedTeams=[]"><option v-for="[id,name] in comparableProjects" :key="id" :value="id">{{name}}</option></select></label>
        <div class="people-picker"><label v-for="dep in [...new Set(projectReports.map(r=>r.department))]" :key="dep"><input type="checkbox" v-model="pickedTeams" :value="dep" :disabled="pickedTeams.length>=3&&!pickedTeams.includes(dep)">{{dep}}</label></div>
        <div v-if="teams.length" class="comparison">
          <Radar :series="teams"/>
          <table class="tbl"><thead><tr><th>维度</th><th v-for="team in teams" :key="team.label">{{team.label}}（{{team.count}} 人）</th></tr></thead><tbody>
          <tr><td>综合分</td><td v-for="team in teams" :key="team.label">{{fmt(team.overall)}}</td></tr>
          <tr v-for="dim in teamDimensions" :key="dim"><td>{{dim}}</td><td v-for="team in teams" :key="team.label">{{fmt(team.scores[dim]?.other)}}</td></tr>
          </tbody></table>
        </div>
      </div>
      <template v-else><p class="dim">选择最多 3 份可访问的已发布报告。</p>
      <div class="people-picker"><label v-for="r in listed" :key="r.id"><input type="checkbox" :checked="compare.includes(r.id)" :disabled="compare.length>=3&&!compare.includes(r.id)" @change="compareChange(r.id)">{{r.subject}} · {{r.project}}</label></div>
      <div v-if="comparison.length" class="comparison">
        <Radar :series="comparison.map(r=>({label:r.subject,scores:r.score.dimensions}))"/>
        <div class="table-wrap"><table class="tbl"><thead><tr><th>能力维度</th><th v-for="r in comparison" :key="r.id">{{r.subject}}</th></tr></thead><tbody><tr><td>综合分</td><td v-for="r in comparison" :key="r.id">{{fmt(r.score.overall)}}</td></tr>
          <tr v-for="dimension in [...new Set(comparison.flatMap(r=>Object.keys(r.score.dimensions)))]" :key="dimension"><td>{{dimension}}</td><td v-for="r in comparison" :key="r.id">{{fmt(r.score.dimensions[dimension]?.other)}}</td></tr>
        </tbody></table></div>
      </div><button class="btn" :disabled="!comparison.length" @click="printReports(comparison)">打印带水印对比</button></template>
    </template>
    <template v-else>
      <h3>个人历史趋势</h3><label>被评人 <select v-model="historyPerson"><option value="">全部</option><option v-for="[id,name] in new Map(listed.map(r=>[r.subject_id,r.subject]))" :key="id" :value="id">{{name}}</option></select></label>
      <label v-if="historyPerson">趋势维度 <select v-model="historyDimension"><option value="">综合分</option><option v-for="name in [...new Set(trend.flatMap(r=>Object.keys(r.score.dimensions)))]" :key="name">{{name}}</option></select></label>
      <HistoryTrend v-if="historyPerson" :reports="trend" :dimension="historyDimension"/>
      <table class="tbl"><thead><tr><th>被评人</th><th>历史项目</th><th>综合分</th><th>能力项分</th></tr></thead><tbody><tr v-for="r in trend" :key="r.id"><td>{{r.subject}}</td><td>{{r.project}}</td><td>{{fmt(r.score.overall)}}</td><td>{{Object.entries(r.score.dimensions).map(([k,v])=>k+' '+fmt(v.other)).join('、')}}</td></tr></tbody></table>
      <button class="btn" :disabled="!trend.length" @click="printReports(trend)">打印带水印历史报告</button>
    </template>
  </section>
  <section v-else class="card">
    <h3>{{management?'报告列表':'已开放报告'}} <template v-if="management"><button class="btn sm more" :disabled="!selected.length||busy" @click="send(selected)">批量发送</button><button class="btn sm" :disabled="!selected.length" @click="printReports(listed.filter(r=>selected.includes(r.id)))">批量打印报告</button></template></h3>
    <p v-if="!listed.length" class="dim">暂无可显示的报告</p>
    <div v-else class="table-wrap"><table class="tbl"><thead><tr><th v-if="management">选择</th><th>被评人</th><th>项目</th><th>版本</th><th>状态</th><th>操作</th></tr></thead><tbody>
      <tr v-for="r in listed" :key="r.id"><td v-if="management"><input type="checkbox" v-model="selected" :value="r.id" :aria-label="'选择 '+r.subject"></td><td>{{r.subject}}</td><td>{{r.project}}</td><td>V{{r.version}}</td><td>{{stateName[r.status]||r.status}} <span v-if="management&&r.manual_only" class="tag gray">仅手动</span> <small>{{r.notification_status?stateName[r.notification_status]||r.notification_status:''}}</small></td>
      <td><button class="btn sm" @click="run(()=>openReport(r.id))">查看</button> <button v-if="management&&r.status==='confirmed'" class="btn sm primary" @click="send([r.id])">发送</button></td>
      </tr>
    </tbody></table></div>
  </section>
  <article v-if="focus" class="card report-view">
    <h3>{{focus.subject}} · 360° 个人报告 <span class="tag blue">V{{focus.version}}</span></h3>
    <p>{{focus.project}}　综合分 <strong>{{fmt(focus.score.overall)}}</strong></p>
    <div class="comparison"><Radar :series="[{label:'他评',scores:focus.score.dimensions}]"/>
      <table class="tbl"><thead><tr><th>维度</th><th>自评</th><th>他评</th><th>加权分</th></tr></thead><tbody><tr v-for="(score,name) in focus.score.dimensions" :key="name"><td>{{name}}</td><td>{{fmt(score.self)}}</td><td>{{fmt(score.other)}}</td><td>{{fmt(score.weighted??null)}}</td></tr></tbody></table></div>
    <template v-if="management&&draft&&focus.status!=='published'">
      <div class="field-grid"><label v-for="(label,key) in textLabels" :key="key">{{label}}<textarea v-model="draft[key]" rows="3"></textarea></label></div>
      <div class="toolbar">
        <button class="btn" :disabled="busy" @click="update('save')">保存修订</button>
        <button v-if="focus.status==='draft'" class="btn primary" :disabled="busy" @click="update('review')">提交审核</button>
        <button v-if="focus.status==='review'" class="btn primary" :disabled="busy" @click="update('approve')">审核通过</button>
        <button v-if="focus.status==='customer'" class="btn primary" :disabled="busy" @click="update('confirm')">记录客户确认</button>
        <button v-if="focus.status!=='draft'" class="btn" :disabled="busy" @click="update('return')">退回草稿</button>
        <button v-if="focus.status==='confirmed'" class="btn primary" :disabled="busy" @click="send([focus.id])">手动发送</button>
      </div>
    </template>
    <div v-else v-for="(text,key) in focus.content" :key="key" class="report-section"><h4>{{textLabels[key]}}</h4><p>{{text || '暂无已审核的反馈摘要'}}</p></div>
    <button class="btn" @click="printReports([focus])">打印／另存 PDF（带水印）</button>
  </article>
  <div class="print-only">
    <article v-if="printingOverview" class="print-page"><div class="print-watermark">内部保密</div><h1>360° 测评报告对比</h1>
      <table class="tbl"><thead><tr><th>被评人</th><th>项目</th><th>综合分</th><th>各维度他评</th></tr></thead>
      <tbody><tr v-for="r in printItems" :key="r.id"><td>{{r.subject}}</td><td>{{r.project}}</td><td>{{fmt(r.score.overall)}}</td><td>{{Object.entries(r.score.dimensions).map(([k,v])=>k+' '+fmt(v.other)).join('、')}}</td></tr></tbody></table>
    </article>
    <article v-else v-for="r in printItems" :key="r.id" class="print-page">
    <div class="print-watermark">内部保密</div><h1>{{r.subject}} · 360° 个人报告</h1><p>{{r.project}}　V{{r.version}}　综合分 {{fmt(r.score.overall)}}</p>
    <table class="tbl"><thead><tr><th>能力维度</th><th>自评</th><th>他评</th><th>加权分</th></tr></thead><tbody><tr v-for="(dim,name) in r.score.dimensions" :key="name"><td>{{name}}</td><td>{{fmt(dim.self)}}</td><td>{{fmt(dim.other)}}</td><td>{{fmt(dim.weighted??null)}}</td></tr></tbody></table>
    <div v-for="(text,key) in r.content" :key="key"><h2>{{textLabels[key]}}</h2><p>{{text || '暂无已审核的反馈摘要'}}</p></div>
  </article></div>
</template>
