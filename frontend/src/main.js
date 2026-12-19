import { desktopWorkspace } from '../connected-1217/core/routes.js'
import { request, RequestError } from './api.ts'
import './platform.css'

const mobile = document.body.dataset.device === 'mobile'
const query = new URLSearchParams(location.search)
const root = document.getElementById('app')

// The original scripts register on window, so load them in the vendor's order.
async function load(names) {
  for (const name of names) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = '/js/' + name + '.js'
      script.onload = resolve
      script.onerror = () => reject(new Error('页面资源加载失败'))
      document.head.append(script)
    })
  }
}

async function boot() {
  const flags = await request('/auth/capabilities', 'GET', undefined, { timeoutMs: 12000 })
  if (flags.demo === true && query.get('preview') === '1') {
    const { preview } = await import('./prototypePreview.js')
    return preview(mobile)
  }
  let user
  try {
    user = await request('/auth/me')
  } catch (error) {
    if (!(error instanceof RequestError && error.status === 401)) throw error
  }
  if (user && !mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    location.replace('/mobile.html' + location.search)
    return
  }
  const page = query.get('page') || 'tasks'
  if (!mobile && user?.id && desktopWorkspace(page, user.role)) {
    const { startWorkspace } = await import('../connected-1217/workspace.js')
    query.set('page', page)
    return startWorkspace({ root, mobile, query, user, flags })
  }
  // Only initialize the containers required by the vendor's UI helpers.
  window.DB = { ANSWERS: {}, RELATIONS: [], REPORTS: [], ANOMALIES: [],
    AUDIT: [], NOTIFY_LOGS: [], EXPORT_LOGS: [], USERS: [], ACCOUNTS: [], TASKS: [] }
  await load(['logo', 'core'])
  window.App.S.ident = ''
  const { login, workspace } = await import('./platform.js')
  if (!user) return login(flags, mobile, query)
  return workspace(user, flags, mobile, query)
}

root.textContent = '正在连接测评系统…'
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法进入测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
