import type { Action, Device, Prototype, RecordData } from '../runtime.ts'
import { changeRole, editBars, field, requireRole, roleFields, setBrand, settings } from './preferences.ts'
import { archive, archiveFields, development, developmentPicker, team } from './development.ts'
import { updateBadges, prepareNotice, installInbox, noticeTemplate, simulateNotice } from './notices.ts'
import { pending, refreshRules, reportReader } from './rules.ts'
import { editorFields, templateFields, editorAction, template, rememberEdit, formatReport } from './editor.ts'
import { exportLocal } from './exports.ts'
import { scopeControl } from './scope.ts'
import { draftScore, installCalculations, scoreDetails } from './calculation.ts'
import { anonymousDetail, checkAction, limitPage, prepareCycle, reviewFields } from './boundaries.ts'

const ready = new WeakSet<Prototype>()
export function setUp(app:Prototype,device:Device,meta:RecordData) {
  setBrand(app,meta)
  if (ready.has(app)) return
  ready.add(app)
  installInbox(app)
  if (device==='mobile') return
  // The original prototype uses u2 as a catch-all. Empty profiles must not
  // inherit a different employee's plans, feedback or attachment rows.
  for (const u of app.DB.USERS) app.DB.IDP[u.id] ??= {plans:[],feedback:[]}
  app.on('checkbox',()=>{})
  window.openReportWindow=reportReader(app)
  installCalculations(app)
}

export function scopeLanguage(text:string) {
  return text.replace(/(?:默认同时|即同时)?可查看、可下载完整报告/g,'可在线查阅报告')
    .replace(/查看、下载/g,'查看')
    .replace(/无需另行开通下载权限/g,'模拟版暂未开放下载')
    .replace(/可下载原文件/g,'查看归档信息')
    .replace('已上传','已在本机登记')
}

function explain(root:Element|null) {
  if (!root) return
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  let node:Node|null
  while ((node=walker.nextNode())) {
    if (!node.nodeValue?.includes('下载') || node.parentElement?.closest('textarea,input,.editor-area,pre')) continue
    const text=scopeLanguage(node.nodeValue)
    if (text!==node.nodeValue) node.nodeValue=text
  }
}

export function refreshPage(app:Prototype,device:Device,meta:RecordData) {
  if (device==='mobile') return
  const {route}=app.S
  scopeControl(app,device,meta)
  if (!limitPage(app)) return
  reviewFields(app)
  for (const el of document.querySelectorAll<HTMLButtonElement>('button.disabled:not([data-act])')) {
    el.disabled=true
    el.title=el.textContent?.includes('未授权')?'等待授权后可查阅':'请先修正导入文件中的错误'
  }
  updateBadges(app)
  if (route==='roles') roleFields(app)
  if (route==='report-tpl') templateFields(meta)
  if (route==='report-edit') editorFields(app,meta)
  if (route==='report-view' || route==='sub-report') {
    const report=app.repOf(app.S.repPid || app.DB.PROJECT.id,app.S.params.subject || 'u2')
    formatReport(document, report?.templateSpec)
  }
  if (route==='idp') developmentPicker(app)
  if (route==='import') archiveFields(app)
  if (route==='export') {
    const text=document.querySelector('.main .alert.info')
    if (text) text.textContent='当前仅支持关系与作答元数据的本地模拟导出。请取消勾选个人报告，表格不含评分明细、开放题和评价人姓名。'
  }
  if (route==='settings' && (!app.S.setTab || app.S.setTab==='brand')) {
    const f=document.querySelector<HTMLInputElement>('[data-change="brandFile"]')
    if (f) f.accept='image/png,image/jpeg,image/webp'
  }
  if (route==='settings' && !app.hasRole('admin')) {
    const copy=document.querySelector('.main .page-head .sub')
    if (copy) copy.textContent='当前为只读预览。请切换到超级管理员进行本地修改。'
  }
  refreshRules(app,meta)
  if (['report-list','report-view','sub-report','my-report','team-result','send-setting','project'].includes(route)) {
    explain(document.querySelector('.main'))
  }
}

export function refreshDialog(app:Prototype,meta:RecordData) {
  const root=document.getElementById('modal-root')
  if (!root?.childElementCount) return
  explain(root)
  if (root.querySelector('[data-act="dropSheet"],[data-act="impDel"],[data-act="impDl"]')) refreshRules(app,meta)
}

export function applyExtension(app:Prototype,cmd:Action,meta:RecordData,original:()=>void) {
  const { page,event,id,category } = cmd.binding
  checkAction(app,cmd,meta)
  if (app.S.scopeId) {
    if (event==='viewScore') {
      scoreDetails(app,cmd,meta)
      return true
    }
    if (['viewReport','openEdit'].includes(event) && !app.DB.SCORES[cmd.arg]) throw Error('请先用本项目的有效答卷生成报告。')
    if (['genReport','genOne','updReport','fallbackTpl'].includes(event)) {
      const report=app.repOf(cmd.project!,cmd.arg)
      if (report?.send==='已授权') throw Error('请先撤销授权，核对版本后再更新。')
      const score=draftScore(app,cmd.arg)
      if (cmd.confirmed || event==='genOne' || event==='fallbackTpl') app.DB.SCORES[cmd.arg]=score
    }
  }
  if (category==='规则待确认') pending(app,cmd,meta)
  else if (['viewSheet','returnSheet'].includes(event)) {
    original()
    anonymousDetail(app,cmd)
  }
  else if (event==='projCycle') {
    original()
    prepareCycle(app,cmd.arg)
  }
  else if (page==='settings' && ['brandSave','brandReset','brandFile','noop'].includes(event)) settings(app,cmd,meta,original)
  else if (event==='checkbox') changeRole(app,cmd)
  else if (event==='viewBars') {
    app.S.mockBarsCode=cmd.arg
    original()
  }
  else if (id==='B409') editBars(app,cmd)
  else if (page==='idp' && event!=='go') development(app,cmd,original)
  else if (['teamCidSel','cmpWith','cmpHistory'].includes(event)) team(app,cmd,original)
  else if (event==='customNotify') {
    original()
    prepareNotice(app,cmd.project!)
  }
  else if (event==='doCustomNotify') simulateNotice(app,cmd)
  else if (event==='saveTpl' || id==='B251') noticeTemplate(app,cmd,original)
  else if (['exportRel','exportUnfinished','exportRepSum','doExport','doExportSel'].includes(event)) exportLocal(app,cmd)
  else if (event==='saveWatermark') {
    requireRole(app,'hr','admin')
    if (field('wm-text').length>100) throw Error('水印请控制在 100 个字符以内。')
    original()
  }
  else if (event==='impDoReport' || event==='impView') archive(app,cmd,original)
  else if (['repAuthSave','repAuthReset'].includes(event)) {
    requireRole(app,'hr')
    const report=app.repOf(cmd.project!,cmd.arg)
    if (!report) throw Error('无法找到此报告。')
    if (report.send==='已授权') throw Error('请先撤销现有授权，核对读者后重新授权。')
    original()
    report.policyRevision=(report.policyRevision || 0)+1
  }
  else if (event==='failReason') {
    const report=app.repOf(cmd.project!,cmd.arg)
    if (!report?.err) throw Error('没有失败记录。')
    original()
  }
  else if (page==='report-edit' && ['regenSec','restoreSec','aiLogs','noop'].includes(event)) editorAction(app,cmd,meta,original)
  else if (page==='report-tpl' && ['saveTplCfg','testAI','noop'].includes(event)) template(app,cmd,meta)
  else {
    if (event==='saveEdit') rememberEdit(app,meta)
    return false
  }
  return true
}
