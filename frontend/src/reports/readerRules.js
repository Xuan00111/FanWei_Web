import * as dom from '../shared/dom.js'
export const readerType = kind => ({self:'本人',manager:'上级',specified:'指定人员'}[kind] || '其他')

export function describePreset(rule, roster = []) {
  if (!rule) return '未设预设，确认报告后逐份选择本人或上级'
  const names = new Map(roster.map(u => [u.id, u.name]))
  const result = []
  if (rule.include_self) result.push('本人')
  if (rule.all_managers) result.push('全部上级')
  for (const level of rule.manager_levels) result.push('第 ' + level + ' 级上级')
  for (const id of rule.specified_ids) result.push('指定 ' + (names.has(id) ? names.get(id) + ' · ' : '') + id)
  return result.join('、')
}

export function readerControls(rule, roster, personLabel) {
  const {esc} = dom
  const chosen = new Set(rule?.specified_ids)
  const ids = new Set(roster.map(u => u.id))
  const missing = [...chosen].filter(id => !ids.has(id))
  return `<details id="readerSetup"><summary>5　报告读者预设（可选）</summary>
    <p>可组合选择，也可以只选指定人员。发布后锁定可选范围。复制项目时不带入预设。</p>
    <div class="tools">
      <label><input type="checkbox" name="readerSelf" ${rule?.include_self ? 'checked' : ''}> 被评人本人</label>
      <label><input type="checkbox" name="readerAll" ${rule?.all_managers ? 'checked' : ''}> 全部上级</label>
      <label>上级层级（1 为直属，逗号分隔）<input name="readerLevels" placeholder="如 1,3" value="${esc(rule?.manager_levels.join(',') || '')}" ${rule?.all_managers ? 'disabled' : ''}></label>
    </div>
    <label>指定人员 <input type="search" id="readerSearch" placeholder="搜索姓名、部门或编号"></label>
    <div class="b-roster" id="namedReaders">${missing.map(id => `<label><input type="checkbox" name="readerId" checked value="${esc(id)}"> ${esc(id)} 已停用，请取消选择</label>`).join('')}
      ${roster.map(u => `<label><input type="checkbox" name="readerId" value="${esc(u.id)}" ${chosen.has(u.id)?'checked':''}> ${esc(personLabel(u))}</label>`).join('')}</div>
    <p>不勾选且层级留空时逐份授权。预设不会自动发送报告，仍需在报告确认后核对名单。</p>
  </details>`
}

export function readerInput(e, main) {
  if (e.target.matches('[name=readerAll]')) main.querySelector('[name=readerLevels]').disabled = e.target.checked
  if (e.target.matches('#readerSearch')) {
    const keyword = e.target.value.trim().toLowerCase()
    main.querySelectorAll('#namedReaders label').forEach(el => { el.hidden = !el.textContent.toLowerCase().includes(keyword) })
  }
}

export function readPreset(data) {
  const include_self = data.has('readerSelf'), all_managers = data.has('readerAll')
  const levels = String(data.get('readerLevels') || '').trim()
  const specified_ids = data.getAll('readerId')
  if (!include_self && !all_managers && !levels && !specified_ids.length) return null
  const manager_levels = levels && !all_managers ? [...new Set(levels.split(/[，,\s]+/).map(Number))] : []
  if (manager_levels.some(n => !Number.isInteger(n) || n < 1 || n > 100)) throw new Error('上级层级请填写 1 至 100 的整数，用逗号分隔')
  return {include_self, all_managers, manager_levels, specified_ids}
}
