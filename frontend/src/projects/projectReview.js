import * as dom from '../shared/dom.js'
// The server checks speed against scale questions only. Old drafts can use
// an absolute time threshold instead of seconds per question.
const defaults = {ratio:95, per:3, seconds:20, missingRatio:50}
const percent = n => Number((n * 100).toFixed(6))

export function reviewFields(rules, existing) {
  const {btn,esc} = dom
  const per = rules.min_seconds_per_item ?? rules.seconds_per_question
  const whole = existing && per == null
  const threshold = (name,label,value,min,max) =>
    `<input aria-label="${label}" name="${name}" type="number" required step="${name==='seconds'?1:'any'}" min="${min}" max="${max}" value="${esc(value)}">`
  const row = (key,title,enabled,condition,help) =>
    `<tr><td><input aria-label="启用${title}" name="${key}" type="checkbox" value="${key==='feedback'?'on':'1'}" ${enabled?'checked':''}></td>
      <th scope="row">${title}</th><td>${condition}</td><td>${help}</td></tr>`
  const speed = whole ? '全卷用时 &lt; ' + threshold('seconds','全卷最少秒数',rules.min_seconds ?? defaults.seconds,0,600) :
    '用时 &lt; 量表题数 × ' + threshold('per','每道量表题最少秒数',per ?? defaults.per,0,600)
  return `<div class="review-settings">
    <table><thead><tr><th>启用</th><th>异常类型</th><th>判定条件</th><th>说明</th></tr></thead><tbody>
      ${row('check_uniform','直线作答',rules.check_uniform !== false,
        '同一分值占比 ≥ ' + threshold('ratio','同分占比阈值（%）',percent(rules.uniform_ratio ?? .95),.000001,100) + ' %',
        '至少有 5 道有效评分时，统计出现最多的分值。')}
      ${row('check_speed','作答过快',rules.check_speed !== false,speed + ' 秒',whole?'按整份问卷的用时判断。':'只统计量表题，开放题不计入题数。')}
      ${row('check_missing','无法评价过多',rules.check_missing !== false,
        '未给分占比 ≥ ' + threshold('missingRatio','未给分占比阈值（%）',percent(rules.missing_ratio ?? .5),.000001,100) + ' %',
        '统计量表题中未给出分值的题目，包括“无法评价”。')}
      ${row('feedback','开放题无效',rules.flag_empty_feedback,'空白、仅符号或无效用语','包括“无”“没有”“暂无”“不知道”。')}
    </tbody></table>
    <div class="tools"><output id="reviewSummary"></output>${btn('恢复默认判定规则','resetChecks',null,'sm',' type="button"')}</div>
    <p>命中规则的答卷交由 HR 复核，系统不会自动删除。关闭一项只会停用该项检查。</p>
  </div>`
}

export function summarizeChecks(form, items, reset = false) {
  const get = name => form.elements.namedItem(name)
  if (reset) {
    for (const [name,value] of Object.entries(defaults)) if (get(name)) get(name).value = value
    for (const key of ['check_uniform','check_speed','check_missing']) get(key).checked = true
    get('feedback').checked = false
  }
  const count = items.filter(q => q.kind === 'scale').length
  const enabled = form.querySelectorAll('.review-settings input:checked').length
  const seconds = get('per') ? count * Number(get('per').value) : Number(get('seconds').value)
  let time = ''
  if (get('check_speed').checked) {
    time = get('per') && !items.length ? '选择题本后计算时间阈值' :
      (get('per') ? count + ' 道量表题 × ' + get('per').value + ' 秒，' : '') +
      '用时低于 ' + Number(seconds.toFixed(4)) + ' 秒时标记'
  }
  form.querySelector('#reviewSummary').textContent = ['已启用 ' + enabled + ' 项规则',time].filter(Boolean).join('　')
}
