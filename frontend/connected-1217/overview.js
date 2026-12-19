import {e,b,link,stat,tag,tools,card,empty,table,date} from './ui.js'
import {catalogVersion,relationName} from '../src/api.ts'

const ratio=(n,total)=>total?Math.round(n/total*100)+'%':'—'
export function projectRows(ctx,rows,banks){
  const names=new Map(banks.map(b=>[b.id,b.name+' · '+catalogVersion(b)]))
  const labels=['项目名称','状态','测评周期','被评价者','计分规则（总分权重）','报告授权','关系完成率','答卷回收率','负责人','操作']
  const create=ctx.user.role==='hr'
  return '<div class="card projList">'+table(labels.map((label,i)=>({label,act:i===9,num:[3,6,7].includes(i)})),rows.map(p=>{
    const {staff,relations_ready,assigned,submitted}=p.summary
    const n=p.participants.length
    const weights=['up','self','peer','down'].map(k=>relationName[k].replace('评价','')+' '+(p.rules.weights?.[k]??0)+'%').join(' ｜ ')
    const draft=p.status==='draft'
    const go=(text,page)=>link(text,page,'',p.id,'btn sm')
    const status=p.status==='active'&&n&&!assigned&&relations_ready<n?'评价关系指定中':ctx.status(p.status)
    const day=at=>at?e(new Date(at).toLocaleDateString('zh-CN')):'未设置'
    return [
      link(p.name,'projects','',p.id)+'<div class="live-note">'+e(names.get(p.bank_id))+'</div>',
      tag(status,draft?'warn':p.status==='closed'?'gray':'info'),day(p.start_at)+'<br>至 '+day(p.end_at),n+' 人',
      '<small>'+weights+'</small>',link(p.send_mode==='auto'?'定时 / 自动':'手动开放','rules','',p.id),
      ratio(relations_ready,n),ratio(submitted,assigned)+'<div class="live-note">'+submitted+' / '+assigned+'</div>',staff.map(e).join('、'),
      '<div class="ops"><div class="ops-row">'+(create&&draft?b('继续编辑','editProject',p.id,'sm primary')+b('发布项目','publish',p.id,'sm'):'')+
        (create&&p.status==='closed'&&p.can_reopen?b('重新启用','showReopen',p.id,'sm'):'')+
        go('详情','projects')+go('计分规则','scores')+go('报告授权设置','rules')+go('通知与提醒','notify')+(create?b('复制','copyProject',p.id,'sm'):'')+'</div>'+
        '<div class="ops-row">'+go('评价关系处理','relations')+go('异常答卷处理','scores')+go('进度看板','progress')+go('报告','reports')+'</div></div>'
    ]
  }))+'</div>'
}
export function tasks(ctx,{ordered,count,openTask,alerts,assignments,managed,progress,workspace}){
  const done=ordered.filter(r=>r.state==='submitted')
  const pending=ordered.filter(r=>r.state!=='submitted')
  const metrics=[[count,'待我作答'],[done.length,'已完成作答'],[workspace.assignments.length,'待指定评价人'],[workspace.progress.length,'对我的评价']]
  const heading=(label,n)=>`<div class="msec">${label}<span class="cnt">${n} 项</span></div>`
  const stateText={waiting:'尚未开放',expired:'已截止',closed:'已关闭',submitted:'已提交'}
  const subject=t=>t.relation==='self'?'自评（本人）':'评价 '+e(t.subject)
  const note=t=>t.reminder?'<div class="alert warn">催办提醒 · '+date(t.reminder.created_at)+' '+e(t.reminder.message)+'</div>':''
  const mode=t=>tag(e(relationName[t.relation]),t.relation==='self'?'info':'gray')
  const percent=t=>t.total_count?Math.round(100*t.answered_count/t.total_count):0
  const meter=t=>t.total_count?window.App.progress(percent(t))+'<small>'+t.answered_count+' / '+t.total_count+'（'+percent(t)+'%）</small>':'—'
  if(ctx.mobile){
    const item=({t,state})=>`<div class="mcard task-card">
      <div class="t1">${subject(t)} ${mode(t)}</div><div class="t2">${e(t.project)} · 第 ${t.attempt} 轮</div>
      <div class="t3">${state==='pending'?'截止 '+date(t.end_at)+'　 '+meter(t):e(stateText[state])}</div>
      ${state==='pending'?note(t):''}<div class="row">${openTask(t,state)}</div></div>`
    return '<div class="mstat">'+metrics.slice(0,workspace.assignments.length?3:2).map(([n,label])=>
      `<div><div class="v">${n}</div><div class="l">${label}</div></div>`).join('')+'</div>'+alerts+
      (assignments?heading('待指定评价人',workspace.assignments.length)+assignments:'')+managed+
      heading('参与的测评',pending.length)+(pending.map(item).join('')||empty('没有待完成的作答任务'))+
      (done.length?heading('已完成',done.length)+done.map(item).join(''):'')+
      (progress?heading('对我的评价',workspace.progress.length)+progress:'')
  }
  const list=(label,items)=>card(label+' · '+items.length,ctx.grid(['项目名称','评价对象','评价关系','轮次','进度','截止时间','操作'],items.map(({t,state})=>[
    e(t.project)+(state==='pending'?note(t):''),e(t.subject),mode(t),t.attempt,state==='pending'?meter(t):e(stateText[state]),date(t.end_at),openTask(t,state)])))
  return '<div class="grid g4 live-stats">'+metrics.map(([n,label])=>stat(n,label)).join('')+'</div>'+alerts+
    (assignments||managed?card('指定评价人',assignments+managed):'')+list('参与的测评',pending)+(done.length?list('已完成',done):'')+
    (progress?card('对我的评价',progress):'')
}
