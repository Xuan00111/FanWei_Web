<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { request } from '../api'
import type { Bank, Capabilities, Person } from '../api'
import QuestionBankEditor from './QuestionBankEditor.vue'
const props=defineProps<{page:string;user:Person;capabilities:Capabilities}>()
const names:Record<string,string>={users:'用户与权限',org:'组织与人员',audit:'审计日志',settings:'系统设置',model:'能力模型',qbank:'题本管理'}
const roles:Record<string,string>={employee:'员工',manager:'高级管理者',hr:'测评管理员',admin:'超级管理员'}
const banks=ref<Bank[]>([]), people=ref<Person[]>([]), bankId=ref(''), department=ref('')
const bank=computed(()=>banks.value.find(b=>b.id===bankId.value))
const visiblePeople=computed(()=>people.value.filter(p=>!department.value||p.department===department.value))
const audit=ref<Array<{id:number;actor:string;action:string;reference:string;detail:string;created_at:string}>>([])
const fault=ref(''),notice=ref(''),busy=ref(false), editing=ref(false), source=ref<Bank|undefined>(), roster=ref('')
const dimensions=computed(()=>[...new Set(bank.value?.items.map(q=>q.dimension)??[])])
function edit(copy:boolean){
  source.value=copy?bank.value:undefined
  editing.value=true
  notice.value=''
}
async function run(op:()=>Promise<void>){
  if(busy.value) return
  busy.value=true;fault.value='';notice.value=''
  try{await op()}catch(error){fault.value=(error as Error).message}
  finally{busy.value=false}
}
async function refresh(){
  if(['org','users'].includes(props.page)) people.value=await request<Person[]>('/people')
  if(props.page==='audit') audit.value=await request('/audit')
  if(['model','qbank'].includes(props.page)){
    banks.value=await request<Bank[]>('/banks')
    if(!banks.value.some(b=>b.id===bankId.value)) bankId.value=banks.value[0]?.id||''
  }
}
async function bankSaved(result:Bank){
  await run(async()=>{await refresh();bankId.value=result.id;editing.value=false;notice.value='新版题本已保存。'})
}
async function role(id:string,event:Event){
  const value=(event.target as HTMLSelectElement).value
  await run(async()=>{await request(`/people/${id}/role?role=${value}`,'PUT');await refresh();notice.value='人员权限已保存。'})
}
async function importRoster(sync:boolean){
  await run(async()=>{
    const result=await request<{imported:number}>(sync?'/organization/sync':'/organization/import','POST',sync?undefined:JSON.parse(roster.value))
    await refresh();notice.value=`已同步 ${result.imported} 条人员记录。`
  })
}
onMounted(()=>void run(refresh))
</script>
<template>
  <header class="page-head"><div><h1>{{names[page]||'系统设置'}}</h1></div>
    <div v-if="['qbank','model'].includes(page)&&!editing" class="actions">
      <button v-if="bank" class="btn" @click="edit(true)">{{page==='model'?'调整维度并保存新版本':'复制为新版本'}}</button>
      <button v-if="page==='qbank'" class="btn primary" @click="edit(false)">新建／导入题本</button>
    </div>
  </header>
  <div v-if="fault" class="alert warn" role="alert">{{fault}}</div><div v-if="notice" class="alert ok" role="status">{{notice}}</div>
  <template v-if="page==='qbank'||page==='model'">
    <div class="toolbar"><label>题本版本 <select v-model="bankId"><option value="">请选择</option><option v-for="b in banks" :key="b.id" :value="b.id">{{b.name}} V{{b.version}}</option></select></label></div>
    <QuestionBankEditor v-if="editing" :source="source" @saved="bankSaved" @cancel="editing=false"/>
    <section v-if="bank" class="card"><h3>{{bank.name}} V{{bank.version}}</h3>
      <div class="toolbar"><span class="tag blue" v-for="name in dimensions" :key="name">{{name}}</span></div>
      <div v-if="page==='qbank'" class="table-wrap"><table class="tbl"><thead><tr><th>编号</th><th>能力维度</th><th>题目</th><th>类型</th><th>角色题干</th></tr></thead><tbody><tr v-for="q in bank.items" :key="q.id"><td>{{q.id}}</td><td>{{q.dimension}}</td><td>{{q.prompt}}</td><td>{{q.kind==='scale'?'等级题':'开放题'}}</td><td>{{Object.values(q.role_prompts).join('／')||'通用'}}</td></tr></tbody></table></div>
      <div v-else class="table-wrap"><table class="tbl"><thead><tr><th>能力维度</th><th>题目数量</th><th>题目编号</th></tr></thead>
        <tbody><tr v-for="dim in dimensions" :key="dim"><td>{{dim}}</td><td>{{bank.items.filter(q=>q.dimension===dim).length}}</td><td>{{bank.items.filter(q=>q.dimension===dim).map(q=>q.id).join('、')}}</td></tr></tbody></table></div>
    </section>
  </template>
  <template v-else-if="page==='org'||page==='users'">
    <section v-if="page==='org'&&user.role==='admin'" class="card">
      <h3>花名册同步</h3><button class="btn primary" :disabled="busy" @click="importRoster(true)">从配置接口同步</button>
      <details><summary>导入花名册 JSON</summary><textarea v-model="roster" rows="5" placeholder='[{"id":"E01","employee_no":"001","level":"主管","name":"示例","department":"生产部","manager_id":null}]'></textarea><button class="btn" :disabled="busy||!roster.trim()" @click="importRoster(false)">导入人员</button></details>
    </section>
    <section class="card"><h3>人员名册</h3><label>部门 <select v-model="department"><option value="">全部</option><option v-for="name in [...new Set(people.map(p=>p.department))]" :key="name">{{name}}</option></select></label>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>人员</th><th>OA ID</th><th>工号</th><th>职级</th><th>部门</th><th>直属上级</th><th>角色</th><th>状态</th></tr></thead><tbody>
        <tr v-for="p in visiblePeople" :key="p.id"><td>{{p.name}}</td><td>{{p.id}}</td><td>{{p.employee_no||'—'}}</td><td>{{p.level||'—'}}</td><td>{{p.department}}</td><td>{{people.find(x=>x.id===p.manager_id)?.name||'—'}}</td>
          <td><select v-if="page==='users'" :value="p.role" :disabled="p.id===user.id" :aria-label="p.name+'角色'" @change="role(p.id,$event)"><option v-for="(label,key) in roles" :key="key" :value="key">{{label}}</option></select><span v-else>{{roles[p.role]}}</span></td><td>{{p.active?'在职':'停用'}}</td></tr>
      </tbody></table></div>
    </section>
  </template>
  <section v-else-if="page==='audit'" class="card"><h3>最近操作</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>时间</th><th>操作者</th><th>操作</th><th>记录</th><th>说明</th></tr></thead><tbody><tr v-for="log in audit" :key="log.id"><td>{{log.created_at}}</td><td>{{log.actor}}</td><td>{{log.action}}</td><td>{{log.reference}}</td><td>{{log.detail}}</td></tr></tbody></table></div></section>
  <section v-else class="card"><h3>系统接入</h3><dl class="system-settings"><dt>运行环境</dt><dd>{{capabilities.demo?'演示模式':'正式模式'}}</dd><dt>泛微 SSO</dt><dd>{{capabilities.sso?'OIDC 已配置':'待配置'}}</dd><dt>OA 通知和组织同步</dt><dd>由服务端环境变量配置</dd><dt>超级管理员调分</dt><dd>业务规则待确认</dd></dl><a v-if="capabilities.demo" class="btn" href="/api/docs" target="_blank" rel="noopener">查看接口文档</a></section>
</template>
