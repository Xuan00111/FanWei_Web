import { performance } from './performance.js'
import { request } from './api.ts'
import { reportReleasePayload, textLabels } from './reportLogic.ts'

export async function reports(ctx) {
  const { esc, btn } = window.App
  const { page, id, staff, action, project, grid, link, status } = ctx
  if (page === 'talent') return talent(ctx)
  if (page === 'reports') {
    const list = await request('/reports' + (project ? '?project=' + encodeURIComponent(project) : ''))
    return grid(['测评项目', '被评人', '版本', '报告状态', '操作'], list.map(r => [
      esc(r.project), esc(r.subject), esc(r.version), status(r.status), link('查看报告', 'my-report', r.id)
    ]))
  }
  const path = '/reports/' + encodeURIComponent(id)
  const r = await request(path)
  const transitions = { draft: ['提交审核', 'review'], review: ['审核通过', 'approve'],
    customer: ['确认客户已同意', 'confirm'], confirmed: ['开放报告并通知', 'send'] }
  const next = transitions[r.status]
  let tools = ''
  if (staff && next) {
    tools = btn(next[0], 'reportAction', next[1], 'primary')
    if (r.status !== 'draft') tools += btn('退回草稿', 'reportAction', 'return')
    action('reportAction', async (op, el) => {
      if (!confirm(`确认对${r.subject}的第 ${r.version} 版报告执行「${el.textContent}」？`)) return
      if (op === 'send') {
        const [result] = await request('/projects/' + encodeURIComponent(r.project_id) + '/send', 'POST', reportReleasePayload([r]), { idempotencyKey: 'send-' + id + '-' + r.revision })
        if (result.status !== 'queued') throw new Error(result.status === 'not_open' ? '尚未到开放时间' : '报告版本或状态已变化，请刷新后重新确认')
      } else await request(path + '/' + op + '?revision=' + r.revision, 'POST')
      location.reload()
    })
  }
  return `<div class="card"><h3>${esc(r.project)} · ${esc(r.subject)}</h3>
    <p>第 ${esc(r.version)} 版 · ${status(r.status)} · 四组加权分 ${esc(r.score.overall ?? '—')} · 他评均分 ${esc(r.score.other_overall ?? '—')}</p>
    ${tools}</div>` + Object.entries(textLabels).map(([key, name]) =>
    `<div class="card"><h3>${name}</h3><p class="narrative">${esc(r.content[key] || '—')}</p></div>`).join('')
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
    return `<div class="card"><b>第 ${i + 1} 格</b><p>${names.join('、') || '—'}</p></div>`
  })
  return `<div class="card">${links}<p>横轴 ${esc(data.x)} · 纵轴 ${esc(data.y)}</p></div>
    <div class="matrix">${cells.join('')}</div>` +
    grid(['姓名', '部门', esc(data.x), esc(data.y)], data.rows.map(r =>
      [esc(r.name), esc(r.department), esc(r.x ?? '—'), esc(r.y ?? '—')]))
}
