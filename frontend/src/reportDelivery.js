import { operationKey } from './reportGrants.js'
import { reportReleasePayload } from './reportLogic.ts'
import { request } from './api.ts'
import { readerPanel } from './readerPlans.js'

export const outcomes = {
  report_grant_required:'请先在报告详情保存授权名单', grant_revision_conflict:'授权名单已变化，请刷新',
  revision_conflict:'报告已更新，请刷新', invalid_report_recipient:'授权对象已变化，请重新核对',
  queued:'已开放，通知排队中',already_sent:'已开放',not_confirmed:'未确认',not_open:'未到开放时间',unknown:'报告不存在'}

function localTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19)
}

export async function deliveryPanel({main,project,action,guards}, latest) {
  const {btn,esc,toast} = window.App
  const base = '/projects/'+encodeURIComponent(project)
  const config = await request(base)
  const initial = latest.filter(r=>r.project_id===project && r.status==='confirmed')
  const people = config.participants.map(p=>`<label><input type="checkbox" name="exception" value="${esc(p.id)}" ${p.manual_only?'checked':''}> ${esc(p.name)} · ${esc(p.department)}</label>`)
  let busy=false, dirty=false, uncertain=false
  guards.register(()=>!busy && !dirty)
  main.addEventListener('input',e=>{
    if(e.target.closest('#sendPolicy')) dirty=true
  })
  const field = name=>main.querySelector('#sendPolicy [name='+name+']')
  async function write(path,method,body) {
    busy=true
    const controls=main.querySelectorAll('#deliveryPanel input,#deliveryPanel select,#deliveryPanel button')
    controls.forEach(el=>el.disabled=true)
    try {
      return await request(base+path,method,body,{timeoutMs:15000,idempotencyKey:path==='/send'?operationKey():undefined})
    } catch(error) {
      if(error.status===0 || error.status===409 || error.status>=500) {
        uncertain=true
        main.querySelector('#deliveryResult').textContent='请刷新核对最新状态后再操作。'
      }
      throw error
    } finally {
      busy=false
      controls.forEach(el=>el.disabled=false)
    }
  }
  action('saveReportPolicy',async()=>{
    if(busy || uncertain || !dirty) return
    const mode=field('mode').value
    const open=field('open')
    if(!open.reportValidity()) return
    const manual_people=Array.from(main.querySelectorAll('[name=exception]:checked'),el=>el.value)
    const open_at=open.value?new Date(open.value).toISOString():null
    if(!confirm(`保存「${config.name}」的${mode==='auto'?'自动':'手动'}开放设置？`)) return
    await write('/send-policy','PUT',{mode,open_at,manual_people})
    dirty=false
    toast('发送设置已保存')
  })
  action('batchReports',async()=>{
    if(busy || uncertain) return
    if(dirty) throw new Error('请先保存发送设置')
    const selected=new Set(Array.from(main.querySelectorAll('[name=recipient]:checked'),el=>el.value))
    const list=initial.filter(r=>selected.has(r.id))
    if(!list.length || list.length>250) throw new Error('请选择 1 至 250 份已确认报告')
    if(!confirm(`开放「${config.name}」的 ${list.length} 份报告并通知已授权读者？\n${list.map(r=>r.subject+' V'+r.version).join('、')}`)) return
    const results=await write('/send','POST',reportReleasePayload(list))
    const labels=new Map(results.map(r=>[r.id,outcomes[r.status]]))
    window.alert(list.map(r=>r.subject+'：'+(labels.get(r.id)||'请核对状态')).join('\n'))
    location.reload()
  })
  const readers = await readerPanel({main, action, base, config, write, initial, ready() {
    if (dirty) throw new Error('请先保存发送设置并重新预览')
    if (uncertain) throw new Error('请刷新核对最新状态后再操作')
    return !busy
  }})
  return `<section id="deliveryPanel" class="card"><h3>${esc(config.name)}</h3>
    <details id="sendPolicy"><summary>报告发送设置</summary>
      <div class="tools"><select aria-label="发送模式" name="mode"><option value="manual">手动开放</option>
      <option value="auto" ${config.send_mode==='auto'?'selected':''}>自动开放</option></select>
      <label>开放时间 <input type="datetime-local" step="1" name="open" value="${localTime(config.open_at)}"></label></div>
      <p>仅手动发送</p><div class="tools">${people.join(' ')}</div>
      ${btn('保存发送设置','saveReportPolicy')}</details>
    ${readers}
    ${initial.length?`<details><summary>批量开放（已确认 ${initial.length} 份）</summary><div class="tools">${initial.map(r=>
      `<label><input name="recipient" type="checkbox" value="${esc(r.id)}"> ${esc(r.subject)} · ${esc(r.department)} V${esc(r.version)} · 拟授权 ${esc(r.recipient_count || 0)} 人</label>`).join(' ')}</div>
      ${btn('开放选中报告','batchReports',null,'primary')}</details>`:''}
    <p role="status" id="deliveryResult"></p></section>`
}
