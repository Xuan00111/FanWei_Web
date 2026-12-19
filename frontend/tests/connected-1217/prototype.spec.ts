import {expect,test} from '@playwright/test'

test('联调登录、HR 名单和移动端断点与 12 月 17 日原型逐项核对',async({page})=>{
  await page.goto('/')
  const accounts = page.locator('.acct-list .acct')
  await expect(accounts).toHaveCount(7)
  const ids = await accounts.evaluateAll(rows=>rows.map(row=>row.getAttribute('data-arg')))
  const preview = await page.context().newPage()
  await preview.goto('/?preview=1')
  await expect(preview.locator('.acct')).toHaveCount(7)
  const ref = await preview.evaluate(()=>{
    const {ACCOUNTS,USERS,MGR,RELATIONS,TASKS,ANSWERS,QBANK,OPEN_Q,PROJECT} = (window as any).DB
    return {ACCOUNTS,USERS,MGR,RELATIONS,TASKS,ANSWERS,QBANK,OPEN_Q,PROJECT}
  })
  expect(ids).toEqual(ref.ACCOUNTS.map((a:{user:string})=>a.user))
  await accounts.filter({hasText:'郑HR'}).click()
  await expect(page.locator('.sidebar')).toBeVisible()
  const api = async (path:string)=>{
    const response = await page.request.get('/api'+path)
    expect(response.ok(),path).toBeTruthy()
    return response.json()
  }
  const users = await api('/people')
  expect(users).toHaveLength(ref.USERS.length)
  for(const u of ref.USERS){
    expect(users).toContainEqual(expect.objectContaining({id:u.id,name:u.name,department:u.org,
      position:u.pos,level:u.level,employee_no:u.no,active:u.status==='在职',manager_id:ref.MGR[u.id]??null}))
  }
  const pid=ref.PROJECT.id
  expect((await api('/projects'))[0]).toMatchObject({id:pid,name:ref.PROJECT.name,bank_id:ref.PROJECT.qbankId})
  expect(await api('/projects/'+pid+'/relationship-status')).toHaveLength(ref.RELATIONS.length)
  for(const row of ref.RELATIONS){
    const record=await api('/projects/'+pid+'/relations/'+row.subject)
    expect(record.manager_id).toBe(row.by)
    expect(record.review).toBe(row.status==='exempt'?'review':row.status)
    for(const key of ['up','peer','down']){
      const assigned=record.assignments.filter((a:{relation:string})=>a.relation===key)
      expect(assigned.map((a:{rater_id:string})=>a.rater_id).sort()).toEqual([...row[key]].sort())
    }
    if(row.exemptReason)expect(record.exemption.reason).toBe(row.exemptReason)
  }
  for(const rater of new Set(ref.TASKS.map((t:{rater:string})=>t.rater))){
    expect((await page.request.post('/api/auth/demo/'+rater)).ok()).toBeTruthy()
    const work=await api('/tasks/workspace')
    const subjects=[...work.assignments,...work.managed].map(r=>r.subject_id).sort()
    expect(subjects).toEqual(ref.RELATIONS.filter((r:{by:string})=>r.by===rater)
      .map((r:{subject:string})=>r.subject).sort())
    const tasks=await api('/tasks')
    expect(tasks).toHaveLength(ref.TASKS.filter((t:{rater:string})=>t.rater===rater).length)
    for(const t of ref.TASKS.filter((t:{rater:string})=>t.rater===rater)){
      expect(tasks).toContainEqual(expect.objectContaining({id:t.id,subject_id:t.subject,relation:t.roleKey,
        status:t.status==='已提交'?'submitted':'pending',total_count:ref.QBANK.length+ref.OPEN_Q.length}))
      if(ref.ANSWERS[t.id])expect((await api('/tasks/'+t.id)).answers).toEqual(ref.ANSWERS[t.id])
    }
  }
  await page.request.post('/api/auth/demo/u8')
  await page.setViewportSize({width:390,height:844})
  await page.goto('/mobile.html?page=tasks')
  const first=page.locator('.task-card').filter({hasText:'王建国'})
  await expect(first).toContainText('12 / 53')
  await first.getByText('继续作答').click()
  await expect(page.locator('fieldset:visible legend')).toContainText(ref.QBANK[12].stem)
  await preview.goto('/mobile.html?preview=1')
  await expect(preview.locator('.phone .ph-head')).toContainText('我的测评任务')
})
