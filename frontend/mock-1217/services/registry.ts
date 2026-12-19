import { bindings, pageNames, type Binding, type Endpoint } from '../bindings.ts'
import type { Device, Prototype, Action } from '../runtime.ts'

const byPage = new Map<string,Binding[]>()
for (const b of bindings) {
  const key = b.page + '/' + b.event
  byPage.set(key,[...(byPage.get(key) || []),b])
}
// Native form reads, window listeners and child window controls have no App.on entry.
export const nativeEvents = new Set(['#ok-btn.onclick','keydown.Escape','query.account/page','printWin','closeWin',
  'click.outside','disabled','collectWiz','readAuth(w)','readAuth(ss)','readAuth(ra/ba)','checkbox/select','okBtn.onclick'])
export const eventNames = [...new Set(bindings.map(b => b.event))]

export function currentPage(app: Prototype, device: Device) {
  if (device === 'pc') return String(app.S.route)
  if (app.S.mLoggedOut) return 'm-login'
  if (app.S.m.cfm) return 'm-confirm'
  const { page, tab } = app.S.m
  return 'm-' + (page === 'home' ? tab : page)
}

export function lookup(device: Device, page: string, event: string, id?: string): Binding | undefined {
  const options = byPage.get(page + '/' + event) || byPage.get((device === 'mobile' ? 'm-home' : 'global') + '/' + event)
  return id ? options?.find(b=>b.id===id) : options?.[0]
}

export function bindingFor(app: Prototype, device: Device, event: string, arg: string, el?: HTMLElement) {
  const page = currentPage(app,device)
  const options = byPage.get(page + '/' + event)
  if (event === 'go') {
    const local = options?.find(b => b.title === '前往' + pageNames[arg])
    return local || lookup(device,'global','go')
  }
  if (event==='mSwitchAccount' && el?.tagName!=='SELECT' && page!=='m-login') {
    return lookup(device,'m-home',event)
  }
  if (event === 'impDel') {
    const item = app.S.importLogs?.find((row: {id:string}) => row.id === arg)
    if (!item) return
    return lookup(device,page,event,item.kind === '数据结果' ? 'B453' : 'B454')
  }
  if (event === 'doExportSel' || event === 'doExport') {
    const report = event === 'doExport' ? arg.startsWith('report|') : app.S.ex?.kinds?.report
    return options?.find(b=>b.category === (report ? '规则待确认' : '建议新增'))
  }
  if (event === 'noop') {
    if (page === 'settings') return options?.[['dict','param','channel'].indexOf(app.S.setTab)]
    if (page === 'org-sync') return options?.[el?.textContent?.trim() === '忽略' ? 1 : 0]
    if (page === 'report-edit') {
      const bar = el?.closest('.editor-toolbar')
      return bar ? options?.[Array.from(bar.children).indexOf(el!)] : options?.[5]
    }
    if (page === 'notify' && !el?.textContent?.includes('立即作答')) return
  }
  return lookup(device,page,event)
}

const fields: Record<string, string[]> = {}
function writes(events: string, collections: string) {
  for (const event of events.split(' ')) fields[event] = [...new Set(['audit', ...collections.split(' ').filter(Boolean)])]
}
writes('msgGo readAll mOpenAssign mOpenSurvey', 'read')
writes('saveRel mSaveRel', 'relations')
writes('answer openInput saveDraft submitSurvey mAnswer mOpenInput mSaveDraft mSubmit', 'answers DB.TASKS DB.RATER_PROGRESS')
writes('submitRel mSubmitRel applyExempt mApplyExempt approveExempt rejectExempt doReplace', 'relations DB.TASKS notifyLogs DB.RATER_PROGRESS')
writes('wizDraft', 'projects')
writes('wizDone', 'projects')
writes('saveProjCycle', 'projects DB.PROJECT DB.TASKS')
writes('saveAnomalyRule saveSendSetting saveScoreRule', 'projects DB.PROJECT')
writes('urgeAll urgeAllProj urgeUp urgeOne okBtn.onclick', 'notifyLogs DB.UNFINISHED DB.RATER_PROGRESS')
writes('keepSheet doReturnSheet', 'anomalies DB.TASKS answers notifyLogs')
writes('genReport genOne updReport doBatchGen fallbackTpl toggleAutoOff doPublish pubOne toggleGrant', 'reports notifyLogs repUpdates repLate')
writes('grantCycle revokeCycle', 'grants reports')
writes('saveEdit', 'reports DB.SCORES')
writes('toggleModel saveModel saveDim saveRenameDim saveCompEdit saveComp saveModelEdit miImport', 'DB.MODELS')
writes('toggleQbank saveQbank copyQbank saveQ qbiImport', 'DB.QBANKS')
writes('impDoData', 'talent importLogs')
writes('impDel', 'importLogs')
writes('nbToggleOn nbGrantToggle nbSave nbDel', 'ninebox')
writes('openMyReport openSubReport viewReport saveUser syncNow exportAudit togglePolicy runScoring', '')
writes('toggleAction saveGoal savePlan saveFeedback idpFile idpFileDel', 'DB.IDP')
writes('saveTpl','DB.NOTIFY_TPL')
writes('doCustomNotify','notifyLogs')
writes('repAuthSave repAuthReset','reports')
writes('regenSec restoreSec saveTplCfg','')
writes('saveWatermark brandSave brandReset','DB.SETTINGS')
writes('checkbox','DB.ROLES')
writes('exportRel exportUnfinished exportRepSum doExport doExportSel','exportLogs')
writes('impDoReport','importLogs')

export function collections(action: Action,scoped=false): readonly string[] {
  const { event, page, category, id } = action.binding
  if (scoped && ['mSubmit','submitSurvey','keepSheet','doReturnSheet'].includes(event)) {
    return [...new Set([...fields[event],'anomalies','reports','repLate','DB.SCORES','projects','DB.RATER_PROGRESS'])]
  }
  if (scoped && ['genReport','genOne','doBatchGen','updReport','fallbackTpl'].includes(event)) return [...fields[event],'DB.SCORES']
  if (category === '规则待确认') return action.confirmed ? ['audit'] : []
  if (id === 'B522' || id === 'B523') return action.confirmed ? ['audit','DB.SETTINGS'] : []
  if (id === 'B524') return ['audit']
  if (id === 'B409' && action.confirmed) return ['audit','DB.MODELS']
  if (category === '纯前端' || category === '仅演示') return []
  if ((event === 'mOpenAssign' || event === 'mOpenSurvey') && page !== 'm-msg') return []
  return fields[event] || []
}

// Multiple E codes in the checklist can be alternatives, not sequential requests.
export function steps(action: Action, app: Prototype): Endpoint[] {
  const { event, endpoints } = action.binding
  const edit = !!app.S.wiz?.draftId
  switch (event) {
    case 'wizDraft': return [edit ? 'E29' : 'E28']
    case 'wizDone': return [edit ? 'E29' : 'E28', 'E34', 'E36', 'E37', 'E31', 'E32']
    case 'saveProjCycle': return app.S.projects.find((p: {id:string}) => p.id === action.arg)?.status === '草稿' ? ['E29'] : ['E52']
    case 'saveSendSetting': return app.S.projects.find((p: {id:string}) => p.id === app.S.projId)?.status === '草稿' ? ['E29'] : ['E37']
    case 'okBtn.onclick': return [action.origin === 'urgeUnfinished' ? 'E50' : 'E49']
    case 'urgeRater': case 'urgeSubject': case 'urgeUnfinished': return []
    case 'qbiImport': return ['E22','E25']
    case 'nbSave': return [app.S.nbEdit?.isNew ? 'E82' : 'E83']
    case 'doPublish': return ['E93','E94','E77']
    case 'toggleGrant': case 'pubOne':
      return app.repOf(action.project!,action.arg)?.send === '已授权' ? ['E68','E69'] : ['E68','E69','E77']
    case 'saveUser': return ['E11']
    case 'openSurvey': case 'mOpenSurvey': {
      const task = app.DB.TASKS.find((x: {id:string}) => x.id === action.arg)
      return endpoints.filter(e => e !== 'E56' || (task?.status === '未开始' && !task.started))
    }
    default: return endpoints
  }
}
