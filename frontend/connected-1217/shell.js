import { createLeaveGuards } from '../src/navigationGuard.ts'
import { stateName } from '../src/api.ts'
import { unreadCount } from '../src/inbox.js'
import { organization } from '../src/organization.js'
import { assessment } from '../src/assessment.js'
import { scoring } from '../src/scoring.js'
import { talent } from './talent.js'
import { request, e, b, toast, link, options, card, table, tools, pageHead, enc } from './ui.js'
import { settings, users, notify } from './admin.js'
import { plans, archives, changes } from './development.js'
import { compare, templates, detail, jobs, listing } from './results.js'
import { catalog, overview, progress, reviewRelations, rules, scores, inventory } from './projects.js'
import {frame} from './core/frame.js'
import {inCore,isManagement,isCatalog,isOperations,isAdministration,isDesktopDetail} from './core/routes.js'
import {messages, tasks} from './core/work.js'
import {summary, history, team, comparison, teamBox} from './core/analysis.js'
import {projectDetail} from './core/detail.js'

const roles={employee:'员工', manager:'上级', hr:'测评管理员', admin:'超级管理员'}
const names={inbox:'消息提醒',tasks:'我的测评任务',reports:'报告汇总',history:'历史对比',idp:'反馈与IDP',compare:'对比分析',
  team:'下属测评结果',projects:'项目总览',relations:'评价关系',progress:'进度看板',scores:'异常答卷',notify:'通知与提醒',
  users:'用户与权限',people:'组织与人员',settings:'系统设置',audit:'审计日志',deliveries:'消息投递',model:'能力模型',
  qbank:'题本管理',talent:'九宫格配置',archives:'外部报告归档',export:'数据导出',import:'数据导入',changes:'待确认事项',
  templates:'报告模板',jobs:'报告生成记录',rules:'读者与提醒设置',me:'我的',todo:'指定评价人','rel-hr':'关系审核',
  'my-report':'报告详情',survey:'参与测评'}
const aliases={workbench:'inbox',msg:'inbox',task:'tasks',project:'projects',anomaly:'scores','report-list':'reports',
  'team-result':'team','my-history':'history','score-adjust':'changes',org:'people',ninebox:'talent'}
function action(name, fn) {
  window.App.on(name,async(value,el)=>{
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
  const html=table(headers.map(label=>({label})),rows)
  if(document.body.dataset.device!=='mobile')return html
  const node=document.createElement('template')
  node.innerHTML=html
  for(const row of node.content.querySelector('tbody').rows)
    for(const cell of row.cells) if(cell.colSpan===1) cell.dataset.label=headers[cell.cellIndex]
  return node.innerHTML
}
function logo(brand,white=false,compact=false) {
  const height=compact?17:white?26:34
  if(!brand.logo)return window.logoHtml(height,white)
  return `<span class="brand-logo${white?' on-dark':''}"><img height="${compact?height:brand.height}" src="${e(brand.logo)}" alt="${e(brand.name)}"></span>`
}
async function login({root,brand,flags,accounts,mobile,query}) {
  const target=new URLSearchParams()
  for(const key of ['page','id','project']) if(query.has(key)) target.set(key,query.get(key))
  document.title='登录 · Sendex 360 · '+brand.name
  root.className='platform'
  if(!mobile){
    const {desktopLogin}=await import('./core/finish/login.js')
    desktopLogin({root,brand,mark:logo(brand),flags,accounts,roles,target,signIn:'signin'})
  }else root.innerHTML=`<main class="login-wrap"><div class="login-card">
    <div class="brand-top">${logo(brand)}</div><h1>${e(brand.name)}${mobile?' · 移动端':''}</h1>
    <div class="sub">企业内部管理者发展诊断平台</div>
    ${flags.sso?b('通过泛微 OA 登录','sso',null,'primary'):flags.demo?'':'<p>企业登录尚未配置，请联系管理员。</p>'}
    ${flags.demo?`<div class="roles"><p>选择联调账号 · 数据保存到本机测试库</p>
      <div class="acct-list">${accounts.map(u=>`<button class="acct" data-act="signin" data-arg="${e(u.id)}">
        <b>${e(u.name)}</b><span>${e(u.department)}</span><em>${e(roles[u.role])}</em></button>`).join('')}</div></div>`:''}
    <a href="${mobile?'/':'/mobile.html'}?${e(target)}">切换至${mobile?'电脑':'移动'}端</a>
    ${flags.demo?' · <a href="?preview=1" target="_blank" rel="noopener">对照原型</a>':''}
  </div></main>`
  if(flags.sso) action('sso',()=>{
    if(mobile)sessionStorage.setItem('oa-mobile','1')
    else sessionStorage.removeItem('oa-mobile')
    location.assign('/api/auth/sso/start?'+target)
  })
  if(flags.demo) action('signin',async id=>{await request('/auth/demo/'+enc(id),'POST');location.reload()})
}
function mine({user,accounts,flags}) {
  return card(e(user.name),`<p>${e(user.department)} · ${e(roles[user.role])}</p>`+
    tools(link('报告汇总','reports'),link('历史对比','history'),link('反馈与IDP','idp'),
      user.role==='manager'?link('下属测评结果','team'):'','<a href="/">电脑端</a>'))+
    card('账号',switcher(flags,accounts,user)+b('退出登录','logout'))
}
function switcher(flags,accounts,user){
  return flags.demo?`<label class="role-switch">切换账号 <select id="switchUser">${options(accounts.map(u=>[u.id,u.name+'（'+roles[u.role]+'）']),user.id)}</select></label>`:''
}
export async function start(env){
  const {user,brand,root,flags,accounts,mobile,query}=env
  if(!user)return login(env)
  const staff=['hr','admin'].includes(user.role)
  const admin=user.role==='admin'
  const id=query.get('id')||'',project=query.get('project')||''
  let page=query.get('page')||(!mobile&&admin?'users':'inbox')
  if(Object.hasOwn(aliases,page))page=aliases[page]
  if(page==='todo'&&!id)page='tasks'
  if(page==='my-report'&&!id)page='reports'
  if(page==='rel-hr'&&!id)page='relations'
  const labels={...names,...(staff?{reports:'报告管理',team:'部门/团队结果'}:{})}
  const designed=inCore(page,user.role,mobile)
  const management=isManagement(page,user.role,mobile)
  if(designed)labels.tasks='测评任务'
  const groups=admin?[['工作台','inbox','tasks','relations'],['系统管理','users','people','changes','audit','settings']]:[
    [designed?'工作台':'我的测评','inbox','tasks'],
    ...(!staff?[['我的报告','reports','history','idp']]:[]),
    ...(user.role==='manager'?[['团队','team','compare','talent']]:[]),
    ...(staff?[
      ['测评项目管理','projects','relations','progress','scores','reports','notify'],
      ['测评结果分析','team','compare'],
      ['数据与配置','export','import','talent','model','qbank','people'],
      ['系统','audit','settings']]:[])
  ]
  const views={inbox:messages,tasks:assessment,todo:assessment,survey:assessment,me:mine,reports:listing,
    'my-report':detail,idp:plans,history}
  if(staff||user.role==='manager')Object.assign(views,{compare:comparison,team})
  if(user.role==='manager'){views.talent=talent;labels.talent='团队九宫格'}
  if(staff)Object.assign(views,{projects:overview,relations:reviewRelations,progress,model:catalog,qbank:catalog,
    'rel-hr':assessment,scores,people:organization,deliveries:organization,audit:organization,users,
    notify,settings,rules,changes,talent,templates,archives,jobs,import:inventory,export:compare})
  if(designed){
    if(!staff)views.reports=summary
    if(user.role==='manager')views.talent=teamBox
    if(staff&&project)views.projects=projectDetail
  }
  if(management)views[page]=async ctx=>(await import('./core/manage/index.js')).manage(ctx)
  if(isCatalog(page,user.role,mobile))views[page]=async ctx=>(await import('./core/catalog/index.js')).catalogPage(ctx)
  if(isOperations(page,user.role,mobile))views[page]=async ctx=>(await import('./core/operations/index.js')).operations(ctx)
  if(isAdministration(page,user.role,mobile)){
    if(page==='rules')labels.rules='报告授权设置'
    views[page]=async ctx=>(await import('./core/admin/index.js')).administration(ctx)
  }
  if(isDesktopDetail(page,user.role,mobile)){
    if(page==='templates')labels.templates='报告模板与 AI 提示词'
    const original=views[page]
    views[page]=async ctx=>(await import('./core/finish/index.js')).desktopDetail(ctx,original)
  }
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
  document.title=(Object.hasOwn(labels,page)?labels[page]:'工作台')+' · Sendex 360 · '+brand.name
  root.className='connected live'
  const navigation=groups.map(([title,...items])=>`<div class="grp">${title}</div>`+
    items.map(k=>link(labels[k],k,'','',page===k?'on':'')).join('')).join('')
  const tab=['inbox','me','reports','history','my-report','idp','team'].includes(page)?(page==='inbox'?'inbox':'me'):'tasks'
  const badge=`<a data-inbox href="?page=inbox" class="bell">消息 <span class="badge">…</span></a>`
  if(designed)frame(env,{page,groups,labels,staff,role:roles[user.role],brand:logo(brand),switcher:switcher(flags,accounts,user)})
  else root.innerHTML=mobile?`<div class="phone"><header class="ph-head">
    ${!['inbox','tasks','me'].includes(page)?link('‹',tab,'','','mback'):logo(brand,true,true)}
    <b>${e(labels[page]||'测评')}</b><small>${e(user.name)} · ${e(roles[user.role])}</small></header>
    <main class="ph-body" id="m-body"></main>
    <nav class="tabbar">${['inbox','tasks','me'].map((k,i)=>link(['消息','任务','我的'][i],k,'','',tab===k?'on':'')).join('')}</nav></div>`:
    `<header class="topbar"><div class="logo">${logo(brand,true)}<span class="sys-name">${e(brand.name)}</span></div>
    <div class="right">${flags.demo?'<a class="demo-flag" href="?preview=1" target="_blank" rel="noopener">对照原型</a>':''}${badge}
      <a href="/mobile.html">移动端</a>${switcher(flags,accounts,user)}
      <div class="me"><span class="avatar">${e(user.name[0])}</span><span>${e(user.name)}<span class="me-role">${e(roles[user.role])}</span></span>
      <button class="logout" data-act="logout">退出</button></div></div></header>
    <div class="layout"><nav class="sidebar">${navigation}</nav><main class="main"></main></div>`
  const main=root.querySelector('main')
  main.dataset.view=page
  main.textContent='正在读取数据…'
  const ctx={...env,page,project,id,main,action,link,staff,roles,guards,grid,designed,live:true,status:v=>e(stateName[v]||v)}
  ctx.renderTasks=payload=>tasks(ctx,payload)
  if(!designed&&!mobile&&page!=='inbox')unreadCount(user).then(n=>{
    root.querySelector('[data-inbox] span').textContent=n
  }).catch(()=>{root.querySelector('[data-inbox] span').textContent='—'})
  try{
    if(!Object.hasOwn(views,page))throw new Error('当前账号无权访问此页面或链接已失效。')
    const html=await views[page](ctx)
    main.innerHTML=(designed||mobile?'':pageHead(labels[page]))+html
    ctx.mounted?.()
  }catch(err){
    if(err.status===401)return location.replace(location.pathname)
    main.innerHTML=window.App.alert('err',e(err.message))+tools(link('返回工作台','inbox'),b('重新读取','retryPage'))
    action('retryPage',()=>location.reload())
  }
  const select=document.getElementById('switchUser')
  if(select)select.onchange=async()=>{
    try{await leave('/auth/demo/'+enc(select.value))}catch(err){toast(err.message,'err')}
    select.value=user.id
  }
}
