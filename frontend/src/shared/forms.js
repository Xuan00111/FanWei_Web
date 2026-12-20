import {request, operationKey} from './api.ts'
export {request, operationKey}
import {esc as e, btn as b, toast} from './dom.js'
export {e, b, toast}
export const enc = encodeURIComponent
export const date = value => value ? e(new Date(value).toLocaleString('zh-CN',{hour12:false})) : '—'
export const lines = text => text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
export const reload = () => location.reload()
export const field = (key, text, value='', attrs='') => `<label>${text}<input name="${key}" value="${e(value)}" ${attrs.includes('type=')?'':'type="text"'} ${attrs}></label>`
export const area = (key, text, value='', max=1500) => `<label>${text}<textarea name="${key}" maxlength="${max}">${e(value)}</textarea></label>`
export const check = (key, label, selected, value='1') => `<label><input type="checkbox" name="${key}" value="${e(value)}" ${selected?'checked':''}> ${e(label)}</label>`
export const options = (values, current='') => values.map(([v,title])=>`<option value="${e(v)}" ${v===current?'selected':''}>${e(title)}</option>`).join('')
export const select = (name, title, list, current='') => `<label>${title}<select name="${name}">${options(list,current)}</select></label>`
export const card = (title, html, id='') => `<section class="card live-form" id="${e(id)}">${title?'<h3>'+title+'</h3>':''}${html}</section>`
export const empty = text => `<div class="empty">${e(text)}</div>`
export const tools = (...items) => '<div class="tools">'+items.join('')+'</div>'
export function dataFor(el) {
  const form = el.closest('.live-form')
  const values = new FormData()
  for (const input of form.querySelectorAll('[name]')) {
    if (input.disabled || (['checkbox','radio'].includes(input.type) && !input.checked)) continue
    if (input.type === 'file') {
      if (input.files.length) values.append(input.name,input.files[0])
    } else values.append(input.name,input.value)
  }
  return values
}
export function base64(file, max=2097152) {
  if (!file || !file.size || file.size>max) throw new Error('请检查文件大小和格式')
  return new Promise((resolve,reject)=>{
    const r=new FileReader()
    r.onload=()=>resolve(String(r.result))
    r.onerror=()=>reject(new Error('文件读取失败'))
    r.readAsDataURL(file)
  })
}
export function scoped(ctx, list, page=ctx.page) {
  const project = ctx.project ? list.find(p=>p.id===ctx.project) : list[0]
  if (!project && ctx.project) throw new Error('项目不存在或当前账号没有项目权限')
  const menu = tools(...list.map(p=>ctx.link(p.name,page,'',p.id,p===project?'btn primary':'btn')))
  return {project, menu:project ? '<div class="live-tabs">'+menu+'</div>' : empty('暂无获授权的项目')}
}
export function link(title, page, id='', project='', style='') {
  const params = new URLSearchParams({page})
  if(id) params.set('id',id)
  if(project) params.set('project',project)
  return `<a class="${e(style)}" href="?${e(params)}">${e(title)}</a>`
}

export const localTime = (value, withSeconds = false) => {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, withSeconds ? 19 : 16)
}
