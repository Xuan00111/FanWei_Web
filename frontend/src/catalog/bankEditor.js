import * as dom from '../shared/dom.js'
import {e,ico,sec,select,field,request} from '../shared/ui.js'
import {frequencyLabels,parseTemplate,checkPilot,pilotDimensions,dimensionSummary} from './bankTemplate.js'
import {versionMeta,readMeta,modal,input,button,area,submit,upload,template,onUpload,available,label} from './common.js'
import {preview} from './preview.js'

const options=Object.fromEntries(frequencyLabels.map((v,i)=>[String(i+1),v]))
const names={scale:'量表题',text:'开放题'}
const key=q=>q.category+' / '+q.name
const binding=(m,q)=>m?.items.find(v=>v.active!==false&&v.category===q.category&&v.name===q.dimension)
const enabled=m=>(m?.items||[]).filter(v=>v.active!==false)
const asQuestion=q=>({...structuredClone(q),include:true,required:true,options:{...options},role_prompts:{},max_chars:q.max_chars||2000})

export function editBank(ctx,{models},source,modelId,refresh,index){
  const importing=!source
  const init=source?{...source,version_label:''}:{}
  let items=(source?.items||[]).map(asQuestion)
  let model=models.find(m=>m.id===modelId)
  const title=importing?'导入题本':'编辑题目 · 保存为新版本'
  const win=modal(ctx,title,
    sec('关联能力模型',template('questions','下载题本模板'))+
    `<div class="s-row ct-bind">${select('binding','关联能力模型',[['','暂不绑定模型'],...models.map(v=>[v.id,label(v)+(available(v)?'':'（不可用）')])],modelId)}
    <span data-model-info></span></div>${sec('题本信息')}${versionMeta('bank',init)}
    <p class="s-help">新版本采用通用题干、五级频率选项，所有题目必答。原版本及其已发布项目不变。保存后需核对并发布，才能用于新项目。</p>
    ${importing?sec('上传题本文件（可选）')+upload('bankFile','题本文件')+
      '<small>表头依次为题号、一级维度、二级维度、子维度、子维度定义、题目陈述和五个评分锚点。</small>':''}
    <div id="bankNotes"></div>${sec('题目维护',button(ico('plus')+' 量表题','data-add="scale"','subtle')+button(ico('plus')+' 开放题','data-add="text"','subtle'))}
    <div id="bankGroups"></div><div class="s-tools ct-pilot"><label><input type="checkbox" id="pilotCheck" ${source?.pilot?'checked':''}> 核对一期 85 题清单</label>
      ${button('按一期维度选题','data-pilot','subtle')}<span id="bankCheckResult"></span></div>
    <div id="bankItems"></div>`,
    button('预览所选题目','data-preview','subtle')+button('保存草稿','data-draft')+submit(importing?'确认导入':'保存为新版本'),true)
  const {d,report,watch,save,close,setDirty}=win,$=s=>d.querySelector(s)
  const list=$('#bankItems'),pilot=$('#pilotCheck'),group=$('#bankGroups')
  const selected=()=>items.filter(q=>q.include)
  const showModel=()=>{
    $('[data-model-info]').innerHTML=model?e((model.audience||'通用')+' · '+enabled(model).length+' 个可用能力项'):''
  }
  const renderGroups=()=>{
    const dimensions=[...new Set(items.map(q=>q.dimension))]
    group.innerHTML=dimensions.length?`<details><summary>按维度选择题目 · ${dimensions.length} 个维度</summary>
      <div class="ct-checks">${dimensions.map(t=>`<label><input type="checkbox" value="${e(t)}" ${items.some(q=>q.dimension===t&&q.include)?'checked':''}> ${e(t||'待填写')}（${items.filter(q=>q.dimension===t).length}）</label>`).join('')}</div></details>`:''
    summaries()
  }
  function summaries(){
    const chosen=selected(),miss=model?chosen.filter(q=>q.kind==='scale'&&!binding(model,q)).length:0
    $('#bankCheckResult').textContent='已选 '+chosen.length+' / '+items.length+' 题'+(miss?'　'+miss+' 题待匹配':'')
    $('#bankCheckResult').title=dimensionSummary(chosen)
  }
  function question(q,i){
    const text=q.kind==='text',matched=binding(model,q)
    const mapping=!text&&model?field('能力项 *',select('code','选择绑定能力项',[['','请选择能力项'],...enabled(model).map(v=>[v.code,v.code+' · '+key(v)])],matched?.code)):''
    const labels=frequencyLabels.map((v,i)=>'<span><b>'+Number(i+1)+'</b> '+e(v)+'</span>').join('')
    return `<details class="ct-edit-row" data-index="${i}"><summary></summary>
      <div class="ct-fields">${input('id','题号 *',q.id,'maxlength="64" required')}
      <label class="s-field">题型<select class="bankKind" name="kind">${Object.entries(names).map(([v,t])=>`<option value="${v}" ${q.kind===v?'selected':''}>${t}</option>`).join('')}</select></label>
      ${text?input('max_chars','字数上限',q.max_chars,'type="number" min="1" max="2000" required'):mapping}
      ${input('category','一级维度',q.category,'maxlength="100" '+(mapping?'readonly':''))}
      ${input('dimension','二级维度 *',q.dimension,'maxlength="100" required '+(mapping?'readonly':''))}
      ${input('subdimension','子维度',q.subdimension,'maxlength="100"')}</div>
      ${area('prompt','题目陈述 *',q.prompt,600)}
      ${text?'':`<div class="ct-frequencies">${labels}</div><div class="ct-fields ct-pair">${area('definition','子维度定义',q.definition)}${area('benchmark','达标参照',q.benchmark)}</div>`}
      <div class="s-tools">${button('上移','data-move="-1"','subtle')}${button('下移','data-move="1"','subtle')}${button('移除','data-move="0"','subtle ct-danger')}</div></details>`
  }
  function summary(el,q,i){
    el.querySelector('summary').textContent=(i+1)+'. '+q.id+'　'+(q.dimension||names[q.kind])+'　'+(q.prompt||'待填写')
    el.classList.toggle('ct-omitted',!q.include)
    el.classList.toggle('ct-unbound',!!model&&q.kind==='scale'&&!binding(model,q))
  }
  function reveal(i){
    const el=list.children[i]
    if(el){el.open=true;el.scrollIntoView({block:'start'})}
  }
  function render(i){
    showModel();renderGroups()
    if(importing)$('[data-save]').textContent=items.length&&!d.dataset.upload?'保存为新版本':'确认导入'
    list.innerHTML=items.map(question).join('')||'<p class="s-help">可导入文件或手动添加量表题和开放题。</p>'
    items.forEach((q,n)=>summary(list.children[n],q,n))
    if(i!=null)reveal(i)
  }
  function updateModel(){
    model=models.find(m=>m.id===$('[name=binding]').value)
    render()
  }
  function append(kind){
    const text=kind==='text',prefix=text?'O':'Q'
    let n=1
    while(items.some(q=>q.id===prefix+n))n++
    const v=enabled(model)[0]
    items.push(asQuestion({id:prefix+n,kind,prompt:'',category:text?'':v?.category||'',dimension:text?'开放题':v?.name||''}))
    render(items.length-1);setDirty()
  }
  render(index)
  if(importing)onUpload(d,async file=>{
    const {readSheets}=await import('../shared/workbook.js')
    const parsed=parseTemplate(await readSheets(file))
    if(parsed.errors.length)throw Error(parsed.errors.slice(0,6).join('；'))
    return ()=>{
      if(items.length&&!confirm('替换已载入的题目？'))return false
      items=parsed.items.map(asQuestion)
      $('#bankNotes').innerHTML=parsed.warnings.map(v=>`<label class="s-help"><input type="checkbox"> ${e(v)} 我已核对</label>`).join('')
      if(!$('#bankName').value)$('#bankName').value=file.name.replace(/\.[^.]+$/,'').slice(0,100)
      render();setDirty();report('')
    }
  })
  d.addEventListener('input',ev=>{
    const t=ev.target
    if(t.type==='file')return
    setDirty()
    const el=t.closest('.ct-edit-row')
    if(!el||t.tagName==='SELECT')return
    const i=Number(el.dataset.index),q=items[i]
    q[t.name]=t.type==='number'?Number(t.value):t.value.trim()
    summary(el,q,i);summaries()
  })
  d.addEventListener('change',ev=>{
    const t=ev.target
    if(t.name==='binding')return updateModel()
    if(t.closest('#bankGroups')){
      items.forEach((q,i)=>{if(q.dimension===t.value){q.include=t.checked;summary(list.children[i],q,i)}})
      summaries();return
    }
    const el=t.closest('.ct-edit-row')
    if(!el)return
    const i=Number(el.dataset.index),q=items[i]
    if(t.name==='kind'){
      q.kind=t.value
      if(!q.dimension&&q.kind==='text')q.dimension='开放题'
    }else if(t.name==='code'){
      const v=enabled(model).find(item=>item.code===t.value)
      q.category=v?.category||'';q.dimension=v?.name||''
    }else if(t.name==='dimension'){renderGroups();return}
    else return
    list.children[i].outerHTML=question(q,i)
    summary(list.children[i],q,i);list.children[i].open=true;renderGroups()
  })
  d.addEventListener('click',ev=>{
    const btn=ev.target.closest('button')
    if(!btn)return
    if(btn.dataset.add)append(btn.dataset.add)
    if(btn.dataset.move!=null){
      const i=Number(btn.closest('[data-index]').dataset.index),move=Number(btn.dataset.move)
      if(i+move<0||i+move>=items.length||(!move&&!confirm('移除第 '+(i+1)+' 题？')))return
      const [q]=items.splice(i,1)
      if(move)items.splice(i+move,0,q)
      setDirty();render(Math.min(items.length-1,i+move))
    }
  })
  $('[data-pilot]').onclick=()=>{
    const dims=new Set(pilotDimensions.map(([k])=>k))
    for(const q of items)q.include=dims.has(q.dimension)
    pilot.checked=true;setDirty();render()
  }
  function serialize(draft=false){
    if(d.dataset.upload==='pending')throw Error('题本文件正在读取，请稍候。')
    if(d.dataset.upload==='error')throw Error('题本文件读取失败，请重新选择有效的文件。')
    if(importing&&!items.length)throw Error('请上传题本文件或手动添加量表题。')
    const codes=new Set(),prompts=new Set()
    if(model&&!available(model))throw Error('该模型版本不可用，请选择已启用的能力模型。')
    const data=[]
    for(const [i,q] of items.entries()){
      if(!q.include)continue
      function fail(message){reveal(i);throw Error('第 '+(i+1)+' 题 · '+message)}
      if(!/^[A-Za-z0-9_-]{1,64}$/.test(q.id)||codes.has(q.id))fail('题号重复或格式不正确。')
      const normalized=q.prompt.replace(/\s+/g,'')
      if(!normalized||prompts.has(normalized))fail('请填写不重复的题目陈述。')
      if(!q.dimension)fail('请填写二级维度或选择能力项。')
      const item={id:q.id,kind:q.kind,dimension:q.dimension,prompt:q.prompt,required:true,category:q.category||'',
        definition:q.definition||'',subdimension:q.subdimension||'',benchmark:q.benchmark||'',role_prompts:{}}
      if(q.kind==='scale'){
        item.options={...options}
        if(model){
          const v=binding(model,q)
          if(!v)fail('请核对维度，并选择该模型的在用能力项。')
          item.model_id=model.id;item.competency_code=v.code
        }
      }else{
        if(!Number.isInteger(q.max_chars)||q.max_chars<1||q.max_chars>2000)fail('字数上限应在 1 至 2000 之间。')
        item.max_chars=q.max_chars
      }
      data.push(item);codes.add(q.id);prompts.add(normalized)
    }
    if(draft&&!items.length&&!importing)return []
    if(!data.some(q=>q.kind==='scale')||data.length>200)throw Error('必须包含量表题，且总数不能超过 200 题。')
    if($('#bankNotes input:not(:checked)'))throw Error('请核对题数差异。')
    if(pilot.checked){
      const errors=checkPilot(data)
      if(errors.length)throw Error('一期清单有 '+errors.length+' 项差异。'+errors.slice(0,4).join('；'))
    }
    return data
  }
  $('[data-preview]').onclick=()=>{
    try{preview(ctx,{name:$('#bankName').value||'未命名题本',version_label:'编辑中',items:serialize()},model)}
    catch(err){report(err.message)}
  }
  async function persist(draft){
    const meta=readMeta(d),data=serialize(draft)
    const note=data.length?'共 '+data.length+' 题，全部必答。':'空草稿仅保存题本名称、版本和适用对象。添加量表题后才能绑定模型。'
    if(!confirm('确认保存「'+meta.name+'」'+(draft?'草稿':'新版本')+'？'+note))return
    const result=await request('/banks','POST',{...meta,staged:true,draft,pilot:data.length>0&&pilot.checked,unified:true,items:data})
    close();await refresh(result.id);dom.toast('已保存 '+result.name+' V'+result.version)
  }
  save(()=>persist(false))
  watch($('[data-draft]'),()=>persist(true))
}
