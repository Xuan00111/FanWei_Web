import '../reference/css/app.css'
import './app/platform.css'
import './app/workspace.css'
import {request} from './shared/api.ts'

const root = document.getElementById('app')
const mobile = document.body.dataset.device === 'mobile'
async function boot() {
  const invitation = new URLSearchParams(location.hash.slice(1))
  const ticket = ['activate','reset','verify'].includes(invitation.get('account')) && invitation.get('code')
    ? {purpose:invitation.get('account'), code:invitation.get('code')} : null
  if (ticket) history.replaceState(null,'',location.pathname+location.search)
  const flags = await request('/auth/capabilities', 'GET', undefined, {timeoutMs: 12000})
  if (import.meta.env.MODE === 'internal' && (!flags.internal || flags.demo || flags.sso)) {
    throw Error('站点配置与内部版不一致，请联系管理员')
  }
  const productName = flags.internal && !mobile ? 'STAL 360' : 'Sendex 360'
  if (!mobile) document.title = productName + ' · 人才测评系统'
  if (import.meta.env.MODE !== 'internal' && flags.demo === true && new URLSearchParams(location.search).get('preview') === '1') {
    const {preview} = await import('./app/prototypePreview.js')
    return preview(mobile)
  }
  const user = await request('/auth/me').catch(e => { if (e.status !== 401) throw e })
  if (user && mobile) sessionStorage.removeItem('oa-mobile')
  if (user && !flags.internal && !mobile && sessionStorage.getItem('oa-mobile') === '1') {
    sessionStorage.removeItem('oa-mobile')
    return location.replace('./mobile.html' + location.search)
  }
  const [brand, {start}, accounts] = await Promise.all([
    request('/branding'), import('./app/shell.js'), flags.demo ? request('/auth/demo-users') : [],
  ])
  if (flags.internal && mobile && window.BRAND) {
    const {default: internalLogo}=await import('./internal/sendex.svg')
    Object.assign(window.BRAND,{logo:internalLogo,defaultLogo:internalLogo,name:productName})
  } else if (flags.internal && window.BRAND) {
    Object.assign(window.BRAND,{name:productName,defaultName:productName})
  }
  await start({root, mobile, flags, user, accounts, brand, productName, ticket, query: new URLSearchParams(location.search)})
}
boot().catch(error => {
  root.innerHTML = '<div class="login-wrap"><div class="login-card"><h2>暂时无法连接测评系统</h2><p role="alert"></p><button class="btn primary">重新连接</button></div></div>'
  root.querySelector('p').textContent = error.message
  root.querySelector('button').onclick = () => location.reload()
})
