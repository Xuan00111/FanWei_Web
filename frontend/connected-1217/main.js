import {startWorkspace} from './workspace.js'
import {request} from '../src/api.ts'

const root = document.getElementById('app')
const mobile = document.body.dataset.device === 'mobile'
async function boot() {
  const flags = await request('/auth/capabilities')
  if (flags.demo && new URLSearchParams(location.search).get('preview') === '1') {
    const {preview} = await import('../src/prototypePreview.js')
    return preview(mobile)
  }
  const user = await request('/auth/me').catch(e => { if (e.status !== 401) throw e })
  if (user && !mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    return location.replace('/mobile.html' + location.search)
  }
  await startWorkspace({root, mobile, flags, user, query:new URLSearchParams(location.search)})
}
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法连接测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
