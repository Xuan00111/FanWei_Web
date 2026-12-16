const columns = ['题号', '一级维度', '二级维度', '子维度', '子维度定义', '题目陈述']
const fields = ['id', 'category', 'dimension', 'subdimension', 'definition', 'prompt']
const compact = value => String(value ?? '').replace(/\s+/g, '')

export function parseTemplate(sheets) {
  const sheetsWithHeader = (sheets || []).map(({ rows, name }) => ({
    rows, name, header: rows.findIndex(row => compact(row[0]) === '题号')
  })).filter(s => s.header >= 0)
  if (sheetsWithHeader.length !== 1) throw new Error('请提供一张包含题号、三级维度和行为描述的题本工作表')
  const { rows, name, header } = sheetsWithHeader[0]
  const errors = []
  const warnings = []
  const items = []
  const keys = new Set()
  const prompts = new Set()
  const options = {}
  columns.forEach((title, i) => {
    if (!compact(rows[header][i]).startsWith(title)) errors.push(`${name} 第 ${header + 1} 行第 ${i + 1} 列应为${title}`)
  })
  for (let n = 1; n <= 5; n++) {
    const label = compact(rows[header][n + 5])
    if (!label.startsWith(String(n)) || label.length < 2 || label.length > 101)
      errors.push(`第 ${header + 1} 行 ${String.fromCharCode(70 + n)} 列须提供 ${n} 分锚点`)
    options[n] = label.slice(1)
  }
  let benchmark = ''
  for (let i = header + 1; i < rows.length; i++) {
    const row = rows[i].map(cell => String(cell ?? '').trim())
    if (!row.some(Boolean)) continue
    if (/^【.*维度.*】/.test(row[0]) && !row.slice(1).some(Boolean)) {
      benchmark = row[0].split(/达标参照[：:]/).at(1)?.trim() || ''
      continue
    }
    const error = message => errors.push(`第 ${i + 1} 行 · ${message}`)
    const q = { kind: 'scale', required: true, benchmark, options: { ...options } }
    fields.forEach((field, col) => {
      q[field] = row[col] || ''
      if (!q[field]) error(columns[col] + '缺失')
      if (q[field].length > [64, 100, 100, 100, 1500, 600][col]) error(columns[col] + '过长')
    })
    if (q.id && !/^[a-zA-Z0-9_-]+$/.test(q.id)) error('题号只允许字母、数字、下划线和短横线')
    if (keys.has(q.id)) error('题号重复 ' + q.id)
    if (prompts.has(compact(q.prompt))) error('题目陈述重复')
    if (row.slice(6, 11).some(Boolean)) error('G–K 列含作答内容，请使用空白题本')
    keys.add(q.id)
    prompts.add(compact(q.prompt))
    items.push(q)
  }
  if (!items.length || items.length > 200) errors.push('每个版本须包含 1–200 题')
  const title = rows.slice(0, header).flat().join(' ')
  const stated = title.match(/共\s*(\d+)\s*题/)
  if (stated && Number(stated[1]) !== items.length)
    warnings.push(`标题标注 ${stated[1]} 题，实际读取 ${items.length} 题。请核对基础和备选维度。`)
  return { items, errors, warnings }
}
