import { catalogVersion, request } from './api.ts'

const fields = {category:'能力维度',code:'能力项编码',name:'能力项名称',description:'能力描述',low:'1 分行为',middle:'3 分行为',high:'5 分行为'}

export function competencies({ main, action, guards, live }, readQuestions, applyModel) {
  const { esc, btn, toast } = window.App
  const find = s => main.querySelector(s)
  let models = []
  let dirty = false
  guards.register(() => !dirty)
  main.addEventListener('input', e => {
    if (e.target.closest('#bModelItems') || e.target.matches('#bModelName,#bAudience,#modelDescription,#modelLabel,#modelCategories')) dirty = true
  })
  function row(item = {}) {
    return `<details class="b-question" ${item.code ? '' : 'open'}><summary>${esc(item.category)} / ${esc(item.name || '新能力项')} · ${esc(item.code)}</summary>
      <div class="b-fields">${Object.entries(fields).map(([k,name]) => `<label>${name}
        <input name="${k}" value="${esc(item[k])}" ${['category','name','code'].includes(k) ? 'required' : ''}></label>`).join('')}</div>
      ${live ? `<div class="b-fields"><label>能力层级<input name="level" maxlength="100" value="${esc(item.level || '')}"></label>
        <label>能力项权重（%）<input name="weight" type="number" step="any" min="0" max="100" placeholder="选填，0 至 100" value="${esc(item.weight ?? '')}"></label></div>` : ''}
      <label><input type="checkbox" name="active" ${item.active === false ? '' : 'checked'}> 启用此能力项</label>
      ${btn('从新版中移除','removeCompetency')}</details>`
  }
  function render(items) {
    if (dirty && !confirm('替换当前尚未保存的模型编辑内容？')) return false
    find('#bModelItems').innerHTML = items.map(row).join('')
    dirty = true
    return true
  }
  function selected() {
    const model = models.find(m => m.id === find('#bModels').value)
    if (!model) throw new Error('请加载并选择模型版本')
    return model
  }
  async function load() {
    models = await request('/competency-models')
    find('#bModels').innerHTML = models.map(m =>
      `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(catalogVersion(m))} · ${esc(m.audience || '通用')}${m.active === false ? '（停用）' : ''}</option>`).join('') ||
      '<option value="">暂无模型</option>'
  }
  action('loadModels', load)
  action('toggleModel', async () => {
    const model = selected()
    const active = model.active === false
    if (!confirm(`确认${active ? '启用' : '停用'}模型「${model.name}」${catalogVersion(model)}？停用后关联题本不可再建项或发布。已发布项目不受影响。`)) return
    await request('/competency-models/' + encodeURIComponent(model.id) + '/availability', 'PUT', { active, previous:!active })
    location.reload()
  })
  action('deleteModel', async () => {
    const m = selected()
    if (!confirm(`确定删除「${m.name}」${catalogVersion(m)}？被引用的版本无法删除。`)) return
    await request('/competency-models/' + encodeURIComponent(m.id), 'DELETE')
    await load()
    if (!dirty && find('#bModelItems').dataset.source === m.id) {
      find('#bModelItems').replaceChildren()
      for (const el of main.querySelectorAll('#bModelName,#bAudience,#modelDescription,#modelLabel,#modelCategories')) el.value = ''
    }
    toast('已删除模型版本')
  })
  action('editModel', () => {
    const model = selected()
    if (render(model.items)) {
      find('#bModelItems').dataset.source = model.id
      find('#bModelName').value = model.name
      find('#bAudience').value = model.audience || ''
      if (live) {
        find('#modelDescription').value = model.description || ''
        find('#modelCategories').value = (model.categories || []).join('、')
        find('#modelLabel').value = model.version_label || ''
      }
      dirty = false
    }
  })
  action('useModel', () => {
    const model = selected()
    if (model.active === false) throw new Error('该模型版本已停用，请选用其他版本')
    applyModel(model)
  })
  action('removeCompetency', (_, el) => { el.closest('details').remove(); dirty = true })
  action('addCompetency', () => {
    find('#bModelItems').insertAdjacentHTML('beforeend',row())
    dirty = true
  })
  action('buildModel', () => {
    const grouped = new Map()
    for (const q of readQuestions()) {
      if (q.kind !== 'scale') continue
      const key = JSON.stringify([q.category,q.dimension])
      if (!grouped.has(key)) grouped.set(key, { category:q.category, name:q.dimension,
        code:q.competency_code || 'C' + String(grouped.size+1).padStart(2,'0'), description:q.benchmark })
    }
    if (!grouped.size) throw new Error('请先读取题本或复制已有题本')
    render([...grouped.values()])
  })
  action('importModelSheet', async () => {
    const file = find('#bModelFile').files[0]
    if (!file) throw new Error('请先选择能力模型表')
    const { readSheets } = await import('./workbook.js')
    const sheets = await readSheets(file)
    const versions = sheets.filter(s => s.rows.some(r => r[0] === '能力维度'))
    if (versions.length !== 1) throw new Error('请提供一张带有表头的能力模型表')
    const rows = versions[0].rows
    const index = rows?.findIndex(r => r[0] === '能力维度')
    const norm = value => String(value || '').replace(/\s/g,'')
    if (Object.values(fields).some((title,i) => norm(rows[index][i]) !== norm(title)))
      throw new Error('请核对能力模型表头，按模板顺序保留全部七列')
    const items = rows.slice(index+1).map((r,i) => {
      if (!r.some(Boolean)) return null
      const item = Object.fromEntries(Object.keys(fields).map((k,col) => [k,String(r[col] ?? '').trim()]))
      if (!item.category || !item.code || !item.name) throw new Error('第 ' + (i+index+2) + ' 行缺少维度、编码或名称')
      return item
    }).filter(Boolean)
    render(items)
  })
  action('saveModel', async mode => {
    const invalid = find('#bModelItems input:invalid')
    if (invalid) {
      invalid.closest('details').open = true
      invalid.reportValidity()
      return
    }
    const items = [...main.querySelectorAll('#bModelItems details')].map(group =>
      Object.fromEntries([...group.querySelectorAll('input')].map(el => [el.name,el.type === 'checkbox' ? el.checked : el.value.trim()])))
    if (live) for (const item of items) item.weight = item.weight === '' ? null : Number(item.weight)
    const name = find('#bModelName').value.trim()
    const draft = !!live && mode === 'draft'
    if (!name || (!draft && !items.length)) throw new Error('请填写模型名称并添加能力项')
    const extra = live ? {draft, description:find('#modelDescription').value, version_label:find('#modelLabel').value,
      categories: find('#modelCategories').value.split(/[、，,]/).map(s=>s.trim()).filter(Boolean)} : {}
    const result = await request('/competency-models','POST',{name,items,audience:find('#bAudience').value.trim(),...extra})
    dirty = false
    find('#bModelItems').dataset.source = result.id
    await load()
    find('#bModels').value = result.id
    toast('已保存能力模型 V' + result.version)
  })
  return `<details class="card b-panel"><summary>能力模型 · 维护与绑定</summary>
    <p>可先在题本管理中读取 Excel，再从题本提取一级维度和二级能力项。自动生成的编码可在保存前修改。修改已有模型会生成新版本。</p>
    <div class="tools">${btn('加载模型列表','loadModels')}<select id="bModels" aria-label="能力模型版本"></select>
    ${btn('查看并编辑','editModel')}${btn('绑定到当前题本','useModel')}${btn('启用或停用模型版本','toggleModel')}${live ? btn('删除模型版本','deleteModel',null,'danger') : ''}</div>
    ${live ? '<p class="live-note">能力层级和能力项权重随模型版本保存。各评价关系的计分权重仍在项目中设置。</p>' : ''}
    <a class="btn" href="/templates/model.xlsx" download="能力模型模板.xlsx">下载能力模型模板</a>
    <div class="tools">${btn('从当前题本提取','buildModel')}${btn('新增能力项','addCompetency')}</div>
    <details><summary>从能力模型表导入</summary><p>按能力维度、能力项编码、能力项名称、能力描述、1 / 3 / 5 分行为共七列排列。</p>
    <input type="file" accept=".xlsx,.xls,.csv" id="bModelFile">${btn('读取能力表','importModelSheet')}</details>
    <div class="tools"><label>模型名称 <input id="bModelName" maxlength="100"></label>
    <label>适用序列 <input id="bAudience" placeholder="通用或具体岗位序列" maxlength="100"></label>${btn('保存模型新版本','saveModel',null,'primary')}</div>
    ${live ? `<div class="b-fields"><label>版本标签<input id="modelLabel" maxlength="64"></label>
    <label>维度（用顿号分开）<input id="modelCategories" list="knownCategories"></label>
    <label>模型说明<input id="modelDescription" maxlength="1500"></label>${btn('保存为模型草稿','saveModel','draft')}</div>` : ''}
    <div id="bModelItems"></div></details>`
}
