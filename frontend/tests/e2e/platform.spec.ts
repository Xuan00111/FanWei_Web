import { expect, test, type Page } from '@playwright/test'

async function mock(page: Page, endpoints: Record<string, unknown>) {
  const calls: string[] = []
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname.slice(4)
    calls.push(path)
    if (path === '/auth/me' && !endpoints[path]) {
      await route.fulfill({status: 401, json: {detail: '请登录'}})
    } else if (path in endpoints) await route.fulfill({json: endpoints[path]})
    else await route.fulfill({status: 503, json: {detail: '服务不可用'}})
  })
  return calls
}

test('生产配置忽略原型和账号参数，保留 OA 待办', async ({ page }) => {
  const calls = await mock(page, { '/auth/capabilities': {demo:false, sso:true} })
  await page.goto('/?preview=1&account=u13&page=todo&id=abc&project=demo')
  await expect(page.getByText('通过泛微OA登录')).toBeVisible()
  await expect(page.locator('.acct')).toHaveCount(0)
  expect(calls).toEqual(['/auth/capabilities','/auth/me'])
  expect(await page.evaluate(() => document.querySelectorAll('script[src*="/js/data"]').length)).toBe(0)
  const redirect = page.waitForRequest(r => r.url().includes('/api/auth/sso/start'))
  await page.getByText('通过泛微OA登录').click()
  expect(new URL((await redirect).url()).search).toBe('?page=todo&id=abc&project=demo')
})

test('连接失败时不能进入演示身份', async ({ page }) => {
  await mock(page, {})
  await page.goto('/?preview=1')
  await expect(page.getByRole('alert')).toContainText('服务不可用')
  await expect(page.locator('.acct')).toHaveCount(0)
})

test('电脑原型使用自带角色，不调用登录接口', async ({ page }) => {
  const calls = await mock(page, { '/auth/capabilities': {demo:true} })
  await page.goto('/?preview=1')
  await page.locator('.acct').first().click()
  await expect(page.locator('.topbar')).toContainText('演示数据')
  expect(calls).toEqual(['/auth/capabilities'])
})

test('移动原型独立启动', async ({ page }) => {
  const calls = await mock(page, { '/auth/capabilities': {demo:true} })
  await page.setViewportSize({width:390,height:844})
  await page.goto('/mobile.html?preview=1')
  await expect(page.locator('.phone .ph-head')).toContainText('我的测评任务')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390)
  expect(calls).toEqual(['/auth/capabilities'])
})

test('员工不能从网址进入管理界面', async ({page}) => {
  const calls = await mock(page, { '/auth/capabilities': {}, '/auth/me': {role:'employee', name:'测试'} })
  await page.goto('/?page=people')
  await expect(page.locator('main')).toContainText('无权')
  expect(calls).not.toContain('/people')
})

test('报告从后端读取并转义文本', async ({ page }) => {
  await mock(page, { '/auth/capabilities': {}, '/auth/me': {role:'employee', name:'测试'},
    '/reports/example': {score:{overall:4},content:{summary:'<strong>测试</strong>'},status:'published'} })
  await page.goto('/?page=my-report&id=example')
  await expect(page.locator('.narrative').first()).toHaveText('<strong>测试</strong>')
  await expect(page.locator('main strong')).toHaveCount(0)
  await expect(page.locator('[data-act=reportAction]')).toHaveCount(0)
})
