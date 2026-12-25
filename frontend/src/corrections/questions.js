import {e,options,badge,fmt} from '../shared/ui.js'
import {relationName,stateName} from '../shared/api.ts'
import {date} from '../shared/forms.js'

export const taskState = t => t.status==='pending' ? (t.attempt>1?'退回待填':'未提交')
  : ({valid:'已提交 · 有效',pending:'待复核',excluded:'已剔除'})[t.disposition] || '已提交'

function response(q,i,task){
  const answered=Object.hasOwn(task.answers,q.id),value=task.answers[q.id]
  const attrs=`name="answer-${i}" aria-label="第 ${i+1} 题答案"${q.required&&task.status==='submitted'&&answered?' required':''}`
  if(q.kind==='text')return `<textarea ${attrs} rows="3" maxlength="${Number(q.max_chars)||2000}" placeholder="填写开放题答案">${e(value)}</textarea>`
  const choices=[...Object.entries(q.options).map(([k,t])=>[k,k+' · '+t])]
  if(!q.required||task.status==='pending'||!answered)choices.unshift(['','未作答'])
  if(task.allow_na||answered&&value===null)choices.push(['na','无法评价'])
  return `<select ${attrs}>${options(choices,answered?String(value??'na'):'')}</select>`
}

export function questions(items,prompts,task=null){
  return items.map((q,i)=>{
    const custom=Object.hasOwn(prompts,q.id), text=custom?prompts[q.id]:q.prompt
    const editor=`<textarea name="prompt-${i}" aria-label="第 ${i+1} 题题干" rows="2" maxlength="600" required>${e(text)}</textarea>
      <button class="btn subtle" type="button" data-reset-prompt="${i}">恢复${task?'项目':'题本'}题干</button>`
    return `<div class="cx-question" data-question="${i}">
      <div class="cx-q-meta"><strong>${String(i+1).padStart(2,'0')}</strong> ${e(q.dimension)} · ${q.kind==='scale'?'评分题':'开放题'}${q.required?' · 必答':''}
      ${custom?badge(task?'本卷题干':'项目题干'):''}</div>
      ${task?`<div class="cx-answer ${q.kind==='text'?'cx-open':''}"><span data-prompt-label>${e(text)}</span>${response(q,i,task)}</div>
        <details><summary>修改本卷题干</summary>${editor}</details>`:editor}
    </div>`
  }).join('')
}

export function questionSearch(total){
  return `<div class="cx-q-search"><input type="search" aria-label="查找题目" placeholder="题序、能力维度或题干" autocomplete="off" data-q-search>
    <small data-search-count>共 ${total} 题</small></div>`
}

export function collectPrompts(form,items,previous,partial=false){
  const prompts={}
  items.forEach((q,i)=>{
    const value=form.elements['prompt-'+i].value.trim()
    if(!value)throw new Error('第 '+(i+1)+' 题的题干不能为空')
    if(partial&&value===(previous[q.id]??q.prompt))return
    if(value!==q.prompt)prompts[q.id]=value
    else if(partial&&Object.hasOwn(previous,q.id))prompts[q.id]=null
  })
  return prompts
}

export function feedbackFields(reports){
  if(!reports.length)return ''
  return `<section class="cx-feedback">
    <b>报告同步</b>
    ${reports.map(r=>`<div class="cx-report"><span>V${r.version} · 修订 ${r.revision}　${e(stateName[r.status]||r.status)}</span>
      <span>综合分 ${fmt(r.overall)}　他评均分 ${fmt(r.other_overall)}</span>${r.matches_score?badge('成绩一致','ok'):badge('分数有差异','warn')}</div>`).join('')}
    <p>分数和自动生成的相关段落随成绩更新。保留人工修订的文字、现有阅读权限和发布状态。</p>
    <label><input type="checkbox" name="editFeedback"> 同时修改报告中的匿名反馈</label>
    <div data-feedback hidden><p>下面的内容会替换上述报告的反馈，留空将清除反馈。请去掉评价人姓名、工号等身份信息。</p>
      <textarea rows="5" name="feedback" aria-label="匿名反馈" maxlength="4000">${e(reports[0].feedback)}</textarea>
      ${reports.slice(1).filter(r=>r.feedback!==reports[0].feedback).map(r=>`<details><summary>查看 V${r.version} 的原反馈</summary><p>${e(r.feedback||'未填写')}</p></details>`).join('')}
    </div>
  </section>`
}

export function taskEditor(task,rater){
  const manual=Object.keys(task.manual).length>0
  return `<div class="cx-form-head"><button type="button" data-back class="btn subtle">‹ 全部问卷</button>
    <b>${e(rater.name)} · ${e(relationName[task.relation])}</b> ${badge(taskState(task),'gray')}
    <small>第 ${task.attempt} 轮 · ${task.submitted_at?date(task.submitted_at):'尚未提交'}</small></div>
    <p class="cx-note">修改仅对这份问卷生效。${task.status==='pending'?'默认保存为草稿，评价人可继续填写。':task.disposition==='valid'?'修改评分题后将重新计算该被评人的成绩。':'默认保留复核状态，暂不计分。'}
    ${manual?'该人员有人工分数，重新计算时将保留。':''} 开放题原文不会自动写进个人报告。</p>
    ${task.flags.length?`<p class="cx-warning">复核标记　${e(task.flags.join('、'))}</p>`:''}
    ${task.incomplete?`<label class="cx-warning">${task.preserved?'已选择保留原汇总':task.valid_count==null?'原成绩未记录有效答卷数':'原成绩有 '+task.valid_count+' 份有效答卷'}，现有 ${task.retained} 份。请选择评分题修改后的处理方式。
      <select name="incomplete" aria-label="原始答卷不全时的处理方式"><option value="preserve">保留原汇总，另到个人评分更正</option>
      <option value="recalculate">用现有有效答卷重算并替换原汇总</option></select></label>`:''}
    ${questionSearch(task.items.length)}<section class="cx-questions">${questions(task.items,task.prompts,task)}</section>
    ${task.disposition!=='valid'&&task.review==='approved'?`<label class="cx-check"><input type="checkbox" name="confirmValid">
      ${task.status==='pending'?'提交这份答卷并计为有效，评价人将不能再填写':'将此答卷改为有效，纳入本次计分'}</label>`:''}
    ${feedbackFields(task.reports)}`
}

export function taskPayload(form,task){
  const answers={},clear=[]
  task.items.forEach((q,i)=>{
    const value=form.elements['answer-'+i].value,wasAnswered=Object.hasOwn(task.answers,q.id)
    if(value===''){
      if(wasAnswered&&task.answers[q.id]!=='')clear.push(q.id)
      return
    }
    const input=q.kind==='text'?value:value==='na'?null:Number(value)
    if(input!==task.answers[q.id])answers[q.id]=input
  })
  return {answers,clear,prompts:collectPrompts(form,task.items,task.prompts,true),
    attempt:task.attempt,revision:task.revision,version:task.version,confirm_valid:!!form.elements.confirmValid?.checked,
    incomplete_action:form.elements.incomplete?.value}
}
