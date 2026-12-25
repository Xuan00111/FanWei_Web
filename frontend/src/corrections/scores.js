import {e,fmt,badge} from '../shared/ui.js'
import {feedbackFields} from './questions.js'

const metrics={self:'自评',up:'上级',peer:'平级',down:'下属',other:'他评',weighted:'加权'}
const totals={overall:'综合分',other_overall:'他评均分'}
const metric=(row,key)=>['up','peer','down'].includes(key)?row.groups?.[key]:row[key]
const control=(name,label,manual,value,base)=>`<div class="cx-value">
  <input type="number" name="${name}" aria-label="${e(label)}" inputmode="decimal" min="1" max="5" step=".01"
    placeholder="${fmt(manual!=null?base:value)}" data-base="${fmt(base)}" title="原始分 ${fmt(base)}" value="${e(manual)}">
  <small>${manual!=null||base!==value?'原 '+fmt(base):''}</small></div>`

export function scoreEditor(person){
  const {base,result,values}=person
  const changed=Object.keys(values).length>0
  const dimensions=Object.entries(result.dimensions||{})
  return `<div class="cx-form-head"><b>个人评分</b>${badge(person.imported?'导入成绩':person.calculated?'已计分':'按当前有效答卷预览','gray')}
    ${changed?badge('有人工分数','warn'):''}
    <button type="button" class="btn sm" data-reset-scores>全部恢复自动分</button></div>
    <p class="cx-note">填写 1 至 5 分，最多两位小数。蓝底表示人工分数，清空并保存可恢复原值。分组变更将重算关联分数，已指定的人工分数优先。
    ${person.preserved?'已选择保留原汇总，清空人工分数后仍沿用导入成绩。':person.incomplete?'原始答卷不全或样本数未知，恢复时以导入成绩为准。':''}</p>
    <div class="cx-totals">${Object.entries(totals).map(([key,label])=>`<label>${label}${control(key,label,values[key],result[key],base[key])}</label>`).join('')}</div>
    <div class="cx-score-grid">
      <div class="cx-grid-row cx-grid-labels"><b>能力维度</b>${Object.values(metrics).map(t=>'<span>'+t+'</span>').join('')}</div>
      ${dimensions.map(([dim,row],i)=>`<div class="cx-grid-row">
        <b>${e(dim)}</b>${Object.entries(metrics).map(([key,label])=>
          `<label><span>${label}</span>${control('d-'+i+'-'+key,dim+' '+label,values.dimensions?.[dim]?.[key],metric(row,key),metric(base.dimensions[dim],key))}</label>`).join('')}</div>`).join('')}
    </div>
    <p class="cx-muted">“—”表示没有可用分数或未达到匿名展示人数。手工填写后，所填分数将显示在相关报告中。</p>
    ${feedbackFields(person.reports)}`
}

export function scorePayload(form,person){
  const fields=form.elements
  const collect=(list,prefix='')=>Object.fromEntries(Object.keys(list).filter(k=>fields[prefix+k].value!=='')
    .map(k=>[k,fields[prefix+k].valueAsNumber]))
  const values=collect(totals)
  const dimensions=Object.fromEntries(Object.keys(person.result.dimensions||{})
    .map((dim,i)=>[dim,collect(metrics,'d-'+i+'-')]).filter(([,scores])=>Object.keys(scores).length))
  if(Object.keys(dimensions).length)values.dimensions=dimensions
  return {values,version:person.version}
}

export function scoreChanges(person,values){
  const lines=[]
  function compare(label,before,after){
    if(before!==after)lines.push(label+'　'+(before==null?'自动':fmt(before))+' → '+(after==null?'自动':fmt(after)))
  }
  for(const [key,label] of Object.entries(totals))compare(label,person.values[key],values[key])
  for(const dim of Object.keys(person.result.dimensions||{})){
    for(const [key,label] of Object.entries(metrics)){
      compare(dim+' · '+label,person.values.dimensions?.[dim]?.[key],values.dimensions?.[dim]?.[key])
    }
  }
  return lines
}
