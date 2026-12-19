import { defaultWeights, operationKey, relationName, request } from './api.ts'
import './scoring.css'
import { answerExport } from './answerExport.js'

const groups = ['up', 'self', 'peer', 'down']
const enc = encodeURIComponent

export function reviewForm(config, live) {
  const { esc, btn } = window.App
  const { rules, text_items: text, editable } = config
  const percent = ratio => Number((ratio * 100).toFixed(6))
  const checked = new Set(rules.blank_subjective_ids)
  return `<details class="card"><summary>复核规则 · ${editable ? '可编辑' : '已锁定'}</summary>
    <form id="review-form"><fieldset ${editable ? '' : 'disabled'}>
      ${live?Object.entries({check_speed:'作答过快',check_uniform:'同分过多',check_missing:'无法评价过多',flag_empty_feedback:'空洞反馈'}).map(([key,title])=>
        `<label class="c-check"><input type="checkbox" name="${key}" ${rules[key]?'checked':''}> ${title}</label>`).join(''):''}
      <div class="c-fields">
        <label>整卷最低用时（秒）<input required type="number" name="min_seconds" min="0" max="600" value="${esc(rules.min_seconds)}"></label>
        <label>每道量表题最低秒数<input type="number" name="per_item" placeholder="留空按整卷" min="0.01" max="600" step="any" value="${esc(rules.min_seconds_per_item)}"></label>
        <label>同分比例（%）<input required type="number" name="uniform" min="0.01" max="100" step="any" value="${percent(rules.uniform_ratio)}"></label>
        <label>无法评价比例（%）<input required type="number" name="missing" min="0.01" max="100" step="any" value="${percent(rules.missing_ratio)}"></label>
      </div>
      <p>填写每题秒数后，整卷最低用时按量表题数换算。至少有 5 道有效评分时才检查同分比例。</p>
      ${text.length ? `<h4>允许留空交卷并转交 HR 复核的主观题</h4>${text.map(q =>
        `<label class="c-check"><input type="checkbox" name="blank" value="${esc(q.id)}" ${checked.has(q.id) ? 'checked' : ''}> ${esc(q.prompt)}${q.required ? '（原必答）' : ''}</label>`).join('')}` : ''}
    </fieldset></form>
    ${editable ? btn('保存复核规则', 'saveReviewRules') : ''}</details>`
}

export function rulePayload(form, version) {
  const data = new FormData(form)
  return {
    ...(form.elements.namedItem('check_speed') ? Object.fromEntries(['check_speed','check_uniform','check_missing','flag_empty_feedback']
      .map(key=>[key,data.has(key)])) : {}),
    expected_version: version, min_seconds: Number(data.get('min_seconds')),
    min_seconds_per_item: data.get('per_item') ? Number(data.get('per_item')) : null,
    uniform_ratio: Number(data.get('uniform')) / 100, missing_ratio: Number(data.get('missing')) / 100,
    blank_subjective_ids: data.getAll('blank'),
  }
}

export function weightForm(rules) {
  const { esc, btn } = window.App
  const weights = rules.weights?.self == null ? defaultWeights : rules.weights
  const summary = '<summary>计分权重 · ' + groups.map(g =>
    `<span class="c-weight">${relationName[g]} ${esc(weights[g])}%</span>`).join(' ') + '</summary>'
  if (rules.central_release) {
    return `<details class="card">${summary}<p>本项目按统一发卷时核准的权重计分，不能在此修改。</p></details>`
  }
  return `<details class="card">${summary}
    <form id="weights-form" class="c-fields">${groups.map(group =>
      `<label>${relationName[group]}（%）<input required type="number" name="${group}" min="0" max="100" step="any" value="${esc(weights[group])}"></label>`).join('')}</form>
    <div class="tools">${btn('保存权重', 'saveWeights')} <output id="weight-total">合计 100%</output>
    <span>保存后会重算已有成绩，已生成的报告保持原样。</span></div></details>`
}

export function readWeights(form) {
  const data = new FormData(form)
  const weights = Object.fromEntries(groups.map(group => [group, Number(data.get(group))]))
  return { weights, total: Object.values(weights).reduce((sum, n) => sum + n, 0) }
}

function reviewRow(row, index, active, status, live) {
  const { esc, btn } = window.App
  const pending = row.disposition === 'pending'
  const mode = row.rework_mode === 'SUBJECTIVE_ONLY' ? '补填主观题' : '整卷重填'
  const evidence = row.evidence || {}
  const evidenceText = [
    evidence.seconds != null ? `用时 ${esc(evidence.seconds)} 秒` : '',
    evidence.rated ? `最多同分 ${esc(evidence.most_frequent)} / ${esc(evidence.rated)} 题` : '',
    evidence.blank_ids?.length ? '空白题号 ' + esc(evidence.blank_ids.join('、')) : '',
  ].filter(Boolean).join(' · ')
  const details = `<details><summary>查看本轮答卷</summary><p>答卷 ${esc(row.id)} · 第 ${esc(row.attempt)} 轮</p><p>${evidenceText}</p>
    <dl>${Object.entries(row.answers).map(([key, v]) =>
      `<dt>${esc(key)} ${esc(row.questions?.[key] || '')}</dt><dd>${esc(v === null ? '无法评价' : String(v).trim() || '留空')}</dd>`).join('')}</dl></details>`
  return [
    `<strong>${esc(row.subject)}</strong><br>${esc(relationName[row.relation])}<br><span class="c-id">答卷 ${esc(row.id)}</span>`,
    `第 ${esc(row.attempt)} 轮${row.resubmitted ? ' · 重交' : ''}`,
    `<div class="c-flag">${esc(row.flags.join('、') || '本轮未发现异常')}</div>${details}`,
    (pending ? '<span class="c-pending">待复核</span>' : status(row.disposition) + (row.decision_reason ? `<p>理由 · ${esc(row.decision_reason)}</p>` : '')) +
      (live ? `<details class="appeal-note"><summary>申诉备注</summary><label>仅项目管理人员可见，保存不改变复核结果
        <textarea rows="3" maxlength="1500" required></textarea></label>${btn('保存备注','saveAppeal',index,'sm')}</details>` : ''),
    pending ? `<div class="c-decisions">
      ${btn('确认有效', 'decide', index + ':valid', 'primary sm')}
      ${active && row.flags.length ? btn('退回 · ' + mode, 'decide', index + ':resend', 'sm') : ''}
      ${btn('判无效', 'decide', index + ':excluded', 'danger sm')}</div>` : '已处理',
  ]
}

export function historyTable(runs, grid) {
  const { esc } = window.App
  if (!runs.length) return '<p>此成绩生成时尚未记录批次。</p>'
  return grid(['计算时间', '批次', '采用 / 未交 / 无效', '受保护题数', '上级 / 自评 / 平级 / 下属（%）'], runs.map(run => [
    esc(new Date(run.created_at).toLocaleString('zh-CN')),
    `<details><summary>${run.current ? '当前' : '历史'} · ${esc(run.run_id.slice(0, 8))}</summary>
      <p>批次 ${esc(run.run_id)}<br>题本 V${esc(run.bank_version)} · ${esc(run.algorithm)}
      <br>规则版本 ${esc(run.rule_version)}<br>输入版本 ${esc(run.input_version)}</p></details>`,
    ['valid', 'not_submitted', 'excluded'].map(key => esc(run.counts[key] || 0)).join(' / '),
    esc(run.suppressed_items), groups.map(g => esc(run.weights[g])).join(' / '),
  ]))
}

export async function scoring({ project, id, action, grid, status, link, main, live }) {
  const { btn, esc } = window.App
  if (!project) {
    const projects = await request('/projects')
    return grid(['项目', '状态'], projects.map(p => [link(p.name, 'scores', '', p.id), status(p.status)]))
  }
  const base = '/projects/' + enc(project)
  const [info, alerts, scores, config, notes] = await Promise.all([
    request(base), request(base + '/anomalies'), request(base + '/scores'), request(base + '/review-rules'),
    live ? request(base + '/appeal-notes') : [],
  ])
  const active = info.status === 'active'
  const canReturn = row => {
    const until = row.end_at ?? info.end_at
    return active && (!until || Date.parse(until) > Date.now())
  }
  const waiting = alerts.filter(row => row.disposition === 'pending')
  const priority = row => row.disposition !== 'pending' ? 2 : row.id === id ? 0 : 1
  alerts.sort((a, b) => priority(a) - priority(b))
  const keys = new Map()
  let pendingDecision

  async function save(path, method, body, idempotencyKey) {
    try {
      await request(base + path, method, body, { idempotencyKey })
    } catch (error) {
      if (error.status !== 409) throw error
      window.alert(error.message)
    }
    location.reload()
  }
  action('saveAppeal', async (index, el) => {
    const row = alerts[index]
    const text = el.closest('details').querySelector('textarea').value.trim()
    if (!text) throw new Error('请填写申诉备注')
    const key = JSON.stringify(['appeal', row.id, row.attempt, text])
    if (!keys.has(key)) keys.set(key, operationKey())
    await save('/appeal-notes/' + enc(row.id), 'POST', {attempt: row.attempt, text}, keys.get(key))
  })
  async function submitDecision(value, reason) {
    const [index, decision] = value.split(':')
    const row = alerts[index]
    const key = JSON.stringify([value, reason])
    if (!keys.has(key)) keys.set(key, operationKey())
    await save('/anomalies/' + enc(row.id) + '/' + decision, 'POST',
      { attempt: row.attempt, reason }, keys.get(key))
  }
  action('decide', async (value, el) => {
    const [index, decision] = value.split(':')
    const row = alerts[index]
    const label = row.subject + ' · ' + relationName[row.relation] + ' · 第 ' + row.attempt + ' 轮'
    if (decision === 'valid') {
      if (confirm(`确认将「${label}」的答卷判为有效？`)) await submitDecision(value, '')
      return
    }
    const dialog = main.querySelector('#review-decision')
    pendingDecision = value
    dialog.querySelector('h3').textContent = el.textContent.trim()
    dialog.querySelector('[data-review-subject]').textContent = label
    dialog.querySelector('[data-review-visibility]').textContent =
      decision === 'resend' ? '原作答人可在重填页面查看该原因。' : '判无效的原因仅 HR 可见。'
    dialog.querySelector('textarea').value = ''
    dialog.querySelector('[role=alert]').textContent = ''
    dialog.showModal()
  })
  action('cancelDecision', () => main.querySelector('#review-decision').close())
  action('submitDecision', async (_, el) => {
    const dialog = el.closest('dialog')
    const field = dialog.querySelector('textarea')
    const feedback = dialog.querySelector('[role=alert]')
    const reason = field.value.trim()
    if (!reason) {
      feedback.textContent = '请填写处理理由'
      field.focus()
      return
    }
    feedback.textContent = ''
    try { await submitDecision(pendingDecision, reason) }
    catch (error) { feedback.textContent = error.message }
  })
  action('process', async (path, el) => {
    if (confirm(`确认对「${info.name}」执行「${el.textContent}」？`)) await save('/' + path, 'POST')
  })
  action('generate', async subject => {
    const report = await request(base + '/reports/' + enc(subject) + (live ? '?template_only=true' : ''), 'POST')
    location.assign('?' + new URLSearchParams({ page: 'my-report', id: report.id }))
  })
  action('saveReviewRules', async () => {
    const form = main.querySelector('#review-form')
    if (form.reportValidity()) await save('/review-rules', 'PUT', rulePayload(form, config.version))
  })
  main.addEventListener('input', event => {
    if (event.target.form?.id !== 'weights-form') return
    const { total } = readWeights(event.target.form)
    const output = main.querySelector('#weight-total')
    output.textContent = '合计 ' + Number(total.toFixed(6)) + '%'
    output.classList.toggle('c-error', Math.abs(total - 100) > 1e-8)
  })
  action('saveWeights', async () => {
    const form = main.querySelector('#weights-form')
    if (!form.reportValidity()) return
    const { weights, total } = readWeights(form)
    if (Math.abs(total - 100) > 1e-8) throw new Error('四组权重之和须为 100%')
    if (confirm('确认保存权重并重算已有成绩？')) await save('/weights', 'PUT', { weights })
  })
  action('history', async subject => {
    const panel = main.querySelector('#score-history')
    const score = scores.find(s => s.subject_id === subject)
    const runs = await request(base + '/score-runs?subject_id=' + enc(subject))
    panel.innerHTML = `<h3>${esc(score.subject)} · 计算批次</h3>` + historyTable(runs, grid)
    panel.hidden = false
    panel.scrollIntoView({ block: 'nearest' })
  })

  const process = waiting.length ? '请先处理待复核答卷' : info.status === 'closed'
    ? btn('执行计分', 'process', 'score', 'primary') : active ? btn('关闭问卷回收', 'process', 'close', 'danger') : ''
  return `<section class="c-scoring">
    <div class="card c-title"><div><h3>${esc(info.name)}</h3><span>${status(info.status)} · 待复核 ${waiting.length} 份 · 已计分 ${scores.length} 人</span></div>
      <div class="tools">${answerExport(action,project)}<a class="btn" href="/api${esc(base)}/answers.csv" download>已交答卷明细（CSV）</a>${process}</div>
      ${active && !waiting.length ? '<p>关闭后无法继续作答或退回重填，请先核对回收进度。</p>' : ''}</div>
    <div class="card"><h3>答卷复核</h3>
      ${alerts.length ? grid(['被评人', '轮次', '检测结果', '状态', '处理'], alerts.map((row, index) => reviewRow(row, index, canReturn(row), status, live)))
        : '<p>暂无需要复核的答卷。可前往项目进度查看回收情况，答卷触发复核规则后会出现在这里。</p>'}</div>
    ${notes.length ? '<div class="card"><h3>申诉备注记录</h3>' +
      grid(['被评人 / 关系', '答卷 / 轮次', '申诉备注', '记录人', '记录时间'], notes.map(n => [
        esc(n.subject + ' · ' + relationName[n.relation]), esc(n.task + ' · 第 ' + n.attempt + ' 轮'),
        '<span class="appeal-record">'+esc(n.text)+'</span>', esc(n.actor), esc(new Date(n.created_at).toLocaleString('zh-CN')),
      ])) + '</div>' : ''}
    ${reviewForm(config, live)}${weightForm(info.rules)}
    <div class="card"><h3>计分结果</h3>${scores.length ? grid(['被评人', '有效答卷', '四组加权分', '他评均分', '操作'], scores.map(s => [
      esc(s.subject), esc(s.valid_count), esc(s.overall ?? '—'), esc(s.other_overall ?? '—'),
      btn('查看批次', 'history', s.subject_id, 'sm') + (live ? btn('逐题核对','items',s.subject_id,'sm') : '') + btn('生成报告', 'generate', s.subject_id, 'sm'),
    ])) + '<p>“—”表示样本不足或没有可展示的分数。</p>' : '<p>关闭回收并完成复核后，可在此查看计分结果。</p>'}</div>
    <div class="card" id="score-history" hidden></div>
    <dialog id="review-decision" class="c-review-dialog" aria-labelledby="review-decision-title">
      <h3 id="review-decision-title"></h3>
      <p data-review-subject></p><p data-review-visibility></p>
      <label>处理理由<textarea required autofocus maxlength="1000" rows="4"></textarea></label>
      <p class="c-error" role="alert"></p>
      <div class="tools">${btn('取消','cancelDecision')}${btn('确认处理','submitDecision',null,'primary')}</div>
    </dialog></section>`
}
