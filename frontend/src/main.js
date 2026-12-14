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
    document.title += ' · 乙方原型预览'
    await load(mobile ? ['logo', 'data', 'core', 'views-mobile'] : [
      'logo', 'data', 'data-compare', 'data-history', 'data-talent', 'core',
      'views-workbench', 'views-employee', 'views-relation', 'views-hr',
      'views-report', 'views-compare', 'views-history', 'views-admin',
      'views-import', 'views-ninebox', 'app'
    ])
    return
  }
  // Only initialize the containers required by the vendor's UI helpers.
  window.DB = { ANSWERS: {}, RELATIONS: [], REPORTS: [], ANOMALIES: [],
    AUDIT: [], NOTIFY_LOGS: [], EXPORT_LOGS: [], USERS: [], ACCOUNTS: [], TASKS: [] }
  await load(['logo', 'core'])
  window.App.S.ident = ''
  const { login, workspace } = await import('./platform.js')
  let user
  try {
    user = await request('/auth/me')
  } catch (error) {
    if (!(error instanceof RequestError && error.status === 401)) throw error
  }
  if (!user) return login(flags, mobile, query)
  if (!mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    location.replace('/mobile.html' + location.search)
    return
  }
  return workspace(user, flags, mobile, query)
}

root.textContent = '正在连接测评系统…'
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法进入测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
