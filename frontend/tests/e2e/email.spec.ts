import {expect,test} from '@playwright/test'

test('项目发送记录区分发卷邮件、收件人验证与泛微回执',async({page})=>{
  expect((await page.request.post('/api/auth/demo/u13')).ok()).toBeTruthy()
  let verified=0
  await page.route('**/api/projects/P2026/mail-status',async route=>{
    const response=await route.fetch()
    const pending_mailboxes={total:18,unverified:18-verified,verified,missing:0,inactive:0}
    await route.fulfill({response,json:{...await response.json(),pending_mailboxes}})
  })
  await page.route('**/api/projects/P2026/reminder-schedule',async route=>{
    if(route.request().method()==='PUT')return route.fulfill({json:route.request().postDataJSON()})
    const response=await route.fetch()
    await route.fulfill({response,json:{...await response.json(),email_events:[]}})
  })
  const row={project_id:'P2026',recipient_id:'u1',created_at:'2026-12-24T10:23:15Z',attempts:1}
  await page.route('**/api/deliveries?*',route=>route.fulfill({json:[
    {...row,id:'one',kind:'relation_assignment_complete',status:'sent',channels:['inbox']},
    {...row,id:'two',kind:'task_create',status:'accepted',channels:['oa']},
    {...row,id:'three',kind:'task_create',status:'failed',channels:['oa'],error:'OA 未确认受理，请核对消息推送日志'}
  ]}))
  await page.goto('/?page=notify&project=P2026')
  const summary=page.locator('[data-mail-summary]')
  await expect(summary).toContainText('发卷邮件未开启')
  await expect(summary).toContainText('18 人未验证')
  await expect(page.locator('[data-records]')).toContainText('已完成指定评价人')
  await expect(page.locator('[data-records]')).toContainText('OA 已受理')
  await page.locator('tr').filter({hasText:'失败 1'}).getByText('查看详情').click()
  await expect(page.locator('dialog')).toContainText('确认未收到再重试')
  await page.keyboard.press('Escape')
  verified=1
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(summary).toContainText('17 人未验证')
  await page.getByRole('button',{name:'设置邮件通知'}).click()
  const release=page.locator('[name=email_events][value=release]')
  await expect(release).toBeFocused()
  await expect(release).not.toBeChecked()
  await release.check()
  await page.getByRole('button',{name:'保存自动策略'}).click()
  await expect(page.locator('[data-saved]')).toContainText('策略已保存')
  await page.locator('[data-name=records]').click()
  await expect(summary).toContainText('发卷邮件已开启')
  await page.goto('/mobile.html?page=notify&project=P2026')
  await expect(page.locator('#autoNotices')).toContainText('17 人未验证')
})

test('项目邮件发件选择、七类开关及提前天数独立保存',async({page})=>{
  expect((await page.request.post('/api/auth/demo/u13')).ok()).toBeTruthy()
  const path='/api/projects/P2026/reminder-schedule'
  const old=await (await page.request.get(path)).json()
  await page.goto('/?page=notify&project=P2026')
  const tab=page.getByRole('button',{name:'自动提醒策略',exact:true})
  const sender=page.locator('[name=email_sender]')
  const events=page.locator('[name=email_events]')
  try{
    await tab.click()
    await expect(sender).toContainText('仅演练')
    await expect(events).toHaveCount(7)
    await expect(sender).toHaveValue('company')
    await sender.selectOption('personal')
    await page.locator('[name=return_channel]').selectOption('off')
    await page.locator('[name=report_channel]').selectOption('inbox')
    await page.locator('[name=email_days]').fill('2，7,2')
    await events.first().check()
    await events.last().check()
    await page.getByRole('button',{name:'保存自动策略'}).click()
    await expect(page.locator('[data-saved]')).toContainText('策略已保存')
    await page.reload()
    await tab.click()
    await expect(sender).toHaveValue('personal')
    await expect(page.locator('[name=email_days]')).toHaveValue('7,2')
    await expect(events.first()).toBeChecked()
    await expect(events.last()).toBeChecked()
    await page.getByRole('button',{name:'批量催办'}).click()
    await expect(page.locator('dialog [name=channel][value=email]')).not.toBeChecked()
    await page.setViewportSize({width:390,height:844})
    await page.goto('/mobile.html?page=notify&project=P2026')
    await expect(sender).toHaveValue('personal')
    await expect(page.locator('[name=return_channel]')).toHaveValue('off')
    await expect(page.locator('[name=report_channel]')).toHaveValue('inbox')
    await expect(events.first()).toBeChecked()
    await sender.selectOption('company')
    await page.locator('#autoNotices [name=email_overdue]').uncheck()
    await page.getByRole('button',{name:'保存自动策略'}).click()
    await expect(page.locator('[data-saved]')).toContainText('策略已保存')
    await page.reload()
    await expect(sender).toHaveValue('company')
    await expect(page.locator('#autoNotices [name=email_overdue]')).not.toBeChecked()
  }finally{
    await page.request.put(path,{data:{email_events:[],email_sender:'company',email_days:[7,2,1],
      return_channel:old.release_channel||'oa',report_channel:'oa',...old}})
  }
})
