import * as dom from '../shared/dom.js'
import { operationKey, request } from '../shared/api.ts'

// Only centrally released projects have a ready state. Never infer release
// eligibility from a filtered page, completion percentage or current nominee.
function waiting(project, people) {
  return project?.rules?.central_release && project.status === 'active' &&
    Date.parse(project.end_at) > Date.now() && people?.length > 0 &&
    !people.some(person => person.review === 'approved')
}

export function canRelease(project, people = project?.participants) {
  return waiting(project, people) && people.every(person => person.review === 'ready')
}

export function releasePanel(project, people, action, link) {
  if (!waiting(project, people)) return ''
  const ready = people.filter(person => person.review === 'ready').length
  const count = '名单已核准 ' + ready + ' / ' + people.length + ' 人'
  if (!canRelease(project, people)) return `<div class="release-panel">
    <div><strong>${count}</strong><p>全部名单核准后即可统一发卷。</p></div>
    ${link ? link('查看待处理名单','relations','',project.id,'btn') : ''}</div>`
  const key = operationKey()
  action('releaseBatch', async () => {
    if (!canRelease(project, people)) throw Error('项目已截止，请刷新后核对状态。')
    if (!confirm('确认向「' + project.name + '」中 ' + ready + ' 位被评人的全部评价人统一发卷？发卷后不能整份退回。')) return
    const result = await request('/projects/' + encodeURIComponent(project.id) + '/issue','POST',undefined,{idempotencyKey:key})
    if (!Number.isInteger(result.queued) || result.queued < 1) throw Error('发卷结果未确认，请刷新进度看板核对。')
    window.alert('已排队 ' + result.queued + ' 份问卷')
    location.reload()
  })
  return `<div class="release-panel ready"><div><strong>${count}</strong>
    <p>全部名单已通过，尚未发卷。确认后将为全项目的评价人创建作答任务。</p></div>
    ${dom.btn('统一发卷','releaseBatch',null,'primary')}</div>`
}
