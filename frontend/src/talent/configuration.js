import * as dom from '../shared/dom.js'
import {request,enc,e,b,date,field,check,area,select,card,tools,link,reload,dataFor,scoped,empty,lines} from '../shared/forms.js'
import {performance} from './performance.js'
import {catalogVersion} from '../shared/api.ts'

const base='/talent/boxes'
const defaultBox={name:'能力与绩效',x:{src:'360',follow:true,scope:'all'},y:{src:'ext',key:'perfCur'},
  cuts:{x:[3.5,4.1],y:[70,85]},cutsByLevel:{},cells:'待改进 合格员工 专业能手 潜力待提升 中坚力量 高绩效骨干 待观察 业务骨干 明星员工'.split(' '),on:true}
function gridView(ctx,box,result){
  const people=result.rows.filter(row=>row.cell!=null)
  const names=box.showNames
  const tiles=[6,7,8,3,4,5,0,1,2].map(i=>{
    const rows=people.filter(row=>row.cell===i)
    return `<div class="card"><h4>${e(box.cells[i])}</h4><b>${rows.length} 人</b>
      <p>${names?rows.map(row=>e(row.name)).join('、'):people.length?(100*rows.length/people.length).toFixed(1)+'%':'—'}</p></div>`
  })
  return card(e(box.name),`<p>横轴 · ${e(result.x)}　纵轴 · ${e(result.y)}</p>
    <p>两项指标均有效的人员才会入格，当前共 ${people.length} 人。</p><div class="matrix">${tiles.join('')}</div>`+
    (names?ctx.grid(['人员','部门','横轴','纵轴','位置'],people.map(r=>[e(r.name),e(r.department),r.x,r.y,e(box.cells[r.cell])])):''))
}
function axis(key,box,projects,sources,banks,models){
  const axis=box[key], prefix=key==='x'?'横轴':'纵轴'
  const types=[['360','360 加权成绩'],...sources.map(s=>[s.key,s.name+' · 满分 '+s.max])]
  const scopes=new Map([['all','全部能力项']])
  for(const bank of banks)for(const q of bank.items.filter(q=>q.kind==='scale')){
    scopes.set('dim:'+q.dimension,'维度 · '+q.dimension)
    if(!scopes.has('code:'+q.id))scopes.set('code:'+q.id,'题号 · '+q.id+' · '+q.dimension)
  }
  return '<div data-axis="'+key+'">'+select(key+'type',prefix+'数据源',types,axis.src==='360'?'360':axis.key)+
    '<div data-source>'+select(key+'pid','项目',[['','跟随当前项目'],...projects.map(p=>[p.id,p.name])],axis.follow?'':axis.pid)+
    select(key+'model','能力模型版本',[['','采用项目题本'],...models.filter(m=>m.active).map(m=>[m.id,m.name+' '+catalogVersion(m)])],axis.modelId)+
    select(key+'scope','分值范围',[...scopes],axis.scope)+'</div>'+
    tools(...box.cuts[key].map((v,i)=>field(key+i,i===0?'低 / 中分界':'中 / 高分界',v,'type="number" step="0.01"')))+'</div>'
}
function readBox(el){
  const data=dataFor(el)
  function readAxis(key){
    const src=data.get(key+'type'), pid=data.get(key+'pid')
    return src==='360'?{src,pid,follow:!pid,scope:data.get(key+'scope'),modelId:data.get(key+'model')}:{src:'ext',key:src}
  }
  const cutsByLevel=Object.create(null)
  for(const line of lines(data.get('levels'))){
    const [level,...nums]=line.split(/[,，]/).map(s=>s.trim())
    if(!level||nums.length!==4||nums.some(n=>!n||!Number.isFinite(Number(n)))||Object.hasOwn(cutsByLevel,level))
      throw new Error('职级分界每行填写职级和四个数字，职级不能重复')
    cutsByLevel[level]={x:nums.slice(0,2).map(Number),y:nums.slice(2).map(Number)}
  }
  return {name:data.get('boxName'),x:readAxis('x'),y:readAxis('y'),cutsByLevel,
    cuts:{x:[+data.get('x0'),+data.get('x1')],y:[+data.get('y0'),+data.get('y1')]},
    cells:Array.from({length:9},(_,i)=>data.get('cell'+i)),showNames:data.has('names'),on:data.has('on'),granted:data.has('granted')}
}
export async function talent(ctx){
  const {action,main,staff,grid}=ctx
  const [projects,boxes]=await Promise.all([request('/projects'),request(base)])
  const {project:p,menu}=scoped(ctx,projects,'talent')
  if(!p)return menu
  const query='?project='+enc(p.id)
  const links=tools(...boxes.map(box=>link(box.name,'talent',box.id,p.id,ctx.id===box.id?'btn primary':'btn')))
  const selected=boxes.find(box=>box.id===ctx.id)
  if(!staff){
    const box=selected||boxes[0]
    return menu+links+(box?gridView(ctx,box,await request(base+'/'+enc(box.id)+'/grid'+query)):empty('暂无已授权的九宫格'))
  }
  const [source,banks,models]=await Promise.all([request('/talent/sources'+query),request('/banks'),request('/competency-models')])
  const box=selected||defaultBox
  const url=selected?base+'/'+enc(box.id)+'?revision='+box.revision:base
  const preview=async body=>request(base+'/preview'+query,'POST',body)
  action('previewBox',async(_,el)=>{
    const body=readBox(el), rows=await preview(body)
    const panel=main.querySelector('#distribution')
    panel.innerHTML=gridView(ctx,body,rows)
    panel.scrollIntoView({block:'start'})
  })
  action('saveBox',async(mode,el)=>{
    const body=readBox(el)
    await preview(body)
    const create=mode==='copy'||!selected
    if(body.granted&&body.on&&!confirm('启用后，获准上级将可以查看所管团队的九宫格。确认保存？'))return
    const row=await request(create?base:url,create?'POST':'PUT',body)
    location.assign('?page=talent&project='+enc(p.id)+'&id='+enc(row.id))
  })
  action('removeBox',async()=>{
    if(!selected||!confirm('确认删除「'+box.name+'」的九宫格配置？已导入的数据将保留。'))return
    await request(url,'DELETE')
    location.assign('?page=talent&project='+enc(p.id))
  })
  action('importLog',async key=>{
    const info=await request('/talent/sources'+query+'&log_id='+enc(key))
    main.querySelector('#logDetails').innerHTML=grid(['行号','工号','姓名','分值','说明'],info.rows.map(row=>
      [row.row,e(row.no),e(row.name),e(row.value??'—'),e(row.error||'已导入')]))
  })
  action('removeImport',async key=>{
    if(confirm('仅删除本项目的导入明细日志，保留数值和审计记录？')){
      await request('/talent/imports/'+enc(key)+query,'DELETE')
      reload()
    }
  })
  ctx.mounted=()=>{
    for(const group of main.querySelectorAll('[data-axis]')){
      const field=group.querySelector('select')
      field.onchange=()=>{group.querySelector('[data-source]').hidden=field.value!=='360'}
      field.onchange()
    }
  }
  let display=''
  if(selected){
    try{display=gridView(ctx,box,await request(base+'/'+enc(selected.id)+'/grid'+query))}
    catch(error){if(![409,422].includes(error.status))throw error; display=dom.alert('warn',e(error.message))}
  }
  const levels=Object.entries(box.cutsByLevel).map(([k,v])=>[k,...v.x,...v.y].join('，')).join('\n')
  const editor=card(selected?'修改配置 · V'+selected.revision:'新建九宫格',
    field('boxName','配置名称',box.name)+'<div class="live-columns">'+
    ['x','y'].map(key=>axis(key,box,projects,source.sources,banks,models)).join('')+'</div>'+
    '<details><summary>按职级调整分界</summary>'+area('levels','每行填写职级、横轴两项、纵轴两项，用逗号分隔',levels,5000)+'</details>'+
    '<details><summary>九个位置名称</summary><div class="matrix">'+[6,7,8,3,4,5,0,1,2].map(i=>field('cell'+i,'第 '+(i+1)+' 格',box.cells[i])).join('')+'</div></details>'+
    tools(check('names','格内显示姓名',box.showNames),check('on','启用',box.on),check('granted','对上级开放',box.granted))+
    tools(b('预览落位','previewBox'),b('保存配置','saveBox','save','primary'),selected?b('另存为新配置','saveBox','copy')+b('删除配置','removeBox'):''))
  return menu+tools(link('新建配置','talent','',p.id,'btn'),link('导入外部报告','archives','',p.id))+links+
    performance(ctxWithProject(ctx,p),source.sources)+
    (source.logs.length?card('数值导入记录',grid(['时间','指标','文件','成功 / 失败','操作'],source.logs.map(row=>[
      date(row.time),e(row.target),e(row.file),row.ok+' / '+row.fail,b('明细','importLog',row.id)+b('删除记录','removeImport',row.id)]))+
      '<div id="logDetails"></div>'):'')+'<div id="distribution">'+display+'</div>'+editor
}
function ctxWithProject(ctx,p){ return {...ctx,project:p.id} }

export {defaultBox,axis,readBox}
