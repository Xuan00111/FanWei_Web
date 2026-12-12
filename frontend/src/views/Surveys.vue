<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { request, relationName, stateName } from '../api'
import type { Progress, Project, Task, TaskDetail } from '../api'
const props = defineProps<{page:string;detail:string}>()
const emit = defineEmits<{navigate:[page:string,id?:string]}>()
const tasks=ref<Task[]>([]), survey=ref<TaskDetail|null>(null), progress=ref<Array<{name:string;rows:Progress[]}>>([])
const fault=ref(''), notice=ref(''), saving=ref(false), taskId=ref(''), index=ref(0)
const mobile=computed(()=>props.page==='mobile')
const visible=computed(()=>!survey.value ? [] : mobile.value ? survey.value.items.slice(index.value,index.value+1) : survey.value.items)
const answered=computed(()=>Object.keys(survey.value?.answers ?? {}).length)
let timer: ReturnType<typeof setTimeout> | undefined
function queueSave(){
  clearTimeout(timer)
  timer=setTimeout(()=>{ if(saving.value) queueSave(); else void save(false) },1000)
}
onBeforeUnmount(()=>clearTimeout(timer))
async function open(id:string) {
  clearTimeout(timer)
  fault.value=''; notice.value=''; taskId.value=id; survey.value=null; index.value=0
  if(!id) return
  try {
    survey.value=await request<TaskDetail>(`/tasks/${id}`)
    if(survey.value.status==='pending') await request(`/tasks/${id}/start`,'POST')
  } catch(error) { fault.value=(error as Error).message }
}
async function save(submit:boolean) {
  if(!survey.value || saving.value) return
  clearTimeout(timer)
  const current=survey.value
  saving.value=true; fault.value=''; notice.value=''
  try {
    const result=await request<{status:string}>(`/tasks/${current.id}/answers`,'PUT',{answers:current.answers,submit})
    if(survey.value?.id!==current.id) return
    survey.value.status=result.status
    notice.value=submit?'答卷已提交，OA 完成通知已进入队列。':'草稿已保存。'
  } catch(error) {fault.value=(error as Error).message}
  finally {saving.value=false}
}
watch(()=>props.detail, (id)=> { if(id) void open(id) })
onMounted(async()=>{
  try {
    tasks.value=await request<Task[]>('/tasks')
    if(['survey','mobile'].includes(props.page)) await open(props.detail || tasks.value.find(t=>t.status==='pending')?.id || tasks.value[0]?.id || '')
    if(props.page==='my-eval'){
      const projects=await request<Project[]>('/projects')
      progress.value=await Promise.all(projects.map(async p=>({name:p.name,rows:await request<Progress[]>(`/projects/${p.id}/progress`)})))
    }
  } catch(error) {fault.value=(error as Error).message}
})
</script>

<template>
  <header class="page-head"><div><h1>{{ page==='todo'?'我的待办':page==='my-eval'?'我的测评':mobile?'移动端作答':'问卷作答' }}</h1></div></header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}}</div>
  <div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <section v-if="page==='todo'" class="card">
    <h3>测评任务</h3>
    <div v-if="!tasks.length" class="dim">暂无测评任务</div>
    <div class="table-wrap" v-else><table class="tbl"><thead><tr><th>测评项目</th><th>被评人</th><th>评价关系</th><th>状态</th><th>操作</th></tr></thead>
      <tbody><tr v-for="task in tasks" :key="task.id"><td>{{task.project}}</td><td>{{task.subject}}</td><td>{{relationName[task.relation]}}</td><td><span class="tag blue">{{stateName[task.status]}}</span></td>
        <td><button class="btn sm" @click="emit('navigate','survey',task.id)">{{task.status==='submitted'?'查看答卷':'开始作答'}}</button></td></tr></tbody>
    </table></div>
  </section>
  <section v-else-if="page==='my-eval'" class="card">
    <h3>评价进度</h3><p v-if="!progress.length">暂无评估项目</p>
    <div v-for="project in progress" :key="project.name" class="progress-project">
      <strong>{{project.name}}</strong>
      <div v-for="row in project.rows" :key="row.id">{{row.name}}　{{row.submitted}} / {{row.assigned}} 份答卷已提交</div>
    </div>
  </section>
  <template v-else>
    <div class="toolbar"><label>测评任务 <select :value="taskId" @change="open(($event.target as HTMLSelectElement).value)">
      <option value="">请选择</option><option v-for="task in tasks" :key="task.id" :value="task.id">{{task.subject}} · {{relationName[task.relation]}}</option>
    </select></label></div>
    <section v-if="survey" class="survey-shell" :class="{ compact:mobile }">
      <div class="card survey-header"><h3>{{survey.subject}} · {{relationName[survey.relation]}}</h3><p>{{survey.project}}　题本 V{{survey.bank_version}}　已填 {{answered}} / {{survey.items.length}}</p></div>
      <div v-for="(question,n) in visible" :key="question.id" class="card question">
        <h3>{{(mobile?index:n)+1}}. {{question.prompt}} <span v-if="question.required" class="tag blue">必答</span></h3>
        <div class="hint">{{question.dimension}}</div>
        <fieldset v-if="question.kind==='scale'" class="answer-options" :disabled="survey.status==='submitted'">
          <label v-for="(caption,value) in question.options" :key="value"><input type="radio" :name="question.id" :value="Number(value)" v-model="survey.answers[question.id]" @change="queueSave">{{value}} {{caption}}</label>
          <label><input type="radio" :name="question.id" :value="null" v-model="survey.answers[question.id]" @change="queueSave">无法评价</label>
        </fieldset>
        <textarea v-else v-model="survey.answers[question.id]" @input="queueSave" :aria-label="question.prompt" rows="3" maxlength="2000" :disabled="survey.status==='submitted'" placeholder="填写一项可观察的行为或建议"></textarea>
      </div>
      <div class="toolbar">
        <template v-if="mobile"><button class="btn" :disabled="index===0" @click="index--">上一题</button><button class="btn" :disabled="index===survey.items.length-1" @click="index++">下一题</button></template>
        <template v-if="survey.status!=='submitted'"><button class="btn" :disabled="saving" @click="save(false)">保存草稿</button><button class="btn primary" :disabled="saving" @click="save(true)">提交答卷</button></template>
      </div>
    </section>
  </template>
</template>
