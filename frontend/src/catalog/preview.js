import * as dom from '../shared/dom.js'
import {e,ico,sec,badge,select,bar} from '../shared/ui.js'
import {button,modal,label} from './common.js'
import {relationName} from '../shared/api.ts'
import {frequencyLabels} from './bankTemplate.js'

export function preview(ctx,bank,model,index=0){
  const list=bank.items
  if(!list.length)throw Error('题本中还没有题目。')
  const {d}=modal(ctx,'题目预览（作答视角）',
    `<div class="s-row"><h3>${e(label(bank))}</h3>${badge('仅预览','warn')}<small>试答仅保留在当前窗口，不计入测评任务。</small>
     <div class="s-right">${select('perspective','评价关系',Object.entries(relationName),'peer')}</div></div>
     <div class="ct-preview"><section>${sec('模拟作答')}<div data-questions></div></section>
     <aside>${sec('答题卡')}<div data-answered></div><div data-map></div></aside></div>`,
    button('清空试答','data-clear','subtle')+button('检查试答','data-check','subtle')+
    button('上一页','data-prev')+button('下一页','data-next','primary'),true)
  const $=s=>d.querySelector(s)
  const answered=new Map(),step=5
  let page=Math.floor(index/step)
  const groups=new Map()
  list.forEach((q,i)=>{
    const k=q.kind==='text'?'开放题':q.dimension
    if(!groups.has(k))groups.set(k,[])
    groups.get(k).push(i)
  })
  function card(){
    $('[data-answered]').innerHTML='已答 <b>'+answered.size+'</b> / '+list.length+' 题　'+bar(answered.size,list.length,'green')
    $('[data-map]').innerHTML=[...groups].map(([name,ids])=>`<div class="ct-map-row"><small>${e(name)}</small><div>${ids.map(i=>`<button type="button" data-goto="${i}" class="${answered.has(i)?'filled':''} ${Math.floor(i/step)===page?'current':''}">${i+1}</button>`).join('')}</div></div>`).join('')
  }
  function render(target){
    const role=$('[name=perspective]').value
    $('[data-questions]').innerHTML=list.slice(page*step,page*step+step).map((q,j)=>{
      const i=j+page*step
      const ref=model?.items.find(item=>item.code===q.competency_code)
      const guidance=ref?['high','middle','low'].map((k,i)=>ref[k]?'<p>'+[5,3,1][i]+' 分　'+e(ref[k])+'</p>':'').join(''):''
      return `<article data-index="${i}"><small>第 ${i+1} / ${list.length} 题　·　${e(q.dimension)}</small>
        <h3>${e(q.role_prompts?.[role]||q.prompt)}${q.required?' <span class="ct-danger">*</span>':''}</h3>
        ${q.kind==='text'?`<textarea data-value="${i}" aria-label="第 ${i+1} 题" rows="3" maxlength="${Number(q.max_chars||2000)}">${e(answered.get(i)||'')}</textarea>`:
          `<div class="ct-ratings">${Object.entries(q.options).map(([v,t])=>`<label><input type="radio" name="answer${i}" data-value="${i}" value="${e(v)}" ${answered.get(i)===v?'checked':''}>
            <b>${e(v)}</b><span>${e(t||frequencyLabels[Number(v)-1])}</span></label>`).join('')}</div>`}
        ${guidance||q.benchmark?`<details><summary>查看评分参考 ${ico('down')}</summary>${guidance}<p>${e(q.benchmark||'')}</p></details>`:''}</article>`
    }).join('')
    $('[data-prev]').disabled=page===0
    $('[data-next]').disabled=(page+1)*step>=list.length
    card()
    if(target!=null)$('[data-index="'+target+'"]')?.scrollIntoView({block:'nearest'})
    else $('.s-dialog-body').scrollTop=0
  }
  function go(i){page=Math.floor(i/step);render(i)}
  d.addEventListener('input',({target:t})=>{
    if(t.dataset.value==null)return
    const i=Number(t.dataset.value)
    if(t.value.trim())answered.set(i,t.value);else answered.delete(i)
    card()
  })
  $('[name=perspective]').onchange=()=>render()
  $('[data-map]').onclick=ev=>{const i=ev.target.dataset.goto;if(i!=null)go(Number(i))}
  $('[data-prev]').onclick=()=>{page--;render()}
  $('[data-next]').onclick=()=>{page++;render()}
  $('[data-clear]').onclick=()=>{answered.clear();page=0;render()}
  $('[data-check]').onclick=()=>{
    const missing=list.findIndex((q,i)=>q.required&&!answered.has(i))
    if(missing!==-1)go(missing)
    dom.toast(missing===-1?'试答已完成，未提交任何答案。':'请检查第 '+(missing+1)+' 题')
  }
  render(index)
}
