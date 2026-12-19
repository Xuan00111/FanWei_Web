import { bindings, operations, pageNames, type Binding, type Endpoint } from '../bindings.ts'
import type { Prototype, Device, RecordData } from '../runtime.ts'
import { currentPage } from '../services/registry.ts'
import { KEY, type LocalStore } from '../mocks/store.ts'
import { scopeControl } from '../services/scope.ts'
import './inspector.css'

type Entry = { binding: Binding, steps: Endpoint[], result: string, failed: boolean }
export function inspector(app: Prototype, device: Device, store: LocalStore) {
  const panel = document.createElement('dialog')
  panel.className = 'mock-review'
  panel.setAttribute('aria-labelledby','mock-title')
  panel.innerHTML = `
    <header><div><small>Sendex 360　/　12 月 17 日原型</small><h2 id="mock-title">本地模拟</h2></div>
      <button type="button" data-close aria-label="关闭">×</button></header>
    <main>
      <p>仅使用虚构数据，不连接服务器，不发送 OA 或邮件。请勿上传真实人员资料。<span data-storage></span></p>
      <p class="mock-muted" data-calendar></p>
      <div class="mock-tools"><button data-log class="selected">最近操作</button><button data-page>当前页</button>
        <button data-all>全部 560 项</button><button data-pending>待确认记录</button></div>
      <div class="mock-filter" hidden>
        <select aria-label="操作类别"><option value="">七类操作</option></select>
        <input type="search" aria-label="查找操作" placeholder="编号、页面、事件或操作">
      </div>
      <div data-list></div>
    </main>
    <footer><button data-reload>刷新数据</button><button data-reset>重置模拟数据</button></footer>`
  const button = document.createElement('button')
  button.className = 'mock-entry mock-entry-'+device
  button.type = 'button'
  button.setAttribute('aria-haspopup','dialog')
  button.title = '查看模拟步骤和数据管理'
  button.textContent = '本地模拟'
  document.body.append(button,panel)
  const list = panel.querySelector<HTMLElement>('[data-list]')!
  const log = panel.querySelector<HTMLButtonElement>('[data-log]')!
  const page = panel.querySelector<HTMLButtonElement>('[data-page]')!
  const history: Entry[] = []
  const filter = panel.querySelector<HTMLElement>('.mock-filter')!
  const select = filter.querySelector('select')!
  const search = filter.querySelector('input')!
  for (const category of new Set(bindings.map(b=>b.category))) {
    select.add(new Option(category + ' · ' + bindings.filter(b=>b.category===category).length,category))
  }
  const all = panel.querySelector<HTMLButtonElement>('[data-all]')!
  const pending = panel.querySelector<HTMLButtonElement>('[data-pending]')!
  let mode = log
  function requests() {
    const rows:RecordData[] = (store.metadata.proposals || []).filter((p:RecordData)=>p.actor===app.S.ident)
    const esc = app.esc
    list.innerHTML = '<p class="mock-caption">仅显示当前演示账号的本地申请。未发送给任何人。</p>' +
      (rows.map(p=>'<article><div><strong>'+esc(p.title)+'</strong><span>'+ (p.withdrawn?'已撤回':'待确认')+
        '</span></div><small>'+esc(p.id)+' · '+esc(p.at)+'</small><p>'+esc(p.subject)+'</p><p>'+esc(p.impact)+
        '</p><p>原因　'+esc(p.reason)+'</p>'+(p.withdrawn?'':'<button data-withdraw="'+esc(p.ref)+'">撤回申请</button>')+
        '</article>').join('') || '<p>还没有申请。</p>')
    for (const button of list.querySelectorAll<HTMLButtonElement>('[data-withdraw]')) {
      button.onclick=()=>{
        if (!window.confirm('撤回这份本地申请？已保存的原始数据不受影响。')) return
        const meta = structuredClone(store.metadata)
        const item = meta.proposals.find((p:RecordData)=>p.ref===button.dataset.withdraw && p.actor===app.S.ident)
        const before = structuredClone(app.S.audit)
        try {
          item.withdrawn = app.today()+' '+app.nowTime()
          app.logAudit('撤回模拟申请',item.subject,true,item.id)
          store.save(app,['audit'],meta)
          requests()
          app.render()
        } catch(error) {
          app.S.audit = before
          window.alert((error as Error).message)
        }
      }
    }
  }
  const show = () => {
    scopeControl(app,device,store.metadata)
    panel.querySelector('[data-calendar]')!.textContent='模拟日期　'+app.today()+
      (app.S.scopeId ? ' · 取该项目开始日' : ' · 沿用原型样例日期')
    const current = currentPage(app,device)
    const common = device === 'pc' ? 'global' : 'm-home'
    const viewLog = mode===log
    const keyword = search.value.trim().toLowerCase()
    const codes = bindings.filter(b => (mode===all || [current,common].includes(b.page)) &&
      (!select.value || select.value===b.category) &&
      [b.id,b.title,b.page,b.event,pageNames[b.page],...b.endpoints].join(' ').toLowerCase().includes(keyword))
    const rows = viewLog ? history : codes.map(binding => ({
      binding,steps:binding.endpoints,result:'',failed:false,
    }))
    for (const tab of [log,page,all,pending]) tab.classList.toggle('selected',mode===tab)
    filter.hidden = viewLog || mode===pending
    panel.querySelector('[data-storage]')!.textContent = !store.persistent ? ' 浏览器未开放本地存储，刷新后会重置。'
      : store.isStale() ? ' 其他页面已更新数据，请刷新。' : ' 保存的演示记录只保留在当前浏览器。'
    const esc = app.esc
    if (mode===pending) return requests()
    const caption = viewLog ? '最近 30 次操作 · 编号对应第二阶段绑定清单' :
      (mode===all ? 'PC 与移动端' : (pageNames[current] || '本页') + '及公共操作') + ' · ' + codes.length + ' 条'
    list.innerHTML = '<p class="mock-caption">' + esc(caption) + '</p>' +
      (rows.map(({binding:b,steps,result,failed}) => `
        <article>
          <div><strong>${esc(b.title)}</strong><span class="mock-type">${b.category}</span></div>
          <small>${b.id} · ${esc(pageNames[b.page])} · ${esc(b.event)}</small>
          <p>${steps.map(k => k+' '+esc(operations[k])).join(' → ') || (b.category==='规则待确认'?'未执行敏感操作':'仅在本页处理')}</p>
          ${b.note && !viewLog ? '<p class="mock-muted">'+esc(b.note)+'</p>' : ''}
          ${result ? '<p class="'+(failed ? 'mock-error' : 'mock-pass')+'">'+esc(result)+'</p>' : ''}
        </article>`).join('') || (viewLog?'<p>还没有记录。操作按钮后可在这里查看模拟步骤。</p>':'<p>没有匹配的操作。</p>'))
  }
  for (const tab of [log,page,all,pending]) tab.onclick=()=>{
    mode=tab
    select.value=''
    search.value=''
    show()
  }
  search.oninput=show
  select.onchange=show
  panel.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => panel.close()
  panel.querySelector<HTMLButtonElement>('[data-reset]')!.onclick = () => {
    if (!window.confirm('清除当前浏览器中本版的模拟记录，恢复初始样例？')) return
    store.reset()
    location.reload()
  }
  panel.querySelector<HTMLButtonElement>('[data-reload]')!.onclick = () => location.reload()
  button.onclick = () => { show(); panel.showModal() }
  window.addEventListener('storage', e => {
    if (e.key === KEY && store.isStale()) {
      button.textContent = '模拟数据已更新'
      if (panel.open) show()
    }
  })
  return (b: Binding, steps: Endpoint[], result: string, failed=false) => {
    history.unshift({binding:b,steps,result,failed})
    history.length = Math.min(history.length,30)
  }
}
