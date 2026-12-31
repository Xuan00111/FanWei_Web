import {b, e, enc, options, request, toast} from '../shared/forms.js'
import './manual.css'

const editions = {standard:'标准版',manager:'上级阅览版'}
const preview = row => `<a class="btn" target="_blank" rel="noopener noreferrer" href="/api/personal-pdfs/${enc(row.id)}/preview">在线查看</a>`
const heading = row => `<div><strong>${e(row.subject)} · ${editions[row.edition]}</strong>
  <small>${e(row.project)} · ${e(new Date(row.uploaded_at).toLocaleDateString())}</small></div>`

export async function personalPDFs(ctx) {
  const {main, project, action, staff, query, link} = ctx
  const params = new URLSearchParams(query)
  const url = (pid, mine=false) => {
    const p = new URLSearchParams(params)
    p.set('project',pid)
    if(mine) p.set('mine','1')
    else p.delete('mine')
    return '?'+e(p)
  }
  const manage = staff && !query.has('mine')
  const top = `<div class="pdf-head"><h2>个人 PDF 报告</h2>
    ${staff?`<a class="btn" href="${url(project,manage)}">${manage?'我收到的报告':'管理授权'}</a>`:''}
    ${link('返回报告列表','reports','',project,'btn')}</div>`
  if(!manage){
    const rows = await request('/personal-pdfs')
    return `<section class="pdf-page">${top}${Object.entries(editions).map(([kind])=>{
      const list = rows.filter(r=>r.edition===kind)
      return list.length?`<h3>${kind==='standard'?'我的报告':'下属报告'}</h3>`+
        list.map(r=>`<article>${heading(r)}${preview(r)}</article>`).join(''):''
    }).join('') || '<p>暂无已授权的 PDF 报告。</p>'}</section>`
  }
  const projects = await request('/projects')
  const p = project ? projects.find(v=>v.id===project) : projects[0]
  if(!p) return `<section class="pdf-page">${top}<p>暂无可管理的项目。</p></section>`
  const rows = await request('/personal-pdfs?project='+enc(p.id))
  const people = p.participants.map(u=>[u.id,[u.name,u.employee_no||u.id,u.department].filter(Boolean).join(' · ')])
  const get = key => main.querySelector('[data-pdf="'+key+'"]')
  function item(row){
    const choices = Object.entries(row.candidates)
    return `<article data-pdf="${e(row.id)}">${heading(row)}
      <div class="pdf-access"><strong>${row.readers.length?'已授权 '+row.readers.length+' 人':'未授权'}</strong>
      ${choices.map(([uid,name])=>`<label><input type="checkbox" value="${e(uid)}" ${row.readers.includes(uid)?'checked':''}>
        ${e(name)}（${e(uid)}）</label>`).join('')||'<small>暂无合适的阅读人，请核对项目成员和上下级关系。</small>'}</div>
      <div class="pdf-head">${preview(row)}${choices.length||row.readers.length?b('保存授权','pdfGrant',row.id,'primary'):''}</div></article>`
  }
  ctx.mounted=()=>{
    get('project').onchange=event=>{
      params.set('project',event.target.value)
      location.search=params.toString()
    }
  }
  action('pdfGrant',async id=>{
    const row=rows.find(r=>r.id===id)
    const readers=Array.from(get(id).querySelectorAll('input:checked'),el=>el.value)
    const names=readers.map(uid=>row.candidates[uid]+'（'+uid+'）').join('、')
    if(!confirm(row.subject+' · '+editions[row.edition]+'\n'+(names?'仅授权以下人员查看：'+names:'撤销全部阅读授权')+'\n保存立即生效，不发送通知。'))return
    const saved=await request('/personal-pdfs/'+enc(id)+'/readers','PUT',{revision:row.revision,readers})
    Object.assign(row,saved)
    get(id).outerHTML=item(saved)
    toast('阅读权限已更新')
  })
  action('pdfUpload',async()=>{
    const subject=get('subject').value, kind=get('edition').value, file=get('file').files[0]
    if(!subject||!kind||!file)throw Error('请选择被评人、报告类型和 PDF 文件')
    if(!/\.pdf$/i.test(file.name)||!file.size||file.size>10*1024*1024)throw Error('请选择不超过 10 MB 的 PDF 文件')
    const existing=rows.find(r=>r.subject_id===subject&&r.edition===kind)
    if(existing?.readers.length)throw Error('请先取消勾选所有阅读人并保存授权，再替换文件')
    const who=get('subject').selectedOptions[0].textContent
    if(!confirm([p.name,who,editions[kind],file.name,existing?'将覆盖原件，确认替换？':'确认上传？上传后默认未授权。'].join('\n')))return
    const path='/api/projects/'+enc(p.id)+'/personal-pdfs/'+enc(subject)+'/'+kind
    const res=await fetch(path+(existing?'?revision='+existing.revision:''),{
      method:'POST',headers:{'Content-Type':'application/pdf'},body:file})
    if(!res.ok)throw Error((await res.json().catch(()=>null))?.detail||'上传失败，请检查文件大小和权限')
    const saved=await res.json()
    if(existing){Object.assign(existing,saved);get(existing.id).outerHTML=item(saved)}
    else{rows.unshift(saved);get('empty')?.remove();get('list').insertAdjacentHTML('afterbegin',item(saved))}
    get('file').value=''
    toast('上传成功，请预览原件并核对阅读人')
  })
  return `<section class="pdf-page">${top}
    <div class="pdf-upload"><label>测评项目<select data-pdf="project">${options(projects.map(v=>[v.id,v.name]),p.id)}</select></label>
      <label>被评人<select data-pdf="subject">${options([['','请选择人员'],...people])}</select></label>
      <label>报告类型<select data-pdf="edition">${options([['','请选择类型'],...Object.entries(editions)])}</select></label>
      <label>PDF 原件 · 最大 10 MB<input type="file" data-pdf="file" accept=".pdf"></label>
      ${b('上传报告','pdfUpload',null,'primary')}</div>
    <p>标准版供本人查看，上级阅览版供勾选的上级查看。请先预览核对原件。保存授权立即生效，取消勾选并保存即可撤销，不发送通知。</p>
    <div data-pdf="list">${rows.map(item).join('')||'<p data-pdf="empty">该项目还没有上传个人 PDF。</p>'}</div></section>`
}
