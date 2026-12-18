import { expect } from '@playwright/test'
import { test,pc,url,click,button,toast,data,state } from './support'
import { bindings, pageNames } from '../../mock-1217/bindings'

const review = new URL('review.html',url()).href
test('验收页能筛选和记住人工勾选，53 个入口均能打开',async({page:p,context})=>{
  test.setTimeout(120000)
  await p.goto(review)
  await p.locator('#steps input').first().check()
  await p.reload()
  await expect(p.locator('#count')).toHaveText('已核对 1 / 8')
  await p.locator('.figure').nth(4).click()
  await expect(p.locator('#summary')).toContainText('共 29 项')
  await p.locator('#query').fill('B334')
  await expect(p.locator('tbody tr')).toHaveCount(1)
  await p.locator('#clear').click()
  const check=await p.evaluate(()=>JSON.parse(document.querySelector('#source')!.textContent!))
  expect(check.bindings).toEqual(JSON.parse(JSON.stringify(bindings)))
  const next = await context.newPage()
  for (const [key,title] of Object.entries(pageNames)) {
    await p.locator('#page').selectOption(key)
    const href=await p.locator('tbody a').first().getAttribute('href')
    expect(href,title).toBeTruthy()
    await next.goto(new URL(href!,review).href)
    await expect(next.locator('#app'),title).not.toBeEmpty()
    await expect(next.locator('#app'),title).not.toContainText('当前身份无法查阅')
    await expect(next.locator('#app'),title).not.toContainText(/NaN|\[object Object\]|undefined/)
    expect(await next.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth),title).toBeLessThanOrEqual(2)
    if (key.startsWith('m-') && key!=='m-home') {
      const visible=await next.evaluate(()=>{
        const s=window.App.S
        if (s.mLoggedOut) return 'm-login'
        if (s.m.cfm) return 'm-confirm'
        return 'm-'+(s.m.page==='home'?s.m.tab:s.m.page)
      })
      expect(visible,key).toBe(key)
    }
  }
  expect(await data(p)).toBeNull()
})

test('窄屏入口可展开，操作编号、类别和待确认说明均可见',async({page:p})=>{
  await p.setViewportSize({width:375,height:812})
  for (const page of [review,url(),url(true)]) {
    await p.goto(page)
    if(page===review) {
      await p.locator('.figure').nth(4).click()
      expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      continue
    }
    await p.locator('.mock-entry').click()
    await p.locator('[data-all]').click()
    await p.locator('.mock-filter input').fill('B514')
    await expect(p.locator('[data-list]')).toContainText('规则待确认')
    await expect(p.locator('[data-list]')).toContainText('禁止直改')
    await p.locator('[data-close]').click()
  }
})

test('新报告锁定生成时的模板与水印，旧的授权版本不随之改变',async({page:p})=>{
  await pc(p,'report-tpl')
  const header=p.locator('.two-col input[type=text]').nth(1)
  await header.fill('模拟报告页眉')
  await p.locator('.two-col input[type=text]').nth(2).fill('内部传阅')
  await p.locator('.two-col input[type=checkbox]').first().uncheck()
  await click(p,'saveTplCfg')
  await pc(p,'report-list')
  await click(p,'genReport','u4')
  await p.locator('#ok-btn').click()
  await pc(p,'report-tpl')
  await header.fill('第二次修改')
  await click(p,'saveTplCfg')
  await pc(p,'report-list')
  await click(p,'viewReport','u4')
  await expect(p.locator('.mock-template-title')).toContainText('模拟报告页眉')
  await expect(p.locator('.wm-layer').first()).toContainText('内部传阅')
  await expect(p.locator('#sec1')).toHaveCount(0)
  await expect(p.locator('#sec2')).toBeVisible()
  await pc(p,'report-list')
  await click(p,'viewReport','u5')
  await expect(p.locator('.mock-template-title')).toHaveCount(0)
})

test('待确认的状态推进与已发关系退回只生成申请，取消不写入',async({page:p})=>{
  await pc(p,'project')
  await click(p,'openProject','P2026')
  const previous=await state(p)
  await click(p,'projAdvance')
  await p.keyboard.press('Escape')
  expect(await data(p)).toBeNull()
  await click(p,'projAdvance')
  await p.locator('#mock-input').fill('请核对项目进度')
  await p.locator('#mock-apply').click()
  expect((await state(p)).projects).toEqual(previous.projects)
  await pc(p,'rel-hr')
  await click(p,'hrReturn','u7')
  await p.locator('#audit-note').fill('核对已发任务')
  await click(p,'doReject')
  await expect(p.locator('#mock-input')).toHaveValue('核对已发任务')
  await p.locator('#mock-apply').click()
  expect((await state(p)).relations).toEqual(previous.relations)
  expect((await data(p)).metadata.proposals.map(r=>r.id)).toEqual(['B228','B197'])
})

test('单项调分与报告分值调整都保存原分和原因',async({page:p})=>{
  await pc(p,'score-adjust','u14')
  await p.locator('#adj-one-val').fill('4.99')
  await click(p,'adjOne')
  await p.locator('#mock-input').fill('单项试算')
  await p.locator('#mock-apply').click()
  expect((await data(p)).metadata.proposals[0].id).toBe('B514')
  await pc(p,'report-edit')
  await click(p,'editTab','score')
  await p.locator('.sc-in').first().fill('4.98')
  await p.locator('#sc-reason').fill('报告核对')
  await click(p,'saveScore')
  await p.locator('#mock-apply').click()
  const req=(await data(p)).metadata.proposals[0]
  expect(req).toMatchObject({id:'B326',reason:'报告核对'})
  expect(req.changes[0].after).toBe(4.98)
  expect((await data(p)).database.SCORES).toBeUndefined()
})

test('只读报告和团队对比不触发打印，已授权的版本不可直接更新',async({page:p})=>{
  await pc(p,'report-list')
  await click(p,'updReport','u5')
  await expect(toast(p)).toContainText('先撤销授权')
  await click(p,'viewReport','u5')
  await click(p,'exportReport')
  await expect(p.locator('#modal-root')).toContainText('未生成文件')
  await pc(p,'team-result','u26')
  await click(p,'cmpHistory')
  await expect(p.locator('.main')).toContainText('历史')
  if(await button(p,'exportComparePdf').count()) {
    await click(p,'exportComparePdf')
    await expect(p.locator('#modal-root')).toContainText('暂未开放')
  }
  expect((await data(p)).state.exportLogs).toBeUndefined()
})
