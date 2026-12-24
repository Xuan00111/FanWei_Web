import {e,options,badge} from '../shared/ui.js'
import {localTime} from '../shared/forms.js'
import {questions,questionSearch,collectPrompts} from './questions.js'

const labels={self:'自评',up:'上级',peer:'平级',down:'下属'}
const bankName=b=>b.name+' · V'+b.version
const weights=(values,prefix)=>`<div class="cx-weights">${Object.entries(labels).filter(([key])=>prefix!=='alt'||key!=='down')
  .map(([key,label])=>`<label>${label}（%）<input type="number" min="0" max="100" step="any" inputmode="decimal" name="${prefix}-${key}" value="${values[key]}" required></label>`).join('')}</div>`

export function projectEditor(project,banks){
  const {config,bank}=project
  const canSwitch=project.can_switch_bank&&banks.length>0
  const time=(label,key)=>`<label>${label}<input type="datetime-local" step="1" name="${key}" value="${localTime(config[key],true)}"></label>`
  return `<div class="cx-form-head"><b>项目设置</b> ${badge(project.id,'gray')}</div>
    <div class="cx-settings">
      <label>项目名称<input name="projectName" value="${e(config.name)}" required maxlength="150"></label>
      <label>测评目的<textarea name="purpose" rows="2" maxlength="1500">${e(config.purpose)}</textarea></label>
      <div class="cx-times">${time('开始时间','start_at')}${time('截止时间','end_at')}</div>
      <p class="cx-muted">时间按本机时区显示。修改起止时间不会重新开放已关闭的项目。</p>
      <h3>计分权重</h3>${weights(config.weights,'main')}
      <label><input type="checkbox" name="alternative" ${config.no_down_weights?'checked':''}> 为无下属人员设置独立权重</label>
      <fieldset data-alt ${config.no_down_weights?'':'hidden disabled'}>${weights(config.no_down_weights||{up:40,self:30,peer:30},'alt')}</fieldset>
      <p class="cx-muted">每组权重合计须为 100%。调整后将重算项目成绩并同步相关报告，保留已指定的个人分数。</p>
      <h3>项目问卷</h3>
      ${canSwitch?`<label>题本版本<select name="bank">${options(banks.map(b=>[b.id,bankName(b)]),config.bank_id)}</select></label>`:`<b>${e(bankName(bank))}</b>`}
      <p class="cx-muted">修改题干只影响本项目。原题号、选项和已保存答案不变。单份问卷另有题干的，沿用该份问卷的设置。</p>
      <details class="cx-bank"><summary>编辑项目题干（<span data-count>${bank.items.length}</span> 题）</summary>
        ${questionSearch(bank.items.length)}<section class="cx-questions">${questions(bank.items,config.prompts)}</section>
      </details>
    </div>`
}

export function projectPayload(form,project,bank){
  const fields=form.elements,config=project.config
  const stamp=key=>fields[key].value?new Date(fields[key].value).toISOString():null
  const read=prefix=>{
    const values=Object.fromEntries(Object.keys(labels).filter(key=>fields[prefix+'-'+key])
      .map(key=>[key,fields[prefix+'-'+key].valueAsNumber]))
    if(Math.abs(Object.values(values).reduce((a,b)=>a+b,0)-100)>1e-8)
      throw new Error((prefix==='alt'?'无下属人员':'项目')+'权重合计须为 100%')
    return values
  }
  const body={version:project.version,bank_id:fields.bank?.value||config.bank_id,
    name:fields.projectName.value.trim(),purpose:fields.purpose.value.trim(),start_at:stamp('start_at'),end_at:stamp('end_at'),
    weights:read('main'),no_down_weights:fields.alternative.checked?read('alt'):null,
    prompts:collectPrompts(form,bank.items,config.prompts)}
  if(!body.name)throw new Error('请填写项目名称')
  if(body.start_at&&body.end_at&&body.start_at>=body.end_at)throw new Error('开始时间须早于截止时间')
  return body
}

export function projectChanges(config,body){
  const fields={name:'项目名称',purpose:'测评目的',start_at:'开始时间',end_at:'截止时间',bank_id:'题本版本',
    weights:'项目计分权重',no_down_weights:'无下属人员权重',prompts:'项目题干'}
  const same=(a,b)=>a===b||(a&&b&&typeof a==='object'&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]))
  return Object.keys(fields).filter(k=>k.endsWith('_at')?Number(new Date(body[k]))!==Number(new Date(config[k])):!same(config[k],body[k])).map(k=>fields[k])
}
