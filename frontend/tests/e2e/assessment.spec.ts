import { test, expect, type Page } from '@playwright/test'

async function mock(page: Page, role: string, endpoints: Record<string,unknown>) {
  const calls: {path:string, body:any}[] = []
  await page.route('**/api/**', async route => {
    const r = route.request()
    const path = new URL(r.url()).pathname.slice(4)
    const response = path === '/auth/me' ? { name:'示例',role } : path === '/auth/capabilities' ? {} : endpoints[path]
    if (r.postData()) calls.push({ path, body:r.postDataJSON() })
    await route.fulfill({status:response === undefined ? 404 : 200, json:response ?? {detail:'未配置'}})
  })
  page.on('dialog', async d => { await d.accept() })
  return calls
}

test('题本先预检、选择维度、保存统一版本', async ({page}) => {
  const calls = await mock(page,'hr',{'/projects':[], '/banks':[], '/assignable':[]})
  await page.goto('/?page=projects')
  await page.getByText('题本管理 · 导入、预览与新版本').click()
  const csv = '共 3 题\n题号,一级维度,二级维度,子维度,子维度定义,题目陈述,1几乎从不,2很少,3有时,4经常,5几乎总是\nB-01,管理,执行,交付,定义,按时交付\nB-02,管理,协同,分工,定义,明确分工'
  await page.locator('#bankFile').setInputFiles({name:'样例.csv',mimeType:'text/csv',buffer:Buffer.from(csv)})
  await page.getByText('读取题本').click()
  await expect(page.locator('#bankNotes')).toContainText('实际读取 2 题')
  await page.getByText('保存为新版本').click()
  expect(calls).toHaveLength(0)
  await page.locator('#bankNotes input').check()
  await page.locator('#bankGroups input').last().uncheck()
  await page.getByText('保存为新版本').click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0].body.unified).toBe(true)
  expect(calls[0].body.items).toHaveLength(1)
  expect(calls[0].body.items[0].id).toBe('B-01')
})

test('发布前保存项目含达标直发、被评人和阈值', async ({page}) => {
  const calls = await mock(page,'hr',{'/projects':[], '/banks':[{id:'v',name:'统一',version:1,items:[]}],
    '/assignable':[{id:'s',name:'示例对象',department:'技术部'}]})
  await page.goto('/?page=projects')
  await page.getByText('新建项目').click()
  await page.locator('[name=name]').fill('测试项目')
  await page.locator('[name=bank]').selectOption('v')
  await page.locator('[name=end]').fill('2035-01-01T12:30')
  await page.getByText('选中筛选结果').click()
  await page.getByText('保存项目草稿').click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0].body).toMatchObject({automatic_relationships:true,participants:['s'],rules:{max_raters:12,seconds_per_question:3,min_seconds_per_item:3}})
})

test('主管名单锁定自评和上级，筛选后保留全部选择', async ({page}) => {
  const calls = await mock(page,'manager',{'/projects/p/relations/s':{
    assignments:[{rater_id:'s',relation:'self'},{rater_id:'m',relation:'up'}],manager_id:'m',can_assign:true,
    project_status:'active', review:'draft',max_raters:8,rule:{groups:{peer:{required:1}},min_other:1},
    candidates:['s','m','other'].map(id => ({id,name:id,department:'部门',active:true}))
  }})
  await page.goto('/?page=todo&project=p&id=s')
  await expect(page.locator('select[data-rater]')).toHaveCount(1)
  await page.locator('#bCandidate').fill('other')
  await page.locator('select[data-rater]').selectOption('peer')
  await expect(page.locator('#bShort')).toContainText('已选 3/8')
  await page.getByText('提交关系').click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0].body.assignments).toHaveLength(3)
})

test('移动端首个漏答、空文本、自动暂存与二次交卷', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  const calls = await mock(page,'employee',{'/tasks/t':{
    project:'示例',subject:'示例对象',relation:'peer',writable:true,started_at:'2026',attempt:2,revision:4,
    items:[{id:'a',kind:'scale',dimension:'执行',prompt:'完成任务',options:{1:'很少',2:'有时'},required:true},
      {id:'b',kind:'text',dimension:'沟通',prompt:'举例',required:true,max_chars:10}],answers:{a:2,b:'  '}
  },'/tasks/t/answers':{revision:5},'/tasks':[], '/tasks/workspace':{assignments:[],progress:[]}})
  await page.goto('/mobile.html?page=survey&id=t')
  await expect(page.locator('#step')).toContainText('第 2 / 2')
  await expect(page.locator('#bDone')).toHaveText('1')
  await page.getByText('提交答卷').click()
  await expect(page.locator('#bConfirm')).toBeHidden()
  await page.locator('textarea').fill('模拟')
  await expect(page.locator('#bSaveState')).toContainText('草稿已保存')
  await page.getByText('提交答卷').click()
  await page.getByText('确认交卷').click()
  await expect.poll(() => calls.length).toBe(2)
  expect(calls[1].body).toEqual({answers:{a:2,b:'模拟'},revision:5,attempt:2,submit:true})
})

test('已交深链只显示回执，不渲染任何历史答题内容', async ({page}) => {
  await mock(page,'employee',{'/tasks/t':{status:'submitted',writable:false,receipt_id:'complete:t:1',
    items:[{id:'a',prompt:'历史题干'}],answers:{a:'历史答案'}}})
  await page.goto('/?page=survey&id=t')
  await expect(page.locator('main')).toContainText('complete:t:1')
  await expect(page.locator('main')).not.toContainText('历史')
  await expect(page.locator('main fieldset')).toHaveCount(0)
})

test('HR 看板区分当前待办和已交，退回仍能催答', async ({page}) => {
  await mock(page,'hr',{
    '/projects/p':{status:'active',name:'演练'},
    '/projects/p/relationship-status':[], '/projects/p/reminder-schedule':{days_before:[]},
    '/projects/p/progress':[{id:'s',name:'示例',review:'approved',groups:{},assigned:10,submitted:7,
      ever_submitted:8,valid:6,under_review:1,refill:1,excluded:0,outstanding:3}]
  })
  await page.goto('/?page=projects&project=p')
  await expect(page.locator('.b-metric').first()).toContainText('80.00%')
  await expect(page.locator('.b-metric').last()).toContainText('60.00%')
  await expect(page.locator('main')).toContainText('待补交 3')
  await expect(page.getByText('催答卷',{exact:true})).toBeVisible()
})

test('只在本人退回任务显示原因与管理员意见，说明页不启动计时', async ({page}) => {
  const calls = await mock(page,'employee',{'/tasks/t':{
    project:'模拟',subject:'对象',subject_department:'生产部',subject_position:'主管',relation:'peer',status:'pending',writable:true,attempt:2,
    return_flags:['重复分值'],return_comment:'请检查说明 <b>第二项</b>',return_reason:'请按实际观察重新评价',
    items:[{id:'q2',prompt:'第二项',kind:'scale',options:{1:'几乎从不',5:'几乎总是'}}]
  }})
  await page.goto('/mobile.html?page=survey&id=t')
  await expect(page.locator('main')).toContainText('仅显示指定重填')
  await expect(page.locator('main')).toContainText('重复分值')
  await expect(page.locator('main')).toContainText('5＝几乎总是')
  await expect(page.locator('main')).toContainText('退回原因：请按实际观察重新评价')
  await expect(page.locator('.survey-instructions-list li').first()).toHaveText('评价对象：你的同级【对象】')
  await expect(page.locator('main')).toContainText('共 1 题（1 道量表题、0 道开放题）')
  await expect(page.locator('main')).toContainText('本题本未设置「无法评价」')
  await expect(page.locator('main b')).toHaveCount(0)
  await expect(page.getByText('开始作答')).toBeVisible()
  expect(calls).toHaveLength(0)
})

test('旧五级题在评分参考和作答中统一显示行为频率', async ({page}) => {
  await mock(page,'employee',{'/tasks/t':{
    project:'示例测评',subject:'周明',relation:'down',writable:true,status:'pending',started_at:'2026-12-18T00:00:00Z',
    allow_na:true, attempt:1, answers:{q1:null},
    items:[{id:'q1',prompt:'及时反馈',kind:'scale',required:true,options:{1:'很少符合',2:'较少符合',3:'基本符合',4:'多数符合',5:'持续符合'}}],
  }})
  await page.goto('/?page=survey&id=t')
  const choices = page.getByRole('radio')
  await expect(choices).toHaveCount(5)
  await expect(page.getByRole('radio',{name:'4 · 经常',exact:true})).toBeVisible()
  await expect(page.locator('#bDone')).toHaveText('0')
  await page.getByText('查看评分参考',{exact:true}).click()
  await expect(page.locator('.survey-item-reference')).toContainText('5＝几乎总是')
  await page.getByRole('button',{name:'查看作答说明'}).click()
  await expect(page.getByRole('dialog').locator('.survey-instructions-list li').first()).toHaveText('评价对象：你的上级【周明】')
  await expect(page.getByRole('dialog').locator('.survey-frequency span')).toHaveText(['1几乎从不','2很少','3有时','4经常','5几乎总是'])
})

test('发布项目所需两个 XLSX 模板能直接载入', async ({page}) => {
  await mock(page,'hr',{'/projects':[], '/banks':[], '/assignable':[]})
  await page.goto('/?page=projects')
  await page.getByText('能力模型 · 维护与绑定').click()
  await page.getByText('从能力模型表导入').click()
  await page.locator('#bModelFile').setInputFiles('public/templates/model.xlsx')
  await page.getByText('读取能力表').click()
  await expect(page.locator('#bModelItems details')).toHaveCount(2)
  await page.getByText('题本管理 · 导入、预览与新版本').click()
  await page.locator('#bankFile').setInputFiles('public/templates/questions.xlsx')
  await page.getByText('读取题本').click()
  await expect(page.locator('#bankItems details')).toHaveCount(5)
  await expect(page.locator('#bankNotes')).toBeEmpty()
})

test('单题手机漏答显示中文提示且无需翻页', async ({page}) => {
  await mock(page,'employee',{'/tasks/t':{project:'示例', subject:'对象',relation:'peer',
    writable:true,attempt:1,started_at:'2026-01-01',answers:{},
    items:[{id:'a',kind:'scale',prompt:'测试题',dimension:'规划',options:{1:'低',5:'高'},required:true}]}})
  await page.goto('/mobile.html?page=survey&id=t')
  await page.getByText('提交答卷',{exact:true}).click()
  await expect(page.locator('#toast-root')).toContainText('请先完成第 1 题')
  await expect(page.locator('#step')).toHaveCount(0)
})
