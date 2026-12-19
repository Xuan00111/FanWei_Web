import type { Action, Prototype, RecordData } from '../runtime.ts'
import { requireRole } from './preferences.ts'

const sections=['测评说明','总体结果','能力项明细','优势与待发展项','认知差异分析','开放题反馈','发展建议','附录']
function fields() {
  const root=document.querySelector('.main .two-col')
  if (!root) throw Error('请重新打开模板页。')
  return [...root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input:not([readonly]),select,textarea')]
}
function check(el:Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && ['checkbox','radio'].includes(el.type)
}
function loadTemplate(values:(string|boolean)[]) {
  fields().forEach((el,i)=>{
    if (values[i]===undefined) return
    if (check(el)) el.checked=Boolean(values[i])
    else el.value=String(values[i])
  })
}
function readTemplate() {
  const controls=fields()
  const values=controls.map(el=>check(el)?el.checked:el.value.trim())
  const enabled=sections.filter((s,i)=>values[i])
  if (!enabled.length) throw Error('请至少保留一个章节。')
  const [color,header,watermark]=values.slice(8,11).map(String)
  if (!/^#[a-fA-F0-9]{6}$/.test(color)) throw Error('主色请使用六位十六进制色值，例如 #1F4E79。')
  if (!header || !watermark) throw Error('请填写页眉和水印。')
  const prompts=controls.filter(c=>c instanceof HTMLTextAreaElement).map(c=>c.value.trim())
  if (prompts.some(v=>!v)) throw Error('请完整填写提示词模板。')
  const threshold=Number(values[13]), temperature=Number(values.at(-1))
  if (values[13]==='' || threshold<0 || threshold>1 || !Number.isFinite(threshold)) throw Error('相似阈值应在 0 到 1 之间。')
  if (values.at(-1)==='' || temperature<0 || temperature>2 || !Number.isFinite(temperature)) throw Error('请检查温度设置。')
  return {values,enabled,color,header,watermark}
}

export function templateFields(meta:RecordData) {
  const versions:RecordData[]=meta.templates || []
  if (!versions.length || !document.querySelector('.main .two-col')) return
  loadTemplate(versions[0].values)
  const caption=document.querySelector('.page-head .sub')
  if (!caption) return
  caption.textContent='标准个人报告 · 读取版本　'
  const picker=document.createElement('select')
  picker.setAttribute('aria-label','模板版本')
  versions.forEach((v,i)=>picker.add(new Option('V'+v.revision+' · '+v.at,String(i))))
  picker.onchange=()=>loadTemplate(versions[picker.selectedIndex].values)
  caption.append(picker)
}

// Copy only display settings. Prompts remain with the template, and later
// changes to the template never change an existing report.
export function templateSnapshot(meta:RecordData) {
  const version=meta.templates?.[0]
  if (!version) return undefined
  const {revision,color,header,watermark,enabled}=version
  return {revision,color,header,watermark,enabled:[...enabled]}
}

export function formatReport(root:ParentNode,settings?:RecordData) {
  const report=root.querySelector<HTMLElement>('.report')
  if (!report || !settings || report.dataset.templateVersion) return
  report.dataset.templateVersion=String(settings.revision)
  const caption=document.createElement('div')
  caption.className='mock-template-title'
  caption.style.color=settings.color
  caption.textContent=settings.header+' · V'+settings.revision
  report.querySelector('.report-brand')?.after(caption)
  for (const span of report.querySelectorAll<HTMLElement>('.wm-layer span')) {
    if (span.firstChild?.nodeType===Node.TEXT_NODE) span.firstChild.textContent=settings.watermark
  }
  // The original report combines ability scores and differences in sec3.
  const kept=[[0],[1],[2,4],[3],[5],[6],[7]]
  kept.forEach((indexes,i)=>{
    const id='sec'+(i+1)
    const head=report.querySelector<HTMLElement>('#'+id)
    if (!head) return
    head.style.color=settings.color
    if (indexes.some(index=>settings.enabled.includes(sections[index]))) return
    report.querySelector('[data-arg="'+id+'"]')?.remove()
    let item:Element|null=head
    do {
      const next:Element|null=item.nextElementSibling
      item.remove()
      item=next
    } while (item && item.tagName!=='H2')
  })
}

export function template(app:Prototype,cmd:Action,meta:RecordData) {
  requireRole(app,'hr','admin')
  const {esc}=app
  const view=readTemplate()
  if (cmd.binding.event==='saveTplCfg') {
    const versions=meta.templates || []
    const revision=(versions[0]?.revision || 1)+1
    const at=app.today()+' '+app.nowTime()
    meta.templates=[{...view,revision,at},...versions].slice(0,15)
    app.logAudit('保存本地报告模板','标准个人报告 V'+revision)
    app.toast('模板 V'+revision+' 已保存，可切换版本查看。','ok')
    app.render()
    return
  }
  if (cmd.binding.event==='testAI') {
    const sample={优势解读:'能主动确认团队目标。',待改进项:'交接时可进一步说明验收条件。',
      建议行动项:[{行动:'下次例会核对任务负责人和交付时间。',关联能力项:'团队领导',建议周期:'两周'}]}
    app.modal('离线格式测试','<div class="mock-note">只检查本地表单和样例的字段结构，未调用模型。</div>'+
      '<div class="mock-preview">'+esc(JSON.stringify(sample,null,2))+'</div><b>本地字段检查通过</b>',app.btn('关闭','closeModal'))
    return
  }
  app.modal('模板预览','<h3 style="color:'+view.color+'">'+esc(view.header)+'</h3><p>示例员工 · 管理者测评</p>'+
    view.enabled.map((name,i)=>'<p style="border-left:3px solid '+view.color+';padding-left:12px">'+(i+1)+'　'+name+'</p>').join('')+
    '<p class="mock-muted">'+esc(view.watermark)+' · 仅预览，不修改已生成报告</p>',app.btn('关闭','closeModal'))
}

const editKey=(app:Prototype)=>[app.S.repPid || app.DB.PROJECT.id,app.S.params.subject || 'u2',app.S.editSec || 'strength'].join('|')

function sanitize(el:HTMLElement) {
  // Round-trip only the formatting commands the local editor exposes.
  const clean=document.createElement('div')
  function copy(node:Node,parent:HTMLElement) {
    if (node.nodeType===Node.TEXT_NODE) {
      parent.append(document.createTextNode(node.textContent || ''))
      return
    }
    if (node.nodeType!==Node.ELEMENT_NODE) return
    const name=node.nodeName.toLowerCase()
    const child=['b','i','em','strong','ol','ul','li','br','div','p'].includes(name) ? document.createElement(name) : parent
    if (child!==parent) parent.append(child)
    for (const n of node.childNodes) copy(n,child)
  }
  for (const node of el.childNodes) copy(node,clean)
  return clean.innerHTML
}

export function editorFields(app:Prototype,meta:RecordData) {
  const editor=document.getElementById('edit-area')
  if (!editor) return
  const key=editKey(app)
  const saved=meta.editor?.[key]
  if (saved?.html && editor.innerText.trim()===saved.text) {
    const temp=document.createElement('div')
    temp.innerHTML=saved.html
    editor.innerHTML=sanitize(temp)
  }
  for (const button of document.querySelectorAll<HTMLElement>('.editor-toolbar button')) {
    button.onmousedown=e=>e.preventDefault()
  }
  const uid=app.S.params.subject || 'u2'
  const report=app.repOf(app.S.repPid || app.DB.PROJECT.id,uid)
  if (report?.send==='已授权') editor.contentEditable='false'
  editor.onpaste=e=>{
    e.preventDefault()
    document.execCommand('insertText',false,e.clipboardData?.getData('text/plain') || '')
  }
  editor.ondrop=e=>e.preventDefault()
  // The frozen prototype shows a hard-coded warning unrelated to the text.
  const hint=editor.parentElement?.querySelector<HTMLElement>('.alert.warn')
  const update=()=>{
    if (hint) {
      const has=editor.innerText.includes('执行力不足')
      hint.hidden=!has
      if (has) hint.textContent='建议把“执行力不足”改写成可观察的行为，并标明具体场景。'
    }
  }
  editor.oninput=update
  update()
}

export function rememberEdit(app:Prototype,meta:RecordData) {
  const editor=document.getElementById('edit-area')
  if (!editor) return
  const key=editKey(app)
  const previous=meta.editor?.[key]
  const uid=app.S.params.subject || 'u2'
  const sec=app.S.editSec || 'strength'
  const ai=app.DB.SCORES[uid]?.ai
  if (!ai) return
  const first=sectionText(ai,sec)
  const history=previous?.history || []
  meta.editor={...meta.editor,[key]:{first:previous?.first ?? first,
    history:[{at:app.today()+' '+app.nowTime(),text:first},...history].slice(0,20),
    text:editor.innerText.trim(),html:sanitize(editor)}}
}
function sectionText(ai:RecordData,sec:string) {
  return sec==='actions'?ai.actions.map((a:RecordData,i:number)=>(i+1)+'. '+a.t+'（责任人：'+a.owner+'，完成时间：'+a.due+'）').join('\n'):ai[sec]
}

export function editorAction(app:Prototype,cmd:Action,meta:RecordData,original:()=>void) {
  requireRole(app,'hr')
  const {esc}=app
  const b=cmd.binding
  const uid=app.S.params.subject || 'u2'
  const sec=app.S.editSec || 'strength'
  const key=editKey(app)
  const target=app.repOf(cmd.project!,uid)
  const editor=document.getElementById('edit-area')
  if (b.event==='aiLogs') {
    original()
    const drawer=document.querySelector('#modal-root .mb')
    const logs:RecordData[]=meta.generations?.[key] || []
    if (!drawer) return
    drawer.insertAdjacentHTML('afterbegin','<div class="mock-note">离线演示。下列本地记录和内置调用样例均未访问模型服务。</div>'+
      logs.map(l=>'<article><b>'+esc(l.at)+' · '+esc(l.label)+'</b><div class="mock-preview">'+esc(l.text)+
        '</div>'+app.btn('以此版本为准','noop',null,'sm')+'</article>').join(''))
    for (const btn of drawer.querySelectorAll<HTMLElement>('[data-act=noop]')) {
      btn.dataset.sample=btn.parentElement?.querySelector('.mock-preview,pre:last-of-type')?.textContent || ''
      btn.textContent='申请采用此版本'
    }
    return
  }
  if (!target || target.status!=='已生成' || target.send==='已授权') throw Error('只能编辑已生成、尚未授权的报告。')
  if (!editor) throw Error('请先打开正文编辑区。')
  if (b.event==='noop') {
    const tools:Record<string,string>={B329:'bold',B330:'italic',B331:'insertUnorderedList',B332:'insertOrderedList',B333:'insertText'}
    const selection=window.getSelection()
    if (!editor.contains(selection?.anchorNode || null)) {
      editor.focus()
      selection?.selectAllChildren(editor)
      selection?.collapseToEnd()
    }
    document.execCommand(tools[b.id],false,b.id==='B333'?app.uname(uid):undefined)
    return
  }
  const ai=app.DB.SCORES[uid]?.ai
  if (!ai) throw Error('该报告缺少可编辑章节。')
  const source=meta.editor?.[key]?.first ?? sectionText(ai,sec)
  const restore=b.event==='restoreSec'
  const examples:Record<string,string>={
    strength:'样例解读　分派任务前，会先和成员核对目标与职责。',
    improve:'样例建议　交接前列出验收条件，请接手人复述关键节点。',
    actions:'1. 每周选取一项任务复盘交付标准（责任人：本人，完成时间：下月末）'
  }
  const candidate=restore ? source : examples[sec]
  const label=restore?'恢复原文':'本地模板候选稿'
  const log={at:app.today()+' '+app.nowTime(),text:candidate,label}
  meta.generations={...meta.generations,[key]:[log,...(meta.generations?.[key] || [])].slice(0,20)}
  cmd.afterSave=()=>{
    editor.innerText=candidate
    editor.dispatchEvent(new Event('input'))
    editor.focus()
  }
  cmd.result=label+' · 未保存正文'
  app.logAudit(label,app.uname(uid)+' · '+sec)
  app.toast('已放入编辑器，点击“保存内容修改”后才会写入报告。','ok')
}
