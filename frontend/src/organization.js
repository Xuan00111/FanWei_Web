import { request } from './api.ts'
import { officerPanel } from './officers.js'

export async function organization({ page, user, roles, action, grid, status, main }) {
  const { esc, btn, toast } = window.App
  const admin = user.role === 'admin'
  const query = new URLSearchParams(location.search)
  const filters = new URLSearchParams()
  const fields = page === 'deliveries' ? { project: '项目 ID', event: '事件类型', task_id: '任务 ID', attempt: '作答轮次', report_id: '报告 ID', batch_id: '批次 ID' }
    : page === 'audit' ? { actor: '操作人 ID', action: '操作关键词', reference: '对象或批次 ID' }
    : page === 'people' ? { keyword: '姓名、工号或人员 ID', department_id: '部门 ID' } : {}
  for (const key of Object.keys(fields)) {
    if (query.get(key)) filters.set(key, query.get(key))
  }
  const search = `<form class="card tools"><input type="hidden" name="page" value="${page}">
    ${Object.entries(fields).map(([key, title]) =>
      `<input name="${key}" aria-label="${title}" placeholder="${title}" value="${esc(filters.get(key))}">`).join('')}
    <button class="btn primary">查询</button><a href="?page=${page}">清空</a></form>`
  const back = page === 'audit' && query.get('before')
  const params = new URLSearchParams(filters)
  if (back) params.set('before', back)
  const rows = await request('/' + page + (params.size ? '?' + params : ''))
  if (page === 'audit') {
    const more = rows.length === 150 ? auditLink(filters, rows.at(-1).id, '更早记录') : ''
    return search + grid(['时间', '操作人', '操作', '对象', '详情'], rows.map(r =>
      [r.created_at, r.actor, r.action, r.reference, r.detail].map(esc))) + (back ? auditLink(filters, null, '最新记录') : '') + more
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
    return readiness + search + grid(['创建时间', '通知', '接收人', '任务 / 作答轮次', '状态', '投递尝试次数', '报告 / 批次', '操作'], rows.map(r =>
      [esc(r.created_at), esc(r.kind), esc(r.recipient_id),
        esc([r.task_id, r.attempt ? '第 ' + r.attempt + ' 轮' : ''].filter(Boolean).join(' / ') || '—'),
        status(r.status), esc(r.attempts),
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
    tools = officerPanel(main, action) + `<div class="card tools">${btn('从 OA 同步', 'roster', 'sync', 'primary')}
      <input type="file" aria-label="JSON 花名册" accept=".json,application/json">
      ${btn('导入花名册', 'roster', 'import')}</div>`
  }
  const history = await syncHistory(query, grid)
  const managers = new Map(rows.map(u => [u.id, u.name]))
  return tools + history + search + grid(['工号', '姓名', '部门', '部门 ID', '岗位', '职级', '直属上级', '状态', '角色'], rows.map(u => [
    esc(u.employee_no || u.id), esc(u.name), esc(u.department), esc(u.department_id), esc(u.position || '—'), esc(u.level || '—'),
    esc(managers.get(u.manager_id) || '—'), u.active ? '在职' : '停用',
    !admin || user.id === u.id ? esc(roles[u.role]) :
      `<select aria-label="${esc(u.name)}的角色" data-change="changeRole" data-arg="${esc(u.id)}">${
        Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')
      }</select>`
  ]))
}

function auditLink(filters, before, label) {
  const params = new URLSearchParams(filters)
  params.set('page', 'audit')
  if (before) params.set('before', before)
  return `<a class="btn" href="?${params}">${label}</a>`
}

async function syncHistory(query, grid) {
  const { esc } = window.App
  const kinds = {added:'新增', changed:'变更', disabled:'停用', restored:'恢复', unchanged:'未变化'}
  const fields = {name:'姓名', active:'在职状态', department:'部门', department_id:'部门编号',
    parent_id:'上级部门', position:'岗位', employee_no:'工号', level:'职级', manager_id:'直属上级'}
  const sources = {daily:'定时同步', manual:'手动同步', import:'文件导入'}
  const states = {running:'处理中', success:'已完成', failed:'失败'}
  const [batches, info] = await Promise.all([request('/organization/batches'), request('/integrations/status')])
  const enabled = info.roster_configured && info.roster_daily
  const headline = `<div class="card"><h3>组织同步记录</h3>北京时间每日零点自动同步 · ${enabled ? '已启用' : '未启用'}</div>`
  if (!batches.length) return headline
  function details(id, cursor, label) {
    const params = new URLSearchParams({page:'people',batch:id,cursor:String(cursor)})
    return `<a href="?${params}">${label}</a>`
  }
  const table = grid(['开始时间','来源','状态','采纳人数','差异或失败原因','操作'], batches.map(b => [
    esc(new Date(b.started_at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})), sources[b.source],
    states[b.status], esc(b.imported), esc(b.error || Object.entries(b.counts).map(([k,v])=>kinds[k]+v).join(' · ')),
    b.status === 'success' ? details(b.id,0,'查看差异') : ''
  ]))
  const id = query.get('batch')
  if (!id) return headline + table
  const cursor = encodeURIComponent(query.get('cursor') || '0')
  const diff = await request('/organization/batches/' + encodeURIComponent(id) + '?cursor=' + cursor)
  return headline + table + `<div class="card">批次 ${esc(diff.id)} · 差异 ${esc(diff.total)} 人
    <a href="?page=people">收起</a></div>` +
    grid(['人员 ID','变更类型','涉及字段'], diff.items.map(r => [esc(r.user_id),kinds[r.kind],
      esc(r.fields.map(k=>fields[k] || k).join('、') || '—')])) +
    (diff.next_cursor == null ? '' : details(id, diff.next_cursor, '下一页差异'))
}
