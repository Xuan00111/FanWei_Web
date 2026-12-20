import { test, expect, type Page } from '@playwright/test'

async function setup(page:Page, role='hr', state='draft') {
  const writes:string[]=[]
  const report = {id:'v2',project_id:'p',subject_id:'a',subject:'甲',department:'研发',project:'春季',
    access:{can_manage_delivery:role==='hr'},status:state,version:2,revision:7,grant_revision:3,recipient_count:1,score:{overall:4.02,weights:{self:25},other_overall:4.1,dimensions:{
      沟通:{self:4,other:4.5,weighted:4.3},协作:{self:3,other:null,weighted:null},规划:{self:5,other:4,weighted:4.25}}},
    content:{summary:'解读',strengths:'优势',development:'发展',feedback:'',actions:'行动'}}
  const old={...report,id:'v1',version:1,status:'published',score:{overall:3.8}}
  page.on('dialog', d=>d.accept())
  await page.route('**/api/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname.slice(4)
    if(req.method()!=='GET') writes.push(req.method()+' '+path)
    if(req.method()==='PUT') {
      report.content=req.postDataJSON()
      report.status='draft'
    }
    if(path==='/reports/v2/review') report.status='review'
    const data:Record<string,unknown>={'/auth/capabilities':{},'/auth/me':{name:'测试',role},
      '/tasks/workspace':{progress:[]}, '/branding':{name:'Sendex'}, '/reports/v2/reader-rule':{readers:[],issues:[]},
      '/reports/v2/changes':{}, '/reports/v2/generation-logs':[], '/assignable':[],
      '/reports':[old,report],'/reports/v2':report,'/reports/v1':old,'/reports/v2/review':report}
    await route.fulfill({json:data[path]??{}})
  })
  return {report,writes}
}

test('新版报告筛选、雷达、缺项和历史口径',async({page})=>{
  await setup(page,'employee','published')
  await page.goto('/mobile.html?page=reports')
  await expect(page.getByText('查看报告',{exact:true})).toHaveCount(1)
  await page.getByPlaceholder('姓名、部门或岗位').fill('销售')
  await expect(page.getByText('没有符合条件的报告')).toBeVisible()
  await page.getByPlaceholder('姓名、部门或岗位').fill('研发')
  await page.getByText('查看报告',{exact:true}).click()
  await expect(page.locator('.report-radar svg')).toBeVisible()
  await expect(page.locator('.report-metrics')).toContainText('4.02')
  await expect(page.locator('tr').filter({hasText:'协作'})).toContainText('3.00———')
  await expect(page.locator('textarea')).toHaveCount(0)
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await page.getByText('查看版本').click()
  await page.getByRole('link',{name:'V1'}).click()
  await expect(page.locator('.report-metrics')).toHaveText('他评综合分3.80')
})

test('先修订后送审，再修改需退回草稿',async({page})=>{
  const {writes,report}=await setup(page)
  await page.goto('/mobile.html?page=my-report&id=v2')
  await page.getByLabel('总体解读').fill('新解读')
  await page.getByText('提交审核').click()
  await expect(page.getByText('审核通过')).toBeVisible()
  expect(report.content.summary).toBe('新解读')
  await page.getByLabel('发展建议').fill('每周复盘')
  await page.getByText('审核通过').click()
  await expect(page.getByText('提交审核')).toBeVisible()
  expect(writes).toEqual(['PUT /reports/v2','POST /reports/v2/review','PUT /reports/v2'])
})

test('按项目设置手动例外，批量开放仅提交选中的已确认版本',async({page})=>{
  await setup(page,'hr','confirmed')
  const config={name:'春季',send_mode:'manual',participants:[{id:'a',name:'甲',department:'研发'}]}
  const bodies:unknown[]=[]
  await page.route('**/api/projects/p**',async route=>{
    const req=route.request()
    if(req.method()!=='GET') bodies.push(req.postDataJSON())
    await route.fulfill({json:req.url().endsWith('/send')?[{id:'v2',status:'queued'}]:config})
  })
  await page.goto('/mobile.html?page=reports')
  await page.getByText('发送管理').click()
  await page.getByText('报告发送设置').click()
  await page.getByLabel('发送模式').selectOption('auto')
  await page.locator('[name=exception]').check()
  await page.getByText('保存发送设置').click()
  await expect(page.getByText('发送设置已保存')).toBeVisible()
  await page.getByText(/批量开放/).click()
  await page.locator('[name=recipient]').check()
  await page.getByText('开放选中报告').click()
  await expect.poll(()=>bodies).toEqual([{mode:'auto',manual_people:['a'],open_at:null},{report_ids:['v2'],revisions:{v2:7},grant_revisions:{v2:3}}])
})
