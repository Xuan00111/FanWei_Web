import * as dom from '../shared/dom.js'
import { request } from '../shared/api.ts'
import { describePreset, readerType } from './readerRules.js'

const states = {scheduled:'待执行',cancelled:'已取消',applied:'已写入拟授权',stale:'已失效，需重新核对',pending:'已写入拟授权'}
const dateText = value => new Date(value).toLocaleString('zh-CN', {hour12:false})

export async function readerPanel({main, action, base, config, write, ready, initial}) {
  if (!config.reader_rule) return ''
  const {btn, esc} = dom
  const plans = await request(base + '/reader-plans')
  const find = selector => main.querySelector(selector)
  const names = initial.map(r=>`<label><input name="planReport" type="checkbox" value="${esc(r.id)}">
    ${esc(r.subject)} · ${esc(r.department)} · V${esc(r.version)} · 已选 ${esc(r.recipient_count || 0)} 人</label>`)
  const jobList = plans.map(plan=>`<li>${esc(plan.subject)}（${esc(plan.subject_id)}）V${esc(plan.version)} ·
    ${esc(dateText(plan.at))} · ${esc(states[plan.status] || '请核对')}
    ${plan.status==='scheduled'?btn('取消定时授权','cancelReaders',plan.token,'sm'):''}</li>`)
  let accepted = []
  function clear() {
    accepted = []
    const output = find('#readerResult')
    if (output) output.textContent = ''
  }
  main.addEventListener('input', event => {
    if (event.target.matches('[name=planReport]') || event.target.closest('#sendPolicy')) clear()
  })
  action('cancelReaders', async token => {
    if (!ready() || !confirm('取消这份报告尚未执行的定时授权？')) return
    await write('/reader-plans/'+encodeURIComponent(token)+'/cancel','POST')
    location.reload()
  })
  action('previewReaders', async () => {
    if (!ready()) return
    clear()
    const report_ids = Array.from(main.querySelectorAll('[name=planReport]:checked'), el=>el.value)
    if (!report_ids.length || report_ids.length>250) throw new Error('请选择 1 至 250 份已确认报告')
    const list = await write('/reader-plans/preview','POST',{report_ids})
    accepted = list.filter(r=>r.snapshot && !r.issues.length)
    const rows = list.map(r=>`<li><b>${esc(r.subject || r.id)} ${r.version?'V'+esc(r.version):''}（${esc(r.subject_id || r.id)}）</b>
      <p>${r.issues.length ? '跳过 · '+esc(r.issues.join('、')) : r.readers.map(p=>
        esc(p.name)+'（'+esc(p.id)+' · '+readerType(p.type)+'）').join('、')}</p></li>`)
    const policy = accepted[0]
    const detail = policy?.mode==='auto' ? '自动开放，'+(policy.open_at ? dateText(policy.open_at)+' 起' : '满足条件后即可')+'发送通知' : '手动开放，仍需另行确认开放'
    find('#readerResult').innerHTML = `<ol>${rows.join('')}</ol>${accepted.length?`<p>可办理 ${accepted.length} 份，跳过 ${list.length-accepted.length} 份。${esc(detail)}。</p>
      <div class="tools"><label>拟授权时间（留空立即办理）<input name="planTime" type="datetime-local" step="1"></label>
      ${btn('确认拟授权','approveReaders',null,'primary')}</div>`:''}`
  })
  action('approveReaders', async () => {
    if (!ready() || !accepted.length) return
    const field = find('[name=planTime]')
    if (!field.reportValidity()) return
    const at = field.value ? new Date(field.value).toISOString() : null
    if (at && Date.parse(at) <= Date.now()) throw new Error('请选择未来时间')
    const warning = accepted[0].mode==='auto' ? '自动开放条件满足时将通知读者。' : '仍需手动开放。'
    if (!confirm(`${at ? dateText(at) : '立即'}为预览中可办理的 ${accepted.length} 份报告写入拟授权？${warning}`)) return
    const items = accepted.map(({id,snapshot})=>({id,snapshot}))
    const results = await write('/reader-plans','POST',{items,at})
    const byId = new Map(accepted.map(r=>[r.id,r.subject+' V'+r.version]))
    window.alert(results.map(r=>byId.get(r.id)+' · '+(states[r.status] || '请刷新核对')+(r.issues?.length ? ' · '+r.issues.join('、') : '')).join('\n'))
    clear()
    location.reload()
  })
  return `<details id="readerPlans"><summary>按预设批量或定时授权</summary>
    <p>${esc(describePreset(config.reader_rule))}</p>
    <p>仅处理已确认且没有授权记录的报告。采用核对时的组织关系，执行时如有变化请重新办理。手动例外请在详情逐份办理。</p>
    ${names.length ? `<div class="tools">${names.join(' ')}</div>${btn('逐份预览读者','previewReaders')}`:'<p>暂无待办的已确认报告</p>'}
    <div id="readerResult" aria-live="polite"></div>
    ${jobList.length?`<h4>各报告最近一次定时授权</h4><ul>${jobList.join('')}</ul>`:''}
  </details>`
}
