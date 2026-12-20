import {e,b,ico,link,day,sec,badge,bar,metric,stats} from '../shared/ui.js'
import {relationName} from '../shared/api.ts'
import {note,pairs} from './common.js'
import './participation.css'

const state={draft:'待指定',review:'待审核',returned:'已退回',ready:'待统一发卷',approved:'已发卷'}
const outline=(data,relations)=>stats(metric('已选人数（含自评）',relations.length,' / '+data.max_raters+' 人','team-result'),
  ...['up','peer','down','self'].map(k=>{
    const n=relations.filter(v=>v===k).length,min=data.rule.groups[k]?.required||0
    const label=n<min?data.exemption?.state==='approved'?'已豁免':'缺 '+(min-n)+' 人':min?'至少 '+min+' 人':''
    return metric(relationName[k],n,'人　'+label)
  }))
function relationPage(ctx,v){
  const {main,staff,id}=ctx
  const {groups}=v
  const {data,subject,pid,config,editable,canReview,replaceable,summary,read,groupedRows,fields,weights,picker,central,canIssue}=v
  const assigned=data.assignments.map(a=>a.relation)
  const status=state[data.review]||data.review
  const back=staff&&ctx.page==='rel-hr'?link('返回评价关系审核','relations','',pid,'btn'):link('返回我的测评任务','tasks','','','btn')
  const help=central?'平级限同部门，下属限直接下属。各组按最低人数检查。'+(data.allow_exemption?'缺额须逐组书面说明。':'本项目禁止豁免。'):
    '请选择熟悉被评人工作的同事。平级优先选择同一直属上级的同事，下属优先选择直接下属。'
  const actions=editable?b('保存草稿','assign','draft')+b('提交关系','assign','submit','primary'):
    canReview?b('退回修正','review','reject')+b(data.exemption?.state==='pending'?'豁免通过':central?'核准名单':'通过并发放','review','approve','primary'):
    canIssue?link('前往统一发卷','progress','',pid,'btn primary'):''
  const fixed=staff&&data.weights?sec(['ready','approved'].includes(data.review)?'核准评价权重':'当前评价权重')+
    '<div class="relation-weights">'+Object.entries(relationName).map(([key,title])=>`<div class="ev-weight">${e(title)} ${bar(data.weights[key]||0)}<b>${e(data.weights[key])}%</b></div>`).join('')+'</div>':''
  const exemption=editable||data.exemption||Object.keys(data.reasons||{}).length?
    `<section id="exemptionFields">${sec(editable?'缺额与豁免原因':'豁免申请')}${fields}</section>`:''
  const side=fixed+(editable||groups?'':sec('名单信息')+pairs([['直属上级',data.manager],['当前状态',status],['发卷方式',central?'统一发卷':'按名单发卷']]))
  const roster=groups?'<div id="bCandidates" class="ev-roster"></div>':`<section>
    ${sec(editable?'指定评价人':'指定名单','<label class="op-search">'+ico('search')+'<input id="bCandidate" type="search" aria-label="搜索评价人" placeholder="搜索姓名、工号、部门或编号"></label>')}
    ${picker||''}<div id="bCandidates">${groupedRows}</div></section>`
  const mount=ctx.mounted
  if(!groups)ctx.mounted=()=>{
    mount?.()
    if(!editable)return
    const refresh=()=>{main.querySelector('[data-tally]').innerHTML=outline(data,read().map(a=>a.relation))}
    refresh()
    main.addEventListener('input',ev=>{if(ev.target.matches('[data-rater]'))refresh()})
    main.addEventListener('click',ev=>{if(ev.target.closest('[data-act=pickBatch],[data-act=unpick]'))requestAnimationFrame(refresh)})
  }
  return `<div class="ev-relation b-panel">
    <div class="ev-header"><div>
      <h3 class="ev-title">${groups?'指定评价人 › ':''}${e(subject?.name||id)}　${badge((data.exemption?.state==='approved'?'豁免已通过 · ':'')+status,canReview?'warn':'blue')}</h3>
      <small>${e([subject?.department,subject?.position||subject?.level,subject?.employee_no||id,groups&&data.manager?'指定人：'+data.manager:'',config?.name||pid].filter(Boolean).join('　·　'))}</small></div>
      <div class="s-tools">${config?.end_at?'作答截止　'+day(config.end_at):''}${staff?link('进度看板','progress','',pid,'btn'):''}${groups?back:''}</div>
    </div>
    ${data.feedback?'<p class="alert warn">补正要求 · '+e(data.feedback)+'</p>':''}
    ${data.unavailable_count?'<p class="alert warn">名单中有人员不在当前可选范围，请核对组织变动。</p>':''}
    ${groups?'':`<div data-tally>${outline(data,assigned)}</div><p id="bShort" role="status">${e(summary(assigned))}</p>`}
    ${side?`<div class="ev-split ev-rail">${roster}<aside>${side}</aside></div>`:roster}
    ${editable?note(help):replaceable?note('可为尚可更换的平级或下属评价人选择接替人。旧轮次留档，接替人收到空白问卷。'):''}
    ${exemption}
    ${weights?`<section class="ev-weights">${weights}</section>`:''}
    ${groups&&!actions?'':`<footer class="ev-foot">
      ${editable?'<p class="alert" role="status" id="relationOutcome"></p>':''}
      ${groups?'':back}<div class="s-tools s-right">${actions}</div>
    </footer>`}
  </div>`
}

function prepareSurvey({main}){
  const form=main.querySelector('.b-survey')
  if(!form){
    const card=main.querySelector('.b-panel')
    if(!card)return
    card.classList.add('ev-entry')
    const symbol=card.querySelector('[data-act=beginSurvey]')?'todo':'my-report'
    card.insertAdjacentHTML('afterbegin','<span class="s-symbol">'+ico(symbol)+'</span>')
    return
  }
  const header=main.querySelector('.survey-head'),nav=header.querySelector('details')
  const buttons=form.nextElementSibling,confirmBox=main.querySelector('#bConfirm')
  const body=document.createElement('div')
  body.className='ev-survey'
  body.innerHTML='<aside class="b-panel">'+sec('作答进度')+'<progress></progress></aside>'
  form.before(body)
  const side=body.querySelector('aside'),progress=side.querySelector('progress')
  side.append(header.querySelector('.tools'),nav)
  nav.open=true
  progress.max=form.querySelectorAll('fieldset').length
  const update=()=>{progress.value=Number(side.querySelector('#bDone').textContent)}
  update()
  form.addEventListener('input',()=>queueMicrotask(update))
  body.append(form)
  buttons.classList.add('ev-foot')
  buttons.insertAdjacentHTML('afterbegin',link('返回任务','tasks','','','btn')+'<span class="s-right"></span>')
  if(confirmBox)buttons.before(confirmBox)
}
export async function render(ctx,original){
  if(ctx.page==='survey'){
    const html=await original(ctx)
    ctx.mounted=()=>prepareSurvey(ctx)
    return html
  }
  if(ctx.page==='me'){
    const {user,roles,staff,flags,root}=ctx
    const crumb=root.querySelector('.s-breadcrumb>span')
    if(crumb)crumb.firstChild.textContent='工作台 '
    const links=[['tasks','todo','测评任务'],['reports','my-report',staff?'报告管理':'报告汇总'],
      ['history','my-history','历史对比'],['idp','idp','反馈与IDP']]
    if(user.role==='manager')links.push(['team','team-result','下属测评结果'])
    return `<div class="ev-header"><div class="s-row"><span class="s-symbol">${ico('person')}</span>
      <div><div class="ev-title">${e(user.name)}</div><small>${e(user.department)} · ${e(roles[user.role])}</small></div></div>
      <div class="s-tools">${link('返回工作台','inbox','','','btn')}${b(ico('logout')+' 退出登录','logout')}</div></div>
      <div class="ev-split ev-account"><section>${sec('账号信息',badge(roles[user.role]))}
      ${pairs([['账号',user.id],['工号',user.employee_no],['部门',user.department],['岗位',user.position],['职级',user.level]])}
      ${flags.demo?note('点击右上角头像可切换演示账号。'):''}</section>
      <section>${sec('常用入口')}${links.map(([key,icon,title])=>
        `<a class="ev-shortcut" href="?page=${key}"><span class="ev-icon">${ico(icon)}</span>${title}${ico('right')}</a>`).join('')}</section></div>`
  }
  if(ctx.page==='todo'){
    const {assignmentRoster}=await import('./assignment.js')
    ctx.assignmentRoster=values=>assignmentRoster(ctx,values)
  }
  ctx.relationLayout=v=>relationPage(ctx,v)
  return original(ctx)
}
