const columns = {
  '人员ID': 'id', '姓名': 'name', '部门': 'department', '部门ID': 'department_id',
  '上级部门ID': 'parent_department_id', '工号': 'employee_no', '岗位': 'position',
  '职级': 'level', '直属上级ID': 'manager_id', '企业邮箱': 'email', '在职状态': 'active',
}
const required = ['id', 'name', 'department']
const cell = value => String(value ?? '').trim()

// The original HR export uses the employee number for both identity and reporting lines.
// Translate only the known layout. Do not upload unrelated personal data or infer any role.
function parseEmployeeExport(sheet, headers) {
  const known = ['地区','部门','组','工号','中文名','英文名','性别','岗位','职务','主管','邮箱地址','在职状态']
  if (headers.some(h=>h && !known.includes(h))) throw new Error('花名册包含未识别列，请核对导出格式')
  const keys = headers.filter(Boolean)
  if (new Set(keys).size !== keys.length) throw new Error('表头有重复列名')
  const rows = [['人员ID','姓名','部门','工号','岗位','直属上级ID','企业邮箱','在职状态']]
  const roots = []
  const line = i=>sheet.lineNumbers?.[i] ?? i+1
  for (const [i,row] of sheet.rows.entries()) {
    if (!i) continue
    if (!row.some(v=>cell(v))) {rows.push([]);continue}
    const at = key=>cell(row[headers.indexOf(key)])
    const id = at('工号'), manager = at('主管')
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error('第 '+line(i)+' 行工号缺失或格式无效')
    const match = manager.match(/^(.*?)[（(]([a-zA-Z0-9_-]{1,64})[）)]$/)
    if (manager && !match) throw new Error('第 '+line(i)+' 行主管须为“姓名(工号)”')
    const parent = match?.[2] || ''
    if (parent === id) {
      if (match[1].trim() !== at('中文名') || roots.length) throw new Error('请核对第 '+line(i)+' 行主管，存在自指或多处自指')
      roots.push(line(i))
    }
    rows.push([id,at('中文名'),at('部门'),id,at('岗位'),parent===id?'':parent,at('邮箱地址'),at('在职状态')])
  }
  const result = parseRoster([{rows,lineNumbers:sheet.lineNumbers}])
  if (roots.length) result.records[result.lines.indexOf(roots[0])].manager_id = null
  result.warning = '按工号匹配，不自动授予角色。' +
    (roots.length?'第 '+roots[0]+' 行主管指向本人，将清空该行直属上级，请核实是否为最高负责人。':'') +
    '未填在职状态的新员工默认在职，请确认名单有效。'
  return result
}

const extra = {'地区':'region','组':'team_name','职务':'job_title','英文名':'english_name'}

export function parseRoster(sheets, internal=false) {
  const accepted = internal ? {...columns,...extra} : columns
  const filled = sheets.filter(s => s.rows.some(row => row.some(v => cell(v))))
  if (filled.length !== 1) throw new Error('请只保留一张填写了人员信息的工作表')
  const [titles,...body] = filled[0].rows
  const headers = Array.from(titles,v=>cell(v).replace(/\s+/g,''))
  if (['工号','部门','中文名','主管','邮箱地址'].every(h=>headers.includes(h))) {
    return parseEmployeeExport(filled[0],headers)
  }
  const fields = Array.from(titles, value => {
    const heading = cell(value).replace(/\s+/g,'').toUpperCase()
    if (!heading) return null
    if (!Object.hasOwn(accepted,heading)) throw new Error('不支持的列名“' + heading + '”，请核对模板')
    return accepted[heading]
  })
  const names = fields.filter(Boolean)
  if (names.length !== new Set(names).size) throw new Error('表头有重复列名')
  if (required.some(k => !fields.includes(k))) throw new Error('缺少人员 ID、姓名或部门列，请核对表头')
  const ids = new Map()
  const numbers = new Map()
  const records = []
  const lines = []
  for (const [i, row] of body.entries()) {
    const values = Array.from(row,cell)
    if (!values.some(Boolean)) continue
    const line = filled[0].lineNumbers?.[i+1] ?? i + 2
    const fail = msg => { throw new Error('第 ' + line + ' 行' + msg) }
    const entry = {}
    values.forEach((value, col) => {
      if (!value) return
      const field = fields[col]
      if (!field) fail('有值但缺少列名')
      if (field === 'active') {
        if (!['在职','停用'].includes(value)) fail('的在职状态须填“在职”或“停用”')
        entry.active = value === '在职'
      } else {
        entry[field] = value
      }
    })
    if (required.some(k => !entry[k])) fail('缺少人员 ID、姓名或部门')
    if (entry.manager_id === entry.id) fail('将本人设为了直属上级')
    if (ids.has(entry.id)) fail('与第 ' + ids.get(entry.id) + ' 行的人员 ID 重复')
    if (internal && entry.employee_no) {
      if(entry.employee_no.includes('@')) fail('的工号不能包含 @')
      if(numbers.has(entry.employee_no)) fail('与第 '+numbers.get(entry.employee_no)+' 行的工号重复')
      numbers.set(entry.employee_no,line)
    }
    ids.set(entry.id,line)
    lines.push(line)
    records.push(entry)
  }
  if (!records.length || records.length > 5000) throw new Error('请一次导入 1 至 5000 人')
  return { records, lines }
}

export async function readRoster(file, internal=false) {
  if (!file || file.size > 10 * 1024 * 1024) throw new Error('请选择不超过 10 MB 的花名册')
  if (/\.json$/i.test(file.name)) {
    let records
    try { records = JSON.parse(await file.text()) } catch { throw new Error('JSON 花名册格式错误，请检查后重试') }
    if (!Array.isArray(records) || !records.length) throw new Error('花名册需要包含员工记录数组')
    return {records, lines:[]}
  }
  const { readSheets } = await import('../shared/workbook.js')
  return parseRoster(await readSheets(file), internal)
}

export function rosterHint(error, lines) {
  const first = error.details?.[0]
  if (!first?.loc || !lines.length) return error
  const line = lines[first.loc[1]]
  const title = Object.keys(columns).find(k => columns[k] === first.loc[2])
  if (!line || !title) return error
  return new Error('第 ' + line + ' 行的' + title + '格式或长度不符合要求，请核对后重试')
}
