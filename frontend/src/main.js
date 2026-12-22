import '../reference/css/app.css'
import './app/platform.css'
import './app/workspace.css'
import {request} from './shared/api.ts'

const root = document.getElementById('app')
const mobile = document.body.dataset.device === 'mobile'
async function boot() {
  const flags = await request('/auth/capabilities', 'GET', undefined, {timeoutMs: 12000})
  if (flags.demo === true && new URLSearchParams(location.search).get('preview') === '1') {
    const {preview} = await import('./app/prototypePreview.js')
    return preview(mobile)
  }
  const user = await request('/auth/me').catch(e => { if (e.status !== 401) throw e })
  if (user && mobile) sessionStorage.removeItem('oa-mobile')
  if (user && !mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    return location.replace('./mobile.html' + location.search)
  }
  const [brand, {start}, accounts] = await Promise.all([
    request('/branding'), import('./app/shell.js'), flags.demo ? request('/auth/demo-users') : [],
  ])
  await start({root, mobile, flags, user, accounts, brand, query: new URLSearchParams(location.search)})
}
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法连接测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
