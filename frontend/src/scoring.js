import { request, relationName } from './api.ts'

export async function scoring({ project, action, grid, status, link }) {
  const { btn, esc } = window.App
  if (!project) {
    const projects = await request('/projects')
    return grid(['项目', '状态'], projects.map(p => [link(p.name, 'scores', '', p.id), status(p.status)]))
  }
  const base = '/projects/' + encodeURIComponent(project)
  const [info, alerts, scores] = await Promise.all([request(base), request(base + '/anomalies'), request(base + '/scores')])
  action('process', async (path, el) => {
    if (!confirm(`确认对「${info.name}」执行「${el.textContent}」？`)) return
    await request(base + '/' + path, 'POST')
    location.reload()
  })
  action('generate', async id => {
    const report = await request(base + '/reports/' + encodeURIComponent(id), 'POST')
    location.assign('?' + new URLSearchParams({ page: 'my-report', id: report.id }))
  })
  const decisions = { valid: '保留', excluded: '剔除' }
  if (info.status === 'active') decisions.resend = '重发'
  const pending = alerts.some(a => a.disposition === 'pending')
  const process = info.status === 'closed' ? btn('执行计分', 'process', 'score', 'primary')
    : info.status === 'active' && !pending ? btn('关闭问卷回收', 'process', 'close') : ''
  return `<div class="card">${esc(info.name)} · ${status(info.status)} ${process}</div>
    <div class="card"><h3>异常答卷</h3>${grid(['被评人', '关系', '异常标记', '处理结果', '操作'], alerts.map(a => [
      esc(a.subject), esc(relationName[a.relation]), esc(a.flags.join('、')), status(a.disposition),
      a.disposition === 'pending' ? Object.entries(decisions).map(([key, title]) =>
        btn(title, 'process', 'anomalies/' + encodeURIComponent(a.id) + '/' + key)).join('') : ''
    ]))}</div>
    <div class="card"><h3>计分结果</h3>${grid(['被评人', '有效答卷', '四组加权分', '他评均分', '报告'], scores.map(s => [
      esc(s.subject), esc(s.valid_count), esc(s.overall ?? '—'), esc(s.other_overall ?? '—'), btn('生成报告', 'generate', s.subject_id)
    ]))}</div>`
}
