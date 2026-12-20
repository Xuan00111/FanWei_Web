import {e,enc,b,ico,request,field,sec,select,link,table,count,badge} from '../shared/ui.js'
import {base64,toast} from '../shared/forms.js'
import {has,search,stamp,identity,index,input,projectHeader,modal,submit} from '../operations/common.js'
import {paginated,listHost} from '../administration/common.js'
import {emptyBlock} from './common.js'
import './library.css'

export async function render(ctx){
  const {main,p,action}=ctx
  const path='/projects/'+enc(p.id)+'/external-reports'
  const [files,rows]=await Promise.all([request(path),request('/people')])
  const people=index(rows),members=p.participants.map(r=>({...people.get(r.id),...r}))
  const options=members.map(u=>[u.id,[u.name,u.employee_no||u.id,u.department].filter(Boolean).join(' · ')])
  let file,dirty=false,busy=false,draw
  ctx.guards.register(()=>!dirty&&!busy)
  const get=k=>main.querySelector(k)
  function showFile(f){
    file=null
    const name=get('[data-name]'),err=get('[role=alert]')
    err.textContent=''
    name.textContent='拖入 PDF 或点击选择文件'
    if(!f)return
    if(!/\.pdf$/i.test(f.name)||!f.size||f.size>2097152||f.name.length>100){
      err.textContent='请选择不超过 2 MB 的 PDF 文件，文件名不超过 100 个字符。'
      get('[name=file]').value=''
      return
    }
    name.textContent=f.name+' · '+Math.ceil(f.size/1024)+' KB'
    dirty=true;file=f
  }
  function clear(){
    get('[data-archive]').reset();showFile(null);dirty=false
  }
  action('clearFile',clear)
  action('archive',async()=>{
    const form=get('[data-archive]')
    if(busy||!form.reportValidity())return
    if(!file)throw Error('请选择 PDF 文件')
    const subject=form.elements.subject.value
    const name=file.name,label=form.elements.label.value.trim()||name
    busy=true;form.inert=true
    try{
      const content=(await base64(file)).split(',')[1]
      const saved=await request(path,'POST',{project:p.id,subject,name,label,content})
      files.unshift(saved)
      clear()
      get('[name=q]').value=''
      draw(true)
      toast('外部报告已归档')
    }finally{form.inert=false;busy=false}
  })
  action('askDeletion',key=>{
    const row=files.find(r=>r.id===key)
    const {d,save,close,setDirty}=modal(ctx,'申请删除归档',`<p>${e(identity(people,row.subject))} · ${e(row.label)}</p>
      ${field('申请理由','<textarea name="reason" rows="4" required maxlength="1500"></textarea>')}
      <p class="ev-sub">提交后保留原文件，申请进度可在待确认事项查看。</p>`,submit('提交申请'))
    const area=d.querySelector('textarea')
    area.oninput=()=>setDirty()
    save(async()=>{
      const reason=area.value.trim()
      if(!reason)throw Error('请填写申请理由')
      await request('/external-reports/'+enc(key),'DELETE',{kind:'archive',reason})
      close()
      location.assign('?page=changes&project='+enc(p.id))
    })
  })
  ctx.mounted=()=>{
    const drop=get('.ev-drop'),upload=get('[name=file]'),form=get('[data-archive]')
    form.onsubmit=ev=>ev.preventDefault()
    form.oninput=()=>{dirty=true}
    upload.onchange=()=>showFile(upload.files[0])
    drop.ondragover=ev=>{ev.preventDefault();drop.classList.add('over')}
    drop.ondragleave=()=>drop.classList.remove('over')
    drop.ondrop=ev=>{
      ev.preventDefault();drop.classList.remove('over');upload.value=''
      if(ev.dataTransfer.files.length!==1){showFile(null);get('[role=alert]').textContent='一次只能归档一个文件。';return}
      showFile(ev.dataTransfer.files[0])
    }
    const person=form.elements.subject
    const all=Array.from(person.options)
    form.elements.keyword.oninput=ev=>{
      for(const option of all)option.hidden=!!option.value&&!has(ev.target.value,option.text)
      if(person.selectedOptions[0]?.hidden)person.value=''
    }
    form.onreset=()=>all.forEach(o=>o.hidden=false)
    draw=paginated(main,f=>files.filter(r=>has(f.q,identity(people,r.subject),people.get(r.subject)?.employee_no,r.name,r.label)),
      list=>files.length?table(['被评人','报告文件','归档时间','归档人','状态','操作'],list.map(r=>[
        '<b>'+e(identity(people,r.subject))+'</b><small>'+e(people.get(r.subject)?.department||'')+'</small>',
        '<b>'+e(r.label)+'</b><small>'+e(r.name)+'</small>',stamp(r.created_at),e(identity(people,r.owner)),badge('已归档','ok'),
        `<a href="/api/external-reports/${enc(r.id)}/content" target="_blank" rel="noopener">查看</a>${b('申请删除','askDeletion',r.id,'subtle')}`
      ]),'没有匹配的归档文件。','keep ev-filelist'):emptyBlock('my-report','暂无外部报告','归档后可按被评人或报告名称查找。'),
      list=>{get('[data-total]').textContent=list.length})
  }
  return projectHeader(ctx,link('查看申请','changes','',p.id,'btn')+link('返回报告管理','reports','',p.id))+
    sec('归档外部报告',ico('users')+' 仅本项目经办人可查阅')+
    `<form class="ev-form ev-archive" data-archive>
      <label class="ev-drop"><span class="s-symbol">${ico('import')}</span>
        <strong data-name>拖入 PDF 或点击选择文件</strong><small>单个文件，最大 2 MB</small>
        <input type="file" name="file" accept=".pdf,application/pdf" aria-label="选择 PDF 文件"><span role="alert"></span></label>
      <div>
        <div class="ev-fieldrow">${field('搜索人员',input('keyword','姓名、工号或部门','','type="search"'))}
          ${field('关联被评人',select('subject','关联被评人',[['','请选择被评人'],...options]).replace('<select ','<select required '))}</div>
        ${field('外部项目及报告名称',input('label','选填，留空使用文件名','','maxlength="100"'))}
      </div>
      <div class="s-row"><span class="ev-sub">归档文件仅供查阅，不参与测评计分。</span>
        <div class="s-tools s-right">${b('清空重选','clearFile','','',' type="button"')}${b('确认归档','archive','','primary')}</div></div>
    </form>
    ${sec('归档记录 '+count(files.length).replace('class=','data-total class='),'<form data-filter>'+search('q','姓名、工号、项目或文件名')+'</form>')}${listHost}`
}
