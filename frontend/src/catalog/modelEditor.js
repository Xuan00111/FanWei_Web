import * as dom from '../shared/dom.js'
import {e,ico,sec,request,select,uniq} from '../shared/ui.js'
import {input,area,versionMeta,readMeta,modal,button,submit,template,onUpload,upload} from './common.js'

const columns={category:'能力维度',code:'能力项编码',name:'能力项名称',description:'能力描述',low:'1 分行为',middle:'3 分行为',high:'5 分行为'}
const norm=s=>String(s??'').replace(/\s/g,'')
async function readModel(file){
  const {readSheets}=await import('../shared/workbook.js')
  const list=(await readSheets(file)).filter(s=>s.rows.some(r=>norm(r[0])==='能力维度'))
  if(list.length!==1)throw Error('请提供一张带表头的能力模型表。')
  const {rows,lineNumbers}=list[0]
  const start=rows.findIndex(r=>norm(r[0])==='能力维度')
  if(Object.values(columns).some((c,i)=>norm(c)!==norm(rows[start][i])))throw Error('表头与模板不一致，请按模板保留七列。')
  const entries=rows.slice(start+1).flatMap((r,i)=>{
    if(!r.some(norm))return []
    const item=Object.fromEntries(Object.keys(columns).map((key,j)=>[key,String(r[j]??'').trim()]))
    if(!item.category||!item.code||!item.name)throw Error('第 '+(lineNumbers?.[start+i+1]||start+i+2)+' 行缺少维度、编码或名称。')
    return [item]
  })
  if(!entries.length||entries.length>200)throw Error('只支持 1 至 200 个能力项。')
  return entries
}
function itemForm(row={},open=false){
  const fields=[
    input('category','能力维度 *',row.category,'maxlength="100" list="ct-cats" required'),
    input('code','能力项编码 *',row.code,'maxlength="64" required placeholder="如 C01"'),
    input('name','能力项名称 *',row.name,'required maxlength="100"'),
    input('level','能力层级',row.level,'maxlength="100" list="ct-levels"'),
    input('weight','能力项权重（%）',row.weight,'type="number" min="0" max="100" step="any" placeholder="选填"'),
    `<label class="ct-check"><input type="checkbox" name="active" ${row.active===false?'':'checked'}> 启用此能力项</label>`
  ].join('')
  return `<details class="ct-edit-row" ${open?'open':''}><summary>${e([row.category,row.code,row.name].filter(Boolean).join('　')||'新能力项')}</summary>
    <div class="ct-fields">${fields}</div>${area('description','能力描述',row.description)}
    <div class="ct-fields ct-anchors">${['high','middle','low'].map((k,i)=>area(k,[5,3,1][i]+' 分行为',row[k],500)).join('')}</div>
    <div class="s-tools">${button('上移','data-move="-1"','subtle')}${button('下移','data-move="1"','subtle')}
      ${button('从新版移除','data-move="0"','subtle ct-danger')}</div></details>`
}
function extract(bank){
  const seen=new Map()
  for(const q of bank.items.filter(q=>q.kind==='scale')){
    const k=JSON.stringify([q.category,q.dimension])
    if(!seen.has(k))seen.set(k,{category:q.category,name:q.dimension,code:q.competency_code||'C'+String(seen.size+1).padStart(2,'0'),description:q.benchmark})
  }
  return [...seen.values()]
}
export function editModel(ctx,catalog,source,mode,refresh,focus=''){
  const importing=mode==='import'
  const categories=source?uniq([...(source.categories||[]),...source.items.map(x=>x.category)]):[]
  const meta=source?{...source,version_label:''}:{}
  const banks=catalog.banks.filter(v=>v.items.length)
  const title=importing?'导入能力模型':source?'编辑模型 · 保存为新版本':'新建能力模型'
  const win=modal(ctx,title,
    (importing?`<div class="s-row">${select('importSource','导入方式',[['','新建模型'],...catalog.models.map(x=>[x.id,x.name+' · V'+x.version+' 新版'])])}
      <span class="s-right">${template('model','下载导入模板')}</span></div>`:'')+
    versionMeta('model',meta)+area('description','模型说明',meta.description)+
    (importing?sec('上传能力模型文件')+upload('bModelFile','能力模型文件')+
      '<small>表头顺序　'+e(Object.values(columns).join('、'))+'。导入后可逐项修改，确认保存前不会写入。</small>':
      '<p class="s-help">同名保存将新增版本，已有题本仍引用原版本。能力项权重与测评项目中的评价关系权重分别设置。</p>')+
    `<div class="ct-dims">${input('categories','维度名称（用顿号分隔）',categories.join('、'),'id="modelCategories" placeholder="可以先建空维度并保存为草稿"')}
      ${button(ico('plus')+' 新增维度','data-new-cat')}</div>
      <datalist id="ct-cats"></datalist><datalist id="ct-levels">${(catalog.dictionary.levels||[]).map(t=>'<option value="'+e(t)+'">').join('')}</datalist>
      <div class="ct-dimension-chips"></div>
      ${sec('能力项 <span data-qty></span>',button(ico('plus')+' 新增能力项','data-new-item','subtle'))}
      ${banks.length?`<details class="ct-extract"><summary>从已有题本提取</summary><div class="s-tools">
        ${select('extractBank','题本版本',banks.map(v=>[v.id,v.name+' · V'+v.version]))}${button('提取维度与能力项','data-extract')}</div></details>`:''}
      <div id="bModelItems"></div>`,button('保存为模型草稿','data-draft')+submit(importing?'确认导入':'保存模型新版本'),true)
  const {d,close,save,watch,setDirty}=win
  const $=selector=>d.querySelector(selector),box=$('#bModelItems'),cats=$('#modelCategories')
  const values=()=>cats.value.split(/[、,，]/).map(v=>v.trim()).filter(Boolean)
  const details=()=>[...box.querySelectorAll('details')]
  const value=(el,k)=>el.querySelector('[name='+k+']').value.trim()
  const summary=el=>{el.querySelector('summary').textContent=['category','code','name'].map(k=>value(el,k)).filter(Boolean).join('　')||'新能力项'}
  const sync=()=>{
    $('[data-qty]').textContent=box.children.length+' 项'
    $('#ct-cats').innerHTML=uniq([...values(),...(catalog.dictionary.categories||[])]).map(v=>'<option value="'+e(v)+'">').join('')
    $('.ct-dimension-chips').innerHTML=values().map((v,i)=>button(e(v)+' '+ico('settings'),'data-rename="'+i+'"','sm')).join('')
  }
  function replace(rows,resetCats=true){
    if(resetCats)cats.value=uniq(rows.map(r=>r.category).filter(Boolean)).join('、')
    box.innerHTML=rows.map(row=>itemForm(row,!!focus&&focus===row.code)).join('')
    sync()
  }
  const reveal=el=>{el.open=true;el.scrollIntoView({block:'nearest'})}
  function add(category){
    box.insertAdjacentHTML('beforeend',itemForm({category},true));sync();setDirty()
    reveal(box.lastElementChild)
    box.lastElementChild.querySelector(category?'[name=code]':'[name=category]').focus()
  }
  replace(source?.items||[],false)
  if(mode==='add')add(focus||values()[0]||'')
  if(focus&&mode==='edit')$('details.ct-edit-row[open]')?.scrollIntoView({block:'start'})
  d.addEventListener('input',ev=>{
    setDirty()
    const el=ev.target.closest('.ct-edit-row')
    if(el)summary(el)
    if(ev.target===cats)sync()
  })
  $('[data-new-item]').onclick=()=>add(values()[0]||'')
  const rename=(n=-1)=>{
    const list=values(),previous=list[n]
    const form=modal(ctx,n<0?'新增能力维度':'修改能力维度',
      input('dimensionTitle','维度名称 *',previous,'maxlength="100" required')+
      '<p class="s-help">'+(n<0?'新增维度后可添加能力项，也可先保存为草稿。':'关联能力项会同步更新，保存后生成新的模型版本。')+'</p>',submit('应用到编辑稿'))
    const title=form.d.querySelector('input')
    title.select()
    title.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing)form.d.querySelector('[data-save]').click()}
    form.save(()=>{
      const next=title.value.trim()
      if(next===previous){form.close();return}
      if(!next||list.includes(next)||/[、,，]/.test(next))throw Error('请填写不重复的维度名称，名称中不能有逗号或顿号。')
      if(n<0)list.push(next)
      else{
        list[n]=next
        for(const el of details())if(value(el,'category')===previous){el.querySelector('[name=category]').value=next;summary(el)}
      }
      cats.value=list.join('、');sync();setDirty();form.close()
      if(n<0&&mode==='category')add(next)
    })
  }
  $('[data-new-cat]').onclick=()=>rename()
  d.addEventListener('click',ev=>{
    const renameBtn=ev.target.closest('[data-rename]')
    if(renameBtn)rename(Number(renameBtn.dataset.rename))
    const btn=ev.target.closest('[data-move]')
    if(!btn)return
    const item=btn.closest('details'),move=Number(btn.dataset.move)
    if(!move){if(!confirm('从当前编辑版本移除该能力项？'))return;item.remove()}
    if(move<0&&item.previousElementSibling)item.previousElementSibling.before(item)
    if(move>0&&item.nextElementSibling)item.nextElementSibling.after(item)
    sync();setDirty()
  })
  if(mode==='category')rename(categories.indexOf(focus))
  const install=items=>{
    if(box.children.length&&!confirm('替换当前编辑区的能力项？'))return false
    replace(items);setDirty()
  }
  if(banks.length)$('[data-extract]').onclick=()=>install(extract(banks.find(v=>v.id===$('[name=extractBank]').value)))
  if(importing){
    $('[name=importSource]').onchange=ev=>{
      const m=catalog.models.find(v=>v.id===ev.target.value)
      $('#bModelName').value=m?.name||'';$('#bAudience').value=m?.audience||''
      $('textarea[name=description]').value=m?.description||''
    }
    onUpload(d,async file=>{
      const items=await readModel(file)
      return ()=>{
        if(install(items)===false)return false
        if(!$('#bModelName').value)$('#bModelName').value=file.name.replace(/\.[^.]+$/,'').slice(0,100)
      }
    })
  }
  async function persist(draft){
    if(importing&&d.dataset.upload!=='ready')throw Error('请先选择有效的模型文件，等读取完成后再保存。')
    const meta=readMeta(d),codes=new Set(),names=new Set()
    const items=details().map((el,i)=>{
      const item=Object.fromEntries([...el.querySelectorAll('input,textarea')].map(t=>[t.name,t.type==='checkbox'?t.checked:t.value.trim()]))
      const pair=JSON.stringify([item.category,item.name])
      function fail(msg){reveal(el);throw Error('第 '+(i+1)+' 项 · '+msg)}
      if(!item.name||!item.category||!item.code)fail('请补全维度、编码和能力项名称。')
      if(!/^[A-Za-z0-9_-]{1,64}$/.test(item.code))fail('编码只允许字母、数字、下划线和短横线。')
      if(codes.has(item.code)||names.has(pair))fail('编码或同维度下的名称重复。')
      if(el.querySelector(':invalid'))fail('请检查能力项字段和权重范围。')
      codes.add(item.code);names.add(pair);item.weight=item.weight===''?null:Number(item.weight)
      return item
    })
    const list=values()
    if(list.length!==new Set(list).size)throw Error('维度名称不能重复。')
    if(!draft&&(!items.length||list.some(k=>!items.some(v=>v.category===k))))throw Error('完整模型的每个维度都要有能力项，未补齐可先保存草稿。')
    if(importing&&!items.length)throw Error('请先选择有效的模型文件。')
    if(!confirm('确认保存「'+meta.name+'」'+(draft?'草稿':'新版本')+'，共 '+items.length+' 个能力项？'))return
    const result=await request('/competency-models','POST',{...meta,draft,items,description:$('textarea[name=description]').value.trim(),categories:uniq([...list,...items.map(i=>i.category)])})
    close();await refresh(result.id);dom.toast('已保存能力模型 V'+result.version)
  }
  save(()=>persist(false))
  watch($('[data-draft]'),()=>persist(true))
}
