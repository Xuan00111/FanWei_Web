import { readFileSync } from 'node:fs'
import type { Page, Route } from '@playwright/test'

export const examples = JSON.parse(readFileSync(new URL('../../../docs/examples/report-cases.json', import.meta.url), 'utf8'))
type Failure = { method: string; path: string; status?: number; commit?: boolean; network?: boolean }

export async function mockApi(page: Page) {
  const fixture = structuredClone(examples)
  let user = fixture.user
  const calls: Array<{method:string;path:string}> = [], failures: Failure[] = []
  const holds = new Map<string, Promise<void>>()
  const count = (method:string,path:string) => calls.filter(c=>c.method===method&&c.path===path).length
  await page.addInitScript(() => { window.print = () => { document.documentElement.dataset.printed = 'true' } })
  await page.route('**/api/**', async (route: Route) => {
    const req=route.request(), method=req.method(), path=new URL(req.url()).pathname.replace('/api','')
    calls.push({method,path})
    const failureIndex=failures.findIndex(f=>f.method===method&&f.path===path)
    const failure=failureIndex<0?null:failures.splice(failureIndex,1)[0]
    if(failure&&!failure.commit) {
      if(failure.network) return route.abort('failed')
      return route.fulfill({status:failure.status??500,json:{detail:'模拟接口暂时不可用'}})
    }
    let body:unknown, status=200
    if(path==='/auth/capabilities') body={demo:true,sso:false}
    else if(path==='/auth/demo-users') body=fixture.people
    else if(path==='/auth/me') {body=user??{detail:'请登录'};status=user?200:401}
    else if(path==='/auth/logout') {user=null;body={ok:true}}
    else if(path.startsWith('/auth/demo/')) {user=fixture.people.find((p:any)=>p.id===path.split('/').pop());body=user}
    else if(path==='/tasks') body=[]
    else if(path==='/tasks/workspace') body={assignments:[],progress:[]}
    else if(path==='/projects') body=fixture.projects
    else if(path.endsWith('/scores')) {
      const project=path.split('/')[2], latest=new Map()
      for(const report of fixture.reports.filter((r:any)=>r.project_id===project)) {
        if(!latest.has(report.subject_id)||latest.get(report.subject_id).version<report.version) latest.set(report.subject_id,report)
      }
      body=[...latest.values()].map(r=>({subject_id:r.subject_id,subject:r.subject,...r.score}))
    } else if(path.endsWith('/send-policy')) {
      const project=fixture.projects.find((p:any)=>p.id===path.split('/')[2]), input=req.postDataJSON()
      project.send_mode=input.mode;project.open_at=input.open_at
      for(const person of project.participants) person.manual_only=input.manual_people.includes(person.id)
      body=project
    } else if(path==='/reports') body=fixture.reports.filter((r:any)=>user?.role==='hr'||(r.status==='published'&&r.subject_id===user?.id))
    else if(path.endsWith('/record-download')) body={ok:true}
    else if(path.startsWith('/reports/')) {
      const [, ,id,action]=path.split('/'), row=fixture.reports.find((r:any)=>r.id===id)
      if(!row){body={detail:'不存在'};status=404}
      else if(user?.role!=='hr'&&(row.status!=='published'||row.subject_id!==user?.id)){body={detail:'未开放'};status=404}
      else {
        if(method==='PUT'){row.content=req.postDataJSON();row.status='draft';row.confirmed_at=null}
        if(method==='POST'){
          const next:Record<string,Record<string,string>>={review:{draft:'review'},approve:{review:'customer'},confirm:{customer:'confirmed'},return:{review:'draft',customer:'draft',confirmed:'draft'}}
          const state=next[action]?.[row.status]
          if(state) row.status=state
          else status=409
        }
        body=status===409?{detail:'报告状态已变化'}:row
      }
    } else {body={detail:`未模拟的接口 ${method} ${path}`};status=404}
    const hold=holds.get(`${method} ${path}`)
    if(hold) {holds.delete(`${method} ${path}`);await hold}
    if(failure?.network) return route.abort('failed')
    await route.fulfill({status:failure?.status??status,json:body}).catch(()=>{})
  })
  return {
    fixture,calls,count,
    failNext: (failure:Failure) => {failures.push(failure)},
    holdNext(method:string,path:string) {
      let release!:()=>void
      holds.set(`${method} ${path}`,new Promise<void>(resolve=>{release=resolve}))
      return release
    },
  }
}
