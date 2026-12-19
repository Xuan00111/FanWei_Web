import {e,enc,b,bar,ico,stats,metric,sec,badge,select,count,day,link,request,table,empty} from '../ui.js'
import {operationKey,relationName,catalogVersion} from '../../../src/api.ts'
import {answerExport} from '../../../src/answerExport.js'
import {reviewForm,rulePayload,weightForm,readWeights,historyTable} from '../../../src/scoring.js'
import {person,total,panel,bind,submit,menu,grid,tr,paginate,initFilters,dateText} from './common.js'

const states={pending:'待复核',valid:'已保留',excluded:'已判无效',returned:'待重填'}
const title=r=>e(r.id)+' · '+e(r.subject)+' · '+e(relationName[r.relation])+' · 第 '+r.attempt+' 轮'
const status=r=>r.disposition==='pending'?'<span class="s-tag warn c-pending">待复核</span>':badge(states[r.disposition]||r.disposition,r.disposition==='valid'?'ok':'bad')
const decisions={valid:'保留（确认有效）',excluded:'判无效',resend:'退回重答'}
function reason(r){
  const ev=r.evidence||{}
  if(ev.description)return e(ev.description)
  const parts=[]
  if(ev.seconds!=null)parts.push('用时 '+ev.seconds+' 秒')
  if(ev.most_frequent)parts.push('最多同分 '+ev.most_frequent+' / '+ev.rated+' 题')
  if(ev.blank_ids?.length)parts.push('空白题号 '+ev.blank_ids.join('、'))
  return e(parts.join(' · ')||'按本轮记录复核')
}
function rulesTable(config,items){
  const r=config.rules
  const scales=items.filter(t=>t.kind==='scale').length
  const timing=r.min_seconds_per_item&&scales?'用时低于 '+scales+' 道量表题 × '+r.min_seconds_per_item+' 秒':'用时低于 '+r.min_seconds+' 秒'
  const on=v=>v?badge('已启用','ok'):badge('未启用','gray')
  return table(['异常类型','判定条件','启用状态','复核要点'],[
    ['直线作答','有效评分 ≥ 5 题，最高同分比例 ≥ '+Number((r.uniform_ratio*100).toFixed(2))+'%',on(r.check_uniform),'仅按有分值的题目统计'],
    ['作答过快',timing,on(r.check_speed),'开放题不计入量表题数'],
    ['无法评价过多','无法评价比例达到 '+Number((r.missing_ratio*100).toFixed(2))+'%',on(r.check_missing),'无法评价不作零分处理'],
    ['开放题无效','反馈内容空白或无效',on(r.flag_empty_feedback),'开放题不参与均分计算']
  ],'','keep')
}
function decision(ctx,r,kind){
  const isReturn=kind==='resend',valid=kind==='valid'
  const warning=valid?'确认后本轮作为有效答卷，参与后续计分。':isReturn?
    (r.rework_mode==='SUBJECTIVE_ONLY'?'保留其他题目，仅补填主观题。':'整卷重填，本轮归档。')+'原作答人可以查看退回原因。':'保留已交记录，本轮不计入有效样本。处理理由仅管理人员可见。'
  const d=panel(ctx,decisions[kind],`<h3>${title(r)}</h3><p class="s-help">${warning}</p>
    ${valid?'':'<label class="s-field">处理理由<textarea required maxlength="1000" rows="4" placeholder="请填写具体理由"></textarea></label>'}`,submit('确认处理'))
  const key=operationKey()
  bind(d,async()=>{
    const reason=d.querySelector('textarea')?.value.trim()||''
    if(!valid&&!reason)throw Error('请填写处理理由。')
    await request(ctx.base+'/anomalies/'+enc(r.id)+'/'+kind,'POST',{attempt:r.attempt,reason},{idempotencyKey:key})
    location.reload()
  })
}
function details(ctx,r,questions,notes,actions){
  const items=new Map(questions.map(q=>[q.id,q]))
  const values=Object.entries(r.answers).filter(([k,v])=>(!items.get(k)||items.get(k).kind==='scale')&&Number.isInteger(v))
  const distribution=[1,2,3,4,5].map(k=>{
    const n=values.filter(([,v])=>v===k).length
    return `<div class="mx-dist">${k} 分 ${bar(n,values.length)}<b>${n} 题</b></div>`
  }).join('')
  const history=(r.history||[]).map(v=>['第 '+v.attempt+' 轮',v.decision==='returned'?'已退回':states[v.decision],e(v.reason||'—'),dateText(v.time)])
  if(!history.length&&r.disposition!=='pending')history.push(['第 '+r.attempt+' 轮',states[r.disposition],e(r.decision_reason||'—'),'—'])
  const allow=r.disposition!=='returned'
  const d=panel(ctx,'答卷详情',`<h3>${title(r)}</h3><p class="s-help">${e(r.flags.join('、')||'重交复核')}　${reason(r)}</p>
    ${values.length?sec('评分分布'+count(values.length+' 题'))+distribution:''}
    ${sec('处理记录')}${table(['轮次','处理结果','理由','时间'],history,'本轮尚未处理。','keep')}
    ${sec('申诉备注')}${notes.map(n=>`<p>第 ${n.attempt} 轮 · ${e(n.actor)}　${dateText(n.created_at)}</p><p class="appeal-record">${e(n.text)}</p>`).join('')}
    ${allow?`<div class="appeal-note"><textarea aria-label="申诉备注" maxlength="1000" rows="2" placeholder="仅管理人员可见，不改变复核结论"></textarea>
      <button class="btn sm" type="button" data-note>保存备注</button><p role="alert"></p></div>
      ${sec('本轮作答','<input type="search" placeholder="题号、题干或答案" aria-label="查找作答">')}<div data-answers></div>`:
      '<p class="s-help">原卷已归档，等待原作答人补交。</p>'}`,actions,true)
  if(!allow)return
  const keys=[...new Set([...items.keys(),...Object.keys(r.answers)])]
  const input=d.querySelector('input[type=search]')
  function show(){
    const q=input.value.trim().toLowerCase()
    d.querySelector('[data-answers]').innerHTML=table(['题号','题目','答案'],keys.flatMap(k=>{
      const v=r.answers[k],answer=v===undefined?'无原文':v===null?'无法评价':String(v).trim()||'留空'
      const prompt=r.questions?.[k]||items.get(k)?.prompt||'—'
      return [k,prompt,answer].join(' ').toLowerCase().includes(q)?[[e(k),e(prompt),e(answer)]]:[]
    }),'未找到匹配的题目。','keep')
  }
  input.oninput=show;show()
  const key=operationKey(),btn=d.querySelector('[data-note]')
  btn.onclick=async()=>{
    const text=d.querySelector('textarea').value.trim(),output=d.querySelector('.appeal-note p')
    if(!text){output.textContent='请填写申诉备注。';return}
    btn.disabled=true
    try{
      await request(ctx.base+'/appeal-notes/'+enc(r.id),'POST',{attempt:r.attempt,text},{idempotencyKey:key})
      location.reload()
    }catch(error){output.textContent=error.message;btn.disabled=false}
  }
}

export async function scores(ctx){
  const {p,base,action,main,go,header,active,filter:f}=ctx
  const [rows,config,scores,notes,people,banks]=await Promise.all(['/anomalies?history=true','/review-rules','/scores','/appeal-notes','/progress','/banks'].map(path=>request(path==='/banks'?path:base+path)))
  const bank=banks.find(x=>x.id===p.bank_id),pending=r=>r.disposition==='pending'
  const waiting=rows.filter(pending).length,processed=rows.length-waiting
  const priority=r=>r.id===ctx.id?0:pending(r)?1:2
  rows.sort((a,b)=>priority(a)-priority(b)||a.id.localeCompare(b.id))
  const allowReturn=r=>active&&r.flags.length&&(!(r.end_at||p.end_at)||Date.parse(r.end_at||p.end_at)>Date.now())
  const modes=[['','全部',rows.length],['pending','待复核',waiting],['done','已处理',processed]]
  function choices(r,i){
    if(!pending(r))return ''
    return b(decisions.valid,'decideRound',i+':valid','sm')+b('判无效','decideRound',i+':excluded','sm')+
      (allowReturn(r)?b(r.rework_mode==='SUBJECTIVE_ONLY'?'退回 · 补填主观题':'退回 · 整卷重填','decideRound',i+':resend','sm'):'')
  }
  function redraw(){
    const list=rows.filter(r=>(!f.state||r.flags.includes(f.state))&&(!f.tab||pending(r)===(f.tab==='pending'))&&
      [r.subject,r.id,r.subject_id].join(' ').toLowerCase().includes(f.q.trim().toLowerCase()))
    const page=paginate(ctx,list)
    main.querySelector('.s-count').textContent=list.length
    main.querySelector('[data-switch]').innerHTML=modes.map(([k,title,n])=>b(title+' '+n,'scoreScope',k,'sm'+((f.tab||'')===k?' primary':''))).join('')
    main.querySelector('#mx-list').innerHTML=grid(['答卷编号 / 轮次','被评价者','评价关系','异常类型与触发依据','处置状态','操作'],page.rows.map(r=>{
      const i=rows.indexOf(r),u=ctx.members.get(r.subject_id)||{name:r.subject}
      return tr([b(e(r.id),'answerDetail',i,'subtle')+'<small>第 '+r.attempt+' 轮 · '+day(r.submitted_at,true,true)+'</small>',
        person(u),e(relationName[r.relation]),'<b>'+e(r.flags.join('、')||'重交复核')+'</b><small>'+reason(r)+'</small>',status(r),
        '<div class="s-tools">'+b(pending(r)?'查看答卷':'处理记录','answerDetail',i,'subtle')+(pending(r)?menu('处理',choices(r,i)):'')+'</div>'])
    }).join(''),rows.length?'未找到符合条件的答卷。':'当前没有需要复核的答卷。','mx-scores')+page.footer
  }
  const {change}=initFilters(ctx,[],redraw)
  action('scoreScope',mode=>{f.tab=mode;change()})
  action('answerDetail',i=>{
    const r=rows[i]
    details(ctx,r,bank?.items||[],notes.filter(n=>n.task===r.id),choices(r,i))
  })
  action('decideRound',arg=>{const [i,kind]=arg.split(':');decision(ctx,rows[i],kind)})
  action('rulesPanel',()=>{
    const d=panel(ctx,'判定规则',reviewForm(config,true))
    d.querySelector('details').open=true
  })
  action('saveReviewRules',async(_,el)=>{
    const form=el.closest('dialog').querySelector('form')
    if(!form.reportValidity())return
    await request(base+'/review-rules','PUT',rulePayload(form,config.version));location.reload()
  })
  action('process',async mode=>{
    const score=mode==='score'
    const d=panel(ctx,score?'核对计分范围':'关闭问卷回收',
      `<h3>${e(p.name)}</h3><p class="s-help">被评价者 ${people.length} 人　有效 ${total(people,'valid')} 份　待补交 ${total(people,'outstanding')} 份</p>
      <p>${score?'按当前有效答卷和规则计分。已有 '+scores.length+' 人的成绩，已开放的报告和授权不变。':'关闭后不能再提交或退回作答，请核对未交任务。'}</p>`,
      submit(score?'确认计分':'确认关闭'))
    bind(d,async()=>{await request(base+'/'+mode,'POST');location.reload()})
  })
  action('scoreReview',()=>{
    const d=panel(ctx,'计分核对',weightForm(p.rules)+
      table(['被评人','有效答卷','四组加权分','他评均分','操作'],scores.map(s=>[e(s.subject),s.valid_count,s.overall??'—',s.other_overall??'—',
        b('查看批次','scoreHistory',s.subject_id,'subtle')+'　'+b('逐题核对','scoreItems',s.subject_id,'subtle')+'　'+b('生成报告','generate',s.subject_id,'subtle')]),'回收关闭且复核完成后可以计分。','keep'),' ',true)
    d.oninput=()=>{
      const {total}=readWeights(d.querySelector('#weights-form'))
      d.querySelector('output').textContent='合计 '+Number(total.toFixed(6))+'%'
    }
  })
  action('saveWeights',async(_,el)=>{
    const form=el.closest('dialog').querySelector('#weights-form')
    if(!form.reportValidity())return
    const {weights,total}=readWeights(form)
    if(Math.abs(total-100)>1e-8)throw Error('四组权重之和须为 100%')
    if(confirm('确认保存权重并重算已有成绩？')){await request(base+'/weights','PUT',{weights});location.reload()}
  })
  action('scoreHistory',async id=>panel(ctx,'计分批次',historyTable(await request(base+'/score-runs?subject_id='+enc(id)),(h,rows)=>table(h,rows,'','keep'))))
  action('scoreItems',async id=>{
    const [row]=await request(base+'/scores?detail='+enc(id))
    if(!row)throw Error('成绩已过期，请重新计分。')
    panel(ctx,'逐题核对 · '+e(row.subject),table(['能力项','题目','上级','自评','平级','下属'],Object.values(row.item_groups||{}).map(q=>[e(q.dimension),e(q.prompt),...['up','self','peer','down'].map(k=>q.groups[k]?q.groups[k].score+'（'+q.groups[k].count+'）':'—')]),'暂无可核对数据','keep'))
  })
  action('generate',async id=>{
    if(!confirm('为「'+ctx.members.get(id).name+'」生成新的模板草稿？'))return
    const r=await request(base+'/reports/'+enc(id)+'?template_only=true','POST')
    location.assign('?page=my-report&id='+enc(r.id))
  })
  const process=waiting?b('开始复核 '+ico('right'),'answerDetail',rows.findIndex(pending),'primary'):
    active?b('关闭问卷回收','process','close','primary'):p.status==='closed'?b(scores.length?'重新计分':'执行计分','process','score','primary'):''
  ctx.mounted=()=>{
    redraw()
    if(ctx.query.get('view')==='check')main.querySelector('[data-act=scoreReview]').click()
    else if(ctx.id&&rows[0]?.id===ctx.id)main.querySelector('#mx-list [data-act=answerDetail]')?.click()
  }
  const flags=[...new Set(rows.flatMap(r=>r.flags))]
  return header(b(ico('qbank')+' 判定规则','rulesPanel')+menu('导出',answerExport(action,p.id,'subtle')+'<a href="/api'+e(base)+'/answers.csv" download>已交答卷明细（CSV）</a>')+process,
    '<span>被评价者 '+people.length+' 人</span><span>已计分 '+scores.length+' 人</span><span>'+e(bank?bank.name+' '+catalogVersion(bank):p.bank_id)+'</span>')+
    stats(metric('答卷总数',total(people,'assigned'),' 份','project'),metric('已提交',total(people,'submitted'),' 份','notify'),
      metric('有效答卷',total(people,'valid'),' 份','check','ok'),metric('异常待复核',waiting,' 份','anomaly','bad'),metric('异常已处理',processed,' 份','todo','warn'))+
    sec('异常答卷审核'+count(rows.length),'<div class="mx-switch" data-switch></div>'+select('state','异常类型',[['','全部异常类型'],...flags.map(k=>[k,k])],f.state)+
      `<label class="mx-search">${ico('search')}<input name="search" type="search" value="${e(f.q)}" placeholder="编号或被评价者" aria-label="编号或被评价者"></label>`)+
    '<div id="mx-list"></div><div class="mx-foot">有效答卷 '+total(people,'valid')+' 份，待复核 '+waiting+' 份。'+
    go('进度看板','progress','s-right')+b('计分核对','scoreReview','','subtle')+go('计分调整申请','changes')+'</div>'+
    sec('异常问卷判定规则　'+badge(config.editable?'可编辑':'已锁定','gray'),b('查看全部规则 '+ico('right'),'rulesPanel','','subtle'))+rulesTable(config,bank?.items||[])+
    (notes.length?sec('申诉备注记录')+table(['被评人','答卷 / 轮次','申诉备注','记录人','记录时间'],notes.map(n=>[e(n.subject),e(n.task)+' · 第 '+n.attempt+' 轮','<span class="appeal-record">'+e(n.text)+'</span>',e(n.actor),dateText(n.created_at)]),'','keep'):'')+
    '<div class="mx-foot">相关页面'+go('报告管理','reports')+go('报告生成记录','jobs')+'</div>'
}
