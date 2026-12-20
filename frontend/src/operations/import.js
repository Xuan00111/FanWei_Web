import * as dom from '../shared/dom.js'
import {e,b,ico,enc,request,select,field,sec,badge,table,empty} from '../shared/ui.js'
import {base64} from '../shared/forms.js'
import {projectPicker,anchor,search,has,pages,stamp,button,modal,submit,identity,info} from './common.js'
import './transfer.css'

const types=[['data','综合绩效数据','导入数值或绩效并按人员匹配，确认后写入指标。','import'],
  ['pdf','外部测评报告','归档到项目被评价者，仅供查阅，不参与计分。','my-report']]
const template='data:text/csv;charset=utf-8,'+encodeURIComponent('\uFEFF工号,姓名,分数\r\n')
const summary=rows=>table(['行号','工号','姓名','分值','核对结果'],rows.map(r=>[e(r.row),e(r.no||'—'),e(r.name),
  e(r.value??'—'),r.error?badge(r.error,'bad'):r.capped?badge('已按上限截取','warn'):badge('匹配成功','ok')]),'暂无记录','keep')

export async function render(ctx){
  const {main,p,action,people,projects}=ctx
  if(!p)return empty('暂无获授权的项目。')
  const sources='/talent/sources?project='+enc(p.id),archive='/projects/'+enc(p.id)+'/external-reports'
  const [data,files]=await Promise.all([request(sources),request(archive)])
  const $=s=>main.querySelector(s)
  const selectedUser=id=>p.participants.find(u=>u.id===id)?.name||identity(people,id)
  let type='data',pager,logItems=[]
  const other=anchor('员工花名册','people')+anchor('能力模型','model')+anchor('测评题本','qbank')
  const drawTypes=()=>{
    $('[data-types]').innerHTML=types.map(([key,label,desc,icon])=>`<button type="button" class="op-card" data-act="importType"
      aria-label="${label}" data-arg="${key}" aria-pressed="${type===key}"><span class="s-symbol">${ico(icon)}</span>
      <span><b>${label}</b><small>${desc}</small></span><i>${ico('check')}</i></button>`).join('')
    const pdf=type==='pdf'
    $('[data-file-zone]').innerHTML=sec('选择文件',b('字段要求','importHelp','','subtle')+
      (pdf?'':`<a href="${template}" download="绩效导入模板.csv">${ico('export')} 下载导入模板</a>`))+
      `<div class="op-drop" data-drop><span class="s-symbol">${ico('import')}</span><div>
      <h3>将 ${pdf?'PDF 报告':'Excel 或 CSV 文件'}拖到这里</h3>
      <small>${pdf?'单个 PDF 文件不超过 2 MB':'支持 .xlsx、.xls、.csv，单个文件不超过 10 MB'}</small></div>
      <label class="btn primary s-right">${ico('import')} 选择文件<input type="file" aria-label="${pdf?'外部报告文件':'绩效文件'}" accept="${pdf?'.pdf':'.xlsx,.xls,.csv'}"></label>
      ${!pdf&&ctx.flags.demo?b('使用示例文件','sampleScores'):''}</div>
      <small class="op-note">${pdf?'上传前需核对项目和被评价者，归档不会更改已有测评结果。':'首行依次填写工号、姓名和分值。工号为空时按唯一姓名匹配，多列分值取平均值。'}</small>`
    const drop=$('[data-drop]'),picker=drop.querySelector('input')
    picker.onchange=()=>{const f=picker.files[0];picker.value='';if(f)start(f)}
    drop.ondragover=ev=>{ev.preventDefault();drop.classList.add('drag')}
    drop.ondragleave=()=>drop.classList.remove('drag')
    drop.ondrop=ev=>{
      ev.preventDefault();drop.classList.remove('drag')
      if(ev.dataTransfer.files.length!==1)return dom.toast('请一次选择一个文件。','err')
      start(ev.dataTransfer.files[0])
    }
  }
  if(ctx.flags.demo)action('sampleScores',()=>{
    const users=p.participants.map(u=>people.get(u.id)).filter(u=>u?.active&&u.employee_no).slice(0,3)
    if(!users.length)throw Error('此演示项目没有可匹配工号。')
    const quote=value=>'"'+String(value).replaceAll('"','""')+'"'
    const sample=['工号,姓名,分数',...users.map((u,i)=>[quote(u.employee_no),quote(u.name),80+i].join(','))].join('\r\n')
    start(new File([sample],'示例绩效（仅预览）.csv',{type:'text/csv'}),true)
  })
  function start(file,example=false){
    const pdf=type==='pdf'
    if(!file.size||file.size>(pdf?2:10)*1024*1024||!(pdf?/\.pdf$/i:/\.(xlsx?|csv)$/i).test(file.name)){
      dom.toast(pdf?'请选择不超过 2 MB 的 PDF 文件。':'请选择不超过 10 MB 的 Excel 或 CSV 文件。','err');return
    }
    if(pdf)return pdfImport(file)
    const {d,watch,save,close,setDirty,report}=modal(ctx,'预览绩效导入',
      info([['测评项目',p.name],['文件',file.name]])+
      field('目标指标',select('target','目标指标',data.sources.map(s=>[s.key,s.name])))+
      field('外部项目名称',`<input name="external" maxlength="150" value="${e(file.name.replace(/\.[^.]+$/,'').slice(0,150))}">`)+
      (example?'<p class="s-help">示例使用演示账号和示例分值，仅预览匹配，不写入绩效数据。</p>':
        '<p class="s-help">预览会将首张工作表的工号、姓名及分值交给系统匹配。确认导入后，将覆盖同一指标下已匹配员工的原值。</p>')+'<div data-matched></div>',
      button('预览匹配','data-preflight','primary')+submit('确认导入有效行'))
    const one=s=>d.querySelector(s),prompt=one('[data-preflight]'),commit=one('[data-save]'),out=one('[data-matched]')
    let plan
    const clear=()=>{plan=null;commit.hidden=true;prompt.hidden=false;out.innerHTML='';report('')}
    clear()
    d.oninput=ev=>{if(['external','target'].includes(ev.target.name)){clear();setDirty()}}
    watch(prompt,async()=>{
      const external=one('[name=external]').value.trim(),target=one('[name=target]').value
      if(!external||!target)throw Error('请填写外部项目名称并选择目标指标。')
      const {readSheets}=await import('../shared/workbook.js')
      const [sheet]=await readSheets(file)
      const [header,...rows]=sheet?.rows||[]
      if(!rows.length||header[0]!=='工号'||header[1]!=='姓名'||header.length<3)
        throw Error('请在首张工作表中按工号、姓名、分值排列首行列名，并填写人员数据。')
      if(rows.length>5000||header.length>42)throw Error('每次最多导入 5000 行和 40 列分值。')
      const body={project:p.id,external,target,file:file.name,rows:rows.map(r=>({
        no:String(r[0]??''),name:String(r[1]??''),values:header.slice(2).map((_,i)=>String(r[i+2]??''))}))}
      const checked=await request('/talent/import','POST',body)
      const ids=checked.rows.map(r=>r.error?null:r.id),n=ids.filter(Boolean).length
      const shown=checked.rows.map(r=>({...r,row:sheet.lineNumbers?.[r.row-1]||r.row}))
      out.innerHTML=sec('匹配结果　'+n+' 条可导入，'+(ids.length-n)+' 条跳过')+
        '<div class="op-match-list"></div><div class="op-pager" data-list-pages></div>'
      const page=pages(out,'[data-list-pages]',()=>render())
      function render(){one('.op-match-list').innerHTML=summary(page(shown))}
      render()
      if(example){prompt.hidden=true;d.querySelector('footer [data-dismiss]').textContent='关闭';setDirty(false);return}
      if(n){plan={...body,preview_ids:ids};commit.hidden=false;prompt.hidden=true}
      setDirty()
    })
    if(example){prompt.click();return}
    save(async()=>{
      if(!plan)throw Error('请重新预览匹配结果。')
      if(!confirm('确认覆盖已匹配员工在该指标下的原值？未匹配行将跳过。'))return
      let result
      try{result=await request('/talent/import','POST',plan)}
      catch(err){if(err.status===409)clear();throw err}
      close()
      dom.toast('成功导入 '+result.ok+' 条，跳过 '+result.fail+' 条')
      void refresh()
    })
  }
  function pdfImport(file){
    const {d,save,close,setDirty}=modal(ctx,'归档外部测评报告',info([['测评项目',p.name],['PDF 文件',file.name]])+
      field('关联被评价者',select('subject','关联被评价者',[['','请选择被评价者'],...p.participants.map(u=>[u.id,u.name+' · '+u.department+'（'+u.id+'）'])]))+
      field('外部项目及报告名称',`<input name="label" maxlength="150" value="${e(file.name.replace(/\.pdf$/i,'').slice(0,150))}">`)+
      '<p class="s-help">确认后仅本项目经办人可以查阅，文件不参与计分。请核对关联人员。</p>',submit('确认归档'))
    d.oninput=()=>setDirty()
    save(async()=>{
      const subject=d.querySelector('[name=subject]').value,label=d.querySelector('[name=label]').value.trim()
      if(!subject||!label)throw Error('请选择被评价者，并填写报告名称。')
      const content=(await base64(file)).split(',')[1]
      await request(archive,'POST',{project:p.id,subject,label,name:file.name,content})
      close();dom.toast('已归档至 '+selectedUser(subject));void refresh()
    })
  }
  async function refresh(){
    try{
      const [next,nextFiles]=await Promise.all([request(sources),request(archive)])
      data.logs=next.logs;files.splice(0,files.length,...nextFiles)
      $('[name=recordType]').value=$('[name=logKey]').value=''
      drawLogs(true)
    }catch{dom.toast('请刷新页面以查看最新导入记录。','err')}
  }
  function drawLogs(reset=false){
    const q=$('[name=logKey]').value,category=$('[name=recordType]').value
    logItems=[...data.logs.map(r=>({...r,kind:'data'})),...files.map(r=>({...r,kind:'pdf',file:r.name,external:r.label,target:selectedUser(r.subject),
      time:r.created_at,who:identity(people,r.owner),ok:1,fail:0}))]
      .filter(r=>(!category||r.kind===category)&&has(q,r.file,r.external,r.target,r.who))
      .sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))
    $('[data-log-count]').textContent=logItems.length
    $('[data-import-logs]').innerHTML=table(['导入时间','文件 / 类型','外部测评项目','导入目标','成功 / 总数','操作人','操作'],
      pager(logItems,reset).map(r=>[stamp(r.time),`<b>${e(r.file)}</b><small>${r.kind==='pdf'?'外部报告':'绩效数据'}</small>`,
        e(r.external),e(r.target),badge(r.ok+' / '+(r.ok+r.fail),r.fail?'warn':'ok'),e(r.who),
        r.kind==='pdf'?`<a href="/api/external-reports/${enc(r.id)}/content" target="_blank" rel="noopener">查看报告</a>`:b('查看明细','importDetails',r.id,'subtle')]),
      '未找到导入记录。','keep op-import-table')
  }
  action('importDetails',async id=>{
    const r=await request(sources+'&log_id='+enc(id))
    const {d}=modal(ctx,'导入记录明细',info([['文件',r.file],['导入目标',r.target],['操作人',r.who]])+
      '<div data-log-grid></div><div class="op-pager" data-pages></div>')
    const page=pages(d,'[data-pages]',()=>render())
    function render(){d.querySelector('[data-log-grid]').innerHTML=summary(page(r.rows))}
    render()
  })
  action('importType',k=>{type=k;drawTypes()})
  action('importHelp',()=>modal(ctx,'字段要求',type==='pdf'?'<p>单个 PDF 文件须小于或等于 2 MB。请选择本项目的被评价者并填写报告名称。</p>':
    '<p>第一列工号，第二列姓名，从第三列开始填写数值。工号有前导零时，请将该列设为文本。每次最多 5000 行，分值按多列平均计算，超过指标上限会截取。</p><p class="s-help">同名无法唯一匹配、工号与姓名不符、重复人员或人员不在本项目时，系统会标明原因并跳过。</p>'))
  ctx.mounted=()=>{
    pager=pages(main,'[data-log-pages]',drawLogs)
    drawTypes();drawLogs()
    $('[name=project]').onchange=ev=>location.assign('?'+new URLSearchParams({page:'import',project:ev.target.value}))
    main.addEventListener('input',ev=>{if(['logKey','recordType'].includes(ev.target.name))drawLogs(true)})
  }
  return sec('选择导入类型',projectPicker(projects,p.id)+`<details class="s-menu op-other"><summary>其他导入 ${ico('down')}</summary><div>${other}</div></details>`+
    anchor(ico('ninebox')+' 九宫格配置','talent',{project:p.id},'btn sm'))+
    `<div class="op-cards op-two" data-types></div><div data-file-zone></div>
     ${sec('导入记录 <span class="s-count" data-log-count></span>',search('logKey','搜索文件名、项目或人员')+
       select('recordType','记录类型',[['','全部类型'],['data','绩效数据'],['pdf','外部报告']])+anchor('外部报告归档','archives',{project:p.id}))}
    <div data-import-logs></div><div class="op-pager" data-log-pages></div>
    <small class="op-note">${ico('audit')} 导入操作记入${anchor('审计日志','audit',{action:'导入'})}。绩效明细可在九宫格配置中查看，外部报告仅用于归档。</small>`
}
