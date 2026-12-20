import {e,b,ico,request,sec,badge,empty,count,uniq,day,table} from '../shared/ui.js'
import {template,search,has,ver,state,menus,modal,availabilityButton,attachVersionActions,available,label,prioritizeProjectModel} from './common.js'
import {editModel} from './modelEditor.js'

const categories=m=>uniq([...(m.categories||[]),...m.items.map(v=>v.category)])
const bankUrl=(m,id='',code='')=>'?'+new URLSearchParams({page:'qbank',model:m.id,...(id?{id}:{}),...(code?{code}:{})})
export function renderPage(ctx,catalog){
  const {action,main,query}=ctx,{models,banks}=catalog
  const get=s=>main.querySelector(s)
  let id=ctx.id||query.get('model'),code=query.get('code'),term=''
  const current=()=>models.find(m=>m.id===id)||models[0]
  const linked=m=>banks.filter(v=>v.model?.id===m.id)
  const choose=(mid,initial)=>{
    const m=models.find(v=>v.id===mid)||models[0]
    id=m?.id||'';code=m?.items.find(item=>item.code===initial)?.code||m?.items[0]?.code;term=''
    history.replaceState(null,'','?'+new URLSearchParams({page:'model',...(id?{id}:{}),...(code?{code}:{})}))
    draw()
  }
  async function refresh(mid=id){
    const [newModels,newBanks]=await Promise.all([request('/competency-models'),request('/banks')])
    prioritizeProjectModel(newModels,newBanks,catalog.projects)
    models.splice(0,models.length,...newModels);banks.splice(0,banks.length,...newBanks)
    choose(mid,code)
  }
  function structure(){
    const m=current(),names=categories(m)
    const tree=names.map((name,i)=>{
      const items=m.items.filter(v=>v.category===name&&has(term,v.category,v.code,v.name))
      if(!items.length&&!has(term,name))return ''
      return `<section><div class="ct-branch"><button type="button" data-fold aria-expanded="true">${ico('down')} <b>${e(name)}</b>${count(items.length)}</button>
        ${b(ico('settings'),'editDimension',i,'subtle',' aria-label="编辑维度 '+e(name)+'"')}${b(ico('plus')+' 新增能力项','newCompetency',i,'subtle')}</div>
        <div class="ct-leaves">${items.map(v=>`<button type="button" data-act="viewCompetency" data-arg="${e(v.code)}" aria-pressed="${v.code===code}">
          <span>${e(v.code)}</span><b>${e(v.name)}</b>${v.active===false?badge('停用','gray'):''}${ico('right')}</button>`).join('')||'<small>该维度还没有能力项</small>'}</div></section>`
    }).join('')
    get('[data-structure]').innerHTML=tree||empty(term?'未找到对应能力项。':'可以从新增维度开始。')
  }
  function description(){
    const m=current(),v=m.items.find(v=>v.code===code)
    if(!v){get('[data-item]').innerHTML=empty('选择能力项，查看行为锚定和关联题目。');return}
    const books=linked(m).map(q=>({book:q,items:q.items.filter(t=>t.competency_code===code&&t.model_id===m.id)})).filter(x=>x.items.length)
    const pairs=[['所属维度',v.category],['能力项权重',v.weight!=null?v.weight+'%':'未设置'],['能力层级',v.level],['适用序列',m.audience]]
    get('[data-item]').innerHTML=sec(e(v.name)+'　'+badge(v.code),b('编辑能力项','editCompetency',v.code,'subtle'))+
      `<dl class="ct-data"><dt>能力描述</dt><dd>${e(v.description||'未填写')}</dd>${pairs.map(([k,value])=>'<dt>'+k+'</dt><dd>'+e(value||'未设置')+'</dd>').join('')}</dl>
      <h3>行为锚定（BARS）</h3><div class="ct-bars">${['high','middle','low'].map((k,i)=>`<div><b>${[5,3,1][i]} 分</b><span>${e(v[k]||'未填写')}</span></div>`).join('')}</div>
      <div class="s-row ct-related"><h3>关联题目 ${count(books.reduce((n,g)=>n+g.items.length,0))}</h3>
        <a class="s-right" href="${e(bankUrl(m))}">${ico('qbank')} 题本管理</a></div>
      ${books.map(({book,items},i)=>`<details class="ct-book" ${i===0?'open':''}><summary>${ico('qbank')} ${e(label(book))}　${state(book)} <span>${items.length} 道 ${ico('down')}</span></summary>
        ${items.map(q=>`<div><small>${e(q.id)}</small><a href="${e(bankUrl(m,book.id,code))}">${e(q.prompt)}</a></div>`).join('')}</details>`).join('')||empty('此版本暂无关联题目。')}`
  }
  function draw(){
    const m=current()
    const list=new Map()
    for(const row of models){
      const old=list.get(row.name)
      if(!old||old.version<row.version)list.set(row.name,row)
    }
    if(m)list.set(m.name,m)
    main.innerHTML=`<div class="s-row ct-page-title"><h2>已配置的能力模型 ${count(list.size)}</h2>${b('刷新','reloadCatalog','','subtle')}
      <div class="s-tools s-right">${template('model','下载导入模板')}${b(ico('import')+' 导入能力模型','importModel')}${b(ico('plus')+' 新建能力模型','newModel','','primary')}</div></div>`+
      (m?`<div class="ct-models">${[...list.values()].map(v=>`<button type="button" class="ct-card" aria-pressed="${v.id===m.id}" data-act="chooseModel" data-arg="${e(v.id)}">
        <span class="s-row"><b>${e(v.name)}</b>${state(v)}</span><span title="${e(v.description||v.audience)}">${e(v.description||v.audience||'未填写说明')}</span>
        <span>${ver(v)}　│　${categories(v).length} 个维度　${v.items.length} 个能力项　${linked(v).length} 个题本</span>${v.id===m.id?ico('check'):''}</button>`).join('')}</div>
        <div class="s-row ct-revisions"><label>${ico('audit')} 版本记录 <select id="bModels" aria-label="能力模型版本">${models.filter(v=>v.name===m.name).sort((a,b)=>b.version-a.version).map(v=>
          `<option value="${e(v.id)}" ${v.id===m.id?'selected':''}>${ver(v)} · 第 ${v.version} 版${v.draft?'（草稿）':''}</option>`).join('')}</select></label>
          <span>适用序列　${e(m.audience||'通用')}</span><small>${linked(m).length?'题本已引用，':''}修改将生成新版本</small>
          <div class="s-tools s-right">${b('编辑信息','editModel',m.id,'subtle')}
          ${available(m)?`<a class="btn sm" href="${e(bankUrl(m)+'&action=bind')}">绑定题本</a>`:''}
          ${availabilityButton(m,'model')}
          ${menus('更多',b('查看版本信息','modelInfo',m.id,'subtle')+b('删除模型版本','deleteModel',m.id,'subtle ct-danger'))}</div>
        </div><div class="ct-split"><aside>${sec('能力结构',b(ico('plus')+' 新增能力维度','newDimension','','subtle'))}
          ${search('itemQuery','搜索维度、名称或编码',term)}<div data-structure></div></aside><section data-item></section></div>`:
          empty('暂无模型。请先新建或导入能力模型。'))
    if(m){structure();description()}
  }
  action('modelInfo',()=>{
    const m=current()
    modal(ctx,'版本信息','<h3>'+e(label(m))+'</h3><p class="s-help">'+e(m.description||'无说明')+'</p>'+
      table(['同名版本','创建时间','状态','关联题本'],models.filter(v=>v.name===m.name).map(v=>[ver(v)+' · 第 '+v.version+' 版',day(v.created_at,false,true),state(v),linked(v).map(k=>e(label(k))).join('、')||'—']),'','keep'))
  })
  attachVersionActions(ctx,'model',models,refresh)
  action('reloadCatalog',()=>refresh())
  action('chooseModel',id=>choose(id))
  action('viewCompetency',value=>{
    code=value
    for(const el of main.querySelectorAll('[data-act=viewCompetency]'))el.setAttribute('aria-pressed',String(el.dataset.arg===code))
    history.replaceState(null,'','?'+new URLSearchParams({page:'model',id:current().id,code}))
    description()
  })
  action('editModel',()=>editModel(ctx,catalog,current(),'edit',refresh))
  action('newModel',()=>editModel(ctx,catalog,null,'new',refresh))
  action('importModel',()=>editModel(ctx,catalog,null,'import',refresh))
  action('editCompetency',v=>editModel(ctx,catalog,current(),'edit',refresh,v))
  action('newCompetency',i=>editModel(ctx,catalog,current(),'add',refresh,categories(current())[i]))
  action('newDimension',()=>editModel(ctx,catalog,current(),'category',refresh))
  action('editDimension',i=>editModel(ctx,catalog,current(),'category',refresh,categories(current())[i]))
  main.addEventListener('change',ev=>{if(ev.target.id==='bModels')choose(ev.target.value)})
  main.addEventListener('input',ev=>{if(ev.target.name==='itemQuery'){term=ev.target.value;structure()}})
  main.addEventListener('click',ev=>{
    const button=ev.target.closest('[data-fold]')
    if(!button)return
    const host=button.parentElement.nextElementSibling
    host.hidden=!host.hidden;button.setAttribute('aria-expanded',String(!host.hidden))
  })
  ctx.mounted=()=>choose(id,code)
  return ''
}
