import { grantPanel, operationKey } from './reportGrants.js'
import { deliveryPanel, outcomes } from './reportDelivery.js'
import { performance } from './performance.js'
import { request } from './api.ts'
import { reportReleasePayload, textLabels, latestReports, latestPublished, difference, contentChanged, applyReportAction } from './reportLogic.ts'
import { reportRadar } from './reportRadar.js'
import './reports.css'

const call = (path, method, body, idempotencyKey) => request(path, method, body, { timeoutMs: 15000, idempotencyKey })
const fmt = n => Number.isFinite(n) ? n.toFixed(2) : '—'
const transitions = {
  draft: ['提交审核', 'review'], review: ['审核通过', 'approve'],
  customer: ['确认客户已同意', 'confirm'], confirmed: ['开放报告并通知', 'send']
}

async function listReports(ctx) {
  const { main, project, staff, grid, status, link } = ctx
  const { esc } = window.App
  const all = await call('/reports' + (project ? '?project=' + encodeURIComponent(project) : ''))
  const visible = staff ? all : all.filter(r => r.status === 'published')
  const latest = staff ? latestReports(visible) : latestPublished(visible)
  const panel = staff && project && (!latest.length || latest.some(r=>r.access?.can_manage_delivery!==false)) ? await deliveryPanel(ctx,latest) : ''
  const options = entries => Array.from(entries, ([key, label]) =>
    `<option value="${esc(key)}">${esc(label)}</option>`).join('')
  function rows(pid = '', query = '', state = '', history = false) {
    const filtered = (history ? visible : latest).filter(r =>
      (!pid || r.project_id === pid) && (!state || r.status === state) &&
      [r.subject, r.department].some(t => (t || '').includes(query)))
    if (!filtered.length) return '<p>暂无符合条件的报告</p>'
    return grid(['测评项目','被评人','部门','版本','报告状态', ...(staff ? ['生成来源','通知'] : []),'操作'],
      filtered.map(r => [esc(r.project), esc(r.subject), esc(r.department), 'V' + esc(r.version), status(r.status),
        ...(staff ? [esc(({ai:'AI',template:'模板',template_fallback:'降级模板'})[r.source] || '—'), status(r.notification_status || '—')] : []),
        link('查看报告', 'my-report', r.id) + (staff && !project && r.access?.can_manage_delivery!==false ? ' · '+link('发送管理','reports','',r.project_id) : '')]))
  }
  main.addEventListener('input', event => {
    if (event.target.closest('#deliveryPanel')) return
    const field = name => main.querySelector('[name=' + name + ']')
    main.querySelector('#reportRows').innerHTML = rows(field('pid').value, field('search').value.trim(),
      field('state').value, field('history').checked)
  })
  return `${panel}<div class="card"><div class="tools">
    <select name="pid" aria-label="测评项目"><option value="">全部项目</option>${options(new Map(visible.map(r=>[r.project_id,r.project])))}</select>
    <input name="search" placeholder="姓名或部门" aria-label="姓名或部门">
    <select name="state" aria-label="报告状态"><option value="">全部状态</option>${options(new Map(visible.map(r=>[r.status,status(r.status)])))}</select>
    <label><input type="checkbox" name="history"> 显示历史版本</label></div>
    <div id="reportRows" class="report-scroll">${rows()}</div></div>`
}

function scores(score, grid) {
  const { CH, esc } = window.App
  const dims = Object.entries(score.dimensions || {})
  const weighted = !!score.weights || 'other_overall' in score
  const summary = weighted ? [['四组加权综合分',score.overall],['他评均分',score.other_overall]] : [['他评综合分',score.overall]]
  const metrics = summary.map(([title,n]) => `<div>${title}<b>${fmt(n)}</b></div>`).join('')
  const names = {self:'自评',up:'上级',peer:'平级',down:'下属'}
  const parts = Object.entries(score.weights || {}).map(([key,value]) => esc(names[key] || key) + ' ' + esc(value) + '%')
  const note = (weighted ? '每题按可用组的权重计算得分，各题的平均分为综合分。' +
      (parts.length ? '本次权重为' + parts.join('、') + '。' : '') : '') +
    (weighted ? '他评不含自评。每题先对有分数的他评组等权取平均，再将各题得分取平均。' : '他评综合分不含自评。')
  const missing = dims.filter(([,d]) => !Number.isFinite(d.other)).map(([name])=>esc(name))
  const missingText = missing.length ? '<p>' + missing.join('、') + '暂无他评分数，图中省略相应点。缺项不按零分计算。</p>' : ''
  const table = grid(['能力维度','自评','他评',...(weighted ? ['加权分'] : []),'自评 − 他评'], dims.map(([name,d])=>{
    const delta = difference(d.self,d.other)
    return [esc(name),fmt(d.self),fmt(d.other),...(weighted ? [fmt(d.weighted)] : []),
      (delta > 0 ? '+' : '') + fmt(delta)]
  }))
  let radar = ''
  if (dims.length >= 3 && dims.length <= 12) {
    const labels = dims.map(([name]) => name)
    const series = [{name:'自评',color:'#14796c',data:dims.map(([,d])=>d.self)},
      {name:'他评',color:'#335fc4',data:dims.map(([,d])=>d.other)}].filter(s=>s.data.some(Number.isFinite))
    if (series.length) radar = `<div class="report-radar">${reportRadar(labels,series,esc)}${CH.legend(series)}</div>`
  }
  return {metrics, note, details: dims.length ? `${missingText}<div class="report-dims">${radar}<div class="report-scroll">${table}</div></div>` : '暂无维度数据'}
}

export async function reports(ctx) {
  if (ctx.page === 'talent') return talent(ctx)
  if (ctx.page === 'reports') return listReports(ctx)
  const { esc, btn } = window.App
  const { id, staff, main, action, guards, grid, status, link } = ctx
  let r = ctx.selectedReport || await call('/reports/' + encodeURIComponent(id))
  const {metrics,note,details} = scores(r.score, grid)
  const next = staff && transitions[r.status]
  let busy = false
  const draft = () => Object.fromEntries(Object.keys(textLabels).map(k=>[k,main.querySelector('#report-'+k).value]))
  const dirty = () => next && contentChanged(r,draft())
  const text = key => next ?
    `<label>${textLabels[key]}<textarea id="report-${key}" rows="4" maxlength="4000">${esc(r.content[key] || '')}</textarea></label>` :
    `<p class="narrative">${esc(r.content[key]?.trim() || (key === 'feedback' ? '暂无开放题反馈' : '—'))}</p>`
  const grants = await grantPanel(ctx,r,()=>busy || dirty())
  let tools = ''
  if (next) {
    guards.register(()=>!busy && !dirty())
    tools = btn('保存修订','reportAction','save') + btn(next[0],'reportAction',next[1],'primary')
    if (r.status !== 'draft') tools += btn('退回草稿','reportAction','return')
    action('reportAction', async (op, el) => {
      if (busy) return
      if (grants.dirty()) throw new Error("请先保存授权名单或还原勾选")
      if (op === "send" && !r.recipient_count) throw new Error("请先选择读者并保存授权名单")
      const content = draft()
      for (const key of ['summary','strengths','development','actions']) {
        if (!content[key].trim()) throw new Error('请填写' + textLabels[key])
      }
      if (op === 'send' && dirty()) throw new Error('请先保存修订并重新审核')
      if (op === 'save' && !dirty()) return
      const reset = dirty() && r.status !== 'draft'
      if (!confirm(reset ? '修订后将退回草稿，需重新审核。确认保存？' :
        `确认对${r.subject}的第 ${r.version} 版报告执行「${el.textContent}」？`)) return
      busy = true
      const fields = main.querySelectorAll('textarea')
      fields.forEach(field=>field.readOnly=true)
      try {
        if (op === 'send') {
          const [result] = await call('/projects/' + encodeURIComponent(r.project_id) + '/send','POST',reportReleasePayload([r]), operationKey())
          if (result.status !== 'queued') throw new Error(outcomes[result.status] || '报告状态已变化，请刷新')
        } else {
          await applyReportAction(r,content,op,call,saved=>{ r = saved })
        }
        busy = false
        location.reload()
      } catch (error) {
        busy = false
        fields.forEach(field=>field.readOnly=false)
        if (error.status === 409 || error.status === 0 || error.status >= 500) {
          main.querySelector('#reportTools').innerHTML = '请先复制未保存的修订，再刷新核对报告状态。' + link('重新读取状态','my-report',id)
        }
        throw error
      }
    })
  }
  action('reportVersions', async () => {
    const list = await call('/reports?project=' + encodeURIComponent(r.project_id))
    main.querySelector('#reportVersions').innerHTML = list.filter(v=>v.project_id===r.project_id &&
      v.subject_id===r.subject_id && (staff || v.status==='published')).sort((a,b)=>b.version-a.version)
      .map(v=>v.id===id ? '当前 V'+esc(v.version) : link('V'+v.version,'my-report',v.id)).join(' · ')
  })
  if (ctx.reportLayout) return ctx.reportLayout({report:r,staff,metrics,note,details,text,tools,grants:grants.html,editable:!!next})
  return `<article class="d-report"><div class="card"><h3>${esc(r.project)} · ${esc(r.subject)}</h3>
    <div class="tools">${esc(r.department)} · V${esc(r.version)} · ${status(r.status)}
    ${staff ? ' · 通知：'+status(r.notification_status || '—') : ''}
    <span id="reportVersions">${btn('查看版本','reportVersions')}</span></div></div>
    <section class="card"><h3>一、总体结果</h3><div class="report-metrics">${metrics}</div><p class="report-note">${note}</p>${text('summary')}</section>
    <section class="card"><h3>二、能力项明细</h3>${details}</section>
    <section class="card"><h3>三、优势与待发展</h3>${next?'':'<b>优势</b>'}${text('strengths')}${next?'':'<b>待发展项</b>'}${text('development')}</section>
    <section class="card"><h3>四、开放题反馈</h3>${text('feedback')}</section>
    <section class="card"><h3>五、发展建议</h3>${text('actions')}</section>
    ${grants.html}<div id="reportTools" class="tools">${tools}</div></article>`
}

async function talent(ctx) {
  const { id, project, link, grid } = ctx
  const { esc } = window.App
  if (!project) {
    const list = await request('/projects')
    return grid(['选择项目'], list.map(p => [link(p.name, 'talent', '', p.id)]))
  }
  const query = '?project=' + encodeURIComponent(project)
  const boxes = await request('/talent/boxes')
  const links = boxes.map(b => link(b.name, 'talent', b.id, project)).join(' · ')
  if (!id) {
    const { sources } = await request('/talent/sources' + query)
    return performance(ctx, sources) + `<div class="card"><h3>九宫格</h3>${links || '暂无已授权九宫格'}</div>` +
      grid(['可用指标'], sources.map(s => [esc(s.name)]))
  }
  const data = await request('/talent/boxes/' + encodeURIComponent(id) + '/grid' + query)
  const cells = [6,7,8,3,4,5,0,1,2].map(i => {
    const names = data.rows.filter(row => row.cell === i).map(row => esc(row.name))
    return `<div class="card"><b>第 ${i + 1} 格</b><p>${names.join('、') || '无人'}</p></div>`
  })
  return `<div class="card">${links}<p>横轴 ${esc(data.x)} 从左到右由低到高，纵轴 ${esc(data.y)} 从下到上由低到高。</p>
    <p>缺少指标的人员暂不入格。无人表示该格没有符合条件的人员。</p></div>
    <div class="matrix">${cells.join('')}</div>` +
    grid(['姓名', '部门', esc(data.x), esc(data.y)], data.rows.map(r =>
      [esc(r.name), esc(r.department), esc(r.x ?? '—'), esc(r.y ?? '—')]))
}
