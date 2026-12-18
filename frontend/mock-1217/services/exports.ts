import type { Action, Prototype, RecordData } from '../runtime.ts'
import { requireRole } from './preferences.ts'

type Grid = (string|number)[][]
function rawRows(app:Prototype):Grid {
  const {DB,S}=app
  const allowed = new Set(Array.from(document.querySelectorAll<HTMLElement>('[data-change="exPick"]'),el=>el.dataset.arg))
  const matching:RecordData[] = DB.TASKS.filter((t:RecordData)=>allowed.has((t.pid || DB.PROJECT.id)+'|'+t.subject))
  const rows:Grid=[['项目','模拟被评价者','评价角色','轮次','作答状态','已答题数','最后保存']]
  for (const t of matching) rows.push([t.pid || DB.PROJECT.id,app.uname(t.subject),t.role || DB.ROLE_NAME[t.roleKey],
    t.attempt || 1,t.status,t.answered,t.lastSave || ''])
  // Projects can have a roster before tasks are issued. Mark it explicitly.
  const keys=new Set(matching.map(t=>(t.pid || DB.PROJECT.id)+'|'+t.subject))
  for (const r of S.reports) {
    const key = (r.pid || DB.PROJECT.id)+'|'+r.subject
    if (allowed.has(key) && !keys.has(key)) rows.push([r.pid || DB.PROJECT.id,app.uname(r.subject),'','','无样例任务','',''])
  }
  return rows
}

export function metadataRows(app:Prototype,event:string,pid:string):Grid {
  const {S,DB}=app
  const scoped=(r:RecordData)=>(r.pid || DB.PROJECT.id)===pid
  const rels:RecordData[]=S.relations.filter(scoped)
  if (event==='exportRel') {
    const states:Record<string,string[]>={todo:['draft','rejected'],audit:['exempt'],approved:['approved']}
    const names:Record<string,string>={draft:'待指定',rejected:'已退回',exempt:'待审核',approved:'已生效'}
    return [['项目','被评价者','部门','上级人数','平级人数','下属人数','指定状态','提交时间'],
      ...rels.filter(r=>!states[S.hrRelFilter] || states[S.hrRelFilter].includes(r.status))
        .map(r=>[pid,app.uname(r.subject),app.user(r.subject).org,r.up.length,r.peer.length,r.down.length,
          names[r.status] || r.status,r.submittedAt || ''])]
  }
  if (event==='exportUnfinished') {
    const grid:Grid = [['项目','模拟评价人','部门','待办角色','已答题数','进度','催办次数']]
    const seen = new Set<string>()
    const add=(id:string,subject:string,role:string,progress:RecordData)=>{
      const key=id+'|'+subject+'|'+role
      if (seen.has(key)) return
      seen.add(key)
      if (['已提交','已完成','已失效'].includes(progress.status)) return
      grid.push([pid,app.uname(id),app.user(id).org,role,progress.answered || 0,
        progress.status || (progress.answered?'进行中':'未开始'),progress.sent || 0])
    }
    for (const t of DB.TASKS.filter(scoped)) add(t.rater,t.subject,DB.ROLE_NAME[t.roleKey] || t.role,t)
    if (pid===DB.PROJECT.id) {
      for (const r of rels) for (const p of DB.RATER_PROGRESS[r.subject] || []) add(p.uid,r.subject,DB.ROLE_NAME[p.roleKey] || p.role,p)
    }
    return grid
  }
  if (event==='exportRepSum') {
    const query=(S.repKw || '').trim().toLowerCase()
    const grid:Grid=[['项目','模拟被评价者','部门','报告状态','授权状态','版本','更新时间']]
    for (const r of app.reportsOf(pid)) {
      if (['待生成','已生成'].includes(S.repFilter) && r.status!==S.repFilter) continue
      const u=app.user(r.subject)
      if (![u.name,u.org,u.pos,u.no].join(' ').toLowerCase().includes(query)) continue
      grid.push([pid,u.name,u.org,r.status,r.send,r.rev || '',r.updated || ''])
    }
    return grid
  }
  return rawRows(app)
}

export function csv(rows:Grid) {
  const cell=(v:string|number)=>{
    let s = String(v ?? '')
    if (/^\s*[=+@-]/.test(s)) s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  return '\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')
}
function saveCsv(name:string,rows:Grid) {
  const blob = new Blob([csv(rows)],{type:'text/csv;charset=utf-8'})
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href=href
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(href),1000)
}

export function exportLocal(app:Prototype,cmd:Action) {
  requireRole(app,'hr')
  const {S}=app
  const event=cmd.binding.event
  const pid=cmd.project!
  const names:Record<string,string>={exportRel:'评价关系',exportUnfinished:'未完成名单',exportRepSum:'报告汇总'}
  const name=names[event] || '作答元数据'
  if (event==='doExportSel' && !S.ex?.kinds?.raw) throw Error('请先勾选评价关系与作答元数据。')
  const format = event==='doExport'?cmd.arg.split('|')[1]:event==='doExportSel'?S.ex.fmts.raw:'xlsx'
  if (!['xlsx','csv'].includes(format)) throw Error('当前只支持表格样例。')
  const rows=metadataRows(app,event,pid)
  if (rows.length===1) throw Error('当前筛选条件下没有可导出记录。')
  const who = window.downloaderText()
  const wm=window.watermarkText()+' · 本地模拟 · '+who
  const stamp=app.today()+' '+app.nowTime()
  const scope = [...new Set(rows.slice(1).map(r=>r[0]))].join('、')+' · '+(rows.length-1)+' 条'
  const data=rows.map((r,i)=>[...r,i?wm:'水印',i?stamp:'导出时间'])
  const filename='模拟-'+name+'.'+format
  cmd.afterSave=()=>{
    if (format==='csv') saveCsv(filename,data)
    else window.XlsxWriter.download(filename,[{name,freeze:1,widths:data[0].map((_,i)=>i===data[0].length-2?48:22),rows:data}])
  }
  S.exportLogs.unshift({t:stamp,kind:name,who:app.ident().name,scope,fmt:format.toUpperCase(),wm})
  app.logAudit('导出模拟'+name,scope,true,wm)
  app.toast('已准备 '+(rows.length-1)+' 条模拟记录。','ok')
  app.render()
}
