import { request, stateName } from './api.ts'
import { createLeaveGuards } from './navigationGuard.ts'
import { organization } from './organization.js'
import { assessment } from './assessment.js'
import { scoring } from './scoring.js'
import { reports } from './reports.js'
import { inbox, updateBadge, unreadCount } from './inbox.js'

const { esc, on, toast, pageHead, table, alert } = window.App
const root = document.getElementById('app')
const roles = { employee: '员工', manager: '高级管理者', hr: '测评管理员', admin: '超级管理员' }
const guards = createLeaveGuards()

function action(name, handler) {
  on(name, async (value, el) => {
    if (el.disabled) return
    el.disabled = true
    try {
      await handler(value, el)
    } catch (error) {
      if (error.status === 401) location.reload()
      else toast(error.message, 'err')
    } finally {
      el.disabled = el.getAttribute('aria-disabled') === 'true'
    }
  })
}

export async function login(flags, mobile, query) {
  root.className = 'platform'
  document.title = '登录 · 360 人才测评'
  const demo = flags.demo === true
  const accounts = demo ? await request('/auth/demo-users') : []
  const target = new URLSearchParams()
  for (const key of ['page', 'id', 'project']) {
    if (query.has(key)) target.set(key, query.get(key))
  }
  if (!mobile) {
    const { desktopLogin } = await import('../connected-1217/core/finish/login.js')
    desktopLogin({root,brand:{name:'360人才测评系统'},mark:window.logoHtml(34,false),flags,accounts,roles,target,signIn:'demo'})
  } else root.innerHTML = `<main class="login-wrap"><div class="login-card">
    <div class="brand-top">${window.logoHtml(34, false)}</div>
    <h1>360人才测评系统${mobile ? ' · 移动端' : ''}</h1>
    <div class="sub">企业内部管理者发展诊断平台</div>
    ${flags.sso ? '<div class="alert info">通过泛微 OA 单点登录，系统会自动识别你的身份。</div><button class="btn primary" data-act="sso">通过泛微OA登录</button>'
      : alert('info', '泛微 OA 单点登录尚未配置，请联系平台管理员。')}
    ${demo ? `<div class="roles"><p>联调账号 · 操作将保存到演示数据库</p>
      <div class="acct-list">${accounts.map(u => `<button class="acct" data-act="demo" data-arg="${esc(u.id)}">
        <b>${esc(u.name)}</b><span>${esc(u.department)}</span><em>${esc(roles[u.role])}</em></button>`).join('')}</div>
      <p><a href="?preview=1">乙方原型预览（仅模拟，不保存）</a></p></div>` : ''}
    <a href="${mobile ? '/' : '/mobile.html'}?${esc(target)}">切换至${mobile ? '电脑' : '移动'}端</a>
  </div></main>`
  if (flags.sso) action('sso', () => {
    if (mobile) sessionStorage.setItem('oa-mobile', '1')
    else sessionStorage.removeItem('oa-mobile')
    location.assign('/api/auth/sso/start?' + target)
  })
  if (demo) action('demo', async id => {
    await request('/auth/demo/' + encodeURIComponent(id), 'POST')
    location.reload()
  })
}

export async function workspace(user, flags, mobile, query) {
  const staff = ['admin', 'hr'].includes(user.role)
  const menu = { tasks: '我的测评任务', reports: '测评报告' }
  if (staff) Object.assign(menu, { projects: '项目管理', scores: '异常与计分', talent: '人才盘点',
    people: '组织与权限', deliveries: '消息投递', audit: '操作日志' })
  const label = { ...menu, inbox: '个人消息', survey: '问卷作答', 'my-report': '报告详情',
    todo: '指定评价人', 'rel-hr': '关系审核' }
  const page = query.get('page') || 'tasks'
  document.title = (Object.hasOwn(label, page) ? label[page] : '工作台') + ' · 360 人才测评'
  const id = query.get('id') || ''
  const project = query.get('project') || ''
  const nav = Object.entries(menu).map(([key, title]) =>
    `<a href="?page=${key}" class="${page === key ? 'on' : ''}">${title}</a>`).join('')
  const hasMessages = user.permissions?.includes('messages.own')
  const messages = hasMessages ? `<a data-inbox href="?page=inbox" title="个人消息，数字为未读数">
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 9a6 6 0 0 1 12 0l2 5H2zM8 17q2 2 4 0"/></svg>消息 <span aria-live="polite">…</span></a>` : ''
  const who = `${esc(user.name)} · ${esc(roles[user.role])} <button class="logout" data-act="exit">退出</button>`
  const preview = flags.demo ? '<a class="demo-flag" href="?preview=1">联调中 · 查看原型</a>' : ''
  const brand = window.logoHtml(26, true)
  root.className = 'connected'
  root.innerHTML = mobile ? `<div class="phone"><header class="ph-head"><span>${who}</span>${messages}
    ${flags.demo ? '<a class="demo-flag" href="?preview=1">原型</a>' : ''}</header>
    <main class="ph-body"></main><nav class="tabbar">${nav}</nav></div>` :
    `<header class="topbar"><div class="logo">${brand}<span class="sys-name">360人才测评系统</span></div>
    <div class="right">${preview}${messages}<div class="me">${who}</div></div></header>
    <div class="layout"><nav class="sidebar"><div class="grp">工作台</div>${nav}</nav><main class="main"></main></div>`
  const main = root.querySelector('main')
  main.dataset.view = page
  root.querySelector('.tabbar .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  main.textContent = '正在读取数据…'
  function beforeLeave(event) {
    if (!guards.allow()) {
      event.preventDefault()
      event.returnValue = true
    }
  }
  window.addEventListener('beforeunload', beforeLeave)
  action('exit', async () => {
    if (!guards.allow() && !confirm('尚有未保存的作答，确定退出？')) return
    await request('/auth/logout', 'POST')
    window.removeEventListener('beforeunload', beforeLeave)
    location.replace(location.pathname)
  })
  const ctx = {
    user, staff, roles, page, id, project, main, action, guards, mobile,
    status: value => esc(stateName[value] || value),
    grid: (headers, rows) => {
      const output = table(headers.map(label => ({ label })), rows)
      if (!mobile) return output
      const template = document.createElement('template')
      template.innerHTML = output
      for (const row of template.content.querySelector('tbody').rows) {
        for (const cell of row.cells) {
          if (cell.colSpan === 1) cell.dataset.label = headers[cell.cellIndex]
        }
      }
      return template.innerHTML
    },
    link: (title, page, id = '', project = '', style = '') =>
      `<a${style ? ' class="' + esc(style) + '"' : ''} href="?${esc(new URLSearchParams({ page, id, project }))}">${esc(title)}</a>`,
  }
  if (hasMessages && page !== 'inbox')
    unreadCount(user).then(updateBadge).catch(() => updateBadge(null))
  const views = { inbox, tasks: assessment, survey: assessment, todo: assessment,
    reports, 'my-report': reports }
  if (staff) Object.assign(views, { 'rel-hr': assessment, projects: assessment,
    scores: scoring, talent: reports, people: organization, deliveries: organization, audit: organization })
  try {
    if (!Object.hasOwn(views, page)) throw new Error('当前账号无权访问此页面或链接已失效。')
    main.innerHTML = pageHead(label[page]) + await views[page](ctx)
    ctx.mounted?.()
  } catch (error) {
    if (error.status === 401) return location.replace(location.pathname)
    action('retryPage', () => location.reload())
    main.innerHTML = alert('err', esc(error.message)) +
      '<div class="tools"><button class="btn" data-act="retryPage">重新读取</button><a href="?page=tasks">返回工作台</a></div>'
  }
}
