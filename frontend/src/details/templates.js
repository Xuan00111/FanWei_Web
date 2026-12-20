import {e,b,ico,link,request,field,sec,count,table,badge} from '../shared/ui.js'
import {input,anchor,stamp,href} from '../operations/common.js'
import {note,check,fieldValue} from './common.js'
import './library.css'

const codes={personal:'个人报告',team:'团队对比'}
const colorValue=v=>/^#[0-9a-f]{6}$/i.test(v)?v:'#176c80'
const editor=(name,label,value,limit,rows)=>field(label,`<textarea name="${name}" maxlength="${limit}" rows="${rows}">${e(value)}</textarea><small data-length="${name}"></small>`)
export async function render(ctx){
  const {main,action,project,query}=ctx
  const id=ctx.id==='team'?'team':'personal',path='/report-templates/'+id
  const data=await request(path)
  const current=data.history.find(row=>String(row.revision)===query.get('version'))||data
  const t=current.data
  const reportTab=key=>`<a href="${href('templates',{id:key,project})}" ${id===key?'aria-current="page"':''}>${ico(key==='team'?'team-result':'my-report')}${codes[key]}</a>`
  let dirty=false,busy=false,serial=0
  ctx.guards.register(()=>!dirty&&!busy)
  const form=()=>main.querySelector('form')
  const values=()=>({...Object.fromEntries(new FormData(form())),published:form().elements.published.checked})
  function draw(){
    const f=form()
    for(const node of f.querySelectorAll('[data-length]')){
      const area=f.elements.namedItem(node.dataset.length)
      node.textContent=area.value.length+' / '+area.maxLength
    }
    f.querySelector('[data-swatch]').textContent=fieldValue(f,'color').toUpperCase()
    f.querySelector('[data-unsaved]').hidden=!dirty
    const v=values()
    f.querySelector('[data-live]').innerHTML=`<strong style="color:${colorValue(v.color)}">${e(v.title||'报告标题')}</strong><div class="ev-text">${e(v.intro)}</div>`
  }
  action('previewTemplate',async()=>{
    if(!form().reportValidity())return
    const key=++serial
    const data=await request('/report-templates/preview','POST',values())
    if(key!==serial)return
    const box=main.querySelector('#sample')
    box.innerHTML=sec('样本预览',badge('虚构样本','gray'))+`<div class="ev-preview" style="--tint:${colorValue(data.color)}">
      <h3>${e(data.title)}</h3><div class="ev-text">${e(data.intro)}</div>${e(data.sample)}</div>`
    box.scrollIntoView({block:'nearest'})
  })
  action('publishTemplate',async()=>{
    if(busy||!form().reportValidity())return
    const contents=values()
    if(!contents.title.trim())throw Error('请输入报告标题')
    busy=true;form().inert=true
    try{
      await request(path,'PUT',{data:contents,revision:data.revision})
      dirty=false
      location.assign('?'+new URLSearchParams({page:'templates',id,...project?{project}:{}}))
    }finally{busy=false;form().inert=false}
  })
  ctx.mounted=()=>{
    form().onsubmit=ev=>ev.preventDefault()
    form().oninput=()=>{dirty=true;serial++;main.querySelector('#sample').replaceChildren();draw()}
    draw()
  }
  return `<nav class="ev-tabs">${reportTab('personal')}${reportTab('team')}
      <div class="s-tools">${link('生成记录','jobs','',project)}${b(ico('my-report')+' 预览样本','previewTemplate')}</div></nav>
    <div class="s-row ev-version">正在编辑 ${badge(codes[id]+' V'+current.revision)} ${badge('生效中 V'+data.active.revision,'ok')}
      <span class="s-right">${current.revision!==data.revision?'使用历史版本编辑，保存后会创建新版本。':'已生成的个人报告保留原样式。'}</span></div>
    <form class="ev-form ev-template">
      <div class="ev-split">
        <section>${sec('模板编辑')}
          <div class="ev-fieldrow">
            ${field('报告标题',input('title','报告标题',t.title,'maxlength="100" required'))}
            ${field('标题色','<span class="ev-color">'+input('color','标题色',colorValue(t.color),'type="color"')+'<b data-swatch></b></span>')}
          </div>
          ${editor('intro','导语',t.intro,500,4)}${sec('显示预览')}<div data-live></div>
        </section>
        <section>${sec('AI 提示词',badge('仅存档','gray'))}
          ${editor('instructions','填写提示词',t.instructions,3000,10)}
          ${note('提示词随模板版本存档。预览使用本地样例，不调用外部模型。')}
        </section>
      </div>
      <div id="sample" aria-live="polite"></div>
      ${sec('版本记录 '+count(data.history.length))}
      ${table(['版本','保存时间','报告标题','保存状态','操作'],data.history.map(row=>[
        'V'+row.revision,stamp(row.updated),e(row.data.title),row.revision===data.active.revision?badge('生效中','ok'):row.data.published?badge('已发布'):badge('草稿','gray'),
        anchor('以此版编辑','templates',{id,version:row.revision,project})]),'当前使用系统默认模板，保存后可查看版本记录。','keep')}
      <footer class="ev-foot">${link('返回报告管理','reports','',project,'btn')}<small data-unsaved hidden>尚未保存</small>
        <span class="s-right"></span>${check('published','启用新版本',t.published)}${b('保存为新版本','publishTemplate',null,'primary')}</footer>
    </form>`
}
