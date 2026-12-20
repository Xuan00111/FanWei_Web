import {b,e,enc,request,ico,sec,link,table,badge,select,tab,uniq,count,fmt} from '../shared/ui.js'
import {axis,defaultBox,readBox} from '../talent/configuration.js'
import {performance as performanceForm} from '../talent/performance.js'
import {field,area} from '../shared/forms.js'
import {anchor,projectPicker,stamp,modal,submit} from '../operations/common.js'
import {check,note,emptyBlock,pairs,activeTab} from './common.js'
import './talent.css'

const path='/talent/boxes'
const order=[6,7,8,3,4,5,0,1,2]
const sourceLabel=(a,sources)=>a.src==='360'?a.scope==='all'?'360 加权综合分':a.scope.split(':').slice(1).join(':'):
  sources.find(s=>s.key===a.key)?.name||a.key
const line=value=>value.map(n=>Number(n).toFixed(2)).join(' / ')
const levels=box=>Object.entries(box.cutsByLevel)
const cellLabel=['低','中','高']

function distribution(host,box,data){
  const grades=uniq(data.rows.map(r=>r.level).filter(Boolean))
  host.innerHTML=sec('落位预览　<span class="ev-sub">'+e(box.name)+'</span>',
    select('grade','筛选职级',[['','全部职级'],...grades.map(g=>[g,g])])+
    tab('九宫格','grid',true,'switch')+tab('数据表','table',false,'switch'))+
    '<div data-counts></div><div data-sheet="grid" class="ev-split ev-matrix"></div><div data-sheet="table" hidden></div>'
  activeTab(host)
  const grade=host.querySelector('[name=grade]')
  function show(){
    const filtered=data.rows.filter(r=>!grade.value||r.level===grade.value)
    const inGrid=filtered.filter(r=>r.cell!=null)
    const percent=n=>inGrid.length?(100*n/inGrid.length).toFixed(1)+'%':'—'
    host.querySelector('[data-counts]').innerHTML=`授权范围内 ${filtered.length} 人　${badge('已落位 '+inGrid.length+' 人','ok')}
      ${badge('未落位 '+(filtered.length-inGrid.length)+' 人','gray')}<span class="s-right">仅纳入两项指标均有效的人员</span>`
    const tiles=order.map(i=>{
      const entries=inGrid.filter(r=>r.cell===i)
      const color=['rose','sand','blue','sand','blue','green','blue','green','lime'][i]
      return `<div class="ev-cell ${color}"><b>${e(box.cells[i])}</b><span><strong>${entries.length}</strong> 人　${percent(entries.length)}</span>
        ${box.showNames?'<small>'+e(entries.map(r=>r.name).join('、'))+'</small>':'<div aria-hidden="true">'+ico('person').repeat(Math.min(8,entries.length))+'</div>'}</div>`
    }).join('')
    const cuts=[['默认',box.cuts],...levels(box)].map(([l,c])=>[e(l),line(c.x),line(c.y)])
    host.querySelector('[data-sheet=grid]').innerHTML=`<div><div class="ev-chart">
      <div class="ev-axis-y">${['高','中','低'].map(v=>'<span>'+v+'</span>').join('')}</div>
      <div class="ev-cells">${tiles}</div></div><div class="ev-axis-x">${cellLabel.map(v=>'<span>'+v+'</span>').join('')}</div>
      <div class="ev-legend">横轴从左至右递增，纵轴从下至上递增。比例按已落位人数计算。</div></div>
      <aside>${sec('分界值','低 / 中　中 / 高')}${table(['适用职级','横轴','纵轴'],cuts,'暂无分界','keep')}
      ${sec('数据来源')}${pairs([['横轴',data.x],['纵轴',data.y]])}
      ${note(box.showNames?'按当前账号权限显示人员姓名。':'仅显示分布，不显示人员姓名。')}</aside>`
    host.querySelector('[data-sheet=table]').innerHTML=box.showNames?
      table(['人员','部门','职级','横轴','纵轴','位置'],filtered.map(r=>[e(r.name),e(r.department),e(r.level||'—'),
        fmt(r.x),fmt(r.y),r.cell!=null?e(box.cells[r.cell]):'缺少指标']),'当前职级暂无人员。','keep'):
      table(['位置','横轴区间','纵轴区间','人数','占比'],order.map(i=>{
        const n=inGrid.filter(r=>r.cell===i).length
        return [e(box.cells[i]),cellLabel[i%3],cellLabel[Math.floor(i/3)],n,percent(n)]
      }),'暂无数据。','keep')
  }
  grade.onchange=show
  show()
}

function editBox(ctx,selected,sources,banks,models,query){
  const {p,projects}=ctx,box=selected||defaultBox
  const title=selected?'修改配置 · V'+selected.revision:'新建九宫格'
  const cuts=levels(box).map(([k,v])=>[k,...v.x,...v.y].join('，')).join('\n')
  const {d,close,watch,save,setDirty}=modal(ctx,title,`<div class="live-form ev-box-editor">
    ${field('boxName','配置名称',box.name,'required maxlength="100"')}
    <div class="ev-split">${['x','y'].map(k=>axis(k,box,projects,sources,banks,models)).join('')}</div>
    <details><summary>按职级调整分界</summary>${area('levels','每行填写职级、横轴两项、纵轴两项，用逗号分隔',cuts,5000)}</details>
    <details><summary>九个位置名称</summary><div class="ev-cell-names">${order.map(i=>field('cell'+i,'第 '+(i+1)+' 格',box.cells[i],'required maxlength="100"')).join('')}</div></details>
    <div class="s-tools">${check('names','格内显示姓名',box.showNames)}${check('on','启用',box.on)}${check('granted','对上级开放',box.granted)}</div>
    </div><div id="distribution"></div>`,
    '<button type="button" class="btn" data-preview>预览落位</button>'+(selected?'<button type="button" class="btn" data-copy>另存为新配置</button>':'')+submit('保存配置'),true)
  d.classList.add('ev-config')
  const editor=d.querySelector('.live-form'),panel=d.querySelector('#distribution')
  editor.oninput=()=>{setDirty();panel.replaceChildren()}
  for(const node of editor.querySelectorAll('[data-axis]')){
    const src=node.querySelector('select')
    const syncSource=()=>{node.querySelector('[data-source]').hidden=src.value!=='360'}
    src.onchange=syncSource
    syncSource()
  }
  async function validate(){
    const body=readBox(editor)
    if(!body.name.trim()||body.cells.some(c=>!c.trim()))throw Error('请填写配置名称及九个位置名称')
    if([...editor.querySelectorAll('[type=number]')].some(el=>el.value===''))throw Error('请补全横纵轴的分界值')
    const data=await request(path+'/preview'+query,'POST',body)
    return {body,data}
  }
  watch(d.querySelector('[data-preview]'),async()=>{
    const {body,data}=await validate()
    distribution(panel,body,data);panel.scrollIntoView({block:'nearest'})
  })
  async function persist(copy){
    const {body}=await validate()
    if(body.granted&&body.on&&!confirm('启用后，获准上级可查看所管团队的九宫格。确认保存？'))return
    const create=copy||!selected
    const url=create?path:path+'/'+enc(selected.id)+'?revision='+selected.revision
    const row=await request(url,create?'POST':'PUT',body)
    close()
    location.assign('?page=talent&project='+enc(p.id)+'&id='+enc(row.id))
  }
  if(selected)watch(d.querySelector('[data-copy]'),()=>persist(true))
  save(()=>persist(false))
}

export async function render(ctx){
  const {p,main,projects,action,id}=ctx
  const query='?project='+enc(p.id)
  const [boxes,source,banks,models]=await Promise.all([request(path),request('/talent/sources'+query),request('/banks'),request('/competency-models')])
  const byId=key=>boxes.find(v=>v.id===key)
  const selected=byId(id)||boxes[0]
  const go=key=>anchor('预览','talent',{project:p.id,id:key})
  const rows=boxes.map(box=>[
    '<b>'+e(box.name)+'</b> '+badge('V'+box.revision,'gray'),e(sourceLabel(box.x,source.sources)),e(sourceLabel(box.y,source.sources)),
    e(levels(box).map(([k])=>k).join('、')||'使用默认值'),box.on?badge('已启用','ok'):badge('已停用','gray'),
    box.granted?badge('已授权'):badge('未授权','gray'),
    go(box.id)+b('编辑','editBox',box.id,'subtle')+b('删除','deleteBox',box.id,'subtle ev-danger')
  ])
  action('editBox',key=>editBox(ctx,byId(key),source.sources,banks,models,query))
  action('deleteBox',async key=>{
    const box=byId(key)
    if(!box||!confirm('确认删除「'+box.name+'」的九宫格配置？已导入的数据会保留。'))return
    await request(path+'/'+enc(key)+'?revision='+box.revision,'DELETE')
    location.assign('?page=talent&project='+enc(p.id))
  })
  action('importLog',async key=>{
    const info=await request('/talent/sources'+query+'&log_id='+enc(key))
    modal(ctx,'数值导入明细','<div id="logDetails">'+table(['行号','工号','姓名','分值','说明'],info.rows.map(row=>
      [row.row,e(row.no),e(row.name),e(row.value??'—'),e(row.error||'已导入')]),'暂无明细。','keep')+'</div>')
  })
  action('removeImport',async key=>{
    if(confirm('仅删除本项目的导入明细日志，保留数值和审计记录？')){
      await request('/talent/imports/'+enc(key)+query,'DELETE')
      location.reload()
    }
  })
  const logs=source.logs.length?sec('数值导入记录')+table(['时间','指标','文件','成功 / 失败','操作'],source.logs.map(row=>[
    stamp(row.time),e(row.target),e(row.file),row.ok+' / '+row.fail,b('明细','importLog',row.id,'subtle')+b('删除记录','removeImport',row.id,'subtle')]),'','keep'):''
  let data,error
  if(selected){
    try{data=await request(path+'/'+enc(selected.id)+'/grid'+query)}
    catch(err){if(![409,422,400,403].includes(err.status))throw err;error=err.message}
  }
  ctx.mounted=()=>{
    const host=main.querySelector('[data-upload]')
    host.innerHTML=performanceForm({...ctx,project:p.id,main:host},source.sources)
    if(selected){
      main.querySelectorAll('.ev-box-list tbody tr')[boxes.indexOf(selected)].classList.add('ev-current')
      if(data)distribution(main.querySelector('[data-placement]'),selected,data)
    }
    if(ctx.query.get('action')==='new')main.querySelector('[data-act=editBox][data-arg=""]').click()
  }
  return `<div class="ev-header">${projectPicker(projects,p.id)}
    <div class="s-tools">${link('外部报告归档','archives','',p.id)}${link('数据导入','import','',p.id,'btn')}
    ${b(ico('plus')+' 新建九宫格','editBox','','primary')}</div></div>
    ${sec('九宫格方案 '+count(boxes.length))}
    ${rows.length?table(['方案名称','横轴','纵轴','职级分界','启用状态','对上级开放','操作'],rows,'','keep ev-box-list'):
      emptyBlock('ninebox','暂无九宫格方案','新建方案并选择两项指标后，可预览人员分布。')}
    <div data-placement>${error?note(e(error)):''}</div>
    <div data-upload></div>${logs}`
}
