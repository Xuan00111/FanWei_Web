import { request } from './api.ts'

export function updateBadge(count) {
  const badge = document.querySelector('[data-inbox] span')
  if (badge) badge.textContent = count == null ? '—' : String(count)
}

export async function inbox({ action, messages, categorized }) {
  const { esc, btn } = window.App
  const data = messages || await request('/messages')
  updateBadge(data.unread)
  async function seen(row) {
    if (row.read_at) return
    const result = await request('/messages/read','PUT',{id:row.id})
    row.read_at = result.read_at
    updateBadge(data.items.filter(m => !m.read_at).length)
    if (categorized) filter()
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
  const categories = [
    ['answer', '待我作答', m => m.actionable && m.page === 'survey'],
    ['assign', '待我指定评价关系', m => m.actionable && m.page === 'todo'],
    ['review', '其他待办', m => m.actionable && !['survey','todo'].includes(m.page)],
    ['notice', '普通通知', m => !m.actionable],
  ]
  const tabs = [['all', '全部消息', () => true], ...categories, ['unread', '未读消息', m => !m.read_at]]
  let current = 'all'
  function filter() {
    const view = document.querySelector('#message-groups')
    const predicate = tabs.find(([key]) => key === current)[2]
    for (const group of view.querySelectorAll('[data-message-group]')) {
      const cards = [...group.querySelectorAll('[data-message-index]')]
      for (const card of cards) card.hidden = !predicate(data.items[Number(card.dataset.messageIndex)])
      group.hidden = cards.every(card => card.hidden)
    }
    view.querySelector('[data-message-empty]').hidden = Boolean(view.querySelector('[data-message-group]:not([hidden])'))
    for (const [key,label,test] of tabs) {
      const button = view.querySelector(`[data-arg="${key}"]`)
      button.textContent = `${label}（${data.items.filter(test).length}）`
      button.setAttribute('aria-pressed',String(key === current))
    }
  }
  action('filterMessages', value => { current = value; filter() })
  function list(matches) {
    const html = data.items.map((m,i) => {
      if (!matches(m)) return ''
      return `<section class="card" data-message-index="${i}"><h3>${esc(m.title)} · ${esc(m.project)}</h3>
        <p>${esc(new Date(m.created_at).toLocaleString('zh-CN'))}</p>
        ${m.message ? '<p>' + esc(m.message) + '</p>' : ''}
        <div class="tools"><span>${m.read_at ? '已读' : '未读'}</span>
        ${btn(m.actionable ? '去办理' : '查看','openMessage',i,m.actionable ? 'primary' : '')}
        ${m.read_at ? '' : btn('标为已读','readMessage',i)}</div></section>`
    }).join('')
    return html
  }
  if (categorized) return `<div id="message-groups"><div class="tools message-filters">${tabs.map(([key,label,test]) =>
    btn(`${label}（${data.items.filter(test).length}）`,'filterMessages',key,'',' aria-pressed="'+(key==='all')+'"')).join('')}</div>
    ${categories.map(([key,label,test])=>{const html=list(test);return html?`<section data-message-group="${key}"><h2>${label}</h2>${html}</section>`:''}).join('')}
    <p data-message-empty class="empty" ${data.items.length?'hidden':''}>暂无消息</p></div>`
  const empty = '<p class="empty">暂无消息</p>'
  return '<p>标为已读后仍需办理。任务完成或权限失效后，相关待办会从列表移除。</p>' +
    '<h2>待处理</h2>' + (list(m=>m.actionable)||empty) + '<h2>普通通知</h2>' + (list(m=>!m.actionable)||empty)
}
