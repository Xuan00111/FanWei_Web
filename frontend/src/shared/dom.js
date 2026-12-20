// Shared by desktop and mobile. The reference scripts have a separate event registry.
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c])

export function btn(text, action, arg, style = '', extra = '') {
  const value = arg == null ? '' : ` data-arg="${esc(arg)}"`
  return `<button class="btn ${style}" data-act="${action}"${value}${extra}>${text}</button>`
}

export function toast(message, type = '') {
  const element = document.createElement('div')
  element.className = 'toast ' + type
  element.textContent = message
  document.getElementById('toast-root').append(element)
  setTimeout(() => element.remove(), 2200)
}

export const alert = (type, html) => `<div class="alert ${type}">${html}</div>`
export const kv = pairs => '<dl class="kv">' +
  pairs.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('') + '</dl>'
export const progress = pct =>
  `<div class="progress"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>`
export const legend = series => '<div class="legend">' +
  series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('') + '</div>'

const handlers = new Map()
export function on(name, handler) {
  handlers.set(name, handler)
}
document.addEventListener('click', event => {
  const element = event.target.closest('[data-act]')
  const handle = handlers.get(element?.dataset.act)
  if (!handle) return
  event.preventDefault()
  handle(element.getAttribute('data-arg'), element)
})
document.addEventListener('change', ({target}) => {
  handlers.get(target.dataset.change)?.(target.dataset.arg ?? target.value, target)
})
