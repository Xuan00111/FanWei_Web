import { test, expect, type Page } from '@playwright/test'

const weights = { up: 30, self: 25, peer: 20, down: 25 }
const base = '/api/projects/demo-project'
const review = { id: 'task-1', subject: '周明', relation: 'down', disposition: 'pending',
  attempt: 2, answers: { q1: 4, q4: '<b>内容</b>' }, flags: [], resubmitted: true }
const score = { subject_id: 'one', subject: '周明', valid_count: 3, overall: null, other_overall: null }

async function serve(page: Page, status: string, alerts: unknown[] = [], scores: unknown[] = []) {
  const endpoints: Record<string, unknown> = {
    '/api/branding': { name: 'Sendex 360' }, [base + '/appeal-notes']: [],
    '/api/auth/capabilities': {}, '/api/auth/me': { role: 'hr', name: '陈敏' },
    [base]: { name: '示例测评', status, rules: { weights } },
    [base + '/anomalies']: alerts, [base + '/scores']: scores,
    [base + '/review-rules']: { editable: status === 'draft', version: 'one',
      rules: { min_seconds: 20, uniform_ratio: .9, missing_ratio: .5, blank_subjective_ids: [] },
      text_items: [{ id: 'q4', prompt: '请举例' }] },
    [base + '/score-runs']: [{ current: true, run_id: 'run-12345678', created_at: '2026-12-16T00:00:00Z',
      algorithm: 'item-v2', bank_version: 1, input_version: 'input-1', rule_version: 'rule-1', weights,
      counts: { valid: 3, excluded: 1 }, suppressed_items: 3 }],
  }
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ json: endpoints[path] ?? {} })
  })
  page.on('dialog', dialog => dialog.accept(dialog.type() === 'prompt' ? '请核对' : undefined))
  await page.goto('/mobile.html?page=scores&project=demo-project')
}

test('无标记的重交卷进入待审，操作绑定轮次且不能再次退回', async ({ page }) => {
  await serve(page, 'active', [review])
  await expect(page.getByText('本轮未发现异常')).toBeVisible()
  await expect(page.getByText('关闭问卷回收')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /退回/ })).toHaveCount(0)
  await page.getByText('查看本轮答卷').click()
  await expect(page.locator('dd').last()).toHaveText('<b>内容</b>')
  const submitted = page.waitForRequest(r => r.url().endsWith('/anomalies/task-1/valid'))
  await page.getByRole('button', { name: '确认有效' }).click()
  const request = await submitted
  expect(request.postDataJSON()).toEqual({ attempt: 2, reason: '' })
  expect(request.headers()['idempotency-key']).toBeTruthy()
})

test('主观题退回只传轮次和理由', async ({ page }) => {
  await serve(page, 'active', [{ ...review, flags: ['主观题空白'], rework_mode: 'SUBJECTIVE_ONLY' }])
  const submitted = page.waitForRequest(r => r.url().endsWith('/anomalies/task-1/resend'))
  await page.getByRole('button', { name: '退回 · 补填主观题' }).click()
  const panel = page.getByRole('dialog')
  await expect(panel).toContainText('原作答人可在重填页面查看该原因。')
  await panel.getByRole('textbox', { name: '处理理由' }).fill('请核对')
  await panel.getByRole('button', { name: '确认处理' }).click()
  expect((await submitted).postDataJSON()).toEqual({ attempt: 2, reason: '请核对' })
})

test('草稿规则按题号保存，换算百分数并携带版本', async ({ page }) => {
  await serve(page, 'draft')
  await page.getByText('复核规则 · 可编辑').click()
  await page.getByLabel('同分比例').fill('95')
  await page.getByLabel('请举例').check()
  const submitted = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/review-rules'))
  await page.getByRole('button', { name: '保存复核规则' }).click()
  expect((await submitted).postDataJSON()).toMatchObject({
    uniform_ratio: .95, expected_version: 'one', blank_subjective_ids: ['q4'],
  })
})

test('显示空值与批次，保存前提示四组权重合计', async ({ page }) => {
  await serve(page, 'closed', [], [score])
  await expect(page.getByRole('cell', { name: /^(四组加权分|他评均分) —$/ })).toHaveCount(2)
  await page.getByRole('button', { name: '查看批次' }).click()
  await expect(page.locator('#score-history')).toContainText('3 / 0 / 1')
  await page.getByText('计分权重', { exact: false }).first().click()
  await page.locator('[name=up]').fill('45')
  await expect(page.locator('#weight-total')).toHaveText('合计 115%')
  await page.locator('[name=down]').fill('10')
  const updated = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/weights'))
  await page.getByRole('button', { name: '保存权重' }).click()
  expect((await updated).postDataJSON()).toEqual({ weights: { ...weights, up: 45, down: 10 } })
})
