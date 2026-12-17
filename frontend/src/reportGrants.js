import { request } from './api.ts'
import { readerType } from './readerRules.js'

export function operationKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('')
}

export async function grantPanel({main, action, guards, status}, report, editing) {
  if (!report.access?.can_manage_grants) return {html:'', dirty:()=>false}
  const {esc, btn} = window.App
  const url = '/reports/' + encodeURIComponent(report.id) + '/grants'
  const data = await request(url)
  if (data.revision !== report.revision || data.grant_revision !== report.grant_revision)
    throw new Error('报告或授权名单刚刚发生变化，请刷新核对')
  const released = data.status === 'published'
  const grants = new Map(data.grants.map(g=>[g.recipient_id,g]))
  const people = new Map(data.candidates.map(p=>[p.id,p]))
  for (const g of grants.values()) {
    if (!people.has(g.recipient_id) && g.can_view)
      people.set(g.recipient_id,{id:g.recipient_id,name:g.name,active:false,type:g.recipient_type})
  }
  let saving=false, saved=false
  const changes = () => Array.from(main.querySelectorAll('#grantList input'))
    .filter(el=>el.checked !== Boolean(grants.get(el.value)?.can_view))
    .map(el=>({recipient_id:el.value,can_view:el.checked,can_download:false}))
  const dirty = ()=>saving || (!saved && changes().length>0)
  guards.register(()=>!dirty())
  action('saveGrants', async ()=>{
    if (editing()) throw new Error('请先处理报告正文的修改')
    const edits = changes()
    if (!edits.length) throw new Error('授权名单没有变化')
    const detail = edits.map(c=>(c.can_view?'允许':'撤销')+' · '+people.get(c.recipient_id).name+' ('+c.recipient_id+')')
    if (!confirm(['确认修改「'+report.subject+'」V'+report.version+' 的阅读权限？', ...detail,
      released?'保存后立即生效，新增读者将收到通知。':'如已满足自动开放条件，保存后可能立即发送。'].join('\n'))) return
    saving=true
    const controls = main.querySelectorAll('#grantList input')
    controls.forEach(el=>el.disabled=true)
    try {
      await request(url,'PATCH',{revision:data.revision,grant_revision:data.grant_revision,changes:edits},
        {idempotencyKey:operationKey(),timeoutMs:15000})
      saved=true
      location.reload()
    } catch (error) {
      main.querySelector('#grantMessage').textContent='保存未确认，请刷新后重新核对报告版本和授权名单。'
      throw error
    } finally {
      saving=false
      controls.forEach(el=>el.disabled=false)
    }
  })
  const rows = [...people.values()].map(p=>{
    const g=grants.get(p.id)
    const state = {pending:'拟授权',active:'已授权',revoked:'已撤销'}[g?.status] || '未授权'
    return `<label><input type="checkbox" value="${esc(p.id)}" ${g?.can_view?'checked':''}>
      <b>${esc(p.name)}</b> · ${readerType(p.type)} · ${esc(p.id)}
      <span>${p.active?state:'已不符合条件，请撤销'}${g?.status==='active'&&g.notification_status?' · '+status(g.notification_status):''}</span></label>`
  })
  return {dirty, html:`<section class="card" id="grantList">
    <h3>报告阅读授权</h3>
    <p>${released?'保存后立即生效。取消勾选可撤销阅读权限。':'先保存拟授权名单，再开放报告。自动开放项目满足条件后将自动发送。'}下载未开放。</p>
    ${rows.join('') || '<p>暂无符合条件的接收人</p>'}
    <div class="tools">${rows.length?btn('保存授权名单','saveGrants',null,'primary'):''}
      <span role="status" id="grantMessage">名单修订号 ${esc(data.grant_revision)}</span></div></section>`}
}
