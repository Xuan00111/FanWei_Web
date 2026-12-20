import * as dom from '../shared/dom.js'
import {e,enc,b,ico,request,dialog,badge,field} from '../shared/ui.js'
import {catalogVersion} from '../shared/api.ts'

export const ver=x=>e(catalogVersion(x))
export const label=x=>x.name+' · '+catalogVersion(x)
export const available=x=>!x.draft&&x.active!==false
export function prioritizeProjectModel(models,banks,projects){
  const byBank=new Map(banks.map(v=>[v.id,v.model?.id]))
  const first=projects.map(p=>byBank.get(p.bank_id)).find(Boolean)
  if(first)models.sort((a,b)=>Number(b.id===first)-Number(a.id===first))
}
export const state=x=>x.draft?badge('草稿','warn'):available(x)?badge('已启用','ok'):badge('已停用','gray')
export const search=(name,placeholder,value='')=>`<label class="ct-search">${ico('search')}<input type="search" name="${name}" aria-label="${placeholder}" placeholder="${placeholder}" value="${e(value)}"></label>`
export const has=(query,...values)=>values.filter(x=>x!=null).join(' ').toLowerCase().includes(query.trim().toLowerCase())
export const template=(file,text)=>`<a class="ct-download" href="/templates/${file}.xlsx" download>${ico('export')} ${e(text)}</a>`
export const input=(key,title,value='',extra='')=>field(title,`<input name="${key}" value="${e(value??'')}" ${extra}>`)
export const area=(key,title,value='',limit=1500)=>field(title,`<textarea rows="2" name="${key}" maxlength="${limit}">${e(value||'')}</textarea>`)
export const button=(title,attr,cls='')=>`<button type="button" class="btn ${cls}" ${attr}>${title}</button>`
export const submit=(title,cls='primary')=>button(title,'data-save',cls)
export const alertText=(el,msg)=>{el.textContent=msg;el.hidden=!msg;if(msg)el.scrollIntoView({block:'nearest'})}
export function modal(ctx,title,body,actions='',wide=false){
  const d=dialog(ctx,title,body+'<p role="alert" class="ct-error" hidden></p>',actions)
  d.classList.add('ct-dialog')
  if(wide)d.classList.add('ct-wide')
  let busy=false,dirty=false
  const release=ctx.guards.register(()=>!d.open||(!dirty&&!busy))
  const stop=()=>busy||dirty&&!confirm('放弃这次尚未保存的修改？')
  d.addEventListener('click',ev=>{
    if(ev.target.closest('[data-dismiss]')&&stop())ev.stopImmediatePropagation()
  },true)
  d.addEventListener('cancel',ev=>{if(stop())ev.preventDefault()})
  d.addEventListener('close',release,{once:true})
  const report=message=>alertText(d.querySelector('.ct-error'),message)
  const setDirty=(v=true)=>{dirty=v}
  const watch=(el,fn)=>{
    el.onclick=async ev=>{
      ev.preventDefault()
      if(busy)return
      report('')
      const form=d.querySelector('.s-dialog-body')
      const controls=[...d.querySelectorAll('footer button:not(:disabled)')]
      busy=true;form.inert=true;controls.forEach(v=>v.disabled=true)
      try{await fn(ev)}catch(err){if(err.status===401){dirty=false;d.close();location.reload()}else report(err.message)}
      finally{busy=false;form.inert=false;controls.forEach(v=>v.disabled=false)}
    }
  }
  const save=fn=>watch(d.querySelector('[data-save]'),fn)
  const close=()=>{dirty=false;d.close()}
  return {d,save,watch,close,setDirty,report}
}
export function menus(title,items){
  return `<details class="s-menu ct-menu"><summary>${e(title)}${ico('down')}</summary><div>${items}</div></details>`
}
export function attachVersionActions(ctx,kind,rows,refresh){
  const model=kind==='model',root=model?'/competency-models/':'/banks/'
  const noun=model?'模型':'题本',suffix=model?'Model':'Bank'
  ctx.action('toggle'+suffix,async id=>{
    const item=rows.find(r=>r.id===id)
    if(!item||item.draft)throw Error('请先补全草稿并保存为正式版本。')
    const active=item.active===false
    if(!confirm('确认'+(active?'启用':'停用')+noun+'「'+label(item)+'」？'+(active?'':'停用后不可再用于新项目。已发布项目仍沿用原版本。')))return
    await request(root+enc(id)+'/availability','PUT',{active,previous:!active})
    await refresh(id)
  })
  ctx.action('delete'+suffix,async id=>{
    const item=rows.find(r=>r.id===id)
    if(!item||!confirm('确认删除「'+label(item)+'」？已被引用的版本无法删除。'))return
    await request(root+enc(id),'DELETE')
    await refresh()
    dom.toast('已删除'+noun+'版本')
  })
}
export function availabilityButton(row,kind){
  if(row.draft)return ''
  const model=kind==='model',enable=row.active===false
  const text=(enable?'启用':'停用')+(model?'模型':'')
  return b((model?ico('power'):'')+text,model?'toggleModel':'toggleBank',row.id,
    'sm '+(enable?'ct-enable':'ct-disable'),' title="'+e(text+' · '+label(row))+'"')
}
export function onUpload(container,read){
  const file=container.querySelector('input[type=file]'),box=container.querySelector('[data-drop]'),info=container.querySelector('[data-filename]')
  let turn=0
  async function handle(source){
    if(!source)return
    const ticket=++turn
    const previous=info.textContent,last=container.dataset.upload||''
    container.dataset.upload='pending'
    info.textContent=source.name+' · 正在读取…'
    try{
      const apply=await read(source)
      if(ticket!==turn||!container.isConnected)return
      if(apply()===false){info.textContent=previous;container.dataset.upload=last;return}
      info.textContent=source.name;container.dataset.upload='ready'
    }catch(err){
      if(ticket===turn){info.textContent=source.name+' · '+err.message;container.dataset.upload='error'}
    }
  }
  file.onchange=()=>{handle(file.files[0]);file.value=''}
  box.ondragover=ev=>{ev.preventDefault();box.classList.add('drag')}
  box.ondragleave=()=>box.classList.remove('drag')
  box.ondrop=ev=>{ev.preventDefault();box.classList.remove('drag');handle(ev.dataTransfer.files[0])}
}
export function upload(id,title){
  return `<label class="ct-drop" data-drop><input type="file" id="${id}" accept=".xlsx,.xls,.csv" aria-label="${e(title)}">
    ${ico('import')}<span class="btn primary">选择文件</span>或将文件拖到这里
    <small>支持 XLSX、XLS 和 CSV，文件不超过 10 MB</small><strong data-filename role="status"></strong></label>`
}
export function versionMeta(kind,item){
  const model=kind==='model'
  return `<div class="ct-fields ct-meta">
    ${input('name',model?'模型名称 *':'题本名称 *',item?.name,'id="'+(model?'bModelName':'bankName')+'" required maxlength="100" placeholder="请输入名称"')}
    ${input('version_label','版本标签',item?.version_label,'id="'+(model?'modelLabel':'bankLabel')+'" maxlength="64" placeholder="自动编号"')}
    ${input('audience',model?'适用序列':'适用对象',item?.audience,'id="'+(model?'bAudience':'bankAudience')+'" maxlength="100" placeholder="通用或适用岗位"')}
  </div>`
}
export function readMeta(d){
  const values=Object.fromEntries(['name','version_label','audience'].map(k=>[k,d.querySelector('.ct-meta [name='+k+']').value.trim()]))
  if(!values.name)throw Error('请填写名称。')
  return values
}
