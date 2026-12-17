import type { Prototype, RecordData } from '../runtime.ts'

type Access = { roles: string[], scope: string, permissions: string[] }
const selected = (boxes: HTMLInputElement[]) => boxes.filter(b => b.checked).map(accessName)
function accessName(input: HTMLInputElement) {
  const label = input.closest('label')
  return (label?.querySelector('b') || label)?.textContent?.trim() || ''
}
function accessControls() {
  const card = document.querySelector('.main .grid.g2 .card:last-child')
  const inputs = [...(card?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') || [])]
  const scope = card?.querySelector('select')
  if (inputs.length !== 12 || !scope) throw Error('未找到角色表单，请重新打开用户详情。')
  return { roles: inputs.slice(0,6), permissions: inputs.slice(6), scope }
}

export function saveAccess(app: Prototype, uid: string, meta: RecordData) {
  const { roles, permissions, scope } = accessControls()
  const choice: Access = { roles: selected(roles), scope: scope.value, permissions: selected(permissions) }
  if (uid === app.S.ident && !choice.roles.includes('超级管理员')) throw Error('不能移除当前账号的管理员角色。')
  // A previewed role assignment must not change the signed-in demo identity.
  meta.access = { ...meta.access, [uid]: choice }
  app.logAudit('修改用户角色权限', app.uname(uid), true, choice.scope)
  app.toast('已保存本地授权配置，不影响真实账号。','ok')
  app.go('users')
}

export function refreshControls(app: Prototype, meta: RecordData) {
  const { S, DB } = app
  if (S.route === 'user-detail') {
    const entry: Access = meta.access?.[S.params.id || 'u13']
    if (!entry) return
    const {roles, permissions, scope} = accessControls()
    roles.forEach(input => {input.checked = entry.roles.includes(accessName(input))})
    permissions.forEach(input => {input.checked = entry.permissions.includes(accessName(input))})
    scope.value = entry.scope
  }
  if (S.route === 'users') {
    document.querySelectorAll<HTMLElement>('[data-act="openUser"]').forEach(button => {
      const config: Access = meta.access?.[button.dataset.arg!]
      const td = button.closest('tr')?.cells[5]
      if (config && td) {
        td.replaceChildren(...config.roles.map(name => {
          const tag = document.createElement('span')
          tag.className = 'tag gray'
          tag.textContent = name
          return tag
        }))
      }
    })
  }
  if (S.route === 'notify') {
    const policies = meta.policies?.[S.notifyPid || DB.PROJECT.id]
    document.querySelectorAll<HTMLInputElement>('[data-change="togglePolicy"]').forEach(input => {
      input.checked = policies?.[input.dataset.arg!] ?? true
      if (input.nextSibling?.nodeType === Node.TEXT_NODE) input.nextSibling.nodeValue = input.checked ? ' 已启用' : ' 已停用'
    })
  }
  if (S.route === 'audit') {
    const input = document.querySelector<HTMLInputElement>('[data-input="auditKw"]')
    if (input) input.value = S.auditKw || ''
  }
}

export function exportAudit(app: Prototype) {
  const { audit, auditFilter, auditKw } = app.S
  const records = audit.filter((a: RecordData) => {
    if (auditFilter === 'sensitive' && !a.sensitive) return false
    if (auditFilter === 'fail' && !a.result?.includes('失败')) return false
    return !auditKw || (a.who + a.obj + a.act).includes(auditKw)
  })
  const rows = [['时间','操作人','角色','操作','对象','备注','IP','敏感'],
    ...records.map((a: RecordData) => [a.t,a.who,a.role,a.act,a.obj,a.note || '',a.ip,a.sensitive?'是':'否'])]
  window.XlsxWriter.download('模拟审计日志.xlsx', [{ name:'审计日志', freeze:1, widths:[24,14,20,28,36,48,18,10], rows }])
  app.logAudit('导出审计日志', records.length + ' 条')
  app.toast('已导出当前筛选结果，共 ' + records.length + ' 条。','ok')
  app.render()
}

export function importPreview() {
  return window.ImportView.previewRows().map(r => ({
    row:r.rowNo, uid:r.user?.id, error:r.err || '',
    name:r.user?.name || r.name || '未匹配', values:Object.values(r.vals),
  }))
}

export function showImportDetail(app: Prototype, id: string) {
  const record = app.S.importLogs.find((r:RecordData) => r.id === id)
  const body = document.querySelector('#modal-root .mb')
  if (!body || !record?.details) return
  const title = document.createElement('h3')
  title.textContent = '导入时的匹配结果'
  const table = document.createElement('table')
  const add = (values: string[]) => {
    const row = table.insertRow()
    for (const value of values) row.insertCell().textContent = value
  }
  add(['行号','人员','指标值','处理结果'])
  for (const d of record.details) add([d.row,d.name,d.values.join(' / '),d.error || '已导入'])
  body.append(title,table)
}

export function showReminder(app: Prototype, index: string) {
  const log = app.S.notifyLogs[index]
  if (!log?.channels) return
  const description = document.createElement('p')
  description.textContent = '本地模拟 · ' + log.channels.join('、') + '　留言 ' + (log.note || '无')
  document.querySelector('#modal-root .mb')?.append(description)
}
