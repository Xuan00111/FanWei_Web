import { request } from './api.ts'

export async function organization({ page, user, roles, action, grid, status, main }) {
  const { esc, btn, toast } = window.App
  const admin = user.role === 'admin'
  const query = new URLSearchParams(location.search)
  const filters = new URLSearchParams()
  const fields = page === 'deliveries' ? { project: '项目 ID', event: '事件类型', report_id: '报告 ID', batch_id: '批次 ID' }
    : page === 'people' ? { keyword: '姓名、工号或人员 ID', department_id: '部门 ID' } : {}
  for (const key of Object.keys(fields)) {
    if (query.get(key)) filters.set(key, query.get(key))
  }
  const search = `<form class="card tools"><input type="hidden" name="page" value="${page}">
    ${Object.entries(fields).map(([key, title]) =>
      `<input name="${key}" aria-label="${title}" placeholder="${title}" value="${esc(filters.get(key))}">`).join('')}
    <button class="btn primary">查询</button><a href="?page=${page}">清空</a></form>`
  const rows = await request('/' + page + (filters.size ? '?' + filters : ''))
  if (page === 'audit') {
    return grid(['时间', '操作人', '操作', '对象', '详情'], rows.map(r =>
      [r.created_at, r.actor, r.action, r.reference, r.detail].map(esc)))
  }
  if (page === 'deliveries') {
    action('retry', async id => {
      if (!confirm('确认重新投递这条消息？')) return
      await request('/deliveries/' + encodeURIComponent(id) + '/retry', 'POST')
      location.reload()
    })
    const info = await request('/integrations/status')
    const readiness = `<div class="card">报告模型 · ${info.ai_enabled && info.ai_configured ? '已配置，待验证' : '模板模式'}
     　 OA 投递 · ${info.delivery_configured ? '已配置，待验证' : info.demo ? '模拟' : '未配置'}</div>`
    return readiness + search + grid(['创建时间', '通知', '接收人', '状态', '尝试次数', '报告 / 批次', '操作'], rows.map(r =>
      [esc(r.created_at), esc(r.kind), esc(r.recipient_id), status(r.status), esc(r.attempts),
        esc([r.report_id, r.batch_id].filter(Boolean).join(' / ') || '—'),
        r.status === 'failed' ? btn('重试', 'retry', r.id) : '']))
  }
  let tools = ''
  if (admin) {
    action('changeRole', async (id, el) => {
      const person = rows.find(u => u.id === id)
      const role = el.value
      el.value = person.role
      if (!confirm(`确定将${person.name}的角色改为${roles[role]}？`)) return
      const updated = await request('/people/' + encodeURIComponent(id) + '/role?role=' + role, 'PUT')
      el.value = person.role = updated.role
      toast('角色已更新')
    })
    action('roster', async mode => {
      let data
      if (mode === 'import') {
        const file = main.querySelector('input[type=file]').files[0]
        if (!file) throw new Error('请先选择 JSON 花名册')
        data = JSON.parse(await file.text())
        if (!Array.isArray(data) || !data.length) throw new Error('花名册需要包含员工记录数组')
      }
      if (!confirm(data ? `确认导入 ${data.length} 条员工记录？` : '确认从已配置的 OA 来源同步员工？')) return
      const result = await request('/organization/' + mode, 'POST', data)
      window.alert(`已更新 ${result.imported} 条员工记录`)
      location.reload()
    })
    tools = `<div class="card tools">${btn('从 OA 同步', 'roster', 'sync', 'primary')}
      <input type="file" aria-label="JSON 花名册" accept=".json,application/json">
      ${btn('导入花名册', 'roster', 'import')}</div>`
  }
  const managers = new Map(rows.map(u => [u.id, u.name]))
  return tools + search + grid(['工号', '姓名', '部门', '部门 ID', '岗位', '职级', '直属上级', '状态', '角色'], rows.map(u => [
    esc(u.employee_no || u.id), esc(u.name), esc(u.department), esc(u.department_id), esc(u.position || '—'), esc(u.level || '—'),
    esc(managers.get(u.manager_id) || '—'), u.active ? '在职' : '停用',
    !admin || user.id === u.id ? esc(roles[u.role]) :
      `<select aria-label="${esc(u.name)}的角色" data-change="changeRole" data-arg="${esc(u.id)}">${
        Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')
      }</select>`
  ]))
}
