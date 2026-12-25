import {badge,e,empty,fmt,ico,link,options,tab} from '../shared/ui.js'
import {date} from '../shared/forms.js'
import {relationName,stateName} from '../shared/api.ts'
import {taskEditor,taskState} from './questions.js'
import {scoreEditor} from './scores.js'
import {projectEditor} from './project.js'

const identity=p=>[p.department,p.employee_no||p.rater_id||p.id].filter(Boolean).map(e).join(' · ')
const needle=s=>String(s||'').trim().toLowerCase()
const matches=(m,q)=>[m.name,m.department,m.employee_no,m.rater_id||m.id].some(v=>needle(v).includes(needle(q)))
const taskBadge=t=>badge(taskState(t),t.status==='pending'||t.disposition==='excluded'?'gray':t.disposition==='valid'?'ok':'warn')

export function directory(state){
  const {project,subject,filter}=state
  const list=project.people.flatMap(p=>{
    const hit=matches(p,filter),raters=hit?[]:p.tasks.filter(r=>matches(r,filter))
    if(!hit&&!raters.length)return []
    return [`<button class="cx-person" type="button" data-person="${e(p.id)}" aria-pressed="${p.id===subject?.id}">
      <span><b>${e(p.name)}</b><small>${p.tasks.length} 份问卷</small></span>
      <small>${identity(p)}</small>${raters.length?'<em>评价人　'+raters.map(r=>e(r.name)).join('、')+'</em>':''}</button>`]
  })
  return list.join('')||'<p class="cx-muted">没有匹配的人员</p>'
}

function tasks(state){
  const {subject,filter}=state
  if(!subject.tasks.length)return `<div class="cx-blank">${ico('todo')}<b>该人员没有留存的个人问卷</b>
    <p>可在个人评分里核对并修改分数。</p>
    <button class="btn" data-tab="scores" type="button">查看个人评分</button></div>`
  return `<div class="cx-task-list">${subject.tasks.map(r=>`<div class="cx-task ${filter&&matches(r,filter)?'cx-match':''}">
    <span class="cx-relation">${e(relationName[r.relation])}</span>
    <div><b>${e(r.name)}</b><small>${identity(r)}</small></div>${taskBadge(r)}
    <button class="btn sm" type="button" data-task="${e(r.id)}" aria-label="编辑 ${e(r.name)} 的问卷">编辑问卷</button></div>`).join('')}</div>`
}

function journal({project,records}){
  const members=new Map(project.people.map(p=>[p.id,p]))
  if(!records.length)return empty('这个项目还没有更正记录。')
  return `<div class="cx-journal"><p class="cx-muted">仅超级管理员可见，显示最近 100 条更正记录。</p>${records.map(row=>{
    const person=members.get(row.subject_id)
    return `<article><div>${badge(row.action)} <b>${e(person?.name||row.subject_id||project.config.name)}</b></div>
      <p>${e(row.reason)}</p><small>${date(row.created_at)} · ${e(row.actor_name||row.actor)} · 记录 #${row.id}
      ${row.task_id?' · 答卷 '+e(row.task_id):''}</small></article>`
  }).join('')}</div>`
}

const saveForm=(body,label)=>`<form class="cx-form">${body}
  <div class="cx-submit"><label>修改原因<input type="text" name="reason" autocomplete="off" placeholder="说明核对依据或修改原因" maxlength="1000" required></label>
    <button class="btn" type="button" data-refresh>撤销更改</button><button class="btn primary" type="submit">${label}</button></div>
  <div class="cx-error" data-save-error role="alert" hidden></div></form>`

function personal(state){
  const {project,subject,person,task,view,filter}=state
  if(!subject)return `<div class="cx-blank">${ico('person')}<b>项目尚未添加被评人</b>
    <p>可先编辑项目设置和问卷题干。</p><button class="btn" type="button" data-tab="project">编辑项目</button></div>`
  const current=person.result
  const metric=(name,value)=>`<div><span>${name}</span><strong>${value}</strong></div>`
  return `<div class="cx-work">
    <aside><div class="cx-find"><b>被评人</b> ${badge(project.people.length,'gray')}
      <input type="search" name="filter" aria-label="查找被评人或评价人" placeholder="姓名、工号或评价人" value="${e(filter)}"></div>
      <div class="cx-people">${directory(state)}</div></aside>
    <section class="cx-personal"><header>
      <div class="cx-current"><i>${e(subject.name.slice(0,1))}</i><div><h2>${e(subject.name)}</h2><small>${identity(subject)}</small></div></div>
      <div class="cx-stats">${metric('综合分',fmt(current.overall))}${metric('他评均分',fmt(current.other_overall))}
        ${metric('有效答卷',Number.isInteger(current.valid_count)?current.valid_count:'—')}${metric('关联报告',person.reports.length)}</div>
    </header>
    <div class="s-tabs">${tab('个人问卷（'+subject.tasks.length+'）','tasks',view==='tasks')+tab('个人评分','scores',view==='scores')}
      ${person.calculated?'':badge('计分预览','gray')}</div>
    ${view==='scores'?saveForm(scoreEditor(person),'保存评分'):
      task?saveForm(taskEditor(task,subject.tasks.find(r=>r.id===task.id)),'保存问卷'):tasks(state)}
    </section></div>`
}

export function workspace(state,notice){
  const {project,projects,view,banks}=state
  const mainTab=view==='scores'?'tasks':view
  const tabs=[['tasks','问卷与评分'],['project','编辑项目'],['history','更正记录']]
  return `<div class="cx">
    <div class="cx-heading"><h1>问卷与评分</h1><div>${link('项目总览','projects','','','btn sm')}
      <button type="button" data-refresh class="btn sm">重新读取</button></div></div>
    <div class="cx-project"><label>测评项目<select name="project" aria-label="选择测评项目">
      ${options(projects.map(p=>[p.id,p.name+'（'+p.id+'）']),project.id)}</select></label>
      ${badge(stateName[project.status]||project.status,project.status==='active'?'ok':'gray')}
      <div class="cx-tabs">${tabs.map(([key,label])=>`<button type="button" class="btn sm" aria-pressed="${key===mainTab}" data-tab="${key}">${label}</button>`).join('')}</div>
    </div>
    <div data-notice aria-live="polite" ${notice?'':'hidden'}>${e(notice)}</div>
    ${view==='project'?saveForm(projectEditor(project,banks),'保存项目'):view==='history'?journal(state):personal(state)}
  </div>`
}
