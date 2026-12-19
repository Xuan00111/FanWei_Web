import { parseTemplate, pilotDimensions, checkPilot, dimensionSummary, frequencyLabels } from './bankTemplate.js'
import { competencies } from './competencies.js'
import { catalogVersion, request } from './api.ts'

const anchors = Object.fromEntries(frequencyLabels.map((label,i) => [i+1,label]))

export function bankEditor({ main, action, guards, live }, banks) {
  const { esc, btn } = window.App
  const find = selector => main.querySelector(selector)
  let items = []
  let dirty = false
  guards.register(() => !dirty)
  function reviewSelection() {
    sync()
    const selected = items.filter(q => q.include)
    const errors = find('#pilotCheck').checked ? checkPilot(selected) : []
    find('#bankCheckResult').innerHTML = `<p>已选 ${selected.length} 题 · ${esc(dimensionSummary(selected))}</p>` +
      (errors.length ? `<div class="alert danger">${errors.map(esc).join('<br>')}</div>` :
        find('#pilotCheck').checked ? '<p>一期题号、维度、必答及频率选项核对通过。题干和能力项映射仍需人工确认。</p>' : '')
    return errors
  }
  action('pilotSelect', () => {
    const names = new Set(pilotDimensions.map(([name]) => name))
    for (const el of main.querySelectorAll('#bankGroups input')) el.checked = names.has(el.value)
    find('#pilotCheck').checked = true
    reviewSelection()
  })
  main.addEventListener('change', e => {
    if (e.target.matches('.bankKind')) {
      const i = Number(e.target.closest('[data-index]').dataset.index)
      sync()
      items[i].kind = e.target.value
      if (items[i].kind === 'scale') items[i].options = { ...anchors }
      redraw(i)
    }
    if (e.target.matches('#pilotCheck,#bankGroups input,#bankItems input,#bankItems textarea')) reviewSelection()
  })
  function applyModel(model) {
    sync()
    const bindings = items.map(q => model.items.find(item => item.active && item.category === q.category && item.name === q.dimension))
    const missing = items.filter((q,i) => q.include && q.kind === 'scale' && !bindings[i])
    if (!items.length || missing.length) throw new Error('请先载入题本并核对维度，未匹配题号 ' + missing.slice(0,5).map(q => q.id).join('、'))
    items.forEach((q,i) => {
      q.model_id = bindings[i] ? model.id : ''
      q.competency_code = bindings[i]?.code || ''
    })
    redraw(-1)
    find('#boundModel').textContent = '已绑定 ' + model.name + ' ' + catalogVersion(model) + ' · ' + (model.audience || '通用')
    window.App.toast('已绑定 ' + model.name + ' ' + catalogVersion(model) + '，请保存题本新版本')
  }
  function render() {
    const form = find('#bankItems')
    form.innerHTML = items.map((q, index) => {
      const field = (key, label, max) => `<label>${label}<input name="${key}" maxlength="${max}"
        value="${esc(q[key] || '')}" ${['id','dimension','prompt'].includes(key) ? 'required' : ''}></label>`
      return `<details class="b-question" data-index="${index}"><summary>${index + 1}. ${esc(q.id)} · ${esc(q.competency_code || '')} ${esc(q.dimension)} · ${esc(q.prompt || '待填写')}</summary>
        <div class="b-fields">${field('id','题号',64)}${field('category','一级维度',100)}${field('dimension','二级维度',100)}
        ${field('subdimension','子维度',100)}${field('definition','子维度定义',1500)}${field('benchmark','达标参照',1500)}</div>
        ${live ? `<label>题型<select class="bankKind"><option value="scale">量表题</option><option value="text" ${q.kind==='text'?'selected':''}>开放题</option></select></label>` : ''}
        <label>题目陈述<textarea name="prompt" maxlength="600" required>${esc(q.prompt)}</textarea></label>
        <div class="b-fields">${q.kind === 'text' ? `<label>字数上限<input type="number" name="max_chars" min="1" max="2000" required value="${q.max_chars || 2000}"></label>` :
          Object.entries(anchors).map(([n,label]) => `<span>${n} 分 · ${esc(label)}</span>`).join('')}</div>
        <div class="tools">${btn('上移','bankUp',index)}${btn('下移','bankDown',index)}${btn('移除','bankRemove',index)}</div></details>`
    }).join('')
    items.forEach(q => { q.groupKey = q.dimension })
    const dimensions = [...new Set(items.map(q => q.dimension))]
    find('#bankGroups').innerHTML = `<strong>${items.length} 题 · ${dimensions.length} 个二级维度</strong>　勾选要保存的维度
      <div class="tools">${dimensions.map(d => `<label><input type="checkbox" checked value="${esc(d)}"> ${esc(d || '待填写')}（${items.filter(q => q.dimension === d).length}）</label>`).join('')}</div>`
    dirty = true
  }
  function focus(index) {
    const el = find(`[data-index="${index}"]`)
    if (el) {
      el.open = true
      el.scrollIntoView({ block: 'center' })
    }
  }
  function sync() {
    const checked = new Set([...main.querySelectorAll('#bankGroups input:checked')].map(el => el.value))
    main.querySelectorAll('#bankItems details').forEach((detail, i) => {
      const q = items[i]
      q.include = checked.has(q.groupKey ?? q.dimension)
      for (const el of detail.querySelectorAll('input,textarea')) {
        q[el.name] = el.type === 'number' ? Number(el.value) : el.value.trim()
      }
    })
  }
  function redraw(index) {
    render()
    for (const el of main.querySelectorAll('#bankGroups input'))
      el.checked = items.some(q => q.dimension === el.value && q.include !== false)
    reviewSelection()
    focus(index)
  }
  for (const [name, delta] of [['bankUp', -1], ['bankDown', 1], ['bankRemove', 0]]) {
    action(name, value => {
      const i = Number(value)
      if (i + delta < 0 || i + delta >= items.length) return
      sync()
      const removed = items.splice(i, 1)[0]
      if (delta) items.splice(i + delta, 0, removed)
      redraw(i + delta)
    })
  }
  action('addItem', kind => {
    sync()
    items.push({ id: '', dimension: '', kind, prompt: '', options: { ...anchors }, required: true })
    redraw(items.length - 1)
  })
  action('readBank', async () => {
    const file = find('#bankFile').files[0]
    if (!file) throw new Error('请先选择题本')
    if (dirty && !confirm('重新读取将替换当前编辑内容，确认继续？')) return
    const { readSheets } = await import('./workbook.js')
    const { items: rows, warnings, errors } = parseTemplate(await readSheets(file))
    find('#bankNotes').innerHTML = errors.length ? `<div class="alert danger">${errors.map(esc).join('<br>')}</div>` :
      warnings.map(w => `<label class="alert warn"><input type="checkbox" required> ${esc(w)} 我已核对</label>`).join('')
    items = errors.length ? [] : rows
    find('#boundModel').textContent = ''
    find('#bankName').value = file.name.replace(/\.[^.]+$/, '').slice(0,100)
    render()
    reviewSelection()
    dirty = !!items.length
  })
  action('deleteBank', async (id, el) => {
    const bank = banks.find(b => b.id === id)
    if (!confirm(`确定删除「${bank.name}」${catalogVersion(bank)}？被引用的版本无法删除。`)) return
    await request('/banks/' + encodeURIComponent(id), 'DELETE')
    banks.splice(banks.indexOf(bank), 1)
    el.closest('.tools').remove()
    for (const item of main.querySelectorAll('[data-pending-bank]'))
      if (item.dataset.pendingBank === id) item.remove()
    for (const option of find('#bankSource').options)
      if (option.value === id) option.remove()
    if (!banks.length) find('#bankVersions').insertAdjacentText('beforeend','暂无题本')
    window.App.toast('已删除题本版本')
  })
  action('copyBank', id => {
    const bank = banks.find(b => b.id === (id || find('#bankSource').value))
    if (!bank) throw new Error('请选择已有题本版本')
    if (dirty && !confirm('放弃当前编辑内容并载入所选版本？')) return
    find('#bankSource').value = bank.id
    find('#bankNotes').textContent = '按通用题干复制，统一为五级量表、全部必答，原版本保留。'
    find('#bankName').value = bank.name
    if(live) {
      find('#bankAudience').value=bank.audience || ''
      find('#bankLabel').value=bank.version_label || ''
    }
    find('#boundModel').textContent = boundLabel(bank)
    items = structuredClone(bank.items).map(q => ({ ...q, options: { ...anchors }, required: true, role_prompts: {} }))
    render()
    reviewSelection()
    if (id) focus(0)
  })
  action('toggleBank', async id => {
    const bank = banks.find(b => b.id === id)
    const active = bank.active === false
    if (!confirm(`确认${active ? '启用' : '停用'}题本「${bank.name}」${catalogVersion(bank)}？停用后不可再建项或发布。已发布项目不受影响。`)) return
    await request('/banks/' + encodeURIComponent(id) + '/availability','PUT',{ active, previous:!active })
    location.reload()
  })
  action('publishBank', async id => {
    const bank = banks.find(b => b.id === id)
    if (!confirm(`已核对题干、能力项和锚点，确认发布「${bank.name}」${catalogVersion(bank)} 共 ${bank.items.length} 题？`)) return
    await request('/banks/' + encodeURIComponent(id) + '/publish','POST')
    location.reload()
  })
  action('saveBank', async () => {
    if (find('#bankNotes .danger')) throw new Error('请修复模板后重新读取')
    if (find('#bankNotes input:not(:checked)')) throw new Error('请先确认题数差异')
    if (reviewSelection().length) {
      find('#bankCheckResult').scrollIntoView({block:'center'})
      throw new Error('本次勾选了一期清单，请先处理差异')
    }
    const name = find('#bankName').value.trim()
    const selected = items.filter(q => q.include)
    if (!name || !selected.some(q => q.kind === 'scale')) throw new Error('请填写题本名称，并至少选择一道量表题')
    for (const [i, q] of items.entries()) {
      if (!q.include) continue
      const invalid = find(`[data-index="${i}"] :invalid`)
      if (invalid || !q.prompt || !q.dimension || !/^[a-zA-Z0-9_-]+$/.test(q.id)) {
        focus(i)
        invalid?.reportValidity()
        throw new Error(`请核对第 ${i + 1} 题的题号、维度、题干和选项`)
      }
    }
    if (!confirm(`保存「${name}」为新版本，共 ${selected.length} 题，全部必答。已发布项目不受影响。`)) return
    const saved = await request('/banks', 'POST', { name, staged:true, pilot:find('#pilotCheck').checked, unified: true,
      ...(live ? {audience:find('#bankAudience').value,version_label:find('#bankLabel').value} : {}),
      items: selected.map(({include, groupKey, max_chars, options, ...q}) =>
        q.kind === 'text' ? { ...q, max_chars } : { ...q, options }) })
    dirty = false
    window.alert(`已保存 ${saved.name} · V${saved.version}。请在题本管理中核对后发布。`)
    location.reload()
  })
  const models = competencies({ main, action, guards, live }, () => {
    sync()
    return items.filter(q => q.include)
  }, applyModel)
  const boundLabel = b => b.model ? `模型 ${b.model.name} ${catalogVersion(b.model)} · ${b.model.audience || '通用'}${b.model.active === false ? '（模型停用）' : ''}` : '未绑定能力模型'
  return models + `<details class="card b-panel"><summary>题本管理 · 导入、预览与新版本</summary>
    <a class="btn" href="/templates/questions.xlsx" download="测评题本模板.xlsx">下载题本模板</a>
    <details id="bankVersions"><summary>题本版本与启停</summary>
      ${banks.map(b => `<div class="tools"><span>${esc(b.name)} ${esc(catalogVersion(b))} · ${b.items.length} 题 ·
      ${esc(boundLabel(b))} · ${b.published ? '已发布' : '未发布'} · ${b.active === false ? '已停用' : '已启用'}</span>
      ${btn(b.active === false ? '启用题本' : '停用题本','toggleBank',b.id)}
      ${live ? btn('编辑为新版本','copyBank',b.id)+btn('删除题本版本','deleteBank',b.id,'danger') : ''}</div>`).join('') || '暂无题本'}
    </details>
    ${banks.filter(b => b.published === false).map(b => `<details class="b-question" data-pending-bank="${esc(b.id)}">
      <summary>待发布 · ${esc(b.name)} ${esc(catalogVersion(b))} · ${b.items.length} 题</summary>
      <p>批次 ${esc(b.batch)} · ${b.pilot ? '一期 85 题' : '通用题本'}</p>
      <p>${esc(dimensionSummary(b.items))}</p>
      <div class="b-roster">${b.items.map(q => `<p>${esc(q.id)} · ${esc(q.dimension)} · ${esc(q.competency_code || '未绑定编码')}<br>
        ${esc(q.prompt)} · ${q.required ? '必答' : '选答'}<br>${q.kind === 'scale' ? esc(Object.values(q.options).join(' / ')) : '开放题'}</p>`).join('')}</div>
      <p>${esc(boundLabel(b))}</p>${b.active === false || b.model?.active === false ? '请先启用关联版本' : btn('核对并发布题本','publishBank',b.id,'primary')}</details>`).join('')}
    <details open><summary>从文件导入</summary><p>表头按题号、一级维度、二级维度、子维度、子维度定义、题目陈述、1–5 分锚点排列。请勿上传已填写的答卷。</p>
    <div class="tools"><input id="bankFile" type="file" accept=".xlsx,.xls,.csv">${btn('读取题本','readBank')}</div></details>
    <details><summary>复制已有版本</summary><div class="tools"><select id="bankSource"><option value="">已有版本</option>${banks.map(b => `<option value="${esc(b.id)}">${esc(b.name)} · ${esc(catalogVersion(b))}</option>`).join('')}</select>
    ${btn('复制并编辑','copyBank')}</div></details><div id="bankNotes"></div><p id="boundModel"></p>
    ${live?`<div class="tools"><label>版本标签 <input id="bankLabel" maxlength="64"></label>
      <label>适用对象 <input id="bankAudience" list="knownLevels" maxlength="100"></label>${btn('建立空白草稿','emptyBank')}</div>`:''}
    <div class="tools"><label>题本名称 <input id="bankName" maxlength="100"></label>${btn('添加量表题','addItem','scale')}
    ${btn('添加开放题','addItem','text')}</div><div id="bankGroups"></div>
    <div class="tools">${btn('选取一期 10 个维度','pilotSelect')}
    <label><input id="pilotCheck" type="checkbox">按 SRS 附录 C.1 核对 85 题（保存时服务器复核）</label></div>
    <div id="bankCheckResult" aria-live="polite"></div><div id="bankItems"></div>
    ${btn('保存为新版本','saveBank',null,'primary')}</details>`
}
