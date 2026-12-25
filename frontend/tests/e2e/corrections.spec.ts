import {test,expect,type Page} from '@playwright/test'
import {join} from 'node:path'

async function api(page:Page,method:string,path:string,data?:object) {
  const r=await page.request.fetch('/api'+path,{method,data})
  expect(r.ok(),method+' '+path+' '+(r.ok()?'':await r.text())).toBeTruthy()
  return r.json()
}
const login=(page:Page,id:string)=>api(page,'POST','/auth/demo/'+id)
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function shot(page:Page,name:string) {
  if(process.env.SENDEX_SHOTS)await page.screenshot({path:join(process.env.SENDEX_SHOTS,'admin-'+name+'.jpg')})
}
async function save(page:Page,kind:string,reason:string,synced:number) {
  await page.getByLabel('修改原因',{exact:true}).fill(reason)
  await button(page,'保存'+kind).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(reason)
  const reply=page.waitForResponse(r=>r.url().includes('/api/admin/projects/')&&r.request().method()==='PUT')
  await modal.getByRole('button',{name:'确认保存'}).click()
  const response=await reply
  expect(response.ok(),await response.text()).toBeTruthy()
  await expect(page.locator('[data-notice]')).toContainText('已同步 '+synced+' 份报告')
  await expect(page.locator('.cx-error:visible')).toHaveCount(0)
}

const raters=[['u2','self'],['u1','up'],['u3','peer'],['u8','down']]
async function issue(page:Page,longForm=false){
  await login(page,'u13')
  const bank=await api(page,'POST','/banks',longForm?{
    name:'长卷走查题本',unified:true,items:Array.from({length:88},(_,i)=>({
      id:'L'+(i+1),dimension:'能力'+(i%10+1),prompt:'观察行为 '+(i+1)
    }))
  }:{name:'超管走查题本',items:[
    ...['战略','沟通','执行'].map((dimension,i)=>({id:'q'+(i+1),dimension,prompt:dimension+'的行为'})),
    {id:'q4',kind:'text',dimension:'沟通',prompt:'举例说明',required:false},
  ]})
  const project=await api(page,'POST','/projects',{name:longForm?'长卷走查项目':'更正走查项目',bank_id:bank.id,participants:['u2'],
    automatic_relationships:true,end_at:'2030-01-02T04:30:00Z',rules:{central_release:true,min_seconds:0,
      seconds_per_question:0,check_speed:false,flag_empty_feedback:false,relation_min:{up:1,peer:1,down:1}}})
  const base='/projects/'+project.id
  await api(page,'POST',base+'/publish')
  await login(page,'u1')
  await api(page,'PUT',base+'/relations/u2',{assignments:raters.map(([rater_id,relation])=>({rater_id,relation}))})
  await login(page,'u13')
  await api(page,'POST',base+'/issue')
  return {id:project.id,base}
}

async function publish(page:Page,base:string) {
  await login(page,'u13')
  await api(page,'POST',base+'/close')
  await api(page,'POST',base+'/score')
  let report=await api(page,'POST',base+'/reports/u2?template_only=true')
  const path='/reports/'+report.id
  for(const stage of ['review','approve','confirm'])report=await api(page,'POST',path+'/'+stage+'?revision='+report.revision)
  const grant=await api(page,'PATCH',path+'/grants',{revision:report.revision,grant_revision:report.grant_revision,
    changes:[{recipient_id:'u2',can_view:true}]})
  await api(page,'POST',base+'/send',{report_ids:[report.id],revisions:{[report.id]:report.revision},
    grant_revisions:{[report.id]:grant.grant_revision}})
  return report
}

test('非经办超管修改项目、问卷、已发布分数，重新计分和读者页面使用新结果',async({page})=>{
  const {id,base}=await issue(page)
  const admin='/admin'+base
  const errors:string[]=[]
  page.on('pageerror',err=>errors.push(err.message))
  await login(page,'u14')
  await page.goto('/?page=users')
  await page.getByRole('navigation',{name:'业务导航'}).getByRole('link',{name:'项目总览'}).click()
  await page.getByLabel('搜索项目',{exact:true}).fill('更正走查项目')
  const row=page.locator('tr.s-project').filter({hasText:'更正走查项目'})
  await expect(row.getByRole('link',{name:'问卷与评分'})).toBeVisible()
  await row.getByRole('link',{name:'编辑项目'}).click()
  await page.getByLabel('项目名称',{exact:true}).fill('超管核准的项目')
  await page.locator('.cx-bank>summary').click()
  await page.getByLabel('第 1 题题干',{exact:true}).fill('项目通用题干')
  await save(page,'项目','复核项目名称与题干',0)
  await expect(page.getByLabel('项目名称',{exact:true})).toHaveValue('超管核准的项目')
  await button(page,'问卷与评分').click()
  await page.getByLabel('查找被评人或评价人').fill('孙伟')
  await expect(page.locator('.cx-people')).toContainText('评价人')
  await button(page,'编辑 孙伟 的问卷').click()
  const first=page.getByLabel('第 1 题答案',{exact:true})
  await page.getByLabel('查找题目').fill('1')
  await expect(page.locator('[data-question]:visible')).toHaveCount(1)
  await first.selectOption('2')
  await page.locator('[data-question="0"] summary').click()
  await page.getByLabel('第 1 题题干',{exact:true}).fill('仅对这位评价人显示')
  await page.getByLabel('查找题目').fill('举例')
  await page.getByLabel('第 4 题答案',{exact:true}).fill('草稿记录')
  await save(page,'问卷','修正本人核对的答案',0)
  await page.reload()
  await expect(first).toHaveValue('2')
  await shot(page,'draft')
  const entry=await api(page,'GET',admin)
  const assignments=entry.people[0].tasks
  for(const [uid] of raters){
    await login(page,uid)
    const path='/tasks/'+assignments.find((t:{rater_id:string})=>t.rater_id===uid).id
    const detail=await api(page,'GET',path)
    expect(detail.items[0].prompt).toBe(uid==='u8'?'仅对这位评价人显示':'项目通用题干')
    if(uid==='u8')expect(detail.answers.q4).toBe('草稿记录')
    const started=await api(page,'POST',path+'/start')
    await api(page,'PUT',path+'/answers',{answers:{q1:4,q2:3,q3:5,q4:'例子'},submit:true,attempt:1,revision:started.revision})
  }
  const report=await publish(page,base)
  await login(page,'u14')
  await page.goto('/?page=corrections&project='+id)
  await button(page,'编辑 孙伟 的问卷').click()
  await expect(first).toHaveValue('4')
  await first.selectOption('1')
  await page.getByLabel('第 4 题答案',{exact:true}).fill('不可公开的原文')
  await page.getByLabel('同时修改报告中的匿名反馈').check()
  await page.getByLabel('匿名反馈',{exact:true}).fill('加强跨部门沟通。')
  await save(page,'问卷','核对已交答卷',1)
  const changed=await api(page,'GET',admin+'/people/u2')
  expect(changed.result.overall).toBeLessThan(report.score.overall)
  await button(page,'个人评分').click()
  await page.getByLabel('综合分',{exact:true}).fill('4.76')
  await page.getByLabel('沟通 上级',{exact:true}).fill('3.25')
  await save(page,'评分','更正计分依据',1)
  await expect(page.locator('.cx-stats')).toContainText('4.76')
  await expect(page.locator('.cx-report')).toContainText('综合分 4.76')
  await expect(page.locator('.cx-report')).toContainText('成绩一致')
  await shot(page,'scores')
  await button(page,'更正记录').click()
  await expect(page.locator('.cx-journal article')).toHaveCount(4)
  await login(page,'u13')
  await api(page,'POST',base+'/score')
  const list=await api(page,'GET',base+'/scores?detail=u2')
  expect(list[0].overall).toEqual(4.76)
  expect(list[0].dimensions['沟通'].groups.up).toEqual(3.25)
  await login(page,'u2')
  await page.goto('/?page=my-report&id='+report.id)
  await expect(page.locator('main')).toContainText('4.76')
  await expect(page.locator('main')).toContainText('核定综合分')
  await expect(page.locator('main')).toContainText('加强跨部门沟通。')
  await expect(page.locator('main')).not.toContainText('不可公开的原文')
  await shot(page,'reader')
  const mobile=await page.context().newPage()
  await mobile.setViewportSize({width:360,height:800})
  await mobile.goto('/mobile.html?page=my-report&id='+report.id)
  await expect(mobile.locator('.report-metrics')).toContainText('4.76')
  await expect(mobile.locator('main')).toContainText('3.25')
  await expect(mobile.locator('main')).toContainText('加强跨部门沟通。')
  await expect(mobile.locator('main')).not.toContainText('不可公开的原文')
  expect(await mobile.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await mobile.close()
  await login(page,'u14')
  await page.goto('/?page=corrections&project='+id+'&tab=scores')
  await button(page,'全部恢复自动分').click()
  await save(page,'评分','恢复问卷实际计算值',1)
  await login(page,'u2')
  expect((await api(page,'GET','/reports/'+report.id)).score).toEqual(changed.result)
  expect(errors).toEqual([])
})

test('手机端能修改仅有汇总的历史项目，旧页面无法覆盖新分数，普通账号不可进入',async({page})=>{
  await login(page,'u14')
  await page.setViewportSize({width:390,height:844})
  await page.goto('/mobile.html?page=me')
  await page.getByRole('link',{name:'问卷与评分'}).click()
  await page.getByLabel('选择测评项目').selectOption('P2023')
  await expect(page.locator('.cx-form-head')).toContainText('导入成绩')
  await page.getByLabel('查找被评人或评价人').fill('10045')
  await page.locator('[data-person="u2"]').click()
  await expect(page.locator('.cx-current')).toContainText('王建国')
  const input=page.getByLabel('综合分',{exact:true})
  const original=await input.getAttribute('placeholder')
  const stale=await page.context().newPage()
  await stale.goto(page.url())
  await stale.getByLabel('综合分',{exact:true}).fill('2.15')
  await input.fill('4.87')
  await save(page,'评分','手机端历史更正',1)
  await expect(input).toHaveValue('4.87')
  await input.scrollIntoViewIfNeeded()
  await shot(page,'phone')
  for(const width of [390,320,768,1024]){
    await page.setViewportSize({width,height:844})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await stale.getByLabel('修改原因',{exact:true}).fill('旧页面核对')
  await button(stale,'保存评分').click()
  await button(stale,'确认保存').click()
  await expect(stale.locator('[data-save-error]')).toContainText('重新读取')
  await expect(stale.getByLabel('综合分',{exact:true})).toHaveValue('2.15')
  await stale.close()
  await button(page,'全部恢复自动分').click()
  await save(page,'评分','还原测试数据',1)
  await expect(input).toHaveAttribute('placeholder',original!)
  for(const uid of ['u13','u8']){
    await login(page,uid)
    await page.goto('/?page=corrections&project=P2023')
    await expect(page.locator('main')).toContainText('无权访问')
    await expect(page.locator('.cx-form')).toHaveCount(0)
    expect((await page.request.get('/api/admin/projects/P2023')).status()).toBe(403)
  }
})

test('旧报告没有权重或样本数时，两端仍显示核定综合分、分组和维度分',async({page})=>{
  await login(page,'u2')
  const [report]=await api(page,'GET','/reports?project=P2023')
  expect(report?.id).toBeTruthy()
  // Replay a legacy snapshot without changing the shared fixture or the reader's grants.
  await page.route('**/api/reports/'+report.id,async route=>{
    const response=await route.fetch()
    const json=await response.json()
    json.score={adjusted:true,overall:4.42,dimensions:{'协同沟通':{self:3.17,other:3.74,groups:{up:3.98},weighted:4.16}}}
    await route.fulfill({response,json})
  })
  for(const [entry,width] of [['/',1440],['/mobile.html',320]] as const){
    await page.setViewportSize({width,height:900})
    await page.goto(entry+'?page=my-report&id='+report.id)
    await expect(page.locator('.report-metrics')).toContainText('核定综合分')
    await expect(page.locator('.report-metrics')).toContainText('4.42')
    for(const value of ['3.17','3.74','3.98','4.16'])await expect(page.locator('main')).toContainText(value)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('取消改分、精度超限和未填原因均不向服务器写入',async({page})=>{
  await login(page,'u14')
  const path='/admin/projects/P2023/people/u2'
  const original=await api(page,'GET',path)
  const writes:string[]=[]
  page.on('request',r=>{if(r.method()==='PUT'&&r.url().includes(path))writes.push(r.url())})
  await page.goto('/?page=corrections&tab=scores&project=P2023&subject=u2')
  const input=page.getByLabel('综合分',{exact:true})
  await input.fill('4.389')
  await page.getByLabel('修改原因',{exact:true}).fill('核对后撤销')
  await button(page,'保存评分').click()
  await expect(input).toBeFocused()
  await input.fill('4.39')
  await page.getByLabel('修改原因',{exact:true}).fill('   ')
  await button(page,'保存评分').click()
  await expect(page.locator('[data-save-error]')).toContainText('请填写修改原因')
  await page.getByLabel('修改原因',{exact:true}).fill('核对后撤销')
  await button(page,'保存评分').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(input).toHaveValue('4.39')
  page.once('dialog',d=>d.accept())
  await button(page,'撤销更改').click()
  await expect(input).toHaveValue('')
  expect(writes).toEqual([])
  expect((await api(page,'GET',path)).version).toEqual(original.version)
})

test('手机端按序号修改第 88 题，其余 87 题和其他评价人的答卷保持不变',async({page})=>{
  const {id,base}=await issue(page,true)
  await login(page,'u14')
  const admin='/admin'+base
  const {people}=await api(page,'GET',admin)
  const tasks=people[0].tasks as {rater_id:string,id:string}[]
  const answers=Object.fromEntries(Array.from({length:88},(_,i)=>['L'+(i+1),i%5+1]))
  for(const t of tasks){
    await login(page,t.rater_id)
    const path='/tasks/'+t.id
    const start=await api(page,'POST',path+'/start')
    await api(page,'PUT',path+'/answers',{answers,submit:true,attempt:1,revision:start.revision})
  }
  const report=await publish(page,base)
  await login(page,'u14')
  const target=tasks.find(t=>t.rater_id==='u1')!
  await page.setViewportSize({width:375,height:812})
  await page.goto('/mobile.html?page=corrections&project='+id+'&subject=u2&tab=tasks&task='+target.id)
  await expect(page.locator('[data-question]')).toHaveCount(88)
  await page.getByLabel('查找题目').fill('88')
  await expect(page.locator('[data-question]:visible')).toHaveCount(1)
  await page.getByLabel('第 88 题答案',{exact:true}).selectOption('1')
  await page.locator('[data-question="87"] summary').click()
  await page.getByLabel('第 88 题题干',{exact:true}).fill('针对本卷第 88 题的核对')
  await save(page,'问卷','长卷只更正末题',1)
  for(const t of tasks){
    const saved=await api(page,'GET',admin+'/tasks/'+t.id)
    expect(saved.answers).toEqual(t.id===target.id?{...answers,L88:1}:answers)
    expect(saved.prompts).toEqual(t.id===target.id?{L88:'针对本卷第 88 题的核对'}:{})
    expect(saved.disposition).toBe('valid')
  }
  const result=(await api(page,'GET',admin+'/people/u2')).result
  // 30% supervisor, other groups still at 3. Only item L88 changes.
  expect(result.items).toEqual({...report.score.items,L88:2.4})
  await login(page,'u2')
  expect((await api(page,'GET','/reports/'+report.id)).score).toEqual(result)
})
