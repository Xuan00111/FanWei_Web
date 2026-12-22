import {chromium} from '@playwright/test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'

const child=spawn(process.env.SENDEX_PYTHON||'python',[fileURLToPath(new URL('./fixture.py',import.meta.url)),...process.argv.slice(2)],
  {stdio:['pipe','pipe','inherit'],windowsHide:true})
const done=once(child,'exit')
let browser
try{
  const [data]=await Promise.race([once(child.stdout,'data'),done.then(()=>{throw Error('Fixture failed')})])
  const links=JSON.parse(data.toString())
  browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||undefined})
  for(const device of ['pc','mobile']){
    const mobile=device==='mobile'
    const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:960}})
    const page=await context.newPage()
    const urls=[]
    const referrers=[]
    const loginResponses=[]
    const loginPath=process.argv.includes('--token-get')||process.argv.includes('--token')
      ? '/api/auth/sso/token/login' : '/api/auth/sso/jwt'
    page.on('response',response=>{
      const url=new URL(response.url())
      if(url.origin===links.root && url.pathname===loginPath) loginResponses.push(response)
    })
    page.on('request',req=>{urls.push(req.url());referrers.push(req.headers().referer||'')})
    const path=mobile?'/mobile.html':'/'
    const dest=new URL(links[device])
    const query='?page=survey&id='+dest.searchParams.get('id')
    for(const useLink of [true,false]){
      await context.clearCookies()
      if(useLink) await page.goto(links[device], {waitUntil:'commit'})
      else {
        await page.goto(links.root+path+query)
        await page.getByRole('button',{name:/通过泛微\s*OA/}).click()
      }
      await page.getByText('开始作答',{exact:true}).waitFor({timeout:9000})
      assert.equal(page.url(),links.root+path+query)
      assert.equal(loginResponses.length,1)
      const login=loginResponses.pop()
      assert.equal(login.request().method(),process.argv.includes('--token-get')?'GET':'POST')
      assert.equal(login.status(),303)
      const headers=login.headers()
      assert.equal(headers['cache-control'],'no-store')
      assert.equal(headers['referrer-policy'],'no-referrer')
      assert.ok(headers.location===path+query,'Unexpected login redirect target')
      if(process.argv.includes('--token-get')){
        const ticketUrls=urls.filter(url=>/[?&](token|jwt_obj)=/i.test(url))
        assert.equal(ticketUrls.length,1)
        assert.equal(new URL(ticketUrls[0]).pathname,'/api/auth/sso/token/login')
        assert.ok(!referrers.some(url=>/[?&](token|jwt_obj)=/i.test(url)))
        assert.ok(!urls.includes(links.root+'/api/auth/sso/token'))
      } else {
        assert.ok(!urls.some(url=>/[?&](token|jwt_obj)=/i.test(url)))
        if(process.argv.includes('--token')){
          assert.ok(urls.includes(links.root+'/api/auth/sso/token/login'))
          assert.ok(!urls.includes(links.root+'/api/auth/sso/token'))
        }
      }
      urls.length=0
      referrers.length=0
      const response=await context.request.get(links.root+'/api/auth/me')
      assert.equal((await response.json()).id,'rater-demo')
      console.log(device,useLink?'OA notification':'login button','-> correct account and survey')
    }
    await context.close()
  }
}finally{
  await browser?.close()
  child.stdin.end()
  await done
}
