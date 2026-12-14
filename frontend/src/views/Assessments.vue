<script setup lang="ts">
import WeightFields from './WeightFields.vue'
import { defaultWeights } from '../api'
import { computed, onMounted, ref, watch } from 'vue'
import { request, stateName, relationName } from '../api'
import type { Bank, Person, ScoreRow } from '../api'
import type { AssessmentProject, AssessmentProgress, Relationship, ReminderResult } from './assessmentTypes'
import RelationshipEditor from './RelationshipEditor.vue'
import ProjectWizard from './ProjectWizard.vue'

type RaterProgress = {id:string;name:string;relation:string;status:string;started:boolean}
type Anomaly = {id:string;subject:string;relation:string;flags:string[];disposition:string;answers:Record<string,unknown>}
type Delivery = {id:string;kind:string;recipient_id:string;status:string;attempts:number;error:string|null}
const props=defineProps<{page:string;user:Person}>()
const titles:Record<string,string>={project:'测评项目','rel-hr':'评价关系','assign-list':'待指定评价人',progress:'进度看板',notify:'通知与提醒',scoring:'计分与结果'}
const projects=ref<AssessmentProject[]>([]), projectId=ref(''), people=ref<Person[]>([]), banks=ref<Bank[]>([])
const subject=ref(''), relationships=ref<Relationship[]>([]), expanded=ref(''), raterProgress=ref<RaterProgress[]>([]), department=ref(''), filter=ref('all')
const workload=ref<AssessmentProgress[]>([]), anomalies=ref<Anomaly[]>([]), scores=ref<ScoreRow[]>([]), deliveries=ref<Delivery[]>([])
const fault=ref(''), notice=ref(''), busy=ref(false), creating=ref(false), inspecting=ref('')
const templates=ref({task:'',reminder:'',report:''}), reminderDays=ref(''), scheduleReadyFor=ref('')
const project=computed(()=>projects.value.find(p=>p.id===projectId.value))
const person=computed(()=>project.value?.participants.find(p=>p.id===subject.value))
const staff=computed(()=>['admin','hr'].includes(props.user.role))
const totals=computed(()=>workload.value.reduce((a,p)=>({assigned:a.assigned+p.assigned,submitted:a.submitted+p.submitted}),{assigned:0,submitted:0}))
const status=(s:string)=>stateName[s]||s
const roleState:Record<string,string>={
  task_create:'作答邀请', task_complete:'答卷完成回写', task_cancel:'撤回作答待办', task_reminder:'作答催办',
  relation_assignment:'指定评价人', relation_exemption_review:'豁免申请待审核', report_release:'报告开放',
}
const departments=computed(()=>[...new Set(workload.value.map(row=>row.department))])
const filteredProgress=computed(()=>workload.value.filter(row=>!department.value||row.department===department.value))
const statuses=computed(()=>new Map(relationships.value.map(item=>[item.subject_id,item])))
const filteredPeople=computed(()=>project.value?.participants.filter(item=>{
  const row=statuses.value.get(item.id)
  return !!row&&(filter.value==='all'||(filter.value==='exemption'?row.exemption?.state==='pending':row.review===filter.value))
})??[])
const countReady=computed(()=>workload.value.filter(row=>row.review==='approved').length)
const percentage=computed(()=>totals.value.assigned?Math.round(totals.value.submitted*100/totals.value.assigned):0)
const showDate=(value:string|null)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'未设置'
const weights=ref({...defaultWeights})
watch(project, p=>{weights.value=p?.rules.weights?.self!=null?{...p.rules.weights}:{...defaultWeights}}, {immediate:true})
function saveWeights(){
  const id=projectId.value
  return run(async()=>{
    const data=await request<{calculated:number}>(`/projects/${id}/weights`,'PUT',{weights:weights.value})
    await loadProjects()
    await current()
    notice.value='已保存计分规则，更新 '+data.calculated+' 人。已生成的报告保留原版本。'
  })
}
let loadToken=0
async function run(operation:()=>Promise<void>){
  if(busy.value) return
  busy.value=true;fault.value='';notice.value=''
  try { await operation() } catch(error) { fault.value=(error as Error).message }
  finally { busy.value=false }
}
async function loadProjects(){
  projects.value=await request<AssessmentProject[]>('/projects')
  if(!projects.value.some(p=>p.id===projectId.value)) projectId.value=projects.value[0]?.id||''
}
async function current(){
  const token=++loadToken
  const id=projectId.value
  if(!id) return
  const config=project.value?.notice_templates||{}
  templates.value={task:config.task||'',reminder:config.reminder||'',report:config.report||''}
  if(props.page==='progress'){
    const result=await request<AssessmentProgress[]>(`/projects/${id}/progress`)
    if(token===loadToken) workload.value=result
  }
  if(props.page==='rel-hr'||props.page==='assign-list'){
    const result=await request<Relationship[]>(`/projects/${id}/relationship-status`)
    if(token===loadToken) relationships.value=result
  }
  if(props.page==='scoring'){
    const result=await Promise.all([request<Anomaly[]>(`/projects/${id}/anomalies`),request<ScoreRow[]>(`/projects/${id}/scores`)])
    if(token===loadToken) [anomalies.value,scores.value]=result
  }
  if(props.page==='notify'){
    const [jobs,schedule]=await Promise.all([request<Delivery[]>('/deliveries'),request<{days_before:number[]}>(`/projects/${id}/reminder-schedule`)])
    if(token===loadToken){deliveries.value=jobs;reminderDays.value=schedule.days_before.join('、');scheduleReadyFor.value=id}
  }
}
function onCreated(result:AssessmentProject){
  projects.value.push(result); projectId.value=result.id; creating.value=false
  notice.value='项目草稿已保存，可以发布。'
}
async function publish(){
  const id=projectId.value
  if(!window.confirm('发布后会给有权限的直属上级排队发送指定待办。确认发布？')) return
  await run(async()=>{
    const response=await request<{queued:number;needs_hr:string[]}>(`/projects/${id}/publish`,'POST')
    await loadProjects();await current()
    notice.value=`项目已发布，已排队 ${response.queued} 条指定待办。`+
      (response.needs_hr.length?`以下人员需要 HR 处理：${response.needs_hr.join('、')}。`:'')
  })
}
async function refreshRelations(){await loadProjects();await current()}
async function remindAssignment(id:string){
  await run(async()=>{
    const data=await request<ReminderResult>(`/projects/${projectId.value}/relations/${id}/reminders/queue`,'POST')
    notice.value=data.queued?'指定评价人催办已进入队列。':'过去 24 小时已催办。'
  })
}
async function openProgress(id:string){
  if(expanded.value===id){expanded.value='';raterProgress.value=[];return}
  await run(async()=>{
    raterProgress.value=await request<RaterProgress[]>(`/projects/${projectId.value}/progress/${id}`);expanded.value=id
  })
}
async function remindAnswers(subjectId?:string,taskId?:string){
  await run(async()=>{
    const query=new URLSearchParams()
    if(subjectId) query.set('subject',subjectId)
    if(taskId) query.set('task_id',taskId)
    const data=await request<ReminderResult>(`/projects/${projectId.value}/remind?${query}`,'POST')
    notice.value=`已排队催办 ${data.queued} 人。`+(data.skipped?`${data.skipped} 人过去 24 小时已催办。`:'')
  })
}
async function projectAction(action:string){
  await run(async()=>{
    const result=await request<Record<string,unknown>>(`/projects/${projectId.value}/${action}`,'POST')
    await loadProjects(); await current()
    notice.value=action==='score'?`已计算 ${result.calculated} 人的得分。`:'已关闭回收。'
  })
}
async function resolve(item:Anomaly, action:string){
  await run(async()=>{await request(`/projects/${projectId.value}/anomalies/${item.id}/${action}`,'POST'); await current();notice.value='已更新答卷处置。'})
}
async function saveTemplates(){
  await run(async()=>{await request(`/projects/${projectId.value}/templates`,'PUT',templates.value); await loadProjects();notice.value='已保存通知模板。'})
}
async function saveReminderSchedule(){
  await run(async()=>{
    const raw=reminderDays.value.trim()
    const days=raw?raw.split(/[、,，\s]+/).map(value=>Number(value)):[]
    if(days.some(day=>!Number.isInteger(day)||day<1||day>30)) throw new Error('请输入 1–30 的整数，用逗号或顿号分隔。')
    const result=await request<{days_before:number[]}>(`/projects/${projectId.value}/reminder-schedule`,'PUT',{days_before:days})
    reminderDays.value=result.days_before.join('、')
    notice.value=days.length?'已保存自动催办规则。':'自动催办已停用。'
  })
}
async function retry(key:string){
  await run(async()=>{await request(`/deliveries/${key}/retry`,'POST');await current();notice.value='通知已重新排队。'})
}
let initializing = true
watch(projectId, ()=>{
  if (initializing) return
  subject.value='';scheduleReadyFor.value='';relationships.value=[];expanded.value='';raterProgress.value=[];department.value='';filter.value='all';workload.value=[];anomalies.value=[];scores.value=[]
  void current().catch(error=>{fault.value=error.message})
})
onMounted(()=>void run(async()=>{
  await loadProjects()
  if(props.page==='rel-hr'){
    const query=new URLSearchParams(location.search)
    const fromNotice=projects.value.find(row=>row.id===query.get('project'))
    if (query.has('project') && !fromNotice) {
      projectId.value = ''
      throw new Error('通知对应的项目不存在或当前账号无权查看。')
    }
    if(fromNotice) projectId.value=fromNotice.id
  }
  if(props.page==='project' && staff.value){
    [people.value,banks.value]=await Promise.all([request<Person[]>('/people'),request<Bank[]>('/banks')])
  }
  await current()
  if(props.page==='rel-hr'){
    const id=new URLSearchParams(location.search).get('id')
    if (id && !filteredPeople.value.some(item=>item.id===id)) {
      throw new Error('此项目中未找到通知对应的被评人。')
    }
    subject.value = id || ''
  }
}).finally(()=>{initializing=false}))
</script>

<template>
  <header class="page-head"><div><h1>{{titles[page]}}</h1><div v-if="project" class="sub">{{project.name}}</div></div>
    <div class="actions" v-if="page==='project'"><button class="btn primary" @click="creating=!creating">{{creating?'关闭':'新建测评项目'}}</button></div>
  </header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}}</div><div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <div class="toolbar"><label>测评项目 <select v-model="projectId" aria-label="测评项目"><option value="">请选择</option><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option></select></label></div>
  <form v-if="project && !creating && ['project','scoring'].includes(page)" class="card" @submit.prevent="saveWeights">
    <WeightFields v-model="weights"/>
    <p v-if="project.rules.weights?.self==null" class="alert warn">旧版项目。保存或重算将采用四组权重，历史报告保持原样。</p>
    <button class="btn" :disabled="busy">保存计分规则并更新已有得分</button>
  </form>
  <template v-if="page==='project'">
    <ProjectWizard v-if="creating" :people="people" :banks="banks" @created="onCreated" @cancel="creating=false"/>
    <section v-if="project" class="card"><h3>项目详情 <span class="tag blue">{{status(project.status)}}</span></h3>
      <div class="people-picker"><span>被评人员 {{project.participants.length}} 人</span><span>报告 {{project.send_mode==='auto'?'自动发送':'HR 手动发送'}}</span><span>题本 {{banks.find(b=>b.id===project?.bank_id)?.name||project.bank_id}}</span></div>
      <p v-if="project.purpose">{{project.purpose}}</p><p class="dim">作答时间　{{showDate(project.start_at)}} — {{showDate(project.end_at)}}</p>
      <button v-if="project.status==='draft'" class="btn primary" :disabled="busy" @click="publish">发布项目</button>
      <button v-if="project.status==='active'" class="btn" :disabled="busy" @click="projectAction('close')">关闭问卷回收</button>
    </section>
  </template>
  <template v-else-if="page==='rel-hr'||page==='assign-list'">
    <div v-if="project" class="relation-layout">
      <section class="card"><h3>评价关系进度</h3>
        <div class="toolbar"><label>状态 <select v-model="filter"><option value="all">全部</option><option value="draft">待指定</option><option value="review">待 HR 审核</option><option value="exemption">仅豁免申请</option><option value="returned">已退回</option><option value="approved">已生效</option></select></label></div>
        <p v-if="!filteredPeople.length" class="dim">当前筛选下无评价关系。</p>
        <div class="table-wrap"><table v-if="filteredPeople.length" class="tbl"><thead><tr><th>被评人</th><th>直属上级</th><th>状态</th><th>人数缺口</th><th v-if="staff">操作</th></tr></thead><tbody>
          <tr v-for="p in filteredPeople" :key="p.id"><td><button class="btn-link" @click="subject=p.id">{{p.name}}</button></td><td>{{statuses.get(p.id)?.manager||'—'}}</td>
            <td>{{statuses.get(p.id)?.exemption?.state==='pending'?'豁免待审核':p.review==='draft'?'待上级指定':status(p.review)}}</td>
            <td>{{Object.entries(statuses.get(p.id)?.rule.shortages??{}).map(([key,count])=>relationName[key]+'差 '+count+' 人').join('；')||'—'}}</td>
            <td v-if="staff"><button v-if="project.status==='active'&&['draft','returned'].includes(p.review)&&statuses.get(p.id)?.manager" class="btn sm" :disabled="busy" @click="remindAssignment(p.id)">催办上级</button></td>
          </tr>
        </tbody></table></div>
      </section>
      <RelationshipEditor v-if="person" :key="project.id+'/'+person.id" :project="project.id" :subject="person.id" :name="person.name"
        :staff="staff" :draft-project="project.status==='draft'&&project.automatic_relationships" :closed="project.status==='closed'" @updated="refreshRelations"/>
    </div>
  </template>
  <template v-else-if="page==='progress'">
    <div class="grid g3 summary-grid"><div class="stat"><div class="v">{{workload.length}}</div><div class="l">被评人员</div></div><div class="stat"><div class="v">{{countReady}} / {{workload.length}}</div><div class="l">关系已生效</div></div><div class="stat"><div class="v">{{percentage}}%</div><div class="l">答卷回收率 {{totals.submitted}} / {{totals.assigned}}</div></div></div>
    <section class="card"><h3>回收进度 <button v-if="project?.status==='active'" class="btn sm more" :disabled="busy" @click="remindAnswers()">一键催办</button></h3>
      <div class="toolbar"><label>部门 <select v-model="department"><option value="">全部</option><option v-for="item in departments" :key="item">{{item}}</option></select></label><span v-if="project?.end_at" class="dim">截止 {{showDate(project.end_at)}}</span></div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>被评人</th><th>部门</th><th>关系审核</th><th>已交 / 总数</th><th>进行中</th><th>未开始</th><th>操作</th></tr></thead><tbody>
        <template v-for="row in filteredProgress" :key="row.id">
          <tr><td>{{row.name}}</td><td>{{row.department}}</td><td>{{status(row.review)}}</td><td>{{row.submitted}} / {{row.assigned}}</td><td>{{row.in_progress}}</td><td>{{row.assigned-row.in_progress-row.submitted}}</td>
            <td><button v-if="row.review==='approved'" class="btn sm" :disabled="busy" @click="openProgress(row.id)">{{expanded===row.id?'收起':'查看进度'}}</button>
              <button v-if="project?.status==='active'&&row.assigned>row.submitted" class="btn sm" :disabled="busy" @click="remindAnswers(row.id)">催办未完成</button></td></tr>
          <tr v-if="expanded===row.id"><td colspan="7"><table class="tbl"><thead><tr><th>评价人</th><th>评价关系</th><th>进度</th><th>操作</th></tr></thead><tbody>
            <tr v-for="rater in raterProgress" :key="rater.id"><td>{{rater.name}}</td><td>{{relationName[rater.relation]}}</td><td>{{rater.status==='submitted'?'已完成':rater.started?'进行中':'未开始'}}</td>
            <td><button v-if="project?.status==='active'&&rater.status==='pending'" class="btn sm" :disabled="busy" @click="remindAnswers(row.id,rater.id)">催办</button></td></tr>
          </tbody></table></td></tr>
        </template>
      </tbody></table></div>
    </section>
  </template>
  <template v-else-if="page==='notify'">
    <form v-if="project" class="card" @submit.prevent="saveTemplates"><h3>通知模板</h3>
      <div class="field-grid"><label>任务发放<input v-model="templates.task" maxlength="500"></label><label>任务催办<input v-model="templates.reminder" maxlength="500"></label></div><button class="btn primary" :disabled="busy">保存模板</button>
    </form>
    <form v-if="project" class="card" @submit.prevent="saveReminderSchedule"><h3>自动催办</h3>
      <div class="toolbar"><label>截止前几天提醒 <input v-model="reminderDays" placeholder="例如 7、2" :disabled="scheduleReadyFor!==projectId"></label><button class="btn primary" :disabled="busy||scheduleReadyFor!==projectId">保存自动催办规则</button></div>
      <p class="dim">{{project.end_at?'只催办未完成答卷，同一人 24 小时内最多一次。留空关闭。':'先在测评项目设置截止时间。'}}</p>
    </form>
    <section class="card"><h3>通知记录</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>类型</th><th>人员</th><th>状态</th><th>尝试</th><th>操作</th></tr></thead><tbody>
      <tr v-for="job in deliveries" :key="job.id"><td>{{roleState[job.kind]||job.kind}}</td><td>{{job.recipient_id}}</td><td>{{status(job.status)}} <small>{{job.error}}</small></td><td>{{job.attempts}}</td><td><button v-if="job.status==='failed'" class="btn sm" @click="retry(job.id)">重试</button></td></tr>
    </tbody></table></div></section>
  </template>
  <template v-else-if="page==='scoring'">
    <section v-if="project" class="card"><h3>计分操作</h3><div class="toolbar"><button v-if="project.status==='active'" class="btn" :disabled="busy" @click="projectAction('close')">关闭问卷回收</button><button class="btn primary" :disabled="busy||project.status!=='closed'" @click="projectAction('score')">执行计分</button><a class="btn" :href="'/api/projects/'+project.id+'/answers.csv'">导出匿名答卷 CSV</a></div></section>
    <section class="card"><h3>异常答卷</h3><p v-if="!anomalies.length" class="dim">暂无异常答卷</p>
      <div v-for="item in anomalies" class="anomaly" :key="item.id"><p><strong>{{item.subject}}</strong> · {{relationName[item.relation]}} · {{item.flags.join('、')}} · {{status(item.disposition)}}</p>
        <div class="toolbar"><button class="btn sm" @click="inspecting=inspecting===item.id?'':item.id">查看匿名答卷</button><button class="btn sm" @click="resolve(item,'valid')">判定有效</button><button class="btn sm" @click="resolve(item,'excluded')">剔除</button><button class="btn sm" :disabled="project?.status!=='active'" @click="resolve(item,'resend')">重发问卷</button></div>
        <pre v-if="inspecting===item.id">{{JSON.stringify(item.answers,null,2)}}</pre>
      </div>
    </section>
    <section class="card"><h3>计分结果</h3><table class="tbl"><thead><tr><th>被评人</th><th>他评均分</th><th>综合分</th><th>有效答卷</th></tr></thead><tbody><tr v-for="s in scores" :key="s.subject_id"><td>{{s.subject}}</td><td>{{s.other_overall??'—'}}</td><td>{{s.overall??'样本不足'}}{{s.weights?'':'（旧版）'}}</td><td>{{s.valid_count}}</td></tr></tbody></table></section>
  </template>
</template>
<style scoped>
.relation-layout{display:grid;gap:14px;align-items:start;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
@media(max-width:1050px){.relation-layout{grid-template-columns:1fr}}
</style>
