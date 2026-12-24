import {chromium, expect} from '@playwright/test'
import {checkLogo} from './brand.ts'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {join} from 'node:path'
import {createServer} from 'node:net'

const probe=createServer()
probe.listen(0,'127.0.0.1')
await once(probe,'listening')
const port=probe.address().port
probe.close()
await once(probe,'close')
const baseURL='http://127.0.0.1:'+port
const python=process.env.SENDEX_PYTHON||(process.platform==='win32'?'../backend/.venv/Scripts/python.exe':'../backend/.venv/bin/python')
const secret=randomUUID()
const server=spawn(python,['-X','utf8','../backend/tests/internal_site.py',String(port)],{
  env:{...process.env,INTERNAL_FIXTURE_SECRET:secret},stdio:['pipe','pipe','inherit'],windowsHide:true,
})
const done=once(server,'exit')
let browser
const snap=async (page,file)=>{
  if(process.env.INTERNAL_SCREENSHOTS)await page.screenshot({path:join(process.env.INTERNAL_SCREENSHOTS,file+'.png'),fullPage:true})
}
try{
  await Promise.race([once(server.stdout,'data'),done.then(()=>{throw Error('服务未能启动')})])
  for(let n=0;n<100;n++){
    if((await fetch(baseURL+'/api/health').catch(()=>null))?.ok)break
    await new Promise(r=>setTimeout(r,150))
  }
  browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||undefined})
  const failures=[]
  const view=async (width,height)=>{
    const context=await browser.newContext({baseURL,viewport:{width,height},locale:'zh-CN'})
    const page=await context.newPage()
    page.setDefaultTimeout(6500)
    page.on('pageerror',e=>failures.push(e.message))
    return page
  }
  const desktop=await view(1366,860)
  const phone=await view(390,844)
  const checkLoginBrand=async page=>{
    await checkLogo(page,'.ia-login > header .brand-logo img','STAL 360')
    await expect(page.locator('.ia-site')).toHaveText('STAL 360 内部版')
    await expect(page).toHaveTitle(/^登录 · STAL 360 · /)
  }
  const login=async(page,id,password)=>{
    await page.locator('[name=identifier]').fill(id)
    await page.locator('[name=password]').fill(password)
    await page.locator('.ia-primary').click()
    await expect(page.locator('main[data-view]')).toBeVisible()
  }
  const action=(scope,name)=>scope.getByRole('button',{name,exact:true}).click()
  const confirm=async(page,name)=>{
    await page.getByRole('checkbox',{name:'我已核对人员和本次操作'}).check()
    await action(page,'确认'+name)
  }
  const row=(page,number)=>page.locator('.am-body tr').filter({hasText:number})
  await desktop.goto('/?preview=1')
  await expect(desktop.locator('.ia-primary')).toBeVisible()
  await checkLoginBrand(desktop)
  await expect(desktop.getByText(/演示账号|泛微|切换账号/)).toHaveCount(0)
  await snap(desktop,'login')
  await login(desktop,'T001',secret)
  await checkLogo(desktop,'.s-brand .brand-logo img','STAL 360')
  await expect(desktop).toHaveTitle(/ · STAL 360 · /)
  await expect(desktop.locator('.am-body tr')).toHaveCount(5)
  await expect(desktop.locator('#switchUser')).toHaveCount(0)
  await snap(desktop,'accounts')
  // Keep the local site isolated. The real dual-entry API is covered by internal_checks.py.
  const oa=await desktop.context().newPage()
  await oa.route('**/api/accounts',async route=>{
    const response=await route.fetch(), data=await response.json()
    Object.assign(data.items.find(x=>x.employee_no==='T005'),{status:'oa',oa:true})
    await route.fulfill({response,json:{...data,mail_ready:true}})
  })
  let verification
  await oa.route('**/api/accounts/actions',async route=>{
    verification=route.request().postDataJSON()
    await route.fulfill({json:{count:1}})
  })
  await oa.goto('/?page=accounts')
  await action(row(oa,'T005'),'管理')
  await expect(oa.getByRole('dialog')).toContainText('仅通过实达 OA 登录')
  await expect(oa.getByRole('button',{name:'签发重置码'})).toHaveCount(0)
  await action(oa,'发送验证邮件')
  await expect(oa.getByRole('dialog')).toContainText('member@example.invalid')
  await snap(oa,'oa-verify')
  await confirm(oa,'邮箱验证')
  await expect.poll(()=>verification).toMatchObject({action:'verify',channel:'mail',users:['test-5'],email:'member@example.invalid'})
  await oa.close()
  const recipient=await view(390,844)
  await recipient.route('**/api/auth/redeem',route=>route.fulfill({json:{ok:true,oa:true}}))
  await recipient.goto('/mobile.html#account=verify&code=fixture')
  await recipient.locator('[name=employee_no]').fill('T005')
  await recipient.locator('.ia-primary').click()
  await expect(recipient.locator('form [role=status]')).toContainText('返回实达 OA')
  await expect(recipient.locator('[name=password]')).toHaveCount(0)
  await snap(recipient,'oa-verified')
  await recipient.close()
  const catalog=await desktop.context().newPage()
  catalog.setDefaultTimeout(9000)
  catalog.on('dialog',dialog=>dialog.accept())
  await catalog.goto('/?page=inbox')
  await expect(catalog).toHaveTitle(/^消息提醒 · STAL 360 · /)
  await checkLogo(catalog,'.s-brand .brand-logo img','STAL 360')
  await expect(catalog.locator('main')).not.toHaveText('正在读取数据…')
  await snap(catalog,'inbox')
  const sidebar=catalog.getByRole('navigation',{name:'业务导航'})
  await sidebar.getByRole('link',{name:'题本管理'}).click()
  await action(catalog,'导入题本')
  const template=await catalog.request.get('/templates/questions.xlsx')
  expect(template.ok()).toBeTruthy()
  await catalog.locator('#bankFile').setInputFiles({name:'questions.xlsx',buffer:await template.body(),
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  await expect(catalog.locator('#bankItems')).toContainText('R2-Q1')
  await catalog.locator('#bankName').fill('内部版题本验收')
  await action(catalog,'确认导入')
  const bank=catalog.getByRole('row').filter({hasText:'内部版题本验收'})
  await expect(bank).toContainText('待发布')
  await action(bank,'发布')
  await expect(bank).toContainText('已发布')
  await catalog.goto('/?page=people')
  await action(catalog,'导入花名册')
  await catalog.locator('#rosterFile').setInputFiles({name:'staff.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify([{id:'test-6',employee_no:'T006',name:'导入验收',department:'验收组'}]))})
  await action(catalog,'预检并导入花名册')
  await expect(catalog.locator('#rosterPreview')).toContainText('尚未写入')
  await action(catalog,'确认导入')
  await expect(catalog.locator('.ct-person-table')).toContainText('导入验收')
  await catalog.goto('/mobile.html?page=me')
  await catalog.getByRole('link',{name:'题本管理'}).click()
  await expect(catalog.locator('main')).toHaveAttribute('data-view','qbank')
  await catalog.close()
  await action(row(desktop,'T002'),'邀请注册')
  await expect(desktop.getByRole('dialog')).toContainText('该邮箱关联多人')
  await snap(desktop,'detail')
  await action(desktop,'关闭')
  await action(row(desktop,'T004'),'邀请注册')
  await action(desktop,'签发线下激活码')
  await confirm(desktop,'首次注册')
  const code=await desktop.locator('input.am-code').inputValue()
  await action(desktop,'已交付，关闭')
  await phone.goto('/mobile.html?page=tasks')
  await checkLoginBrand(phone)
  await snap(phone,'phone-login')
  await action(phone,'首次注册')
  await snap(phone,'phone-registration')
  const employee=randomUUID()
  await phone.locator('[name=employee_no]').fill('T004')
  await phone.locator('[name=code]').fill(code)
  await phone.locator('[name=password]').fill(employee)
  await phone.locator('[name=confirmation]').fill(employee)
  await action(phone,'完成注册')
  await expect(phone.getByRole('status').first()).toContainText('注册成功')
  await login(phone,'T004',employee)
  await checkLogo(phone,'.ph-head .brand-logo img','STAL 360')
  await expect(phone).toHaveTitle(/ · STAL 360 · /)
  await expect(phone.locator('main')).toHaveAttribute('data-view','tasks')
  await expect(phone.locator('a[href="?page=accounts"]')).toHaveCount(0)
  expect((await phone.request.get('/api/accounts')).status()).toBe(403)
  await snap(phone,'phone-tasks')
  for(const page of ['inbox','me']){
    await phone.locator(`.tabbar a[href="?page=${page}"]`).click()
    await expect(phone.locator('main')).toHaveAttribute('data-view',page)
    await checkLogo(phone,'.ph-head .brand-logo img','STAL 360')
    await expect(phone).toHaveTitle(/ · STAL 360 · /)
    await snap(phone,'phone-'+page)
  }
  await desktop.reload()
  await action(row(desktop,'T004'),'管理')
  await action(desktop,'签发重置码')
  await confirm(desktop,'密码重置')
  const reset=await desktop.locator('input.am-code').inputValue()
  await action(desktop,'已交付，关闭')
  const recovery=await view(390,844)
  await recovery.goto('/mobile.html')
  await action(recovery,'忘记密码？')
  await action(recovery,'已有线下重置码')
  const changed=randomUUID()
  for(const [key,value] of Object.entries({employee_no:'T004',code:reset,password:changed,confirmation:changed})){
    await recovery.locator('[name='+key+']').fill(value)
  }
  await action(recovery,'确认重置')
  await expect(recovery.getByText('密码已重置，请重新登录。')).toBeVisible()
  expect((await phone.request.get('/api/auth/me')).status()).toBe(401)
  await login(recovery,'T004',changed)
  await desktop.setViewportSize({width:390,height:844})
  await desktop.goto('/mobile.html?page=accounts')
  await expect(desktop.locator('.am-body tr')).toHaveCount(6)
  await snap(desktop,'phone-accounts')
  expect(await desktop.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  await action(row(desktop,'T004'),'管理')
  await action(desktop,'停用账号')
  await confirm(desktop,'停用账号')
  await expect(row(desktop,'T004')).toContainText('已停用')
  expect((await recovery.request.get('/api/auth/me')).status()).toBe(401)
  expect(failures).toEqual([])
  console.log('内部版双端验收通过，覆盖激活、工号登录、任务回跳、共用邮箱、权限隔离、线下重置、停用和会话撤销。')
}finally{
  if(browser)await browser.close()
  server.stdin.end()
  await done
}
