import { expect, test, type Page } from '@playwright/test'

async function mock(page: Page, endpoints: Record<string, unknown>) {
  endpoints = {'/branding':{name:'Sendex 360'}, '/messages':{items:[]}, ...endpoints}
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
  expect(calls).toEqual(['/auth/capabilities','/auth/me','/branding'])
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
  await expect(page.locator('.acct')).toHaveCount(7)
  await expect(page.locator('.acct').last()).toContainText('沈CHO')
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
  await page.goto('/mobile.html?page=my-report&id=example')
  await expect(page.locator('.narrative').first()).toHaveText('<strong>测试</strong>')
  await expect(page.locator('main strong')).toHaveCount(0)
  await expect(page.locator('[data-act=reportAction]')).toHaveCount(0)
})

test('组织批次展示变更字段，审计支持按操作和批次查找', async ({page}) => {
  const batch = {id:'b1', status:'success', source:'daily', imported:2, started_at:'2026-12-14T16:00:00Z',
    counts:{changed:1,unchanged:1}}
  await mock(page, {'/auth/capabilities':{}, '/auth/me':{id:'h',name:'经办人',role:'hr'},
    '/branding':{name:'Sendex 360',height:32}, '/departments':[], '/messages':[],
    '/projects':[],
    '/people':[], '/integrations/status':{roster_configured:true,roster_daily:true},
    '/organization/batches':[batch], '/organization/batches/b1':{...batch,total:1,next_cursor:null,
      items:[{user_id:'worker-1',kind:'changed',fields:['manager_id']}]},
    '/audit':[{id:1,actor:'system:roster',action:'同步组织',reference:'b1',detail:'<b>模拟批次</b>'}]})
  await page.goto('/?page=people')
  await expect(page.getByText(/自动同步 · 已启用/)).toBeVisible()
  await expect(page.getByText('导入花名册')).toHaveCount(0)
  await page.getByRole('button',{name:'同步记录',exact:true}).click()
  await page.getByText('查看差异').click()
  await expect(page.locator('tr').filter({hasText:'worker-1'})).toContainText('直属上级')
  await page.goto('/?page=audit')
  await page.getByLabel('操作关键词').fill('同步')
  await page.getByLabel('对象或批次 ID').fill('b1')
  const next = page.waitForRequest(r=>r.url().includes('/api/audit?'))
  await page.getByRole('button',{name:'查询'}).click()
  const params = new URL((await next).url()).searchParams
  expect(params.get('reference')).toBe('b1')
  expect(params.get('action')).toBe('同步')
  await expect(page.getByText('<b>模拟批次</b>')).toBeVisible()
})

test('消息投递按任务与作答轮次核对，投递尝试次数独立显示', async ({page}) => {
  await mock(page, {'/auth/capabilities':{}, '/auth/me':{id:'h',name:'经办人',role:'hr'},
    '/branding':{name:'Sendex 360',height:32}, '/projects':[], '/people':[], '/messages':[],
    '/integrations/status':{}, '/deliveries':[{id:'anomaly:t1:2:h',kind:'anomaly_review',
      task_id:'t1',attempt:2,attempts:3,created_at:'2026-12-16',status:'sent',recipient_id:'h'}]})
  await page.goto('/?page=deliveries')
  await page.getByRole('button',{name:'更多筛选'}).click()
  await page.getByLabel('任务 ID').fill('t1')
  await page.getByLabel('作答轮次').fill('2')
  const next = page.waitForRequest(r=>r.url().includes('/api/deliveries?'))
  await page.getByRole('button',{name:'查询'}).click()
  const params = new URL((await next).url()).searchParams
  expect(params.get('task_id')).toBe('t1')
  expect(params.get('attempt')).toBe('2')
  const row = page.locator('tr').filter({hasText:'异常答卷'})
  await expect(row).toContainText('t1 / 第 2 轮')
  await expect(row.getByText('3',{exact:true})).toBeVisible()
})

test('通过模板链接下载并预检真实 XLSX，未确认前不能写入', async ({page}) => {
  const calls = await mock(page, {'/auth/capabilities':{}, '/auth/me':{id:'admin',name:'测试管理员',role:'admin'},
    '/branding':{name:'Sendex 360',height:32}, '/departments':[], '/messages':[],
    '/people':[], '/integrations/status':{}, '/organization/batches':[],
    '/organization/import-preview':{revision:'v1',counts:{added:10,changed:0,disabled:0,restored:0,unchanged:0}}})
  await page.goto('/?page=people')
  await page.getByRole('button',{name:'导入花名册',exact:true}).click()
  const download = page.waitForEvent('download')
  await page.getByText('下载花名册模板').click()
  const data = await (await download).createReadStream()
  const bytes = []
  for await (const chunk of data) bytes.push(chunk)
  await page.locator('#rosterFile').setInputFiles({name:'名册.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.concat(bytes)})
  const request = page.waitForRequest(r => r.url().endsWith('/import-preview'))
  await page.getByText('预检并导入花名册').click()
  const body = (await request).postDataJSON()
  expect(body).toHaveLength(10)
  expect(body[1]).toMatchObject({id:'r2-subject',manager_id:'r2-lead',position:'项目主管'})
  await expect(page.locator('#rosterPreview')).toContainText('尚未写入')
  expect(calls).not.toContain('/organization/import')
})
