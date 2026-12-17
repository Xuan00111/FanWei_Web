import { bindings, operations, pageNames, type Binding, type Endpoint } from '../bindings.ts'
import type { Prototype, Device } from '../runtime.ts'
import { currentPage } from '../services/registry.ts'
import { KEY, type LocalStore } from '../mocks/store.ts'
import './inspector.css'

type Entry = { binding: Binding, steps: Endpoint[], result: string, failed: boolean }
export function inspector(app: Prototype, device: Device, store: LocalStore) {
  const panel = document.createElement('dialog')
  panel.className = 'mock-review'
  panel.setAttribute('aria-labelledby','mock-title')
  panel.innerHTML = `
    <header><div><small>Sandex 360　/　12 月 17 日原型</small><h2 id="mock-title">本地模拟</h2></div>
      <button type="button" data-close aria-label="关闭">×</button></header>
    <main>
      <p>仅使用虚构数据，不连接服务器，不发送 OA 或邮件。请勿上传真实人员资料。<span data-storage></span></p>
      <div class="mock-tools"><button data-log class="selected">本页签操作</button><button data-page>当前页面清单</button></div>
      <div data-list></div>
    </main>
    <footer><button data-reload>刷新数据</button><button data-reset>重置模拟数据</button></footer>`
  const button = document.createElement('button')
  button.className = 'mock-entry'
  button.type = 'button'
  button.setAttribute('aria-haspopup','dialog')
  button.title = '查看模拟步骤和数据管理'
  button.textContent = '本地模拟'
  document.body.append(button,panel)
  const list = panel.querySelector<HTMLElement>('[data-list]')!
  const log = panel.querySelector<HTMLButtonElement>('[data-log]')!
  const page = panel.querySelector<HTMLButtonElement>('[data-page]')!
  const history: Entry[] = []
  let viewLog = true
  const show = () => {
    const current = currentPage(app,device)
    const common = device === 'pc' ? 'global' : 'm-home'
    const codes = bindings.filter(r => [current,common].includes(r.page))
    const rows = viewLog ? history : codes.map(binding => ({
      binding,steps:binding.endpoints,result:'',failed:false,
    }))
    log.classList.toggle('selected',viewLog)
    page.classList.toggle('selected',!viewLog)
    panel.querySelector('[data-storage]')!.textContent = !store.persistent ? ' 浏览器未开放本地存储，刷新后会重置。'
      : store.isStale() ? ' 其他页面已更新数据，请刷新。' : ' 保存的演示记录只保留在当前浏览器。'
    const esc = app.esc
    const caption = viewLog ? '最近 30 次操作 · E 编号对应清单中的模拟步骤' : (pageNames[current] || '本页') + '及公共操作 · ' + codes.length + ' 条'
    list.innerHTML = '<p class="mock-caption">' + esc(caption) + '</p>' +
      (rows.map(({binding:b,steps,result,failed}) => `
        <article>
          <div><strong>${esc(b.title)}</strong><span class="mock-type">${b.category}</span></div>
          <small>${b.id} · ${esc(pageNames[b.page])} · ${esc(b.event)}</small>
          <p>${steps.map(k => k+' '+esc(operations[k])).join(' → ') || '仅打开对话框'}</p>
          ${result ? '<p class="'+(failed ? 'mock-error' : 'mock-pass')+'">'+esc(result)+'</p>' : ''}
        </article>`).join('') || '<p>还没有记录。操作按钮后可在这里查看模拟步骤。</p>')
  }
  log.onclick = () => { viewLog = true; show() }
  page.onclick = () => { viewLog = false; show() }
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
