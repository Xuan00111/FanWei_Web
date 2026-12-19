import '../prototype-1217/css/app.css'
import '../src/platform.css'
import './style.css'
import './init.js'
import '../prototype-1217/js/logo.js'
import '../prototype-1217/js/core.js'
import {request} from '../src/api.ts'

const root = document.getElementById('app')
window.App.S.ident = ''
const mobile = document.body.dataset.device === 'mobile'
async function boot() {
  const [flags, brand, {start}] = await Promise.all([request('/auth/capabilities'), request('/branding'), import('./shell.js')])
  const [user, accounts] = await Promise.all([
    request('/auth/me').catch(e => { if (e.status !== 401) throw e }),
    flags.demo ? request('/auth/demo-users') : []
  ])
  if (user && !mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    return location.replace('/mobile.html' + location.search)
  }
  await start({root, mobile, flags, accounts, brand, user, query:new URLSearchParams(location.search)})
}
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法连接测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
