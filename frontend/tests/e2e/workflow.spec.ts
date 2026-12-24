import {expect, test, type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const shot=async(p:Page,name:string)=>{
  if(process.env.SENDEX_SHOTS)await p.screenshot({path:join(process.env.SENDEX_SHOTS,'feedback-'+name+'.png')})
}
async function login(p:Page,id:string){
  const response=await p.request.post('/api/auth/demo/'+id)
  expect(response.ok()).toBeTruthy()
  return (await response.json()).role
}
async function visit(p:Page,page:string,mobile=false){
  await p.goto((mobile?'/mobile.html':'/')+'?page='+page)
  await expect(p.locator('main')).not.toHaveText(/正在读取数据|^$/)
  await expect(p.locator('[data-act=retryPage]')).toHaveCount(0)
}

test('员工仅看本人待办，主管可指定，管理员入口受项目权限约束',async({page})=>{
  for(const [uid,role] of [['u8','employee'],['u2','manager'],['u13','hr'],['u14','admin']]){
    expect(await login(page,uid)).toBe(role)
    const staff=['hr','admin'].includes(role)
    await visit(page,'inbox')
    await expect(page.locator('nav a[href="?page=relations"]')).toHaveCount(staff?1:0)
    if(!staff){
      await expect(page.locator('main')).not.toContainText(/名单豁免待审|待我审核名单/)
      expect((await page.request.get('/api/projects/P2026/relations/u6')).ok()).toBeFalsy()
    }
    if(role==='employee'){
      await expect(page.locator('main')).not.toContainText('待我指定评价人')
      await visit(page,'tasks',true)
      await expect(page.locator('a[href*="page=survey"]').first()).toBeVisible()
      await expect(page.locator('a[href*="page=todo"]')).toHaveCount(0)
    }
    if(role==='manager'){
      await visit(page,'tasks')
      await expect(page.locator('a[href*="page=todo"]').first()).toBeVisible()
    }
    if(role==='admin'){
      await visit(page,'relations&project=P2026')
      await expect(page.locator('main')).toContainText('无权管理')
    }
  }
})

test('姓名与组织名单合并，岗位和职级多选，手选人员独立保留',async({page})=>{
  await login(page,'u13')
  await visit(page,'projects&mode=new')
  await button(page,'2 对象与题本').click()
  await page.locator('#bSearch').fill('郑HR')
  await page.locator('#bMatches [data-add-person=u13]').click()
  await button(page,'展开实达').click()
  await button(page,'展开生产中心').click()
  const factory=page.locator('#bOrgTree [data-org=o3]')
  await factory.check()
  await expect(page.locator('#bOptions input:not(:checked)')).toHaveCount(0)
  await expect(page.locator('#bOptions [value=u9]')).toBeChecked()
  for(const level of ['经理','主管'])await page.locator('#bLevel input[value="'+level+'"]').check()
  await expect(page.locator('#bOptions [value=u9]')).toHaveCount(0)
  for(const job of ['主管','厂长'])await page.locator('#bPosition input[value="'+job+'"]').check()
  for(const id of ['u1','u2'])await expect(page.locator('#bOptions [value='+id+']')).toBeChecked()
  await page.locator('#bSearch').fill('王建国')
  await page.locator('#bMatches [data-add-person=u2]').click()
  await expect(page.locator('#bSelected [data-arg=u2]')).toHaveCount(1)
  await page.locator('#bOptions [value=u1]').uncheck()
  await page.locator('#bLevel input[value=经理]').uncheck()
  await factory.uncheck()
  await expect(page.locator('#bSelected .b-chip')).toHaveCount(2)
  for(const id of ['u2','u13'])await expect(page.locator('#bSelected [data-arg='+id+']')).toHaveCount(1)
})

test('按组织选择职能中心后只显示三名候选人，确认同步范围，取消不改名单',async({page})=>{
  await login(page,'u13')
  await visit(page,'projects&mode=new')
  await button(page,'2 对象与题本').click()
  await button(page,'按组织选择').click()
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('checkbox',{name:/职能中心/}).check()
  const labels=dialog.locator('[data-choices] label b')
  await expect(labels).toHaveCount(3)
  expect((await labels.allTextContents()).sort()).toEqual(['郑HR','李超级','沈CHO'].sort())
  await expect(dialog.locator('[data-person]:checked')).toHaveCount(3)
  await dialog.getByRole('searchbox').fill('郑HR')
  await expect(labels).toHaveText(['郑HR'])
  await dialog.getByRole('searchbox').clear()
  await shot(page,'department-popup')
  await button(page,'确认选择').click()
  await expect(page.locator('#bOptions [name=person]')).toHaveCount(3)
  await expect(page.locator('#bSelected .b-chip')).toHaveCount(3)
  await expect(page.locator('#bOrgTree [data-org=o6]')).toBeChecked()
  await expect(page.locator('#bPosition input')).toHaveCount(3)
  await shot(page,'department-sync')
  await button(page,'按组织选择').click()
  await expect(labels).toHaveCount(3)
  await button(page,'显示全部部门').click()
  expect(await labels.count()).toBeGreaterThan(3)
  await button(page,'清空已选').click()
  await dialog.getByRole('button',{name:'取消',exact:true}).click()
  await expect(page.locator('#bOptions input:checked')).toHaveCount(3)
  await expect(page.locator('#bOrgTree [data-org=o6]')).toBeChecked()
})

test('HR 在窄窗口也能直接关闭项目，取消确认后继续收卷',async({page})=>{
  await login(page,'u13')
  await visit(page,'projects')
  await page.getByLabel('搜索项目').fill('P2026')
  const row=page.locator('tr.s-project').filter({has:page.locator('a[href$="project=P2026"]')})
  const close=row.getByRole('button',{name:'关闭项目',exact:true})
  for(const width of [1440,1150,1062,801,390]){
    await page.setViewportSize({width,height:900})
    await expect(close).toBeInViewport({ratio:1})
    await expect(row.locator('summary')).toBeInViewport({ratio:1})
  }
  await page.setViewportSize({width:1062,height:900})
  await row.locator('summary').click()
  await expect(row.getByRole('link',{name:'报告授权设置'})).toBeInViewport({ratio:1})
  await row.locator('summary').click()
  const cancel=page.waitForEvent('dialog').then(async d=>{
    const message=d.message()
    await d.dismiss()
    return message
  })
  await close.click()
  expect(await cancel).toContain('确认关闭')
  await page.reload()
  await page.getByLabel('搜索项目').fill('P2026')
  await expect(row).toContainText('作答中')
  await page.getByLabel('搜索项目').clear()
  await page.getByLabel('项目状态').selectOption('closed')
  await expect(page.locator('tr.s-project').first()).toContainText('已关闭')
  await expect(button(page,'关闭项目')).toHaveCount(0)
})

test('项目向导的无下属权重同排，开放方式的圆点和文字不重叠',async({page})=>{
  await login(page,'u13')
  await visit(page,'projects&mode=new')
  for(const width of [1440,1062,360]){
    await page.setViewportSize({width,height:900})
    await button(page,'4 计分规则').click()
    const weights=page.locator('#bProject .b-no-down input')
    await expect(weights).toHaveCount(3)
    const boxes=await weights.evaluateAll(inputs=>inputs.map(input=>input.getBoundingClientRect()))
    expect(new Set(boxes.map(b=>b.top)).size).toBe(1)
    expect(Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width))).toBeLessThan(1)
    expect(boxes[2].right).toBeLessThanOrEqual(width)
    await button(page,'6 报告与授权').click()
    const group=page.getByRole('radiogroup',{name:'开放方式'})
    const labels=group.locator('label')
    await expect(labels).toHaveText(['手动开放','自动开放'])
    for(const label of await labels.all()){
      const fits=await label.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))
      expect(fits).toBe(true)
    }
    await group.getByText('自动开放').click()
    await expect(page.locator('#finalReview')).toContainText('满足条件后自动开放')
    await group.getByText('手动开放').click()
    await expect(page.locator('#finalReview')).toContainText('HR 手动开放')
  }
})

test('新建项目按组织选择、调整规则并保存组合授权，授权保存失败可重试', async({page})=>{
  await login(page,'u13')
  await visit(page,'projects&mode=new')
  const title='回归 · 项目向导和授权'
  await page.locator('#bProject [name=name]').fill(title)
  await page.locator('[name=end]').fill('2030-01-01T12:00')
  await button(page,'下一步').click()
  await page.locator('[name=bank]').selectOption('QB-LEAD-V10')
  await button(page,'按组织选择').click()
  const group=page.locator('dialog [data-dept=o3]')
  await group.check()
  const total=await page.locator('dialog [data-person]:checked').count()
  expect(total).toBeGreaterThan(1)
  await button(page,'确认选择').click()
  const selected=page.locator('#bSelected > div')
  await expect(selected).toHaveCount(total)
  await expect(selected.first()).not.toContainText(/工号|职级| · /)
  await selected.first().locator('button').click()
  await expect(selected).toHaveCount(total-1)
  await page.locator('#bSearch').fill('10045')
  await expect(page.locator('#bMatches')).toContainText('王建国')
  await page.locator('#bSearch').fill('')
  await shot(page,'people')
  await button(page,'下一步').click()
  await expect(page.getByLabel('上级最少人数')).toHaveValue('1')
  const notices=page.locator('#bProject .b-notices')
  const task=notices.locator('[name=task]')
  await expect(page.locator('[name=days_before]')).toHaveValue('7,2,1')
  await expect(page.locator('#autoNotices .op-channel-row')).toHaveCount(7)
  await expect(page.locator('[name=answers_overdue]')).toBeChecked()
  await page.getByText('指定评价人、异常答卷、退回重填及分对象模板',{exact:true}).click()
  await page.locator('[name=launch_title]').fill('请为{{被评价人姓名}}指定评价人')
  await page.locator('[name=return_message]').fill('请核对退回原因后重新提交。')
  await shot(page,'templates')
  await page.locator('[name=return_channel]').selectOption('inbox')
  await page.locator('[name=report_channel]').selectOption('oa_only')
  await page.locator('[name=email_sender]').selectOption('personal')
  await page.locator('#autoNotices').scrollIntoViewIfNeeded()
  await shot(page,'policy')
  await page.locator('[name=email_events][value=launch]').check()
  await expect(notices.locator('input')).toHaveCount(4)
  for(const input of await notices.locator('input').all())await expect(input).not.toHaveValue('')
  await expect(task).toHaveValue(/{{作答链接}}/)
  await expect(notices.locator('[name=assignment_reminder]')).toHaveValue(/{{截止日期}}.*{{指定链接}}/s)
  await expect(notices.locator('[name=reminder]')).toHaveValue(/尚未提交.*\n{{作答链接}}/)
  await expect(notices.locator('[name=report]')).toHaveValue(/{{被评价者}}.*\n{{报告链接}}/)
  await task.fill('请结合最近半年的共事经历作答。')
  await notices.locator('[name=report]').clear()
  await button(page,'补全空白项').click()
  await expect(notices.locator('[name=report]')).toHaveValue(/{{报告链接}}/)
  await expect(task).toHaveValue('请结合最近半年的共事经历作答。')
  await expect(page.locator('[name=auto],[name=allowExemption]')).toHaveCount(0)
  for(const step of ['3 评价规则与通知模板','4 计分规则']){
    await button(page,step).click()
    const fields=page.locator('#bProject .b-four:visible > label')
    await expect(fields).toHaveCount(4)
    const tops=await fields.evaluateAll(labels=>labels.map(label=>label.getBoundingClientRect().top))
    expect(new Set(tops).size).toBe(1)
  }
  await expect(page.locator('[name=upNoDown]')).toHaveValue('40')
  await shot(page,'weights')
  await page.locator('[name=upNoDown]').fill('45')
  await page.locator('[name=peerNoDown]').fill('25')
  await button(page,'5 异常问卷判定规则').click()
  await expect(page.locator('#reviewSummary')).toContainText('50 道量表题 × 3 秒')
  await page.locator('[name=per]').fill('4')
  await expect(page.locator('#reviewSummary')).toContainText('200 秒')
  await button(page,'恢复默认判定规则').click()
  await expect(page.locator('[name=per]')).toHaveValue('3')
  await page.locator('[name=check_missing]').uncheck()
  await page.locator('[name=ratio]').fill('91')
  await shot(page,'rules')
  await button(page,'下一步').click()
  const readers=page.locator('#readerSetup')
  await expect(readers.getByText('默认对象',{exact:true})).toBeVisible()
  await expect(readers.getByText('指定对象',{exact:true})).toBeVisible()
  await expect(page.locator('#bProject [data-phase="6"]')).not.toContainText('读者')
  await page.locator('[name=readerSelf]').check()
  await page.locator('[name=readerLevels]').fill('1,2')
  await button(page,'添加人员').click()
  const picker=page.getByRole('dialog',{name:'指定对象',exact:true})
  await picker.locator('[name=candidate][value=u13]').check()
  await button(page,'确认选择').click()
  await button(page,'调整名单').click()
  await page.locator('dialog [name=candidate]').first().check()
  await button(page,'确认选择').click()
  await page.locator('[name=reportMode][value=auto]').check()
  await page.locator('[name=reportAt]').fill('2030-02-01T12:00')
  await shot(page,'authorization')
  await expect(page.locator('.step-nav button')).toHaveCount(6)
  await expect(page.locator('[data-act=nextStep]')).toBeHidden()
  await expect(page.locator('#finalReview')).toContainText('满足条件后自动开放')
  await expect(page.locator('#finalReview')).toContainText('2030-02-01T12:00')
  const policy='**/api/projects/*/send-policy'
  await page.route(policy,r=>r.fulfill({status:503,json:{detail:'模拟策略冲突'}}))
  await button(page,'保存并核对发布').click()
  await expect(page.getByText(/报告开放方式未确认/)).toBeVisible()
  await expect(page.locator('#bReview')).toBeHidden()
  await page.unroute(policy)
  const retried=page.waitForResponse(r=>r.url().endsWith('/send-policy')&&r.request().method()==='PUT')
  await button(page,'保存项目草稿').click()
  expect((await retried).ok()).toBeTruthy()
  await expect(page.locator('#bList')).toBeVisible()
  await expect(page.locator('#bList')).toContainText(title)
  const records=(await (await page.request.get('/api/projects')).json()).filter((p:{name:string})=>p.name===title)
  expect(records).toHaveLength(1)
  expect(records[0].rules.no_down_weights).toEqual({up:45,self:30,peer:25})
  const manualOnly=records[0].participants.filter((u:{manual_only:boolean})=>u.manual_only)
  expect(manualOnly).toHaveLength(1)
  const policyPath='/api/projects/'+records[0].id
  expect(await (await page.request.get(policyPath+'/reminder-schedule')).json()).toMatchObject({
    days_before:[7,2,1],local_hour:9,assignment_daily:true,answers_overdue:true,
    return_channel:'inbox',report_channel:'oa_only',email_events:['launch']})
  expect(await (await page.request.get(policyPath+'/mail-status')).json()).toMatchObject({sender:'personal'})
  expect(records[0].notice_templates).toMatchObject({task:'请结合最近半年的共事经历作答。',report:expect.stringContaining('{{报告链接}}'),
    launch_title:'请为{{被评价人姓名}}指定评价人',return_message:'请核对退回原因后重新提交。'})
  expect(records[0]).toMatchObject({status:'draft',automatic_relationships:true,send_mode:'auto',
    reader_rule:{include_self:true,manager_levels:[1,2],specified_ids:['u13']},
    rules:{central_release:false,allow_exemption:true,relation_min:{up:1},uniform_ratio:.91,check_missing:false}})
  expect(Date.parse(records[0].open_at)).toBe(Date.parse('2030-02-01T12:00+08:00'))
  await visit(page,'rules&project='+records[0].id)
  const savedPolicy=page.locator('[data-editor=policy]')
  await expect(savedPolicy.locator('[name=readerSelf]')).toBeChecked()
  await expect(savedPolicy.locator('[name=readerLevels]')).toHaveValue('1,2')
  await expect(savedPolicy.locator('[data-chips=readerId]')).toContainText('郑HR')
  await expect(savedPolicy.locator('[name=mode][value=auto]')).toBeChecked()
  await expect(savedPolicy.locator('[name=open]')).toHaveValue(/^2030-02-01T12:00/)
  await expect(savedPolicy.locator('[name=manual]')).toHaveValue(manualOnly[0].id)
  await visit(page,'projects&mode=copy&source='+records[0].id)
  await button(page,'3 评价规则与通知模板').click()
  await expect(task).toHaveValue('请结合最近半年的共事经历作答。')
  await expect(notices.locator('[name=report]')).toHaveValue(/{{报告链接}}/)
})

test('旧版第七步草稿在报告与授权页恢复，人员筛选不改变已选名单',async({page})=>{
  await login(page,'u13')
  const fields={name:'回归 · 旧版发布核对',bank:'QB-LEAD-V10',person:['u2','u9'],reportMode:'auto',
    task:'暂存的发卷说明',assignment_reminder:''}
  const draft=await page.request.post('/api/project-drafts',{data:{step:7,fields}})
  expect(draft.ok()).toBeTruthy()
  const {id,revision}=await draft.json()
  try{
    await visit(page,'projects')
    const row=page.locator('#savedDrafts tr').filter({hasText:fields.name})
    await expect(row).toContainText('报告与授权')
    await row.getByRole('button',{name:'继续填写'}).click()
    await expect(page.locator('[data-step]')).toHaveText('第 6 步 / 共 6 步')
    await expect(page.locator('#finalReview')).toContainText(fields.name)
    await expect(page.locator('[name=reportMode][value=auto]')).toBeChecked()
    await button(page,'3 评价规则与通知模板').click()
    await expect(page.locator('#bProject [name=task]')).toHaveValue(fields.task)
    await expect(page.locator('#bProject [name=assignment_reminder]')).toHaveValue('')
    await expect(button(page,'补全空白项')).toBeVisible()
    await button(page,'2 对象与题本').click()
    await page.locator('#bPosition input[value=班组长]').check()
    await expect(page.locator('#bOptions [value=u9]')).toBeChecked()
    await expect(page.locator('#bOptions [value=u2]')).toHaveCount(0)
    await page.locator('#bPosition input[value=班组长]').uncheck()
    await expect(page.locator('#bSelected .b-chip')).toHaveCount(2)
    await button(page,'取消').click()
    await expect(page.locator('#bDraft')).toBeHidden()
  }finally{
    await page.request.delete('/api/project-drafts/'+id+'?revision='+revision)
  }
})

test('按名单发卷，达标即生效，缺额在 HR 通过前不会产生作答待办',async({page})=>{
  await login(page,'u13')
  const prompts:string[]=[]
  page.on('dialog',async d=>{prompts.push(d.message());await d.accept()})
  await visit(page,'projects&mode=new')
  await page.locator('#bProject [name=name]').fill('回归 · 逐人发卷')
  await page.locator('[name=end]').fill('2030-03-01T12:00')
  await button(page,'下一步').click()
  await page.locator('[name=bank]').selectOption('QB-LEAD-V10')
  for(const [id,no] of [['u2','10045'],['u9','10216']]){
    await page.locator('#bSearch').fill(no)
    await page.locator('#bMatches [data-add-person='+id+']').click()
  }
  await button(page,'下一步').click()
  await page.locator('[name=peer]').fill('1')
  await page.locator('[name=down]').fill('0')
  await button(page,'6 报告与授权').click()
  await button(page,'保存并核对发布').click()
  const publish=page.waitForResponse(r=>r.url().endsWith('/publish'))
  const refreshed=page.waitForResponse(r=>r.request().resourceType()==='document' && new URL(r.url()).searchParams.has('focus'))
  await button(page,'确认发布并锁定题本').click()
  const created=await publish
  expect(created.ok()).toBeTruthy()
  const id=created.url().split('/').at(-2)
  const base='/api/projects/'+id
  const tasks=async()=> (await (await page.request.get('/api/tasks')).json()).filter((t:{project_id:string})=>t.project_id===id)
  expect(new URL((await refreshed).url()).searchParams.get('focus')).toBe(id)
  await expect(page.locator('#bList tr').filter({hasText:'回归 · 逐人发卷'})).toContainText('评价关系指定中')
  await login(page,'u1')
  await visit(page,'todo&project='+id+'&id=u2')
  await button(page,'添加平级评价人').click()
  await page.locator('#bCandidate').fill('赵 005')
  await page.getByRole('checkbox',{name:/赵强/}).check()
  await button(page,'确认添加').click()
  await expect(page.locator('[data-relation=peer]')).toContainText('赵强')
  await expect(page.locator('#exemptionFields')).toBeHidden()
  await expect(page.locator('#relationOutcome')).toContainText('自动通过并发送问卷')
  await shot(page,'picker')
  await button(page,'提交并生效').click()
  await expect(page.locator('main h3').first()).toContainText('已发卷')
  expect(prompts.at(-1)).toContain('人数已达标')
  expect(await tasks()).toHaveLength(1)
  await login(page,'u2')
  await visit(page,'todo&project='+id+'&id=u9',true)
  await expect(page.locator('#relationOutcome')).toContainText('待 HR 豁免')
  await button(page,'提交关系').click()
  await expect(page.locator('#exemptionReason')).toBeFocused()
  await page.locator('#exemptionReason').fill('平级候选人缺额')
  await button(page,'提交关系').click()
  await expect(page.locator('main h3').first()).toContainText('待审核')
  expect(prompts.at(-1)).toContain('待 HR 豁免')
  await login(page,'u9')
  expect(await tasks()).toHaveLength(0)
  await login(page,'u13')
  await visit(page,'inbox')
  await expect(page.locator('section.s-mail').filter({hasText:'回归 · 逐人发卷'}).first()).toContainText('豁免')
  await visit(page,'rel-hr&project='+id+'&id=u9')
  await expect(button(page,'退回修正')).toBeVisible()
  await expect(button(page,'豁免通过')).toBeVisible()
  await shot(page,'review')
  await button(page,'豁免通过').click()
  await expect(page.locator('main')).toContainText('豁免已通过')
  await expect(page.locator('[data-act=review]')).toHaveCount(0)
  expect((await (await page.request.get(base+'/relations/u9')).json()).review).toBe('approved')
  const notice=async()=> (await (await page.request.get('/api/messages')).json()).items.filter(
    (m:{title:string,project_id:string})=>m.project_id===id&&m.title==='评价人数豁免已通过')
  await login(page,'u2')
  expect(await notice()).toHaveLength(1)
  await page.setViewportSize({width:390,height:844})
  await visit(page,'inbox',true)
  const entry=page.locator('section.s-mail').filter({hasText:'回归 · 逐人发卷'}).filter({hasText:'评价人数豁免已通过'})
  await expect(entry).toContainText('周杰')
  await entry.scrollIntoViewIfNeeded()
  await expect(entry).toBeInViewport()
  await shot(page,'notice')
  await login(page,'u9')
  expect(await notice()).toHaveLength(0)
  expect(await tasks()).toHaveLength(1)
})

test('五个选项在桌面和窄屏等宽等高，分值和文字对齐',async({page})=>{
  // The anomaly suite closes the shared example project. Use a fresh task.
  await login(page,'u13')
  const created=await page.request.post('/api/projects',{data:{
    name:'回归 · 五档量表',bank_id:'QB-LEAD-V10',participants:['u8'],end_at:'2030-03-01T12:00:00Z',
    automatic_relationships:true,rules:{relation_min:{up:1,peer:0,down:0}}
  }})
  expect(created.ok()).toBeTruthy()
  const {id}=await created.json()
  const base='/api/projects/'+id
  expect((await page.request.post(base+'/publish')).ok()).toBeTruthy()
  await login(page,'u2')
  expect((await page.request.put(base+'/relations/u8',{data:{
    assignments:[{rater_id:'u8',relation:'self'},{rater_id:'u2',relation:'up'}]
  }})).ok()).toBeTruthy()
  await login(page,'u8')
  const task=(await (await page.request.get('/api/tasks')).json()).find((t:{project_id:string})=>t.project_id===id)
  expect((await page.request.post('/api/tasks/'+task.id+'/start')).ok()).toBeTruthy()
  for(const width of [1440,1024,390,320]){
    await page.setViewportSize({width,height:850})
    await visit(page,'survey&id='+task.id,width<600)
    if(width===1440){
      await page.locator('.rating-grid:visible').first().locator('input[value="4"]').check()
      await button(page,'保存草稿').click()
      await expect(page.locator('#bSaveState')).toHaveText('草稿已保存')
    }
    const group=page.locator('.rating-grid:visible').first()
    const labels=group.locator('label:not(.rating-na)')
    await expect(labels).toHaveCount(5)
    const positions=await labels.evaluateAll(nodes=>nodes.map(el=>{
      const rect=el.getBoundingClientRect(), text=el.querySelector('span')!, bounds=text.getBoundingClientRect()
      return {w:rect.width,h:rect.height,x:rect.left,y:rect.top,
        single:bounds.height<=parseFloat(getComputedStyle(text).lineHeight)+1,
        offset:Math.abs(bounds.left+bounds.width/2-rect.left-rect.width/2)}
    }))
    for(const item of positions){
      expect(item.single).toBeTruthy()
      expect(Math.abs(item.w-positions[0].w)).toBeLessThan(1)
      expect(item.h).toBe(positions[0].h)
      if(width>=600){expect(item.y).toBe(positions[0].y);expect(item.offset).toBeLessThan(1)}
      else expect(item.x).toBe(positions[0].x)
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.locator('main')).not.toContainText('查看评分参考')
    await shot(page,'scale-'+width)
  }
})

test('Excel 回读核对授权 CSV 的每个单元格，拒绝、空表或错误响应不下载',async({page})=>{
  await login(page,'u13')
  await visit(page,'progress&project=P2026-T')
  const path='/api/projects/P2026-T/answers.csv'
  const csv=await (await page.request.get(path)).text()
  const menu=page.locator('summary[aria-label=导出]')
  await menu.click()
  const xlsx=page.locator('[data-act=exportAnswerExcel]')
  const pending=page.waitForEvent('download')
  await xlsx.click()
  const download=await pending
  expect(download.suggestedFilename()).toBe('答卷原始数据-P2026-T.xlsx')
  const bytes=await readFile(await download.path())
  expect(bytes.subarray(0,2).toString()).toBe('PK')
  await page.route('**/verify-workbook.js',route=>route.fulfill({path:'src/shared/workbook.js',contentType:'text/javascript'}))
  const result=await page.evaluate(async({csv,raw})=>{
    const {readSheets,parseCSV}=await import('/verify-workbook.js')
    const [sheet]=await readSheets(new File([Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0))],'明细.xlsx'))
    return {size:sheet.rows.length,same:JSON.stringify(sheet.rows)===JSON.stringify(parseCSV(csv))}
  },{csv,raw:bytes.toString('base64')})
  expect(result.size).toBeGreaterThan(1)
  expect(result.same).toBeTruthy()
  let unexpected=0
  page.on('download',()=>unexpected++)
  for(const [response,error] of [
    [{status:403,json:{detail:'当前账号不能导出测评数据'}},'当前账号不能导出测评数据'],
    [{status:200,contentType:'text/csv',body:csv.split('\n')[0]},'当前项目暂无已提交的答卷明细'],
    [{status:200,contentType:'text/html',body:'登录'},'未收到答卷明细'],
  ] as const){
    await page.route('**'+path,route=>route.fulfill(response),{times:1})
    if(!await xlsx.isVisible())await menu.click()
    await xlsx.click()
    await expect(page.getByText(error,{exact:false})).toBeVisible()
  }
  expect(unexpected).toBe(0)
})
