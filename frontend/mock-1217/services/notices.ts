import type { Action, Prototype, RecordData } from '../runtime.ts'
import { field, requireRole } from './preferences.ts'

const invited = (app:Prototype,pid:string) => {
  const project = (v:RecordData)=>(v.pid || app.DB.PROJECT.id)===pid
  return {
    relations:app.S.relations.filter(project) as RecordData[],
    tasks:app.DB.TASKS.filter(project) as RecordData[]
  }
}

export function recipients(app:Prototype, project:string, target:number, selected:string[]) {
  const {relations,tasks} = invited(app,project)
  const subjects = relations.map(r=>r.subject)
  const raters = tasks.filter(t=>!['已提交','已失效'].includes(t.status)).map(t=>t.rater)
  const managers = relations.filter(r=>['draft','rejected'].includes(r.status)).map(r=>r.by)
  const all = new Set([...subjects,...tasks.map(t=>t.rater),...relations.map(r=>r.by)])
  const choices=[raters,managers,subjects,selected.filter(id=>all.has(id)),[...all]][target] || []
  return [...new Set<string>(choices.filter(Boolean))]
}

export function prepareNotice(app:Prototype,pid:string) {
  const target=document.querySelector<HTMLSelectElement>('#cn-target')
  if (!target) return
  const ids=recipients(app,pid,4,[])
  const picker=document.createElement('div')
  picker.className='mock-scope'
  picker.innerHTML = ids.map(id=>'<label><input type="checkbox" data-to="'+app.esc(id)+'"> '+app.esc(app.uname(id))+'</label>').join('')
  target.after(picker)
  const sync=()=>{picker.style.display=target.selectedIndex===3?'flex':'none'}
  target.onchange=sync
  sync()
}

export function simulateNotice(app:Prototype,cmd:Action) {
  requireRole(app,'hr')
  if (!cmd.confirmed) {
    const select = document.querySelector<HTMLSelectElement>('#cn-target')
    if (!select) throw Error('请重新选择通知对象。')
    const chosen = Array.from(document.querySelectorAll<HTMLInputElement>('[data-to]:checked'), el=>el.dataset.to!)
    const people=recipients(app,cmd.project!,select.selectedIndex,chosen)
    const channels=Array.from(document.querySelectorAll<HTMLInputElement>('.cnc:checked'), el=>el.value)
    if (!people.length) throw Error('当前范围没有符合条件的人员。')
    if (!channels.length) throw Error('请至少选择一个渠道。')
    const title=field('cn-title'), body=field('cn-body')
    if (!title || !body) throw Error('请填写通知标题和正文。')
    const target=select.value
    cmd.draft={title,body,people,channels,target}
    cmd.prompt={title:'核对模拟通知',button:'写入模拟收件箱',body:
      '<b>'+app.esc(title)+'</b><div class="mock-preview">'+app.esc(body)+'</div><p>'+app.esc(target)+' · '+people.length+
      ' 人 · '+app.esc(channels.join('、'))+'</p><p>'+app.esc(people.map(id=>app.uname(id)).join('、'))+
      '</p><p class="mock-note">仅在本机记录，未启用真实投递。</p>'}
    return
  }
  const {title,body,people,channels,target}=cmd.draft!
  const t = app.today().slice(-5)+' '+app.nowTime().slice(0,5)
  const id = 'notice-'+crypto.randomUUID()
  app.S.notifyLogs.unshift({t,id,type:'HR手动',tpl:title,target,channel:channels.join(' + '),channels,
    ok:people.length,fail:0,note:body,project:cmd.project,people})
  app.logAudit('模拟自定义通知',target,false,people.length+' 人')
  app.toast('已写入 '+people.length+' 个模拟收件箱。','ok')
  app.S.notifyTab='log'
  app.render()
}

export function installInbox(app:Prototype) {
  const inbox=app.inbox
  app.inbox=(uid=app.S.ident)=>{
    const extra = (app.S.notifyLogs || []).filter((r:RecordData)=>r.people?.includes(uid)).map((r:RecordData)=>({
      id:r.id,t:r.t,kind:'通知',level:'info',title:r.tpl,body:r.note,btn:null
    }))
    return [...extra,...inbox(uid)]
  }
  app.unreadCount=(uid=app.S.ident)=>app.inbox(uid).filter(m=>!app.S.read[m.id]).length
}

export function updateBadges(app:Prototype) {
  if (!app.S.notifyLogs.some((r:RecordData)=>r.people?.includes(app.S.ident))) return
  for (const el of document.querySelectorAll('.sidebar [data-arg="workbench"],.topbar .bell')) {
    const n=app.unreadCount()
    el.querySelector('.badge')?.remove()
    if (n) el.insertAdjacentHTML('beforeend','<span class="badge">'+n+'</span>')
  }
}

export function noticeTemplate(app:Prototype,cmd:Action,original:()=>void) {
  if (cmd.binding.id==='B251') {
    app.modal('通知预览 · 立即作答','<b>'+app.esc(field('tp-title'))+'</b><div class="mock-preview">'+
      app.esc(field('tp-body'))+'</div><p>示例链接会带评价人前往本人的待答问卷。本次预览不会创建或提交任务。</p>',app.btn('关闭','closeModal'))
    return
  }
  requireRole(app,'hr')
  const record = app.DB.NOTIFY_TPL[Number(cmd.arg)]
  const title=field('tp-title'),body=field('tp-body')
  if (!record || !title || !body) throw Error('通知标题和正文不能为空。')
  const old={title:record.title,body:record.body}
  original()
  record.versions=[old,...(record.versions || [])].slice(0,10)
  record.revision=(record.revision || 1)+1
}
