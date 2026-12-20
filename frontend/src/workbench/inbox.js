import { request } from '../shared/api.ts'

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
