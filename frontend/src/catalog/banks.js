import * as dom from '../shared/dom.js'
import {e,b,ico,request,enc,badge,empty,select,table,day,tab,sec} from '../shared/ui.js'
import {search,has,ver,label,template,available,state,modal,button,submit,availabilityButton,attachVersionActions} from './common.js'
import {editBank} from './bankEditor.js'
import {preview} from './preview.js'

const modelLink=(m,code='')=>'?'+new URLSearchParams({page:'model',id:m.id,...(code?{code}:{})})
const status=v=>v.draft?'draft':v.active===false?'off':v.published?'published':'pending'
const modelKey=v=>v.model?.id||'unbound'
const byVersion=(a,b)=>b.version-a.version
const kind=q=>q.kind==='text'?'开放题':'量表题'

export function renderPage(ctx,catalog){
  const {models,banks,projects}=catalog,{main,query,action}=ctx
  const $=s=>main.querySelector(s)
  const get=id=>banks.find(v=>v.id===id)
  const forBank=v=>models.find(m=>m.id===v.model?.id)
  const references=v=>projects.filter(p=>p.bank_id===v.id)
  const filter={term:'',model:query.get('model')||'',status:''}
  let selected=get(ctx.id),code=query.get('code')||'',questionTerm='',showing=!!selected
  if(!models.some(m=>m.id===filter.model)&&filter.model!=='unbound')filter.model=''
  const matching=v=>!filter.model||modelKey(v)===filter.model
  const matchesFilters=v=>matching(v)&&(!filter.status||status(v)===filter.status)&&has(filter.term,label(v),v.audience,'V'+v.version)
  const edition=v=>e(label(v))+' · 第 '+v.version+' 版'
  const canPublish=v=>!v.published&&available(v)&&(!v.model||available(v.model))
  const publish=v=>canPublish(v)?b('发布','publishBank',v.id,'sm primary'):''
  const editor=(v,mid,upload=false,i)=>editBank(ctx,catalog,v,mid,upload,refresh,i)
  const edit=(v,i=0)=>editor(v,v.model?.id||'',false,i)
  function updateUrl(){
    const q=new URLSearchParams({page:'qbank'})
    if(filter.model)q.set('model',filter.model)
    if(showing&&selected){q.set('id',selected.id);if(code)q.set('code',code)}
    history.replaceState(null,'','?'+q)
  }
  async function refresh(id){
    const next=await request('/banks')
    banks.splice(0,banks.length,...next)
    selected=get(id||selected?.id)
    if(!selected)showing=false
    else if(!matching(selected))filter.model=''
    filter.term=filter.status=questionTerm=code=''
    draw()
    if(!showing&&selected){
      const row=[...main.querySelectorAll('[data-act=viewBank]')].find(el=>el.dataset.arg===selected.id)?.closest('tr')
      row?.classList.add('ct-updated');row?.scrollIntoView({block:'nearest'})
    }
  }
  function bankRow(v){
    const refs=references(v),n=v.items.length,scale=v.items.filter(q=>q.kind==='scale').length
    return [
      `<a class="ct-bank-title" href="?page=qbank&amp;id=${enc(v.id)}" data-act="viewBank" data-arg="${e(v.id)}" title="查看题目 · ${e(label(v))}">${e(v.name)}</a>${refs.length?b(ico('project')+' '+refs.length+' 个项目引用','bankProjects',v.id,'subtle ct-refs'):''}`,
      ver(v),`<div class="s-tools">${state(v)}${v.draft?'':v.published?'<small>已发布</small>':badge('待发布','warn')}</div>`,
      `<b>${n}</b> <small title="量表题 + 开放题">${scale} + ${n-scale}</small>`,e(v.audience||'通用'),day(v.created_at),
      `<div class="ct-bank-actions" role="group" aria-label="${e(label(v))} 操作">
        <span>${n?b('预览','previewBank',v.id,'sm'):''}
          ${b(v.draft?'继续编辑':'复制为新版本','copyBank',v.id,'sm')}</span>
        <span>${publish(v)}${availabilityButton(v,'bank')}
          ${b('删除','deleteBank',v.id,'sm ct-danger',' title="删除题本版本 · '+e(label(v))+'"')}</span>
      </div>`]
  }
  function drawList(){
    const filtered=banks.filter(matchesFilters)
    const groups=models.filter(m=>!filter.model||filter.model===m.id).map(m=>({model:m,versions:filtered.filter(v=>modelKey(v)===m.id)}))
    if(!filter.model||filter.model==='unbound')groups.push({versions:filtered.filter(v=>!v.model)})
    const visible=groups.filter(g=>g.versions.length||(!filter.term&&!filter.status&&(g.model||!models.length||filter.model==='unbound')))
    $('[data-quantity]').textContent=visible.filter(g=>g.model).length+' 个模型版本 · '+filtered.length+' 个题本版本'
    $('#bankVersions').innerHTML=visible.map(({model:m,versions})=>{
      const title=m?`<a href="${e(modelLink(m))}">${e(m.name)}</a> <small>${ver(m)}</small>　${state(m)}`:'未绑定模型'
      const tools=!m||available(m)?b(ico('import')+' 导入题本','importBank',m?.id||'','sm')+b(ico('plus')+' 新建题本版本','newBank',m?.id||'','sm primary'):''
      return '<section class="ct-group">'+sec(title+' <small>'+versions.length+' 个版本</small>',tools)+
        table(['题本名称','版本','状态','题目数','适用对象','创建时间','操作'],versions.sort(byVersion).map(bankRow),'此模型版本还没有关联题本。','keep ct-versions')+'</section>'
    }).join('')||empty('没有符合条件的题本。')
  }
  function drawQuestions(){
    const v=selected,m=forBank(v)
    const rows=v.items.flatMap((q,i)=>{
      if((code&&q.competency_code!==code)||!has(questionTerm,q.id,q.prompt,q.dimension,q.category,q.competency_code))return []
      const anchor=m&&q.competency_code?`<a href="${e(modelLink(m,q.competency_code))}">${e(q.competency_code)} · ${e(q.dimension)}</a>`:e(q.dimension)
      return [[e(q.id),kind(q),anchor,e(q.prompt),`<div class="s-tools ct-operations">${b('预览','tryQuestion',i,'sm')}${b('编辑','editQuestion',i,'sm')}</div>`]]
    })
    $('[data-matches]').textContent=rows.length+' / '+v.items.length+' 题'
    $('[data-questions-list]').innerHTML=table(['题号','题型','能力项 / 维度','题目陈述','操作'],rows,'未找到题目。','keep ct-items')
  }
  function details(){
    const v=selected,m=forBank(v)
    if(!v.items.some(q=>q.competency_code===code))code=''
    const codes=new Map(v.items.filter(q=>q.competency_code).map(q=>[q.competency_code,q.competency_code+' · '+q.dimension]))
    return `<div class="s-row">${select('bank','当前题本版本',banks.map(x=>[x.id,label(x)+' · 第 '+x.version+' 版']),v.id)}
      ${state(v)}${v.draft?'':v.published?'已发布':'待发布'}${m?`<a href="${e(modelLink(m))}">${e(label(m))}</a>`:'未绑定模型'}
      <div class="s-tools s-right">${publish(v)}${v.items.length?b('预览题本','previewBank',v.id):''}
      ${b(v.draft?'继续编辑':'复制为新版本','copyBank',v.id,'primary')}</div></div>
      <div class="s-tools ct-filters">${search('questionTerm','搜索题号、题干、能力项',questionTerm)}
        ${codes.size?select('code','能力项',[['','全部能力项'],...codes],code):''}${b('重置','clearQuestions','','subtle')}<small class="s-right" data-matches></small></div>
      <div data-questions-list></div><p class="s-help">编辑题目将保存为新版本。已发布项目沿用原题本。</p>`
  }
  function draw(){
    if(showing&&!selected)selected=banks.find(matching)
    if(!selected)showing=false
    main.innerHTML=`<div class="s-tabs ct-tabs">${tab('题本列表','list',!showing)}${tab('题目维护','items',showing)}
      <div class="s-tools s-right">${template('questions','下载题本模板')}<a href="?page=model">${ico('model')} 能力模型</a>
      <a href="?page=projects">${ico('back')} 返回项目</a></div></div>`+
      (showing?details():`<div class="s-tools ct-filters">${search('term','搜索题本名称、版本或适用对象',filter.term)}
      ${select('model','能力模型',[['','全部能力模型'],...models.map(m=>[m.id,label(m)]),['unbound','未绑定模型']],filter.model)}
      ${select('status','题本状态',[['','全部状态'],['published','已发布'],['pending','待发布'],['draft','草稿'],['off','已停用']],filter.status)}
      ${b('重置','clearBanks','','subtle')}<small class="s-right" data-quantity></small></div><div id="bankVersions"></div>
      <p class="s-help">题目数按量表题和开放题分别统计。已发布项目沿用原版本。
        ${models.length&&!banks.some(v=>!v.model)&&filter.model!=='unbound'?b('导入未绑定题本','importBank','','subtle')+'　'+b('新建未绑定题本','newBank','','subtle'):''}</p>`)
    if(showing)drawQuestions()
    else drawList()
    updateUrl()
  }
  function view(v){
    if(!v){dom.toast('当前列表没有题本，请调整筛选条件或新建题本。');return}
    if(!matchesFilters(v))filter.model=filter.status=filter.term=''
    selected=v;showing=true;code=questionTerm='';draw()
  }
  function bind(m){
    const {d,close,save}=modal(ctx,'绑定题本',`<h3>${e(label(m))}</h3>
      <p class="s-help">从已有题本复制新版本，按维度和能力项名称匹配。原有题本和项目保持不变。</p>
      ${select('source','复制来源',[['','选择已有题本'],...banks.filter(v=>v.items.length).map(v=>[v.id,label(v)])])}`,
      button('导入题本','data-import')+button('新建题本版本','data-create')+submit('复制并核对'))
    d.querySelector('[data-import]').onclick=()=>{close();editor(null,m.id,true)}
    d.querySelector('[data-create]').onclick=()=>{close();editor(null,m.id)}
    save(()=>{
      const source=get(d.querySelector('select').value)
      if(!source)throw Error('请选择要复制的题本。')
      close();editor(source,m.id,false,0)
    })
  }
  main.addEventListener('click',ev=>{
    const t=ev.target.closest('[data-tab]')
    if(!t)return
    if(t.dataset.tab==='list'){showing=false;draw()}
    else view(selected&&matchesFilters(selected)?selected:banks.find(matchesFilters))
  })
  main.addEventListener('input',({target:t})=>{
    if(t.name==='bank')return view(get(t.value))
    if(t.name==='code'||t.name==='questionTerm'){
      if(t.name==='code')code=t.value
      else questionTerm=t.value
      drawQuestions();updateUrl()
    }else if(Object.hasOwn(filter,t.name)){
      filter[t.name]=t.value;drawList();updateUrl()
    }
  })
  action('clearBanks',()=>{filter.model=filter.term=filter.status='';draw()})
  action('clearQuestions',()=>{code=questionTerm='';draw()})
  action('viewBank',id=>view(get(id)))
  action('previewBank',id=>preview(ctx,get(id),forBank(get(id))))
  action('tryQuestion',i=>preview(ctx,selected,forBank(selected),Number(i)))
  action('editQuestion',i=>edit(selected,Number(i)))
  action('newBank',mid=>editor(null,mid))
  action('importBank',mid=>editor(null,mid,true))
  action('copyBank',id=>edit(get(id)))
  action('bankProjects',id=>{
    const v=get(id)
    modal(ctx,'引用项目','<h3>'+edition(v)+'</h3>'+references(v).map(p=>`<p><a href="?page=projects&amp;project=${enc(p.id)}">${e(p.name)}</a></p>`).join(''))
  })
  action('publishBank',async id=>{
    const v=get(id)
    if(!canPublish(v)||!confirm('确认发布「'+label(v)+'」？共 '+v.items.length+' 题。发布后可用于新项目。'))return
    await request('/banks/'+enc(id)+'/publish','POST')
    await refresh(id);dom.toast('题本已发布')
  })
  attachVersionActions(ctx,'bank',banks,refresh)
  ctx.mounted=()=>{
    draw()
    const m=models.find(v=>v.id===filter.model)
    if(query.get('action')==='bind'&&m&&available(m))bind(m)
  }
  return ''
}
