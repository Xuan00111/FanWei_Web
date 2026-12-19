import {expect,test} from '@playwright/test'
import {join} from 'node:path'
test('取样核对双端布局',async({page})=>{
  const dir=process.env.SENDEX_SHOTS
  test.skip(!dir,'仅在指定验收目录时生成截图')
  for(const [uid,view,label,width] of [
    ['hr-demo','inbox','01-inbox',1440],['hr-demo','projects','02-projects',1440],
    ['hr-demo','progress&project=demo-project','03-progress',1440],['hr-demo','model','04-model',1440],
    ['rater-demo','tasks','05-mobile',390],['admin-demo','settings','06-settings',1440],
    ['hr-demo','talent&project=demo-project','07-talent',1440],['hr-demo','projects','08-wizard',1440],
    ['subject-one','idp','09-idp',390],['hr-demo','reports','10-reports',1440],
    ['hr-demo','notify&project=demo-project','11-notifications',1440],
    ['hr-demo','qbank','12-versions',1440],['hr-demo','relations&project=demo-project','13-relations',1440]
  ] as const) {
    await page.request.post('/api/auth/demo/'+uid)
    await page.setViewportSize({width,height:width===390?844:960})
    await page.goto((width===390?'/mobile.html':'/')+'?page='+view)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('main')).not.toHaveText('正在读取数据…')
    if(label==='08-wizard')await page.locator('[data-act=newProject]').click()
    if(label==='12-versions')await page.locator('#bankVersions summary').click()
    await expect(page.locator('[data-act=retryPage]')).toHaveCount(0)
    await page.screenshot({path:join(dir!,label+'.png')})
  }
})
