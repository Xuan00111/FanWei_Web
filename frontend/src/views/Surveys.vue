<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { request, relationName } from '../api'
import type { SurveyTask, SurveyDetail, SurveyWorkspace, WorkspaceAssignment, Group } from './assessmentTypes'
import { groups } from './assessmentTypes'
import RelationshipEditor from './RelationshipEditor.vue'

const props=defineProps<{page:string;detail:string}>()
const emit=defineEmits<{navigate:[page:string,id?:string]}>()
const tasks=ref<SurveyTask[]>([]), survey=ref<SurveyDetail|null>(null), workspace=ref<SurveyWorkspace>({assignments:[],progress:[]})
const fault=ref(''), notice=ref(''), saving=ref(false), taskId=ref(''), index=ref(0), loading=ref(true)
const filter=ref('all'), assignment=ref<WorkspaceAssignment|null>(null)
const mobile=computed(()=>props.page==='mobile')
const workbench=computed(()=>props.page==='todo'||props.page==='my-eval')
const pending=computed(()=>tasks.value.filter(task=>task.status!=='submitted'))
const shown=computed(()=>tasks.value.filter(task=>filter.value==='all'||taskState(task)===filter.value))
const visible=computed(()=>!survey.value?[]:mobile.value?survey.value.items.slice(index.value,index.value+1):survey.value.items)
const completed=computed(()=>survey.value?.items.filter(q=>isAnswered(q.id)).length??0)
const groupLabels:Record<Group,string>={up:'上级',peer:'平级',down:'下属',self:'自评'}
const taskLabels:Record<string,string>={todo:'未开始',doing:'作答中',done:'已完成'}
let timer:ReturnType<typeof setTimeout>|undefined
let activeSave:Promise<boolean>|null=null
let change=0
let saved=0
let openToken=0

function date(value:string|null){return value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'未设置'}
function taskState(task:SurveyTask){return task.status==='submitted'?'done':task.started_at?'doing':'todo'}
function isAnswered(id:string){
  const value=survey.value?.answers[id]
  return value!==undefined&&(typeof value!=='string'||value.trim().length>0)
}
async function refreshWorkspace(){workspace.value=await request<SurveyWorkspace>('/tasks/workspace')}
async function relationsUpdated(){try{await refreshWorkspace()}catch(error){fault.value=(error as Error).message}}
function schedule(){
  clearTimeout(timer)
  timer=setTimeout(()=>void persist(false),650)
}
function changed(){change++;schedule()}
function navigateTask(id:string){emit('navigate','survey',id)}
async function persist(submit:boolean):Promise<boolean>{
  clearTimeout(timer)
  while(activeSave){
    const succeeded=await activeSave
    if(!succeeded) return false
  }
  const current=survey.value
  if(!current?.writable||(!submit&&change===saved)) return true
  const version=change
  const answers={...current.answers}
  saving.value=true;fault.value=''
  const operation=(async()=>{
    try {
      const result=await request<{status:string;revision:number}>(`/tasks/${current.id}/answers`,'PUT',{answers,submit,revision:current.revision})
      if(survey.value?.id===current.id){
        current.revision=result.revision
        current.status=result.status
        current.writable=result.status!=='submitted'
        saved=version
        notice.value=submit?'答卷已提交。':'草稿已保存。'
        if(change>saved&&current.writable) schedule()
      }
      return true
    }catch(error){
      fault.value=(error as Error).message
      return false
    }
  })()
  activeSave=operation
  const result=await operation
  activeSave=null;saving.value=false
  return result
}
async function open(id:string){
  if(survey.value?.id===id) return
  if(!(await persist(false))) return
  const token=++openToken
  taskId.value=id;survey.value=null;fault.value='';notice.value='';index.value=0
  change=0;saved=0
  if(!id) return
  try {
    const next=await request<SurveyDetail>(`/tasks/${id}`)
    if(token!==openToken) return
    if(next.writable&&!next.started_at){
      const started=await request<{started_at:string;revision:number}>(`/tasks/${id}/start`,'POST')
      next.started_at=started.started_at
      next.revision=started.revision
    }
    if(token===openToken) survey.value=next
  }catch(error){if(token===openToken) fault.value=(error as Error).message}
}
function jump(position:number){
  if(mobile.value){index.value=position;return}
  document.getElementById('question-'+position)?.scrollIntoView({block:'center',behavior:'smooth'})
}
async function submit(){
  const row=survey.value
  if(!row?.writable) return
  const missing=row.items.findIndex(q=>q.required&&!isAnswered(q.id))
  if(missing>=0){fault.value=`第 ${missing+1} 题还没有填写，请完成必答题。`;jump(missing);return}
  if(window.confirm('提交后本次答卷不能再编辑。确认提交？')) await persist(true)
}
function selectAssignment(){
  if (props.page !== 'todo' || !props.detail) return
  const projectId = new URLSearchParams(location.search).get('project')
  const matches = workspace.value.assignments.filter(item =>
    item.subject_id === props.detail && (!projectId || item.project_id === projectId))
  if (matches.length === 1) {
    assignment.value = matches[0]
  } else {
    fault.value = matches.length ? '该员工有多个测评项目，请选择对应的待办。' : '该指定任务已处理或当前账号无权查看。'
  }
}
watch(()=>props.detail,id=>{
  if (!workbench.value && id) void open(id)
  if (workbench.value) {
    assignment.value = null
    fault.value = ''
    selectAssignment()
  }
})
onBeforeUnmount(()=>{
  clearTimeout(timer)
  if(change>saved&&survey.value?.writable) void persist(false)
})
onMounted(async()=>{
  try {
    tasks.value=await request<SurveyTask[]>('/tasks')
    if(workbench.value) {
      await refreshWorkspace()
      selectAssignment()
    }
    else await open(props.detail||pending.value[0]?.id||tasks.value[0]?.id||'')
  }catch(error){fault.value=(error as Error).message}
  finally{loading.value=false}
})
</script>

<template>
  <header class="page-head"><div><h1>{{page==='todo'?'我的测评任务':page==='my-eval'?'对我的评价':mobile?'移动端作答':'问卷作答'}}</h1></div></header>
  <p v-if="fault" class="alert warn" role="alert">{{fault}}</p>
  <p v-if="notice" class="alert ok" role="status">{{notice}}</p>
  <p v-if="loading" class="dim">正在载入测评…</p>
  <template v-if="workbench">
    <template v-if="page==='todo'">
      <div class="grid g3 summary-grid">
        <div class="stat"><div class="v">{{workspace.assignments.length}}</div><div class="l">待我指定评价人</div></div>
        <div class="stat"><div class="v">{{pending.length}}</div><div class="l">待我作答</div></div>
        <div class="stat"><div class="v">{{tasks.length-pending.length}}</div><div class="l">已完成作答</div></div>
      </div>
      <section v-if="workspace.assignments.length || assignment" class="card"><h3>指定评价人</h3>
        <div v-for="item in workspace.assignments" :key="item.project_id+'/'+item.subject_id" class="work-item">
          <div><strong>{{item.name}}</strong><p class="dim">{{item.project}} · {{item.department}}<span v-if="item.review==='returned'"> · 已退回</span></p></div>
          <button class="btn sm primary" @click="assignment=item">指定评价人</button>
        </div>
        <p v-if="assignment" class="dim">当前项目 · {{assignment.project}}</p>
        <RelationshipEditor v-if="assignment" :key="assignment.project_id+'/'+assignment.subject_id"
          :project="assignment.project_id" :subject="assignment.subject_id" :name="assignment.name" @updated="relationsUpdated"/>
      </section>
      <section class="card"><h3>我的作答</h3>
        <div class="toolbar"><label>状态 <select v-model="filter"><option value="all">全部任务</option><option value="todo">未开始</option><option value="doing">作答中</option><option value="done">已完成</option></select></label></div>
        <p v-if="!loading&&!shown.length" class="dim">当前状态下暂无测评任务。</p>
        <div v-for="task in shown" :key="task.id" class="work-item">
          <div><strong>{{task.subject}} · {{relationName[task.relation]}}</strong> <span class="tag blue">{{taskLabels[taskState(task)]}}</span>
            <p class="dim">{{task.project}}　截止 {{date(task.end_at)}}</p></div>
          <button class="btn sm" :class="{primary:task.status!=='submitted'}" @click="navigateTask(task.id)">{{task.status==='submitted'?'查看答卷':task.started_at?'继续作答':'开始作答'}}</button>
        </div>
      </section>
    </template>
    <section v-if="page==='my-eval'||workspace.progress.length" class="card"><h3>对我的评价</h3>
      <p class="dim">各组只显示回收人数和进度。</p>
      <p v-if="!loading&&!workspace.progress.length" class="dim">暂无以你为被评人的测评。</p>
      <div v-for="p in workspace.progress" :key="p.project_id" class="progress-project">
        <strong>{{p.project}}</strong>
        <p v-if="p.review!=='approved'" class="dim">评价关系尚未生效。</p>
        <div v-else class="table-wrap"><table class="tbl"><thead><tr><th>评价关系</th><th>已完成</th><th>进行中</th><th>未开始</th></tr></thead><tbody>
          <tr v-for="key in groups" :key="key"><td>{{groupLabels[key]}}</td><td>{{p.groups[key].submitted}} / {{p.groups[key].assigned}}</td><td>{{p.groups[key].in_progress}}</td><td>{{p.groups[key].assigned-p.groups[key].submitted-p.groups[key].in_progress}}</td></tr>
        </tbody></table></div>
      </div>
    </section>
  </template>
  <template v-else>
    <div class="toolbar"><label>测评任务 <select :value="taskId" @change="open(($event.target as HTMLSelectElement).value)">
      <option value="">请选择</option><option v-for="task in tasks" :key="task.id" :value="task.id">{{task.subject}} · {{relationName[task.relation]}}</option>
    </select></label></div>
    <section v-if="survey" class="survey-shell" :class="{compact:mobile}">
      <div class="card survey-header">
        <h3>{{survey.subject}} · {{relationName[survey.relation]}}</h3>
        <p>{{survey.project}}　题本 V{{survey.bank_version}}　截止 {{date(survey.end_at)}}</p>
        <p>已答 {{completed}} / {{survey.items.length}}　<progress :max="survey.items.length" :value="completed"></progress></p>
        <p v-if="!survey.writable" class="dim">{{survey.status==='submitted'?'本次答卷已提交。':'当前不在作答时间窗。'}}</p>
        <div class="question-nav" aria-label="题号导航"><button v-for="(question,n) in survey.items" :key="question.id" class="btn sm" :class="{primary:isAnswered(question.id)}" @click="jump(n)">{{n+1}}</button></div>
      </div>
      <div v-for="(question,n) in visible" :key="question.id" :id="'question-'+(mobile?index:n)" class="card question">
        <h3>{{(mobile?index:n)+1}}. {{question.prompt}} <span v-if="question.required" class="tag blue">必答</span></h3>
        <div class="hint">{{question.dimension}}</div>
        <fieldset v-if="question.kind==='scale'" class="answer-options" :disabled="!survey.writable">
          <label v-for="(caption,value) in question.options" :key="value"><input type="radio" :name="question.id" :value="Number(value)" v-model="survey.answers[question.id]" @change="changed">{{value}} {{caption}}</label>
          <label v-if="survey.allow_na"><input type="radio" :name="question.id" :value="null" v-model="survey.answers[question.id]" @change="changed">无法评价</label>
        </fieldset>
        <textarea v-else v-model="survey.answers[question.id]" @input="changed" :aria-label="question.prompt" rows="3" maxlength="2000" :disabled="!survey.writable" placeholder="填写一项可观察的行为或建议"></textarea>
      </div>
      <div class="toolbar">
        <template v-if="mobile"><button class="btn" :disabled="index===0" @click="index--">上一题</button><button class="btn" :disabled="index===survey.items.length-1" @click="index++">下一题</button></template>
        <template v-if="survey.writable"><button class="btn" :disabled="saving" @click="persist(false)">保存草稿</button><button class="btn primary" :disabled="saving" @click="submit">提交答卷</button></template>
      </div>
    </section>
  </template>
</template>

<style scoped>
.work-item {display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--line)}
.work-item p {margin:4px 0 0}
.question-nav{display:flex;gap:5px;flex-wrap:wrap;margin-top:10px}
@media(max-width:530px){.summary-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.summary-grid .stat{padding:8px}}
</style>
