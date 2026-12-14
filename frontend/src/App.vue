<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref } from 'vue'
import { request } from './api'
import type { Capabilities, Person } from './api'
import Assessments from './views/Assessments.vue'
import Surveys from './views/Surveys.vue'
import Reports from './views/Reports.vue'
import Talent from './views/Talent.vue'
import Administration from './views/Administration.vue'
import { createLeaveGuards, leaveGuardKey } from './navigationGuard'

type Group = {name:string; links:Array<[string,string]>}
const my: Group = {name:'我的测评',links:[['todo','我的待办'],['survey','问卷作答'],['mobile','移动端作答'],['my-eval','我的测评'],['my-report','我的报告'],['history','历史对比']]}
const menus: Record<string,Group[]> = {
  employee:[my],
  manager:[my,{name:'团队',links:[['assign-list','待指定评价人'],['team-report','下属报告'],['team-result','下属测评结果'],['team-grid','团队九宫格'],['compare','对比分析']]}],
  hr:[{name:'测评组织',links:[['project','测评项目'],['rel-hr','评价关系'],['progress','进度看板'],['notify','通知与提醒']]},
    {name:'结果与报告',links:[['scoring','计分与结果'],['report-list','报告管理'],['team-result','部门／团队结果'],['compare','对比分析'],['history','历史对比']]},
    {name:'数据与配置',links:[['import','数据导入'],['ninebox','九宫格配置']]},
    {name:'基础配置',links:[['model','能力模型'],['qbank','题本管理'],['org','组织与人员']]},
    {name:'系统',links:[['audit','审计日志'],['settings','系统设置']]}],
  admin:[{name:'系统管理',links:[['users','用户与权限'],['org','组织与人员'],['audit','审计日志'],['settings','系统设置']]},
    {name:'数据与配置',links:[['import','数据导入'],['ninebox','九宫格配置']]},
    {name:'测评管理',links:[['project','测评项目'],['scoring','计分与结果'],['report-list','报告管理']]}],
}
const roles: Record<string,string> = {employee:'员工',manager:'高级管理者',hr:'测评管理员',admin:'超级管理员'}
const user = ref<Person|null>(null), demoUsers = ref<Person[]>([]), capabilities = ref<Capabilities>({demo:false,sso:false})
const page = ref(''), detail = ref(''), fault = ref(''), loading = ref(true)
const links = computed(() => user.value ? (menus[user.value.role] ?? menus.employee) : [])
const assessmentPages = new Set(['project','rel-hr','assign-list','progress','notify','scoring'])
const surveyPages = new Set(['todo','survey','mobile','my-eval'])
const reportPages = new Set(['report-list','my-report','team-report','team-result','compare','history'])
const deepLinks = new Set(['survey','my-report'])
const ssoLink = computed(()=>'/api/auth/sso/start'+location.search)
const leaveGuards = createLeaveGuards()
provide(leaveGuardKey, leaveGuards.register)
const identityBusy = ref(false)
let acceptedUrl = location.href
let acceptedIndex = Number.isInteger(history.state?.fanweiIndex) ? history.state.fanweiIndex as number : 0
let restoringLocation = false
history.replaceState({...history.state, fanweiIndex: acceptedIndex}, '', location.href)
function readLocation() {
  const query = new URLSearchParams(location.search)
  const [route,id] = location.hash.slice(1).split('/')
  const permitted = links.value.flatMap(g => g.links.map(([url]) => url))
  let wanted = route || query.get('page') || ''
  const staff = user.value?.role === 'hr' || user.value?.role === 'admin'
  if (staff && wanted === 'todo' && query.has('project')) wanted = 'rel-hr'
  const allowed = permitted.includes(wanted) || deepLinks.has(wanted) || (staff && wanted === 'rel-hr')
  page.value = allowed ? wanted : (permitted[0] ?? '')
  detail.value = id ? decodeURIComponent(id) : query.get('id') ?? ''
  acceptedUrl = location.href
  acceptedIndex = history.state?.fanweiIndex ?? acceptedIndex
}
function commitNavigation(route:string, id='') {
  history.pushState({fanweiIndex: acceptedIndex + 1}, '', `/${route ? '#' : ''}${route}${id ? '/' + encodeURIComponent(id) : ''}`)
  readLocation()
  window.scrollTo(0,0)
}
function go(route:string, id='') {
  if(identityBusy.value || restoringLocation || (route===page.value && id===detail.value)) return
  if(leaveGuards.allow()) commitNavigation(route,id)
}
function locationChanged() {
  if(restoringLocation) {
    if(location.href===acceptedUrl) restoringLocation=false
    return
  }
  if(location.href===acceptedUrl) return
  const nextIndex=history.state?.fanweiIndex
  if(identityBusy.value || !leaveGuards.allow()) {
    if(Number.isInteger(nextIndex) && nextIndex!==acceptedIndex) {
      restoringLocation=true
      history.go(acceptedIndex-nextIndex)
    } else history.replaceState({fanweiIndex:acceptedIndex},'',acceptedUrl)
    return
  }
  if(!Number.isInteger(nextIndex)) history.replaceState({...history.state,fanweiIndex:acceptedIndex+1},'',location.href)
  readLocation()
}
async function login(id:string) {
  try {
    fault.value=''
    user.value=await request<Person>(`/auth/demo/${id}`,'POST')
    readLocation()
  } catch (error) { fault.value=(error as Error).message }
}
async function changeUser(event:Event) {
  const input=event.target as HTMLSelectElement, id=input.value
  input.value=user.value?.id||''
  if(identityBusy.value || !leaveGuards.allow()) return
  identityBusy.value=true
  try {
    await request('/auth/logout','POST')
    user.value=null
    history.replaceState({fanweiIndex:acceptedIndex},'','/')
    await login(id)
  } catch(error) { fault.value=(error as Error).message }
  finally { identityBusy.value=false }
}
async function logout() {
  if(identityBusy.value || !leaveGuards.allow()) return
  identityBusy.value=true
  try { await request('/auth/logout','POST'); user.value=null; commitNavigation('') }
  catch (error) { fault.value=(error as Error).message }
  finally { identityBusy.value=false }
}
onMounted(async () => {
  try {
    capabilities.value=await request<Capabilities>('/auth/capabilities')
    if(capabilities.value.demo) demoUsers.value=await request<Person[]>('/auth/demo-users')
    try { user.value=await request<Person>('/auth/me') } catch { user.value=null }
    readLocation()
  } catch (error) { fault.value=(error as Error).message }
  finally { loading.value=false }
  window.addEventListener('popstate',locationChanged)
  window.addEventListener('hashchange',locationChanged)
})
onBeforeUnmount(()=>{
  window.removeEventListener('popstate',locationChanged)
  window.removeEventListener('hashchange',locationChanged)
})
</script>

<template>
  <main v-if="!user" class="login-wrap">
    <section class="login-card">
      <h2>360° 人才测评系统</h2>
      <p class="sub">企业内部管理者发展诊断平台</p>
      <p v-if="loading">正在连接平台…</p>
      <div v-if="fault" class="alert err" role="alert">{{ fault }}</div>
      <a v-if="!loading && capabilities.sso" class="btn primary" :href="ssoLink">通过泛微 OA 登录</a>
      <div v-if="!loading && capabilities.demo" class="roles">
        <p>选择演示身份</p>
        <div class="demo-accounts">
          <button v-for="account in demoUsers" :key="account.id" class="btn" @click="login(account.id)">
            {{ account.name }} <span class="dim">{{ roles[account.role] }}</span>
          </button>
        </div>
      </div>
      <p v-else-if="!capabilities.sso && !loading && !fault" class="alert warn">泛微登录尚未配置，请联系管理员。</p>
    </section>
  </main>
  <template v-else>
    <header class="topbar">
      <div class="logo">360° 人才测评系统 <span v-if="capabilities.demo">演示环境</span></div>
      <div class="right">
        <label v-if="capabilities.demo" class="demo-switch">切换身份 <select :value="user.id" :disabled="identityBusy" @change="changeUser"><option v-for="account in demoUsers" :key="account.id" :value="account.id">{{ account.name }} · {{ roles[account.role] }}</option></select></label>
        <span class="me">{{ user.name }} · {{ roles[user.role] }}</span>
        <button class="btn sm" :disabled="identityBusy" @click="logout">退出</button>
      </div>
    </header>
    <div class="layout">
      <nav class="sidebar" aria-label="主菜单">
        <template v-for="group in links" :key="group.name">
          <div class="grp">{{ group.name }}</div>
          <a v-for="[url,label] in group.links" :key="url" :href="'#'+url" :class="{on:page===url}" :aria-current="page===url?'page':undefined" @click.prevent="go(url)">{{ label }}</a>
        </template>
      </nav>
      <main class="main">
        <div v-if="fault" class="alert err" role="alert">{{ fault }}</div>
        <Assessments v-if="assessmentPages.has(page)" :key="user.id+page" :page="page" :user="user"/>
        <Surveys v-else-if="surveyPages.has(page)" :key="user.id+page" :page="page" :detail="detail" @navigate="go"/>
        <Reports v-else-if="reportPages.has(page)" :key="user.id+page" :page="page" :detail="detail" :user="user"/>
        <Talent v-else-if="['import','ninebox','team-grid'].includes(page)" :key="user.id+page" :page="page" :detail="detail"/>
        <Administration v-else :key="user.id+page" :page="page" :user="user" :capabilities="capabilities"/>
      </main>
    </div>
  </template>
</template>
