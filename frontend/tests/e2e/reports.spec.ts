import { expect, test, type Page } from '@playwright/test'
import { mockApi } from './mockApi'

const runtimeErrors = new WeakMap<Page,string[]>()
test.beforeEach(async ({page}) => {
  const errors:string[]=[]
  runtimeErrors.set(page,errors)
  page.on('pageerror',error=>errors.push(error.message))
})
test.afterEach(async ({page}) => {expect(runtimeErrors.get(page)).toEqual([])})

async function openDraft(page: Page) {
  await page.goto('/#report-list/draft-a')
  await expect(page.getByLabel('总体解读', {exact:true})).toBeEditable()
  await expect(page.getByRole('button',{name:'提交审核',exact:true})).toBeEnabled()
}

test('编辑提交审核和审核阶段再修订', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('本次修订必须进入审核。')
  await page.getByRole('button',{name:'提交审核',exact:true}).click()
  await expect(page.getByRole('button',{name:'审核通过',exact:true})).toBeVisible()
  expect(api.calls.filter(c=>c.method!=='GET')).toEqual([
    {method:'PUT',path:'/reports/draft-a'},{method:'POST',path:'/reports/draft-a/review'},
  ])
  await page.getByLabel('发展建议',{exact:true}).fill('审核阶段的新建议。')
  await page.getByRole('button',{name:'审核通过',exact:true}).click()
  await expect(page.getByRole('button',{name:'提交审核',exact:true})).toBeVisible()
  expect(api.count('POST','/reports/draft-a/approve')).toBe(0)
})

test('取消菜单、前进后退和原生 hash 导航都保留修订和地址', async ({page}) => {
  await mockApi(page)
  await page.goto('/#history')
  await page.getByRole('link',{name:'报告管理',exact:true}).click()
  await page.getByRole('button',{name:'查看',exact:true}).first().click()
  await page.getByLabel('总体解读',{exact:true}).fill('尚未保存的内容。')
  let dialogs=0
  page.on('dialog',async dialog=>{dialogs++;await dialog.dismiss()})
  await page.getByRole('link',{name:'对比分析',exact:true}).click()
  await expect(page).toHaveURL(/#report-list$/)
  await page.evaluate(()=>history.back())
  await expect.poll(()=>dialogs).toBe(2)
  await expect(page).toHaveURL(/#report-list$/)
  await page.evaluate(()=>{location.hash='compare'})
  await expect.poll(()=>dialogs).toBe(3)
  await expect(page).toHaveURL(/#report-list$/)
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('尚未保存的内容。')
  page.removeAllListeners('dialog')
  page.once('dialog',dialog=>dialog.accept())
  await page.getByRole('link',{name:'历史对比',exact:true}).click()
  await expect(page).toHaveURL(/#history$/)
  // Old guards must be removed when Reports unmounts.
  await page.getByRole('link',{name:'对比分析',exact:true}).click()
  await expect(page).toHaveURL(/#compare$/)
})

test('退出、切换身份和浏览器刷新可取消，不发送登出请求', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('退出前的本地修订。')
  let dialogs=0
  page.on('dialog',async dialog=>{dialogs++;await dialog.dismiss()})
  await page.getByRole('button',{name:'退出',exact:true}).click()
  await page.getByLabel(/切换身份/).selectOption('subject-a')
  expect(api.count('POST','/auth/logout')).toBe(0)
  await expect(page.getByLabel(/切换身份/)).toHaveValue('hr-demo')
  await page.reload({timeout:3000}).catch(()=>{})
  await expect.poll(()=>dialogs).toBe(3)
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('退出前的本地修订。')
})

test('发送配置的未保存修改也保护，保存后可离开', async ({page}) => {
  await mockApi(page)
  await openDraft(page)
  await page.getByLabel(/项目发送方式/).selectOption('auto')
  page.once('dialog',dialog=>dialog.dismiss())
  await page.getByRole('link',{name:'历史对比',exact:true}).click()
  await expect(page).toHaveURL(/#report-list/)
  await expect(page.getByLabel(/项目发送方式/)).toHaveValue('auto')
  await page.getByRole('button',{name:'保存发送配置',exact:true}).click()
  await expect(page.getByText('已保存报告发送策略。',{exact:true})).toBeVisible()
  await page.getByRole('link',{name:'历史对比',exact:true}).click()
  await expect(page).toHaveURL(/#history$/)
})

test('取消浏览器前进保留当前位置，确认后正确前进', async ({page}) => {
  await mockApi(page)
  await page.goto('/#report-list')
  await page.getByRole('link',{name:'历史对比',exact:true}).click()
  await expect(page).toHaveURL(/#history$/)
  await page.evaluate(()=>history.back())
  await expect(page).toHaveURL(/#report-list$/)
  await page.getByRole('button',{name:'查看',exact:true}).first().click()
  await page.getByLabel('总体解读',{exact:true}).fill('前进前的本地修订。')
  let dialogs=0
  page.once('dialog',async dialog=>{dialogs++;await dialog.dismiss()})
  await page.evaluate(()=>history.forward())
  await expect.poll(()=>dialogs).toBe(1)
  await expect(page).toHaveURL(/#report-list$/)
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('前进前的本地修订。')
  page.once('dialog',dialog=>dialog.accept())
  await page.evaluate(()=>history.forward())
  await expect(page).toHaveURL(/#history$/)
})

test('切换历史版本可取消，已发布版本只读', async ({page}) => {
  await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('版本切换前的内容。')
  page.once('dialog',dialog=>dialog.dismiss())
  await page.getByLabel(/报告版本/).selectOption('old-a')
  await expect(page.getByLabel(/报告版本/)).toHaveValue('draft-a')
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('版本切换前的内容。')
  page.once('dialog',dialog=>dialog.accept())
  await page.getByLabel(/报告版本/).selectOption('old-a')
  await expect(page.locator('.report-view h3')).toContainText('V1')
  await expect(page.locator('.report-view textarea')).toHaveCount(0)
})

test('初次加载失败可重试；必填内容为空时不发写请求', async ({page}) => {
  const api=await mockApi(page)
  api.failNext({method:'GET',path:'/reports',status:503})
  await page.goto('/#report-list/draft-a')
  await expect(page.getByRole('alert')).toContainText('模拟接口暂时不可用')
  await page.getByRole('button',{name:'重新读取状态',exact:true}).click()
  await expect(page.getByLabel('总体解读',{exact:true})).toBeEditable()
  await page.getByLabel('总体解读',{exact:true}).fill('   ')
  await page.getByRole('button',{name:'提交审核',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('请填写总体解读')
  expect(api.calls.filter(c=>c.method!=='GET')).toEqual([])
})

test('请求处理中阻止离开和重复提交', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  const release=api.holdNext('POST','/reports/draft-a/review')
  try {
    await page.getByRole('button',{name:'提交审核',exact:true}).click()
    await expect.poll(()=>api.count('POST','/reports/draft-a/review')).toBe(1)
    await expect(page.getByRole('button',{name:'提交审核',exact:true})).toBeDisabled()
    await page.getByRole('link',{name:'历史对比',exact:true}).click()
    await expect(page).toHaveURL(/#report-list/)
    await expect(page.getByText('操作正在处理中，请稍候再离开。',{exact:true})).toBeVisible()
  } finally {release()}
  await expect(page.getByRole('button',{name:'审核通过',exact:true})).toBeEnabled()
})

test('保存失败保留输入，重新读取后使用最新编辑内容重试', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('第一次修改。')
  api.failNext({method:'PUT',path:'/reports/draft-a',status:500})
  await page.getByRole('button',{name:'提交审核',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('模拟接口暂时不可用')
  expect(api.count('POST','/reports/draft-a/review')).toBe(0)
  await expect(page.getByRole('button',{name:'提交审核',exact:true})).toBeDisabled()
  await page.getByLabel('总体解读',{exact:true}).fill('失败后继续修改的内容。')
  await page.getByRole('button',{name:'重新读取状态',exact:true}).click()
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('失败后继续修改的内容。')
  await page.getByRole('button',{name:'提交审核',exact:true}).click()
  await expect(page.getByRole('button',{name:'审核通过',exact:true})).toBeVisible()
  expect(api.fixture.reports.find((r:any)=>r.id==='draft-a').content.summary).toBe('失败后继续修改的内容。')
})

test('审核已提交但响应断网时，读取状态而不重复提交', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('已成功保存的内容。')
  api.failNext({method:'POST',path:'/reports/draft-a/review',network:true,commit:true})
  await page.getByRole('button',{name:'提交审核',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText('操作结果需要确认')
  await page.getByRole('button',{name:'重新读取状态',exact:true}).click()
  await expect(page.getByRole('button',{name:'审核通过',exact:true})).toBeEnabled()
  expect(api.count('POST','/reports/draft-a/review')).toBe(1)
  await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('已成功保存的内容。')
})

test('真实请求超时后保留修订，读取已完成的保存结果', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('超时前输入的内容。')
  const release=api.holdNext('PUT','/reports/draft-a')
  try {
    await page.getByRole('button',{name:'保存修订',exact:true}).click()
    await expect(page.getByRole('alert')).toContainText('请求超时',{timeout:18000})
    await expect(page.getByLabel('总体解读',{exact:true})).toHaveValue('超时前输入的内容。')
    await page.getByRole('button',{name:'重新读取状态',exact:true}).click()
    await expect(page.getByRole('button',{name:'保存修订',exact:true})).toBeDisabled()
    expect(api.count('PUT','/reports/draft-a')).toBe(1)
  } finally {release()}
})

test('他人已发布导致冲突时，本地修订仍可复制', async ({page}) => {
  const api=await mockApi(page)
  await openDraft(page)
  await page.getByLabel('总体解读',{exact:true}).fill('不能丢失的本地修订。')
  api.fixture.reports.find((r:any)=>r.id==='draft-a').status='published'
  api.failNext({method:'PUT',path:'/reports/draft-a',status:409})
  await page.getByRole('button',{name:'保存修订',exact:true}).click()
  await page.getByRole('button',{name:'重新读取状态',exact:true}).click()
  await expect(page.getByLabel('本地总体解读',{exact:true})).toHaveValue('不能丢失的本地修订。')
  await expect(page.getByLabel('本地总体解读',{exact:true})).not.toBeEditable()
  await expect(page.getByRole('button',{name:'保存修订',exact:true})).toHaveCount(0)
})

test('版本、项目、缺失样本和分差展示', async ({page}) => {
  await mockApi(page)
  await page.goto('/#team-result')
  await expect(page.getByText('综合分均值 3.00',{exact:true})).toBeVisible()
  await expect(page.getByText('可用综合分 2 人',{exact:true})).toBeVisible()
  await page.getByLabel(/测评项目/).selectOption('p2')
  await expect(page.getByText('综合分均值 1.00',{exact:true})).toBeVisible()
  await page.getByRole('link',{name:'对比分析',exact:true}).click()
  await page.getByRole('checkbox',{name:'甲 · V2',exact:true}).check()
  await page.getByRole('checkbox',{name:'乙 · V1',exact:true}).check()
  const overall=page.locator('.comparison tr').filter({has:page.getByRole('cell',{name:'综合分',exact:true})})
  await expect(overall).toContainText('2.00')
  expect(await overall.locator('td').allTextContents()).toEqual(['综合分','4.00','2.00','2.00'])
  await page.getByLabel(/测评项目/).selectOption('p2')
  await expect(page.getByRole('checkbox',{checked:true})).toHaveCount(0)
})

test('普通用户默认看到最新已发布版本，手机布局无页面溢出', async ({page},testInfo) => {
  const api=await mockApi(page)
  await page.goto('/#report-list')
  await expect(page.getByRole('button',{name:'查看',exact:true}).first()).toBeEnabled()
  await page.getByLabel(/切换身份/).selectOption('subject-a')
  await expect.poll(()=>api.count('GET','/tasks/workspace')).toBe(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('link',{name:'我的报告',exact:true}).click()
  await expect(page.getByRole('button',{name:'查看',exact:true})).toHaveCount(2)
  await expect(page.locator('.report-view h3')).toContainText('V2')
  await expect(page.locator('.report-view textarea')).toHaveCount(0)
  const report = page.locator('.report-view')
  await expect(report.locator('h2')).toHaveText(['一、总体结果','二、能力项明细','三、优势与待发展','四、开放题反馈','五、发展建议'])
  await expect(report.locator('.gap')).toHaveCount(1)
  await report.getByRole('button',{name:/另存 PDF/}).click()
  await expect(page.locator('html')).toHaveAttribute('data-printed','true')
  await expect(page.locator('.print-page')).toHaveCount(1)
  await page.pdf({path:testInfo.outputPath('sample.pdf'),preferCSSPageSize:true,printBackground:true})
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('长文本、多维度和批量打印保留完整表格及单个水印', async ({page},testInfo) => {
  const api=await mockApi(page)
  const long=structuredClone(api.fixture.reports.find((r:any)=>r.id==='current-a'))
  long.score.dimensions=Object.fromEntries(Array.from({length:36},(_,i)=>[
    `能力维度${String(i+1).padStart(2,'0')}：跨部门沟通与持续行为改进`,{self:4,other:i%7===0?null:3.5,groups:{}},
  ]))
  long.content.summary=Array.from({length:45},(_,i)=>`段落${i+1}：通过明确目标、具体反馈和持续复盘改进行为，结合实际工作事例讨论后续行动。`).join('\n')+'\n'+ 'LONGWORD'.repeat(32)+'\n总体解读结束标记'
  long.content.strengths='优势示例：用具体事例说明协作过程。\n'.repeat(20)+'优势结束标记'
  long.content.development='发展项示例：持续检查目标是否可观察。\n'.repeat(20)+'发展项结束标记'
  long.content.actions='行动示例：约定时间、责任人和回顾方式。\n'.repeat(20)+'行动结束标记'
  long.content.feedback='经复核的匿名反馈摘要。\n'.repeat(12)+'反馈结束标记'
  api.fixture.reports=[long,api.fixture.reports.find((r:any)=>r.id==='current-b')]
  await page.goto('/#report-list')
  await page.getByRole('checkbox',{name:'选择 甲',exact:true}).check()
  await page.getByRole('checkbox',{name:'选择 乙',exact:true}).check()
  await page.getByRole('button',{name:'批量打印报告',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('data-printed','true')
  await page.emulateMedia({media:'print'})
  await expect(page.locator('.print-only .print-page')).toHaveCount(2)
  await expect(page.locator('.print-only .print-watermark')).toHaveCount(1)
  await expect(page.locator('.print-page h2')).toHaveCount(10)
  await expect(page.locator('.print-page').first().locator('.gap')).toHaveCount(30)
  await expect(page.locator('.print-page').first().locator('tbody tr')).toHaveCount(36)
  for(const text of ['总体解读结束标记','优势结束标记','发展项结束标记','行动结束标记','反馈结束标记']) {
    await expect(page.locator('.print-page').first()).toContainText(text)
  }
  await page.pdf({path:testInfo.outputPath('long-report.pdf'),preferCSSPageSize:true,printBackground:true})
})
