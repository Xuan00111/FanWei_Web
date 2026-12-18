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
  const keys = new Map()
  const prompts = new Map()
  const options = {}
  columns.forEach((title, i) => {
    if (!compact(rows[header][i]).startsWith(title)) errors.push(`${name} 第 ${header + 1} 行第 ${i + 1} 列应为${title}`)
  })
  for (let n = 1; n <= 5; n++) {
    const label = compact(rows[header][n + 5])
    if (!label.startsWith(String(n)) || label.length < 2 || label.length > 101)
      errors.push(`第 ${header + 1} 行 ${String.fromCharCode(70 + n)} 列须提供 ${n} 分锚点`)
    else if (label.slice(1) !== frequencyLabels[n-1])
      errors.push(`第 ${header + 1} 行 ${n} 分锚点应为「${frequencyLabels[n-1]}」`)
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
    if (q.id && keys.has(q.id)) error(`题号重复 ${q.id}，与第 ${keys.get(q.id)} 行相同`)
    if (q.prompt && prompts.has(compact(q.prompt))) error(`题目陈述重复，与第 ${prompts.get(compact(q.prompt))} 行相同`)
    if (row.slice(6, 11).some(Boolean)) error('G–K 列含作答内容，请使用空白题本')
    if (!keys.has(q.id)) keys.set(q.id,i+1)
    if (!prompts.has(compact(q.prompt))) prompts.set(compact(q.prompt),i+1)
    items.push(q)
  }
  if (!items.length || items.length > 200) errors.push('每个版本须包含 1–200 题')
  const title = rows.slice(0, header).flat().join(' ')
  const stated = title.match(/共\s*(\d+)\s*题/)
  if (stated && Number(stated[1]) !== items.length)
    warnings.push(`标题标注 ${stated[1]} 题，实际读取 ${items.length} 题。请核对基础和备选维度。`)
  return { items, errors, warnings }
}

// SRS v0.9 C.1 is a pilot checklist, not a global bank size or competency code rule.
export const pilotDimensions = [
  ['系统化思考',7], ['决策判断',8], ['推动执行',11], ['持续改善',9], ['协同增效',10],
  ['培育人才',7], ['激励人才',8], ['承担管理责任',10], ['责任感',9], ['灵活适应',6]
]
export const frequencyLabels = ['几乎从不','很少','有时','经常','几乎总是']
const two = number => String(number).padStart(2,'0')
export const pilotList = pilotDimensions.flatMap(([dimension,count],group) =>
  Array.from({length:count}, (_,i) => ({id:`C-${two(group+1)}-${two(i+1)}`,dimension})))

export function checkPilot(items) {
  const expected = new Map(pilotList.map(q => [q.id,q.dimension]))
  const seen = new Set()
  const errors = []
  for (const q of items) {
    if (seen.has(q.id)) errors.push('重复题号 ' + q.id)
    seen.add(q.id)
    if (!expected.has(q.id)) errors.push('清单外题号 ' + q.id)
    else if (expected.get(q.id) !== q.dimension) errors.push(`${q.id} 应归入${expected.get(q.id)}，当前为${q.dimension}`)
    if (q.kind !== 'scale' || !q.required) errors.push(q.id + ' 与必答量表演练方案不符')
    if (Object.keys(q.options || {}).length !== 5 || frequencyLabels.some((v,i) => q.options?.[i+1] !== v))
      errors.push(q.id + ' 与样表五级频率选项不一致')
  }
  for (const id of expected.keys()) if (!seen.has(id)) errors.push('缺少题号 ' + id)
  return errors
}

export function dimensionSummary(items) {
  const counts = new Map()
  for (const q of items) counts.set(q.dimension,(counts.get(q.dimension) || 0)+1)
  return [...counts].map(([dim,n]) => dim + ' ' + n + ' 题').join('、')
}
