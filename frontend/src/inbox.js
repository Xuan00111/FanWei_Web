import { request } from './api.ts'

// Only the review pages require project staff. A supervisor's own nominations
// and an employee's questionnaires are separate tasks.
export function visibleMessages(user, items) {
  if (['hr','admin'].includes(user.role)) return items
  return items.filter(m => !['rel-hr','relations','scores'].includes(m.page) &&
    (m.page !== 'todo' || user.role === 'manager'))
}

export async function unreadCount(user) {
  if (['hr','admin'].includes(user.role)) return (await request('/messages?summary=true')).unread
  return visibleMessages(user, (await request('/messages')).items).filter(m => !m.read_at).length
}

export function updateBadge(count) {
  const badge = document.querySelector('[data-inbox] span')
  if (badge) badge.textContent = count == null ? '—' : String(count)
}

export async function inbox({ action, messages, user }) {
  const { esc, btn } = window.App
  const data = {items: visibleMessages(user, (messages || await request('/messages')).items)}
  updateBadge(data.items.filter(m => !m.read_at).length)
  async function seen(row) {
    if (row.read_at) return
    const result = await request('/messages/read','PUT',{id:row.id})
    row.read_at = result.read_at
    updateBadge(data.items.filter(m => !m.read_at).length)
  }
  action('readMessage', async (i,el) => {
    await seen(data.items[i])
    el.closest('.tools').querySelector('span').textContent = '已读'
    el.remove()
  })
  action('openMessage', async i => {
    const row = data.items[i]
    await seen(row)
    location.assign('?' + new URLSearchParams({ page: row.page, id: row.target, project:row.project_id }))
  })
  function list(actionable) {
    const html = data.items.map((m,i) => {
      if (m.actionable !== actionable) return ''
      return `<section class="card"><h3>${esc(m.title)} · ${esc(m.project)}</h3>
        <p>${esc(new Date(m.created_at).toLocaleString('zh-CN'))}</p>
        ${m.message ? '<p>' + esc(m.message) + '</p>' : ''}
        <div class="tools"><span>${m.read_at ? '已读' : '未读'}</span>
        ${btn(actionable ? '去办理' : '查看','openMessage',i,actionable ? 'primary' : '')}
        ${m.read_at ? '' : btn('标为已读','readMessage',i)}</div></section>`
    }).join('')
    return html || '<p class="empty">暂无消息</p>'
  }
  return '<p>标为已读后仍需办理。任务完成或权限失效后，相关待办会从列表移除。</p>' +
    '<h2>待处理</h2>' + list(true) + '<h2>普通通知</h2>' + list(false)
}
