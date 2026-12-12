<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { request, stateName, relationName } from '../api'
import type { Bank, Person, Progress, Project, ScoreRow } from '../api'

type Assignment = {rater_id:string;relation:string}
type Anomaly = {id:string;subject:string;relation:string;flags:string[];disposition:string;answers:Record<string,unknown>}
type Delivery = {id:string;kind:string;recipient_id:string;status:string;attempts:number;error:string|null}
const props=defineProps<{page:string;user:Person}>()
const titles:Record<string,string>={project:'测评项目','rel-hr':'评价关系','assign-list':'待指定评价人',progress:'进度看板',notify:'通知与提醒',scoring:'计分与结果'}
const projects=ref<Project[]>([]), projectId=ref(''), people=ref<Person[]>([]), banks=ref<Bank[]>([])
const subject=ref(''), assignments=ref<Assignment[]>([]), candidates=ref<Person[]>([])
const workload=ref<Progress[]>([]), anomalies=ref<Anomaly[]>([]), scores=ref<ScoreRow[]>([]), deliveries=ref<Delivery[]>([])
const fault=ref(''), notice=ref(''), busy=ref(false), creating=ref(false), inspecting=ref('')
const form=ref({name:'',bank_id:'',participants:[] as string[],start:'',end:'',min_other_raters:3,min_seconds:20,uniform_ratio:.9,missing_ratio:.5,
  group_min:{up:3,peer:3,down:3},relation_min:{up:0,peer:0,down:0},weights:{up:40,peer:30,down:30}, weighted:false})
const dataGroups=['up','peer','down'] as const
const templates=ref({task:'',reminder:'',report:''})
const project=computed(()=>projects.value.find(p=>p.id===projectId.value))
const person=computed(()=>project.value?.participants.find(p=>p.id===subject.value))
const staff=computed(()=>['admin','hr'].includes(props.user.role))
const totals=computed(()=>workload.value.reduce((a,p)=>({assigned:a.assigned+p.assigned,submitted:a.submitted+p.submitted}),{assigned:0,submitted:0}))
const status=(s:string)=>stateName[s]||s
const date=(s:string)=>s?new Date(s).toISOString():null
let loadToken=0
async function run(operation:()=>Promise<void>){
  if(busy.value) return
  busy.value=true;fault.value='';notice.value=''
  try { await operation() } catch(error) { fault.value=(error as Error).message }
  finally { busy.value=false }
}
async function loadProjects(){
  projects.value=await request<Project[]>('/projects')
  if(!projects.value.some(p=>p.id===projectId.value)) projectId.value=projects.value[0]?.id||''
}
async function current(){
  const token=++loadToken
  const id=projectId.value
  if(!id) return
  const config=project.value?.notice_templates||{}
  templates.value={task:config.task||'',reminder:config.reminder||'',report:config.report||''}
  if(props.page==='progress'){
    const result=await request<Progress[]>(`/projects/${id}/progress`)
    if(token===loadToken) workload.value=result
  }
  if(props.page==='scoring'){
    const result=await Promise.all([request<Anomaly[]>(`/projects/${id}/anomalies`),request<ScoreRow[]>(`/projects/${id}/scores`)])
    if(token===loadToken) [anomalies.value,scores.value]=result
  }
  if(props.page==='notify') deliveries.value=await request<Delivery[]>('/deliveries')
}
async function createProject(){
  await run(async()=>{
    const f=form.value
    const result=await request<Project>('/projects','POST',{name:f.name,bank_id:f.bank_id,participants:f.participants,start_at:date(f.start),end_at:date(f.end),
      rules:{min_other_raters:f.min_other_raters,min_seconds:f.min_seconds,uniform_ratio:f.uniform_ratio,missing_ratio:f.missing_ratio,group_min:f.group_min,relation_min:f.relation_min,weights:f.weighted?f.weights:{}}})
    await loadProjects(); projectId.value=result.id; creating.value=false; notice.value='已创建测评项目。'
  })
}
async function selectSubject(id:string){
  await run(async()=>{
    const data=await request<{assignments:Assignment[];candidates:Person[]}>(`/projects/${projectId.value}/relations/${id}`)
    assignments.value=data.assignments.length?data.assignments:[{rater_id:id,relation:'self'}]
    candidates.value=data.candidates
    subject.value=id
  })
}
function addRater(){assignments.value.push({rater_id:'',relation:'peer'})}
async function saveRelationships(){
  await run(async()=>{
    await request(`/projects/${projectId.value}/relations/${subject.value}`,'PUT',{assignments:assignments.value})
    await loadProjects()
    notice.value='评价关系已提交审核。'
  })
}
async function decision(choice:'approve'|'reject'){
  await run(async()=>{
    await request(`/projects/${projectId.value}/relations/${subject.value}/${choice}`,'POST')
    await loadProjects()
    notice.value=choice==='approve'?'评价关系已通过，问卷任务已发放。':'评价关系已退回。'
  })
}
async function projectAction(action:string){
  await run(async()=>{
    const result=await request<Record<string,unknown>>(`/projects/${projectId.value}/${action}`,'POST')
    await loadProjects(); await current()
    notice.value=action==='remind'?`已排队催办 ${result.queued} 人次。`:action==='score'?`已计算 ${result.calculated} 人的得分。`:'已关闭回收。'
  })
}
async function resolve(item:Anomaly, action:string){
  await run(async()=>{await request(`/projects/${projectId.value}/anomalies/${item.id}/${action}`,'POST'); await current();notice.value='已更新答卷处置。'})
}
async function saveTemplates(){
  await run(async()=>{await request(`/projects/${projectId.value}/templates`,'PUT',templates.value); await loadProjects();notice.value='已保存通知模板。'})
}
async function retry(key:string){
  await run(async()=>{await request(`/deliveries/${key}/retry`,'POST');await current();notice.value='通知已重新排队。'})
}
watch(projectId, ()=>{
  subject.value='';assignments.value=[];workload.value=[];anomalies.value=[];scores.value=[]
  void current().catch(error=>{fault.value=error.message})
})
onMounted(()=>void run(async()=>{
  await loadProjects()
  if(props.page==='project' && staff.value){
    [people.value,banks.value]=await Promise.all([request<Person[]>('/people'),request<Bank[]>('/banks')])
    form.value.bank_id=banks.value[0]?.id||''
  }
  await current()
}))
</script>

<template>
  <header class="page-head"><div><h1>{{titles[page]}}</h1><div v-if="project" class="sub">{{project.name}}</div></div>
    <div class="actions" v-if="page==='project'"><button class="btn primary" @click="creating=!creating">{{creating?'关闭':'新建测评项目'}}</button></div>
  </header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}}</div><div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <div class="toolbar"><label>测评项目 <select v-model="projectId"><option value="">请选择</option><option v-for="p in projects" :key="p.id" :value="p.id">{{p.name}}</option></select></label></div>
  <template v-if="page==='project'">
    <form v-if="creating" class="card" @submit.prevent="createProject">
      <h3>项目配置</h3>
      <div class="field-grid">
        <label>项目名称<input v-model.trim="form.name" required></label>
        <label>题本版本<select v-model="form.bank_id" required><option v-for="bank in banks" :key="bank.id" :value="bank.id">{{bank.name}} V{{bank.version}}</option></select></label>
        <label>开始时间<input type="datetime-local" v-model="form.start"></label>
        <label>截止时间<input type="datetime-local" v-model="form.end"></label>
        <label>最低他评人数<input type="number" min="1" max="20" v-model.number="form.min_other_raters"></label>
        <label>作答最短秒数<input type="number" min="0" max="600" v-model.number="form.min_seconds"></label>
        <label>重复分值异常比例<input type="number" min=".01" max="1" step=".01" v-model.number="form.uniform_ratio"></label>
        <label>无法评价异常比例<input type="number" min=".01" max="1" step=".01" v-model.number="form.missing_ratio"></label>
      </div>
      <details><summary>分组人数、匿名门槛与评分权重</summary>
        <label><input type="checkbox" v-model="form.weighted"> 按自定义组权重计分（默认按有效答卷数量计算）</label>
        <table class="tbl"><thead><tr><th>评价关系</th><th>最低人数</th><th>匿名展示门槛</th><th v-if="form.weighted">组权重</th></tr></thead>
          <tbody><tr v-for="key in dataGroups" :key="key"><td>{{relationName[key]}}</td>
          <td><input type="number" min="0" max="20" v-model.number="form.relation_min[key]" :aria-label="relationName[key]+'最低人数'"></td>
          <td><input type="number" min="1" max="20" v-model.number="form.group_min[key]" :aria-label="relationName[key]+'匿名展示门槛'"></td>
          <td v-if="form.weighted"><input type="number" min="1" max="100" v-model.number="form.weights[key]" :aria-label="relationName[key]+'组权重'"></td></tr></tbody>
        </table>
      </details>
      <fieldset class="people-picker"><legend>被评人员</legend><label v-for="p in people.filter(x=>x.active)" :key="p.id"><input type="checkbox" v-model="form.participants" :value="p.id">{{p.name}} · {{p.department}}</label></fieldset>
      <button class="btn primary" :disabled="busy||!form.participants.length">创建项目</button>
    </form>
    <section v-if="project" class="card"><h3>项目详情 <span class="tag blue">{{status(project.status)}}</span></h3>
      <div class="people-picker"><span>被评人员 {{project.participants.length}} 人</span><span>报告 {{project.send_mode==='auto'?'自动发送':'HR 手动发送'}}</span><span>题本 {{banks.find(b=>b.id===project?.bank_id)?.name||project.bank_id}}</span></div>
      <button v-if="project.status==='active'" class="btn" :disabled="busy" @click="projectAction('close')">关闭问卷回收</button>
    </section>
  </template>
  <template v-else-if="page==='rel-hr'||page==='assign-list'">
    <div v-if="project" class="two-col">
      <section class="card"><h3>被评人员</h3>
        <table class="tbl"><thead><tr><th>人员</th><th>关系审核</th></tr></thead><tbody>
          <tr v-for="p in project.participants" :key="p.id"><td><button class="btn-link" @click="selectSubject(p.id)">{{p.name}}</button></td><td>{{status(p.review)}}</td></tr>
        </tbody></table>
      </section>
      <section v-if="person" class="card"><h3>{{person.name}} · 评价人设置</h3>
        <fieldset class="assignment" :disabled="person.review==='approved'">
          <div v-for="(row,index) in assignments" :key="index">
            <select v-model="row.rater_id" :disabled="row.relation==='self'" aria-label="评价人"><option value="">请选择评价人</option><option v-for="candidate in candidates" :key="candidate.id" :value="candidate.id">{{candidate.name}} · {{candidate.department}}</option></select>
            <select v-model="row.relation" :disabled="row.relation==='self'" aria-label="评价关系"><option v-for="[key,name] in Object.entries(relationName).filter(([k])=>k==='self'?row.relation==='self':row.relation!=='self')" :key="key" :value="key">{{name}}</option></select>
            <button v-if="row.relation!=='self'" class="btn sm" @click="assignments.splice(index,1)">移除</button>
          </div>
          <button class="btn sm" @click="addRater">添加评价人</button>
          <button class="btn primary sm" :disabled="busy||assignments.some(r=>!r.rater_id)" @click="saveRelationships">提交评价关系</button>
        </fieldset>
        <div v-if="staff&&person.review==='review'" class="toolbar"><button class="btn primary" @click="decision('approve')">审核通过并发放</button><button class="btn" @click="decision('reject')">退回修改</button></div>
      </section>
    </div>
  </template>
  <template v-else-if="page==='progress'">
    <div class="grid g3 summary-grid"><div class="stat"><div class="v">{{workload.length}}</div><div class="l">被评人员</div></div><div class="stat"><div class="v">{{totals.assigned}}</div><div class="l">评价任务</div></div><div class="stat"><div class="v">{{totals.submitted}}</div><div class="l">已提交答卷</div></div></div>
    <section class="card"><h3>回收进度 <button v-if="project?.status==='active'" class="btn sm more" @click="projectAction('remind')">一键催办</button></h3>
      <table class="tbl"><thead><tr><th>被评人</th><th>部门</th><th>关系审核</th><th>答卷进度</th></tr></thead><tbody><tr v-for="row in workload" :key="row.id"><td>{{row.name}}</td><td>{{row.department}}</td><td>{{status(row.review)}}</td><td><progress :max="row.assigned||1" :value="row.submitted"></progress> {{row.submitted}} / {{row.assigned}}</td></tr></tbody></table>
    </section>
  </template>
  <template v-else-if="page==='notify'">
    <form v-if="project" class="card" @submit.prevent="saveTemplates"><h3>通知模板</h3>
      <div class="field-grid"><label>任务发放<input v-model="templates.task" maxlength="500"></label><label>任务催办<input v-model="templates.reminder" maxlength="500"></label><label>报告开放<input v-model="templates.report" maxlength="500"></label></div><button class="btn primary" :disabled="busy">保存模板</button>
    </form>
    <section class="card"><h3>通知记录</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>类型</th><th>人员</th><th>状态</th><th>尝试</th><th>操作</th></tr></thead><tbody>
      <tr v-for="job in deliveries" :key="job.id"><td>{{job.kind}}</td><td>{{job.recipient_id}}</td><td>{{status(job.status)}} <small>{{job.error}}</small></td><td>{{job.attempts}}</td><td><button v-if="job.status==='failed'" class="btn sm" @click="retry(job.id)">重试</button></td></tr>
    </tbody></table></div></section>
  </template>
  <template v-else-if="page==='scoring'">
    <section v-if="project" class="card"><h3>计分操作</h3><div class="toolbar"><button v-if="project.status==='active'" class="btn" @click="projectAction('close')">关闭问卷回收</button><button class="btn primary" :disabled="busy||project.status!=='closed'" @click="projectAction('score')">执行计分</button><a class="btn" :href="'/api/projects/'+project.id+'/answers.csv'">导出匿名答卷 CSV</a></div></section>
    <section class="card"><h3>异常答卷</h3><p v-if="!anomalies.length" class="dim">暂无异常答卷</p>
      <div v-for="item in anomalies" class="anomaly" :key="item.id"><p><strong>{{item.subject}}</strong> · {{relationName[item.relation]}} · {{item.flags.join('、')}} · {{status(item.disposition)}}</p>
        <div class="toolbar"><button class="btn sm" @click="inspecting=inspecting===item.id?'':item.id">查看匿名答卷</button><button class="btn sm" @click="resolve(item,'valid')">判定有效</button><button class="btn sm" @click="resolve(item,'excluded')">剔除</button><button class="btn sm" :disabled="project?.status!=='active'" @click="resolve(item,'resend')">重发问卷</button></div>
        <pre v-if="inspecting===item.id">{{JSON.stringify(item.answers,null,2)}}</pre>
      </div>
    </section>
    <section class="card"><h3>计分结果</h3><table class="tbl"><thead><tr><th>被评人</th><th>他评综合分</th><th>有效答卷</th></tr></thead><tbody><tr v-for="s in scores" :key="s.subject_id"><td>{{s.subject}}</td><td>{{s.overall??'样本不足'}}</td><td>{{s.valid_count}}</td></tr></tbody></table></section>
  </template>
</template>
