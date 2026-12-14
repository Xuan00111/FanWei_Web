import { request } from './api.ts'

export async function projects({ grid, status, link, action, main }) {
  const { esc, btn } = window.App
  const [list, banks, roster] = await Promise.all([request('/projects'), request('/banks'), request('/assignable')])
  action('createProject', async () => {
    const form = main.querySelector('form')
    if (!form.reportValidity()) return
    const data = new FormData(form)
    const participants = data.getAll('participants')
    if (!participants.length) throw new Error('请至少选择一位被评人')
    await request('/projects', 'POST', {
      name: data.get('name').trim(), bank_id: data.get('bank'), participants,
      end_at: data.get('end') ? new Date(data.get('end')).toISOString() : null,
      rules: { relation_min: { up: 1, peer: Number(data.get('peer')), down: Number(data.get('down')) } }
    })
    location.reload()
  })
  action('publish', async id => {
    const item = list.find(p => p.id === id)
    if (!confirm(`确认发布「${item.name}」并向主管发送指定评价人待办？`)) return
    await request('/projects/' + encodeURIComponent(id) + '/publish', 'POST')
    location.reload()
  })
  return `<details class="card"><summary>新建项目</summary><form class="project-form">
    <label>项目名称 <input required maxlength="150" name="name"></label>
    <label>题本版本 <select name="bank" required>${banks.map(b =>
      `<option value="${esc(b.id)}">${esc(b.name)} · V${esc(b.version)}</option>`).join('')}</select></label>
    <label>截止时间 <input name="end" type="datetime-local"></label>
    <label>平级最少人数 <input name="peer" type="number" min="0" max="20" value="3" required></label>
    <label>下属最少人数 <input name="down" type="number" min="0" max="20" value="3" required></label>
    <fieldset><legend>被评人</legend>${roster.map(u =>
      `<label><input type="checkbox" value="${esc(u.id)}" name="participants"> ${esc(u.name)} · ${esc(u.department)}</label>`
    ).join('')}</fieldset>${btn('保存项目草稿', 'createProject', null, 'primary')}</form></details>` +
    grid(['项目', '被评人数', '状态', '截止时间', '操作'], list.map(p => [
      esc(p.name), p.participants.length, status(p.status), esc(p.end_at || '—'),
      (p.status === 'draft' ? btn('发布项目', 'publish', p.id) : '') +
      [link('测评进度', 'projects', '', p.id), link('计分', 'scores', '', p.id), link('报告', 'reports', '', p.id)].join(' · ')
    ]))
}
