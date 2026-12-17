import { inspector } from './components/inspector.ts'
import { bindingFor, collections, eventNames, steps } from './services/registry.ts'
import { LocalStore, StorageFailure, browserStorage, KEY } from './mocks/store.ts'
import { projectId } from './services/project.ts'
import { applyAction, finishAction } from './services/workflows.ts'
import { refreshControls, showReminder } from './services/admin.ts'
import type { Action, Device, RecordData, Prototype } from './runtime.ts'

function snapshot(app: Prototype, names: readonly string[]) {
  const parts = names.map(name => {
    const source = name.startsWith('DB.') ? app.DB : app.S
    const key = name.replace(/^DB\./,'')
    const value = structuredClone(source[key])
    return () => { source[key] = value }
  })
  return () => parts.forEach(revert => revert())
}

function once(run: () => void) {
  let done = false
  return () => {
    if (done) return
    done = true
    run()
  }
}

export function mount(device: Device) {
  const app = window.App
  const { S } = app
  const disk = browserStorage()
  let store: LocalStore
  try {
    store = new LocalStore(disk)
    store.load(app)
  } catch {
    if (window.confirm('本地模拟数据无法读取。要清除这一版的模拟记录并恢复初始样例吗？')) {
      disk?.removeItem(KEY)
      location.reload()
    }
    return
  }
  const trace = inspector(app,device,store)
  const originalToast = app.toast
  const confirmBox = app.confirm
  type Run = { cmd: Action, waiting: boolean, failure: string, notices: [string,string?][] }
  let active: Run | undefined
  let pendingData: RecordData | undefined
  const refresh = () => refreshControls(app, pendingData || store.metadata)
  app.afterRender(refresh)

  app.toast = (message,kind) => {
    if (active && kind === 'err') active.failure = message
    if (active && kind !== 'err') active.notices.push([message,kind])
    else originalToast(message,kind)
  }

  // The click opening a confirmation must never be treated as the write.
  app.confirm = (title,body,ok,accept) => {
    if (!active) return confirmBox(title,body,ok,accept)
    const { cmd } = active
    active.waiting = true
    if (cmd.binding.event === 'syncNow') body = '查看内置组织变化样例？本操作不会连接数据中台。'
    if (cmd.binding.event === 'runScoring') body = '按当前项目权重试算内置样例？试算结果只保存到本地，不修改历史报告。'
    confirmBox(title,body,ok,once(() => execute({...cmd,confirmed:true},accept)))
  }

  function handleConfirmations(ctx: Run) {
    const { cmd } = ctx
    const { event } = cmd.binding
    if (cmd.confirmed || ctx.failure) return
    if (device === 'mobile' && ['mSubmit','mSubmitRel','mApplyExempt'].includes(event) && S.m.cfm) {
      ctx.waiting = true
      const accept = S.m.cfm.fn
      S.m.cfm.fn = once(() => execute({...cmd,confirmed:true},accept))
    }
    if (['submitSurvey','mSubmit','applyExempt','mApplyExempt','submitRel','mSubmitRel'].includes(event) && !ctx.waiting) {
      ctx.failure = '未通过表单检查，未提交'
    }
    if (!['urgeRater','urgeSubject','urgeUnfinished'].includes(event)) return
    const button = document.querySelector<HTMLButtonElement>('#modal-root .btn.primary')
    const original = button?.onclick
    if (!button || !original || !document.getElementById('urge-note')) return
    const binding = bindingFor(app,device,'okBtn.onclick','')
    if (!binding) return
    let accepted = false
    button.onclick = click => {
      if (accepted) return
      const channel = [...document.querySelectorAll<HTMLInputElement>('#modal-root .uc:checked')].map(el => el.value)
      const note = document.querySelector<HTMLInputElement>('#urge-note')!.value.trim()
      accepted = execute({...cmd,binding,el:button,confirmed:true,origin:event,channel,note},
        () => original.call(button,click))
    }
  }

  function execute(cmd: Action, handler: () => void): boolean {
    const {binding} = cmd
    const ctx: Run = { cmd, waiting:false, failure:'', notices:[] }
    const fields = collections(cmd)
    const plan = steps(cmd,app)
    const metadata = fields.length ? structuredClone(store.metadata) : store.metadata
    let undo: (() => void) | undefined
    const oldActive = active
    const oldData = pendingData
    active = ctx
    pendingData = metadata
    try {
      if (fields.length && store.isStale()) throw Error('模拟数据已被其他页面更新，请先刷新。')
      if (fields.length) undo = snapshot(app,fields)
      applyAction(app,cmd,metadata,handler)
      handleConfirmations(ctx)
      if (ctx.failure) {
        undo?.()
        trace(binding,[],ctx.failure,true)
        return false
      }
      if (ctx.waiting) {
        trace(binding,[],'等待确认，尚未保存')
        return false
      }
      const result = finishAction(app,cmd,metadata)
      if (fields.length) store.save(app,fields,metadata)
      if (binding.event === 'togglePolicy') refresh()
      for (const [message,kind] of ctx.notices) {
        const simulated = /推送|发送|通知已发|同步完成|登录成功/.test(message)
        originalToast(simulated ? '本地模拟 · ' + message : message,kind)
      }
      trace(binding,plan,result || (fields.length ? '本地模拟完成' : '使用模拟数据'))
      return true
    } catch (error) {
      undo?.()
      pendingData = undefined
      const message = error instanceof Error ? error.message : '本地操作未完成'
      if (error instanceof StorageFailure) app.render()
      trace(binding,[],message,true)
      originalToast(message,'err')
      if (binding.event === 'togglePolicy') refresh()
      return false
    } finally {
      active = oldActive
      pendingData = oldData
    }
  }

  for (const name of eventNames) {
    const original = app.actions[name]
    if (!original) continue
    app.on(name, (arg,el,event) => {
      const binding = bindingFor(app,device,name,arg)
      const handler = () => original(arg,el,event)
      if (!binding) return handler()
      const cmd: Action = {binding,arg:arg || '',el}
      cmd.project = projectId(app,cmd)
      execute(cmd,handler)
    })
  }
  for (const name of ['pickAccount','switchAccount','mSwitchAccount','ssoLogin','mSsoLogin']) {
    const original = app.actions[name]
    if (!original) continue
    app.on(name,(...args) => {
      original(...args)
      store.loadInbox(app)
      app.render()
    })
  }
  if (app.actions.notifyDetail) {
    const show = app.actions.notifyDetail
    app.on('notifyDetail',(...args) => { show(...args); showReminder(app,args[0]) })
  }
  if (device === 'pc' && S.route === 'survey' && !S.params.task) {
    const own = app.DB.TASKS.find((t:RecordData) => t.rater === S.ident && t.status !== '已提交')
    if (own) S.params.task = own.id
    else S.route = 'todo'
  }
  app.render()
}
