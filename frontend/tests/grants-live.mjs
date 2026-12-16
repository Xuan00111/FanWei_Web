// Run only through backend/check_grants.py against its isolated demo database.
import { chromium, expect } from '@playwright/test'

const baseURL = process.argv[2]
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL)) throw new Error('Local server required')
const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined})
try {
  const hr = await browser.newPage({baseURL})
  const reader = await browser.newPage({baseURL})
  hr.on('dialog', dialog=>dialog.accept())
  hr.on('pageerror', error=>console.error(error.message))
  hr.setDefaultTimeout(7000)
  const post = async (page,path) => {
    const res = await page.request.post('/api'+path)
    expect(res.ok(),path+' '+res.status()).toBeTruthy()
    return res.json()
  }
  await post(hr,'/auth/demo/hr-demo')
  await post(reader,'/auth/demo/manager-demo')
  const project='/projects/demo-project'
  await post(hr,project+'/close')
  await post(hr,project+'/score')
  let r=await post(hr,project+'/reports/subject-one')
  const path='/reports/'+r.id
  for (const action of ['review','approve','confirm'])
    r=await post(hr,path+'/'+action+'?revision='+r.revision)
  const url='/?page=my-report&id='+r.id
  const access=async expected=>expect((await reader.request.get('/api'+path)).status()).toBe(expected)
  await hr.goto(url)
  const manager=hr.locator('#grantList input[value="manager-demo"]')
  const save=async()=>{
    const response = hr.waitForResponse(res=>res.request().method()==='PATCH')
    await hr.getByText('保存授权名单',{exact:true}).click()
    expect((await response).status()).toBe(200)
  }
  await manager.check()
  await save()
  await expect(hr.getByText('拟授权',{exact:true})).toBeVisible()
  await access(404)
  await hr.getByText('开放报告并通知',{exact:true}).click()
  await expect(hr.locator('#grantList')).toContainText('已授权')
  await access(200)
  await reader.goto(url)
  await expect(reader.locator('.report-metrics')).toBeVisible()
  await expect(reader.locator('#grantList')).toHaveCount(0)
  await manager.uncheck()
  await save()
  await expect(hr.locator('#grantList')).toContainText('已撤销')
  await access(404)
  await reader.reload()
  await expect(reader.locator('.report-metrics')).toHaveCount(0)
  console.log('Local grants flow passed: pending, release, manager read, revoke, old link denied')
} finally {
  await browser.close()
}
