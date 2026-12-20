import {expect,test} from '@playwright/test'
import {join} from 'node:path'
test('取样核对双端布局',async({page})=>{
  const dir=process.env.SENDEX_SHOTS
  test.skip(!dir,'仅在指定验收目录时生成截图')
  for(const [uid,view,label,width] of [
    ['u13','inbox','01-inbox',1440],['u13','projects','02-projects',1440],
    ['u13','progress&project=P2026','03-progress',1440],['u13','model','04-model',1440],
    ['u8','tasks','05-mobile',390],['u14','settings','06-settings',1440],
    ['u13','talent&project=P2026','07-talent',1440],['u13','projects','08-wizard',1440],
    ['u2','idp&id=u2&project=P2026','09-idp',390],['u13','reports','10-reports',1440],
    ['u13','notify&project=P2026','11-notifications',1440],
    ['u13','qbank','12-versions',1440],['u13','relations&project=P2026','13-relations',1440]
  ] as const) {
    await page.request.post('/api/auth/demo/'+uid)
    await page.setViewportSize({width,height:width===390?844:960})
    await page.goto((width===390?'/mobile.html':'/')+'?page='+view)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('main')).not.toHaveText('正在读取数据…')
    if(label==='08-wizard')await page.locator('[data-act=newProject]').click()
    if(label==='12-versions'){
      const collapsed=page.locator('details#bankVersions:not([open]) > summary')
      if(await collapsed.count())await collapsed.click()
      await expect(page.locator('#bankVersions')).toBeVisible()
    }
    await expect(page.locator('[data-act=retryPage]')).toHaveCount(0)
    await page.screenshot({path:join(dir!,label+'.png')})
  }
})
