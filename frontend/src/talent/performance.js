import * as dom from '../shared/dom.js'
import { request } from '../shared/api.ts'

export function performance({ main, action, project, grid }, sources) {
  const { btn, esc } = dom
  let preview
  main.addEventListener('change', () => {
    preview = null
    main.querySelector('#preview').replaceChildren()
  })
  action('checkScores', async () => {
    const file = main.querySelector('input[type=file]').files[0]
    if (!file) throw new Error('请选择 Excel 或 CSV 文件')
    const target = main.querySelector('select').value
    const { readSheets } = await import('../shared/workbook.js')
    const [sheet] = await readSheets(file)
    const [header, ...rows] = sheet?.rows || []
    if (!rows.length || header[0] !== '工号' || header[1] !== '姓名' || header.length < 3) {
      throw new Error('请按工号、姓名、分值顺序排列首行列名')
    }
    const body = { project, external: sheet.name, file: file.name, target,
      rows: rows.map(row => ({ no: String(row[0] ?? ''), name: String(row[1] ?? ''),
        values: header.slice(2).map((_, i) => String(row[i + 2] ?? '')) })) }
    const data = await request('/talent/import', 'POST', body)
    if (file !== main.querySelector('input[type=file]').files[0] || target !== main.querySelector('select').value) return
    preview = { ...body, preview_ids: data.rows.map(r => r.error ? null : r.id) }
    main.querySelector('#preview').innerHTML = grid(['工号', '姓名', '分值', '状态'], data.rows.map(r =>
      [esc(r.no), esc(r.name), esc(r.value ?? '—'), esc(r.error || (r.capped ? '已按上限截取' : '可导入'))])) +
      (preview.preview_ids.some(Boolean) ? btn('确认导入有效行', 'saveScores', null, 'primary') : '')
  })
  action('saveScores', async () => {
    if (!preview || !confirm('导入会覆盖同一指标下已匹配员工的原值，确定继续？')) return
    const result = await request('/talent/import', 'POST', preview)
    window.alert(`成功导入 ${result.ok} 条，跳过 ${result.fail} 条`)
    location.reload()
  })
  return `<details class="card"><summary>导入绩效数据</summary>
    <p>使用首张工作表。前两列为工号、姓名，其余列取分值平均数。预览时会将这些字段发送至本系统核对。</p>
    <div class="tools"><select aria-label="目标指标">${sources.map(s =>
      `<option value="${esc(s.key)}">${esc(s.name)}</option>`).join('')}</select>
    <input aria-label="绩效文件" type="file" accept=".xlsx,.xls,.csv">
    ${btn('预览匹配', 'checkScores')}</div><div id="preview"></div></details>`
}
