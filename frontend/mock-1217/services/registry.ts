import { bindings, type Binding, type Endpoint } from '../bindings.ts'
import type { Device, Prototype, Action } from '../runtime.ts'

const byPage = new Map(bindings.map(b => [b.page + '/' + b.event, b]))
export const eventNames = [...new Set(bindings.map(b => b.event))]

export function currentPage(app: Prototype, device: Device) {
  if (device === 'pc') return String(app.S.route)
  if (app.S.mLoggedOut) return 'm-login'
  const { page, tab } = app.S.m
  return 'm-' + (page === 'home' ? tab : page)
}

export function lookup(device: Device, page: string, event: string): Binding | undefined {
  return byPage.get(page + '/' + event) || byPage.get((device === 'mobile' ? 'm-home' : 'global') + '/' + event)
}

export function bindingFor(app: Prototype, device: Device, event: string, arg: string) {
  // Numeric imports and external report files reuse a button. Only the former
  // belongs to categories 1–3.
  if (event === 'impDel' && app.S.importLogs?.find((row: {id:string}) => row.id === arg)?.kind !== '数据结果') return
  return lookup(device, currentPage(app, device), event)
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
writes('wizDone', 'projects policies relations DB.TASKS notifyLogs')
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

export function collections(action: Action): readonly string[] {
  const { event, page } = action.binding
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
