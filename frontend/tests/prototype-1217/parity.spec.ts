import { expect, test as base, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const source = resolve(import.meta.dirname, '../../prototype-1217')
const original = resolve(import.meta.dirname, '../../../docs/项目资料/04-产品原型')
const files = { index: '360人才测评系统原型-单文件版.html', mobile: '360移动端原型-单文件版.html' }
const built = (name: keyof typeof files) => resolve(source, 'dist', name + '.html')

const test = base.extend({
  context: async ({ context }, use) => {
    const errors: string[] = []
    context.on('weberror', event => errors.push(event.error().message))
    await context.route(/^https?:/, route => {
      errors.push(route.request().url())
      return route.abort()
    })
    await use(context)
    expect(errors, '原型运行时出现了网络请求或未捕获的异常').toEqual([])
  },
})

test('统一换行符后，两个独立文件与 12 月 17 日原型全文一致', async () => {
  for (const name of ['index', 'mobile'] as const) {
    const [reference, result] = await Promise.all([resolve(original, files[name]), built(name)]
      .map(async file => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')))
    expect(result === reference, files[name]).toBe(true)
    expect(result).not.toMatch(/<script[^>]+src=|<link[^>]+stylesheet/i)
  }
})

async function pair(page: Page, name: keyof typeof files) {
  const reference = await page.context().newPage()
  const both = <T>(fn: (p: Page) => Promise<T>) => Promise.all([reference, page].map(fn))
  await both(p => p.clock.setFixedTime(new Date('2026-12-17T10:00:00+08:00')))
  const open = (query = '') => both(p => p.goto(pathToFileURL(p === page
    ? built(name) : resolve(original, files[name])).href + query))
  const click = (action: string, arg?: string) => both(p => p.locator(
    '[data-act="' + action + '"]' + (arg ? '[data-arg="' + arg + '"]' : '')).first().click())
  const compare = (label: string) => test.step(label, async () => {
    const [before, after] = await both(async p => {
      await expect(p.locator('#app')).not.toBeEmpty()
      await expect(p.locator('#toast-root')).toBeEmpty()
      await p.mouse.move(0, 0)
      await p.evaluate(() => window.scrollTo(0, 0))
      return p.locator('#app, #modal-root').evaluateAll(els => els.map(e => e.innerHTML).join(''))
    })
    expect(after === before, label + ' 页面结构').toBe(true)
    // 滚动和切换选项卡后等合成层稳定，保留最后一对完整截图。
    await expect(async () => {
      const [expected, actual] = await both(p => p.screenshot({
        animations: 'disabled', fullPage: true,
        path: test.info().outputPath(label + (p === page ? '-actual.png' : '-expected.png')),
      }))
      expect(actual.equals(expected), label + ' 完整页面截图').toBe(true)
    }).toPass({ timeout: 4000 })
  })
  return { both, open, click, compare }
}

const routes = {
  u26: ['workbench', 'todo', 'my-report', 'my-history', 'idp', 'team-result', 'compare',
    'assign-list', 'my-eval'],
  u13: ['workbench', 'project', 'project-detail', 'score-rule', 'send-setting', 'rel-hr',
    'progress', 'anomaly', 'report-list', 'notify', 'scoring', 'report-view', 'report-edit',
    'report-tpl', 'team-result', 'sub-report', 'compare', 'history', 'export', 'import',
    'ninebox', 'model', 'model-import', 'qbank', 'qbank-import', 'qbank-preview'],
  u14: ['users', 'user-detail', 'roles', 'org', 'org-sync', 'score-adjust', 'audit', 'settings'],
}

for (const [account, pages] of Object.entries(routes)) {
  test('PC 逐页核对 · ' + account, async ({ page }) => {
    const { open, compare } = await pair(page, 'index')
    for (const route of pages) {
      await open('?account=' + account + '&page=' + route)
      await expect(page.locator('.main')).not.toBeEmpty()
      await compare(account + '-' + route)
    }
  })
}

test('PC 七个演示账号均能进入各自的首页', async ({ page }) => {
  const { open, click, compare } = await pair(page, 'index')
  for (const id of ['u26', 'u1', 'u2', 'u8', 'u13', 'u14', 'u29']) {
    await open()
    await click('pickAccount', id)
    await expect(page.locator('[data-change="switchAccount"]')).toHaveValue(id)
    await expect(page.locator('.sidebar .on')).toHaveAttribute('data-arg', id === 'u14' ? 'users' : 'workbench')
    if (!(id in routes)) await compare(id + '-workbench')
    await click('doLogout')
    await expect(page.locator('.acct')).toHaveCount(7)
  }
})

test('PC 登录、指定、作答、漏答提示、切换身份和七步建项', async ({ page }) => {
  const { open, click, compare, both } = await pair(page, 'index')
  await open()
  await expect(page.locator('.acct')).toHaveCount(7)
  await compare('login')
  await click('pickAccount', 'u26')
  await click('go', 'todo')
  await click('openAssign', 'u1')
  await compare('u26-assign')
  await click('go', 'todo')
  await click('openSurvey', 'T6')
  await compare('u26-survey')
  await click('answer')
  await click('saveDraft')
  await expect(page.locator('#toast-root')).toContainText('草稿已保存')
  await click('submitSurvey')
  await expect(page.locator('#modal-root')).toContainText('无法提交')
  await compare('missing')
  await both(p => p.keyboard.press('Escape'))
  await both(p => p.locator('[data-change="switchAccount"]').selectOption('u13'))
  await click('go', 'project')
  await click('newProject')
  await compare('new-project')
  await both(p => p.locator('#w-name').fill('演示项目'))
  await click('wizNext')
  await expect(page.locator('#w-qbank')).toBeVisible()
  await compare('project-pool')
  await click('wizResetPool')
  for (const step of ['rules', 'weights', 'anomalies', 'readers', 'review']) {
    await click('wizNext')
    await compare('project-' + step)
  }
  await click('wizDone')
  await expect(page.locator('#modal-root')).toContainText('项目已创建并发布')
  await compare('project-published')
  await open('?account=u13&page=project')
  await expect(page.locator('.main')).not.toContainText('演示项目')
})

test('模型和题本导入、样例校验、本地生成 Excel 模板', async ({ page }) => {
  const { open, click, compare, both } = await pair(page, 'index')
  for (const [route, action, prefix] of [['model', 'importModel', 'mi'], ['qbank', 'qbankImport', 'qbi']]) {
    await open('?account=u13&page=' + route)
    await click(action)
    const [reference, result] = await both(async p => {
      const [file] = await Promise.all([
        p.waitForEvent('download'),
        p.locator('[data-act="' + prefix + 'Tpl"]').first().click(),
      ])
      expect(file.suggestedFilename()).toMatch(/\.xlsx$/)
      return readFile(await file.path())
    })
    expect(result.subarray(0, 4).toString('hex')).toBe('504b0304')
    expect(result.equals(reference)).toBe(true)
    for (const sample of ['bad', 'good']) {
      await click(prefix + 'Sample', sample)
      await compare(route + '-' + sample)
    }
  }
})

test('豁免审核、答卷复核、报告授权和读者名单', async ({ page }) => {
  const { open, click, compare } = await pair(page, 'index')
  for (const [route, action] of [
    ['rel-hr', 'auditExempt'], ['anomaly', 'openAnomalyRule'], ['anomaly', 'viewSheet'],
    ['report-list', 'repAuthSet'], ['report-list', 'repAuthWho'],
  ]) {
    await open('?account=u13&page=' + route)
    await click(action)
    await expect(page.locator('#modal-root .modal')).toBeVisible()
    await compare(action)
  }
})

test('手机任务、消息、选人、答卷、切换账号和退出', async ({ page }) => {
  const { open, click, compare, both } = await pair(page, 'mobile')
  await open()
  await compare('mobile-desktop')
  await both(p => p.setViewportSize({ width: 390, height: 844 }))
  await compare('mobile-task')
  await click('mTab', 'msg')
  await compare('mobile-msg')
  await click('mTab', 'task')
  await click('mOpenAssign', 'u1')
  await compare('mobile-assign')
  await click('mAdd', 'u1|peer')
  await compare('mobile-select')
  await click('mPickToggle')
  await click('mPickOk')
  await click('mRemove')
  await compare('mobile-confirm')
  await click('mCfmCancel')
  await click('mBack')
  await click('mOpenSurvey', 'T6')
  await compare('mobile-survey')
  await click('mAnswer')
  await click('mNext')
  await click('mPrev')
  await expect(page.locator('.opt-v.on')).toHaveCount(1)
  await click('mBars')
  await click('mSaveDraft')
  await expect(page.locator('#toast-root')).toContainText('草稿已保存')
  await compare('mobile-draft')
  await click('mBack')
  await click('mTab', 'me')
  await compare('mobile-me')
  await both(p => p.locator('select[data-change="mSwitchAccount"]').selectOption('u8'))
  await compare('mobile-switch')
  await click('mTab', 'me')
  await click('mLogout')
  await compare('mobile-login')
  await click('mSsoLogin')
  await expect(page.locator('.ph-head')).toContainText('我的测评任务')
})
