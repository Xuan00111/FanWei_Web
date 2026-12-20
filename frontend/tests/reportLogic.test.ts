import assert from 'node:assert/strict'
import test from 'node:test'
import { applyReportAction, average, contentChanged, difference, latestPublished, latestReports, reportReleasePayload, spread } from '../src/reports/reportLogic.ts'
import type { Report, ReportContent } from '../src/shared/api.ts'

const content: ReportContent = { summary: '原解读', strengths: '优势', development: '发展项', actions: '建议', feedback: '' }
function report(id: string, version = 1, status = 'published', project_id = 'project-one', subject_id = 'one'): Report {
  return { id, revision: 1, version, status, project_id, subject_id, project: project_id, subject: subject_id,
    department: '部门', source: 'template', content: { ...content },
    score: { overall: 4, dimensions: {}, valid_count: 3 }, notification_status: null,
    manual_only: false, confirmed_at: null, published_at: null }
}

test('乱序版本取最新；新草稿不遮挡已发布版本；不同人员和项目独立统计', () => {
  const rows = [report('old'), report('draft', 3, 'draft'), report('other-person', 1, 'published', 'project-one', 'two'),
    report('new', 2), report('other-project', 1, 'published', 'project-two')]
  assert.deepEqual(latestReports(rows).map(r => r.id), ['draft', 'other-person', 'other-project'])
  assert.deepEqual(latestPublished(rows).map(r => r.id), ['new', 'other-person', 'other-project'])
  const oneProject = latestPublished(rows).filter(r => r.project_id === 'project-one')
  assert.equal(oneProject.length, 2)
})

test('缺失样本不作为零分进入均值或差异，单个有效值不能形成分差', () => {
  assert.equal(average([null, 4, undefined, 2]), 3)
  assert.equal(average([null, undefined]), null)
  assert.equal(difference(null, 4), null)
  assert.equal(difference(3, 4), -1)
  assert.equal(spread([null, 4]), null)
  assert.equal(spread([2, null, 4]), 2)
})

test('提交审核先保存编辑内容，再提交最新草稿', async () => {
  const row = report('draft', 1, 'draft'), draft = { ...content, summary: '修改后的解读' }
  const calls: string[] = []
  const result = await applyReportAction(row, draft, 'review', async (url, method, body) => {
    calls.push(`${method} ${url}`)
    return { ...row, revision: row.revision + 1, content: body ?? draft, status: method === 'PUT' ? 'draft' : 'review' }
  }, saved => assert.equal(saved.content.summary, draft.summary))
  assert.deepEqual(calls, ['PUT /reports/draft?revision=1', 'POST /reports/draft/review?revision=2'])
  assert.equal(result.report.status, 'review')
})

test('审核、客户确认或退回时发现修订，保存后回草稿，不能沿用原确认', async () => {
  for (const [action, status] of [['approve', 'review'], ['confirm', 'customer'], ['return', 'confirmed']]) {
    const row = report('edited', 1, status), calls: string[] = []
    const result = await applyReportAction(row, { ...content, actions: '新建议' }, action, async (url, method, body) => {
      calls.push(method)
      return { ...row, status: 'draft', content: body!, confirmed_at: null }
    }, () => {})
    assert.deepEqual(calls, ['PUT'])
    assert.equal(result.requiresReview, true)
    assert.equal(result.report.status, 'draft')
  }
})

test('未修改的审核直接推进，不因无条件保存而重置审核状态', async () => {
  const row = report('review', 1, 'review'), calls: string[] = []
  const result = await applyReportAction(row, { ...content }, 'approve', async (url, method) => {
    calls.push(method)
    return { ...row, status: 'customer' }
  }, () => assert.fail('不应保存'))
  assert.deepEqual(calls, ['POST'])
  assert.equal(result.report.status, 'customer')
})

test('保存失败不能提交审核；保存后审核失败仍保留服务端已保存草稿', async () => {
  const row = report('failure', 1, 'draft'), draft = { ...content, summary: '新内容' }
  let count = 0
  await assert.rejects(applyReportAction(row, draft, 'review', async () => {
    count++; throw new Error('保存失败')
  }, () => assert.fail('未保存')), /保存失败/)
  assert.equal(count, 1)
  let saved: Report | null = null
  await assert.rejects(applyReportAction(row, draft, 'review', async (url, method) => {
    if (method === 'PUT') return { ...row, content: draft }
    throw new Error('审核失败')
  }, value => { saved = value }), /审核失败/)
  assert.ok(saved)
  assert.equal(contentChanged(saved!, draft), false)
})

test('开放报告逐份绑定页面上看到的修订号；不猜测缺失版本', () => {
  assert.deepEqual(reportReleasePayload([{ id: 'a', revision: 7, grant_revision: 1 }, { id: 'b', revision: 2, grant_revision: 3 }]), {
    grant_revisions:{a:1,b:3}, report_ids: ['a', 'b'], revisions: { a: 7, b: 2 },
  })
  assert.throws(() => reportReleasePayload([{ id: 'a', revision: 0 }]), /修订号/)
  assert.throws(() => reportReleasePayload([{id:'a',revision:2}]), /授权名单/)
  assert.throws(() => reportReleasePayload([]), /修订号/)
})
