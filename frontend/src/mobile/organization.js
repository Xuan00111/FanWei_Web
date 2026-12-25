import * as dom from '../shared/dom.js'
import { request } from '../shared/api.ts'
import { officerPanel } from '../catalog/officers.js'
import { readRoster, rosterHint } from '../catalog/roster.js'

const clock = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'medium'})
const localTime = value => value ? clock.format(new Date(value)) : '—'
const channelNames = {oa:'OA',email:'邮件',inbox:'站内',off:'已停用'}
const eventNames = {task_create:'发卷',task_reminder:'催作答',task_complete:'答卷提交',task_cancel:'撤回问卷',
  relation_assignment_complete:'已完成指定评价人',relation_exemption_review_complete:'名单审核完成',
  relation_assignment:'指定评价人',relation_exemption_review:'名单审核',anomaly_review:'异常答卷',report_release:'报告开放',notice:'项目通知'}

function deliveryName(row) {
  if (row.kind === 'email') return row.email_event + ' · ' + row.email_sender
  if (row.kind === 'task_reminder' && row.id.startsWith('extension:')) return '延期通知'
  if (row.kind === 'relation_assignment' && row.id.startsWith('relation-remind:')) return '催指定'
  return eventNames[row.kind] || row.kind
}

function reminderLinks(page, filters) {
  const project = page === 'deliveries' ? filters.get('project')
    : ['催办','每日'].includes(filters.get('action')) && filters.get('reference')?.split('/')[0]
  if (!project) return ''
  const links = [
    ['返回进度看板', {page:'progress',project}],
    ['项目催办记录', {page:'audit',action:'催办',reference:project}],
    ['每日提醒记录', {page:'audit',action:'每日',reference:project}],
    ['催作答与延期投递', {page:'deliveries',event:'task_reminder',project}],
    ['指定与催指定投递', {page:'deliveries',event:'relation_assignment',project}],
    ['本项目全部投递记录', {page:'deliveries',project}],
  ]
  return '<div class="tools">'+links.map(([label,params])=>
    `<a class="btn" href="?${dom.esc(new URLSearchParams(params).toString())}">${label}</a>`).join('')+'</div>'
}

export async function organization({ page, user, roles, action, grid, status, main }) {
  const { esc, btn, toast } = dom
  const admin = user.role === 'admin'
  const query = new URLSearchParams(location.search)
  const filters = new URLSearchParams()
  const fields = page === 'deliveries' ? { project: '项目 ID', event: '事件类型', task_id: '任务 ID', attempt: '作答轮次', report_id: '报告 ID', batch_id: '批次 ID' }
    : page === 'audit' ? { actor: '操作人 ID', action: '操作关键词', reference: '对象或批次 ID' }
    : page === 'people' ? { keyword: '姓名、工号、岗位、职级或人员 ID', department_id: '部门 ID' } : {}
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
  const shortcuts = reminderLinks(page, filters)
  if (page === 'audit') {
    const more = rows.length === 150 ? auditLink(filters, rows.at(-1).id, '更早记录') : ''
    const download = `<a class="btn" href="/api/audit/export.csv?${esc(params)}" download>导出当前页</a>`
    return shortcuts + search + download + '<p>日志时间均为北京时间（UTC+8）</p>' + grid(['时间', '操作人', '操作', '对象', '详情'], rows.map(r =>
      [localTime(r.created_at), r.actor, r.action, r.reference, r.detail].map(esc))) + (back ? auditLink(filters, null, '最新记录') : '') + more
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
    return shortcuts + readiness + search + grid(['创建时间', '通知', '渠道', '接收人', '任务 / 作答轮次', '状态', '投递尝试次数', '报告 / 批次', '操作'], rows.map(r =>
      [esc(localTime(r.created_at)), esc(deliveryName(r)),
        (r.channels || []).map(c=>esc(channelNames[c]||c)).join(' / ') || '—', esc(r.recipient_id),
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
      const expected = '&expected_role=' + encodeURIComponent(person.role)
      const updated = await request('/people/' + encodeURIComponent(id) + '/role?role=' + role + expected, 'PUT')
      el.value = person.role = updated.role
      toast('角色已更新')
    })
    const file = () => main.querySelector('#rosterFile').files[0]
    const preview = () => main.querySelector('#rosterPreview')
    let ready
    main.addEventListener('change', e => {
      if (e.target.id === 'rosterFile') {
        ready = undefined
        preview().hidden = true
      }
    })
    action('roster', async mode => {
      let data, suffix = ''
      if (mode === 'import') {
        const source = file()
        if (!source) throw new Error('请先选择 Excel、CSV 或 JSON 花名册')
        if (!ready || ready.file !== source) {
          const { records, lines, warning } = await readRoster(source)
          let plan
          try { plan = await request('/organization/import-preview', 'POST', records) }
          catch (error) { throw rosterHint(error, lines) }
          if (source !== file()) return
          const c = plan.counts
          const summary = (warning || '') + `共 ${records.length} 人，新增 ${c.added}，变更 ${c.changed}，停用 ${c.disabled}，恢复 ${c.restored}，未变化 ${c.unchanged}`
          ready = {file:source, data:records, revision:plan.revision, summary}
          preview().innerHTML = '<h3>导入前核对</h3><p>' + esc(summary) + '。尚未写入。</p>' +
            (records.length > 10 ? '<p>以下预览前 10 人。</p>' : '') +
            grid(['人员 ID','姓名','部门','直属上级 ID','在职状态'],records.slice(0,10).map(u =>
              [esc(u.id), esc(u.name), esc(u.department), esc(u.manager_id || '未填'), u.active == null ? '未填' : u.active ? '在职' : '停用']))
          preview().hidden = false
          if (lines.length) {
            preview().scrollIntoView({block:'nearest'})
            return
          }
        }
        if (!confirm(ready.summary + '。确认导入这批员工记录？')) return
        data = ready.data
        suffix = '?expected_revision=' + encodeURIComponent(ready.revision)
        ready = undefined
        preview().hidden = true
      } else if (mode === 'sync') {
        if (!confirm('确认从已配置的 OA 来源同步员工？')) return
      } else return
      const result = await request('/organization/' + mode + suffix, 'POST', data)
      window.alert(`已更新 ${result.imported} 条员工记录`)
      location.reload()
    })
    tools = officerPanel(main, action) + `<section class="card b-panel"><h2>员工花名册</h2>
      <p>人员 ID、姓名、部门必填。直属上级 ID 填对应人员 ID，职级不授予账号权限。企业邮箱只供平台管理员核对。</p>
      <p>支持原始花名册（工号、中文名、部门、主管、邮箱地址）或替换示例后的模板。选填列留空保留原值，变更部门时请同时填写部门编号和直属上级。</p>
      <div class="tools"><a class="btn" href="/templates/roster.xlsx" download="员工花名册模板.xlsx">下载花名册模板</a>
      <input id="rosterFile" type="file" aria-label="员工花名册" accept=".xlsx,.xls,.csv,.json,application/json">
      ${btn('预检并导入花名册', 'roster', 'import', 'primary')}${btn('从 OA 同步', 'roster', 'sync')}</div>
      <p>Excel 或 CSV 会先显示预览。核对后再次点击导入并确认。</p><div id="rosterPreview" hidden></div></section>`
  }
  const history = await syncHistory(query, grid)
  const managers = new Map(rows.map(u => [u.id, u.name]))
  return tools + history + search + grid(['工号', '姓名', '部门', '岗位', '职级', '直属上级', '状态', '角色', '部门 ID', '人员 ID', ...(admin ? ['企业邮箱'] : [])], rows.map(u => [
    esc(u.employee_no || u.id), esc(u.name), esc(u.department), esc(u.position || '—'), esc(u.level || '—'),
    esc(managers.get(u.manager_id) || u.manager_id || '—'), u.active ? '在职' : '停用',
    !admin || user.id === u.id ? esc(roles[u.role]) :
      `<select aria-label="${esc(u.name)}的角色" data-change="changeRole" data-arg="${esc(u.id)}">${
        Object.entries(roles).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')
      }</select>`, esc(u.department_id), esc(u.id), ...(admin ? [esc(u.email || '—')] : [])
  ]))
}

function auditLink(filters, before, label) {
  const params = new URLSearchParams(filters)
  params.set('page', 'audit')
  if (before) params.set('before', before)
  return `<a class="btn" href="?${params}">${label}</a>`
}

async function syncHistory(query, grid) {
  const { esc } = dom
  const kinds = {added:'新增', changed:'变更', disabled:'停用', restored:'恢复', unchanged:'未变化'}
  const fields = {name:'姓名', active:'在职状态', department:'部门', department_id:'部门编号',
    parent_id:'上级部门', position:'岗位', employee_no:'工号', level:'职级', manager_id:'直属上级', email:'企业邮箱'}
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
