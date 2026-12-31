import {logoHtml} from '../shared/brand.js'
import * as dom from '../shared/dom.js'
import { createLeaveGuards } from '../shared/navigationGuard.ts'
import { stateName } from '../shared/api.ts'
import { assessment } from '../assessment/assessment.js'
import { request, e, b, toast, link, options, card, tools, enc } from '../shared/forms.js'
import { plans } from '../workbench/development.js'
import { detail } from '../reports/actions.js'
import { overview } from '../projects/overview.js'
import { pageFor, sectionFor } from './routes.js'
import {frame} from './frame.js'
import {messages, tasks} from '../workbench/work.js'
import {summary, history, team, comparison, teamBox} from '../analysis/analysis.js'
import {projectDetail} from '../projects/detail.js'

const roles={employee:'员工', manager:'上级', hr:'测评管理员', admin:'超级管理员'}
const names={inbox:'消息提醒',tasks:'我的测评任务',reports:'报告汇总',history:'历史对比',idp:'反馈与IDP',compare:'对比分析',
  corrections:'问卷与评分',
  team:'下属测评结果',projects:'项目总览',relations:'评价关系',progress:'进度看板',scores:'异常答卷',notify:'通知与提醒',
  users:'用户与权限',people:'组织与人员',settings:'系统设置',audit:'审计日志',deliveries:'消息投递',model:'能力模型',
  qbank:'题本管理',talent:'九宫格配置',archives:'外部报告归档',export:'数据导出',import:'数据导入',changes:'待确认事项',
  templates:'报告模板',jobs:'报告生成记录',rules:'授权对象与提醒设置',me:'我的',todo:'指定评价人','rel-hr':'关系审核',
  'my-report':'报告详情',survey:'参与测评',accounts:'账号管理',password:'修改密码'}
const sections = {
  corrections: async ctx => (await import('../corrections/index.js')).corrections(ctx),
  management: async ctx => (await import('../management/index.js')).manage(ctx),
  catalog: async ctx => (await import('../catalog/index.js')).catalogPage(ctx),
  operations: async ctx => (await import('../operations/index.js')).operations(ctx),
  administration: async ctx => (await import('../administration/index.js')).administration(ctx),
}

async function render(ctx, section) {
  const {page, project, staff} = ctx
  if (section === 'accounts') return (await import('../internal/accounts.js')).accountsPage(ctx)
  if (section === 'password') return (await import('../internal/login.js')).passwordPage(ctx)
  if (!section) throw new Error('当前账号无权访问此页面或链接已失效。')
  if (section === 'shared') {
    const views = {inbox: messages, tasks: assessment, reports: summary, idp: plans, history,
      team, compare: comparison, talent: teamBox, projects: project ? projectDetail : overview}
    return views[page](ctx)
  }
  if (sections[section]) return sections[section](ctx)
  const participation = {todo: assessment, survey: assessment, 'rel-hr': assessment, 'my-report': detail, me: mine}
  if (section === 'details') {
    const {desktopDetail} = await import('../details/index.js')
    return desktopDetail(ctx, participation[page])
  }
  if (Object.hasOwn(participation, page)) return participation[page](ctx)
  if (staff) return (await import('../mobile/index.js')).render(ctx)
}

function action(name, fn) {
  dom.on(name,async(value,el)=>{
    if(el.disabled) return
    el.disabled=true
    try { await fn(value,el) }
    catch(error) {
      if(error.status===401) location.reload()
      else toast(error.message,'err')
    } finally { el.disabled=el.getAttribute('aria-disabled')==='true' }
  })
}
function grid(headers,rows) {
  const header = headers.map(label => `<th>${e(label)}</th>`).join('')
  const body = rows.map(row => '<tr>' + row.map((cell, index) =>
    `<td data-label="${e(headers[index])}">${cell ?? ''}</td>`).join('') + '</tr>').join('')
  const empty = `<tr><td colspan="${headers.length}"><div class="empty">暂无数据</div></td></tr>`
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr>${header}</tr></thead><tbody>${body || empty}</tbody></table></div>`
}
function logo(brand,white=false,compact=false) {
  const height=compact?17:white?26:34
  if(!brand.logo)return logoHtml(height,white)
  return `<span class="brand-logo${white?' on-dark':''}"><img height="${compact?height:brand.height}" src="${e(brand.logo)}" alt="${e(brand.name)}"></span>`
}
async function login({root,brand,productName,flags,accounts,mobile,query,ticket,user}) {
  const target=new URLSearchParams()
  for(const key of ['page','id','project','pdf']) if(query.has(key)) target.set(key,query.get(key))
  document.title='登录 · '+productName+' · '+brand.name
  root.className='platform'
  if(flags.internal){
    const {internalLogin}=await import('../internal/login.js')
    return internalLogin({root,brand,productName,mark:logo(brand),mobile,target,ticket,user})
  }
  if(!mobile){
    const {desktopLogin}=await import('../details/login.js')
    desktopLogin({root,brand,mark:logo(brand),flags,accounts,roles,target})
  }else root.innerHTML=`<main class="login-wrap"><div class="login-card">
    <div class="brand-top">${logo(brand)}</div><h1>${e(brand.name)} · 移动端</h1>
    <div class="sub">企业内部管理者发展诊断平台</div>
    ${flags.sso?b('通过泛微 OA 登录','sso',null,'primary'):flags.demo?'':'<p>企业登录尚未配置，请联系管理员。</p>'}
    ${flags.demo?`<div class="roles"><p>选择联调账号 · 数据保存到本机测试库</p>
      <div class="acct-list">${accounts.map(u=>`<button class="acct" data-act="signin" data-arg="${e(u.id)}">
        <b>${e(u.name)}</b><span>${e(u.department)}</span><em>${e(roles[u.role])}</em></button>`).join('')}</div></div>`:''}
    <a href="./?${e(target)}">切换至电脑端</a>
    ${flags.demo?' · <a href="?preview=1" target="_blank" rel="noopener">对照原型</a>':''}
  </div></main>`
  if(flags.sso) action('sso',()=>{
    if(mobile){sessionStorage.setItem('oa-mobile','1');target.set('device','mobile')}
    else sessionStorage.removeItem('oa-mobile')
    location.assign('/api/auth/sso/start?'+target)
  })
  if(flags.demo) action('signin',async id=>{await request('/auth/demo/'+enc(id),'POST');location.reload()})
}
function mine({user,accounts,flags}) {
  return card(e(user.name),`<p>${e(user.department)} · ${e(roles[user.role])}</p>`+
    (user.role==='admin'?tools(link('项目总览','projects'),link('问卷与评分','corrections')):'')+
    tools(link('报告汇总','reports'),link('历史对比','history'),link('反馈与IDP','idp'),
      user.role==='manager'?link('下属测评结果','team'):'','<a href="./">电脑端</a>'))+
    card('账号',tools(flags.internal && user.role==='admin'?link('账号管理','accounts')+link('题本管理','qbank'):'',
      flags.internal&&!user.oa?link('修改密码','password'):'',switcher(flags,accounts,user),b('退出登录','logout')))
}
function switcher(flags,accounts,user){
  return flags.demo?`<label class="role-switch">切换账号 <select id="switchUser">${options(accounts.map(u=>[u.id,u.name+'（'+roles[u.role]+'）']),user.id)}</select></label>`:''
}
export async function start(env){
  const {user,brand,productName,root,flags,accounts,mobile,query}=env
  if(flags.internal) Object.assign(window.BRAND,{name:productName,defaultName:productName})
  if(!user||(flags.internal&&env.ticket))return login(env)
  const staff=['hr','admin'].includes(user.role)
  const admin=user.role==='admin'
  const id=query.get('id')||'',project=query.get('project')||''
  const page = flags.internal && admin && !query.get('page') ? 'accounts' : pageFor(query, user.role, mobile)
  const section = flags.internal && admin && page==='accounts' ? 'accounts'
    : flags.internal && !user.oa && page==='password' ? 'password' : sectionFor(page, user.role, mobile)
  const labels={...names,...(staff?{reports:'报告管理',team:'部门/团队结果'}:{})}
  if (user.role === 'manager') labels.talent = '团队九宫格'
  if (!mobile && page === 'rules') labels.rules = '报告授权设置'
  if (!mobile && page === 'templates') labels.templates = '报告模板与 AI 提示词'
  if (section !== 'mobile') labels.tasks = '测评任务'
  const groups=admin?[['工作台','inbox','tasks'],['测评项目管理','projects','corrections','relations'],
    ['系统管理','users','people','changes','audit','settings']]:[
    ['工作台','inbox','tasks'],
    ...(!staff?[['我的报告','reports','history','idp']]:[]),
    ...(user.role==='manager'?[['团队','team','compare','talent']]:[]),
    ...(staff?[
      ['测评项目管理','projects','relations','progress','scores','reports','notify'],
      ['测评结果分析','team','compare'],
      ['数据与配置','export','import','talent','model','qbank','people'],
      ['系统','audit','settings']]:[])
  ]
  if(flags.internal&&admin){
    groups[2].splice(1,0,'accounts')
    groups.push(['数据与配置','model','qbank'])
  }
  if(user.oa===false)groups[0]=groups[0].filter(key=>key!=='tasks')
  const guards=createLeaveGuards()
  function protect(event){if(!guards.allow()){event.preventDefault();event.returnValue=true}}
  window.addEventListener('beforeunload',protect)
  async function leave(path){
    if(!guards.allow()&&!confirm('还有尚未保存的内容，确定离开？'))return
    await request(path,'POST')
    window.removeEventListener('beforeunload',protect)
    location.replace(location.pathname)
  }
  action('logout',()=>leave('/auth/logout'))
  document.title=(Object.hasOwn(labels,page)?labels[page]:'工作台')+' · '+productName+' · '+brand.name
  root.className='connected live'
  const tab=['inbox','me','reports','history','my-report','idp','team'].includes(page)?(page==='inbox'?'inbox':'me'):'tasks'
  if(section !== 'mobile')frame(env,{page:section ? page : 'unavailable',groups,labels,staff,role:roles[user.role],brand:logo(brand),switcher:switcher(flags,accounts,user)})
  else root.innerHTML=`<div class="phone"><header class="ph-head">
    ${!['inbox','tasks','me'].includes(page)?link('‹',tab,'','','mback'):logo(brand,true,true)}
    <b>${e(labels[page]||'测评')}</b><small>${e(user.name)} · ${e(roles[user.role])}</small></header>
    <main class="ph-body" id="m-body"></main>
    <nav class="tabbar">${['inbox','tasks','me'].map((k,i)=>link(['消息','任务','我的'][i],k,'','',tab===k?'on':'')).join('')}</nav></div>`
  const main=root.querySelector('main')
  main.dataset.view=page
  main.textContent='正在读取数据…'
  const ctx={...env,page,project,id,main,action,link,staff,roles,guards,grid,status:v=>e(stateName[v]||v)}
  ctx.renderTasks=payload=>tasks(ctx,payload)
  try{
    if(page==='reports' && query.has('pdf')){
      main.innerHTML = await (await import('../reports/manual.js')).personalPDFs(ctx)
    }else{
      main.innerHTML = await render(ctx, section)
      if(page==='reports' && staff){
        const params=new URLSearchParams(query)
        params.set('pdf','1')
        main.insertAdjacentHTML('afterbegin',`<div class="s-tools"><a class="btn primary" href="?${e(params)}">上传与授权个人 PDF</a></div>`)
      }
    }
    ctx.mounted?.()
  }catch(err){
    if(err.status===401)return location.replace(location.pathname)
    main.innerHTML=dom.alert('err',e(err.message))+tools(link('返回工作台','inbox'),b('重新读取','retryPage'))
    action('retryPage',()=>location.reload())
  }
  const select=document.getElementById('switchUser')
  if(select)select.onchange=async()=>{
    try{await leave('/auth/demo/'+enc(select.value))}catch(err){toast(err.message,'err')}
    select.value=user.id
  }
}
