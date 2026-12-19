import type { Prototype, RecordData } from '../runtime.ts'

export const KEY = 'sendex:1217:mock:v2'
export type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export interface LocalData {
  version: string
  state: RecordData
  database: RecordData
  read: Record<string, Record<string, boolean>>
  metadata: RecordData
}
// Published projects keep independent answer books and frozen question banks.
// Organization, audit, settings, the catalogue and the list of projects are shared.
const localState = new Set(['answers','relations','reports','anomalies','notifyLogs','policies','grants','repUpdates','repLate'])
const localTables = new Set(['PROJECT','TASKS','SCORES','RATER_PROGRESS','UNFINISHED','PROGRESS'])
function empty(): LocalData {
  return { version: '', state: {}, database: {}, read: {}, metadata: {} }
}

export class Conflict extends Error {
  constructor() { super('另一个页面已更新模拟数据。请刷新后再操作，避免覆盖新记录。') }
}

export class StorageFailure extends Error {
  constructor() { super('浏览器无法保存模拟数据，请检查本地存储空间。此次修改已撤销。') }
}

export function browserStorage(): StoragePort | undefined {
  try {
    const storage = window.localStorage
    // Only import a single, recognizable 12/17 v2 store. Do not touch the earlier edition.
    if (storage.getItem(KEY) === null && !storage.getItem(KEY + ':imported')) {
      const previous = Object.keys(storage).filter(k => k.endsWith(':1217:mock:v2'))
      if (previous.length === 1) {
        const raw = storage.getItem(previous[0])
        const value = raw && JSON.parse(raw)
        if (value?.version && value.state && value.read && value.database && value.metadata) {
          storage.setItem(KEY, raw!)
          storage.setItem(KEY + ':imported','1')
        }
      }
    }
    return storage
  } catch { return undefined }
}

export class LocalStore {
  private data: LocalData
  readonly persistent: boolean
  private readonly disk?: StoragePort
  constructor(disk?: StoragePort) {
    this.disk = disk
    this.persistent = !!disk
    this.data = this.readDisk()
  }
  private readDisk(): LocalData {
    const raw = this.disk?.getItem(KEY)
    if (!raw) return empty()
    const state = JSON.parse(raw)
    if (!state?.version || !state.read || !state.state || !state.database || !state.metadata) {
      throw Error('模拟数据版本不兼容，请重置本地演示。')
    }
    return state
  }
  isStale() {
    return this.persistent && this.readDisk().version !== this.data.version
  }
  load(app: Prototype, project?:string) {
    for (const [key, value] of Object.entries(this.data.database)) app.DB[key] = structuredClone(value)
    for (const [key, value] of Object.entries(this.data.state)) app.S[key] = structuredClone(value)
    const space=project && Object.hasOwn(this.metadata.spaces || {},project) ? this.metadata.spaces[project] : undefined
    if (space && project) {
      const initialRule = app.DB.PROJECT.rule
      const record = app.S.projects.find((p:RecordData)=>p.id===project)
      Object.assign(app.DB,structuredClone(space.database))
      Object.assign(app.S,structuredClone(space.state))
      if (record) Object.assign(app.DB.PROJECT,structuredClone(record))
      Object.assign(initialRule,app.DB.PROJECT.rule,{minSample:record?.minSample || app.DB.PROJECT.rule.minSample})
      app.DB.PROJECT.rule=initialRule
      app.S.scopeId=project
      app.S.projId=project
    }
    this.loadInbox(app)
  }
  private inboxId(app: Prototype) {
    return (app.S.scopeId ? app.S.scopeId+'/' : '')+app.S.ident
  }
  loadInbox(app: Prototype) {
    app.S.read = { ...this.data.read[this.inboxId(app)] }
  }
  get metadata(): RecordData { return this.data.metadata }
  get version() { return this.data.version }

  // A complete user action is committed with one setItem. Keep form input,
  // open dialogs, callbacks and uploaded files out of the persistent data.
  save(app: Prototype, fields: readonly string[], metadata: RecordData) {
    if (this.isStale()) throw new Conflict()
    const next = { ...this.data, state: { ...this.data.state }, database: { ...this.data.database },
      read: { ...this.data.read }, metadata, version: crypto.randomUUID() }
    const space=app.S.scopeId ? metadata.spaces?.[app.S.scopeId] : undefined
    if (app.S.scopeId && !space) throw new Conflict()
    for (const key of fields) {
      if (key === 'read') next.read[this.inboxId(app)] = { ...app.S.read }
      else if (space && localState.has(key)) space.state[key]=app.S[key]
      else if (key.startsWith('DB.')) {
        const field = key.slice(3)
        const target = space && localTables.has(field) ? space.database : next.database
        if (app.DB[field] !== undefined) target[field] = app.DB[field]
      } else if (key === 'importLogs') {
        next.state.importLogs = (app.S.importLogs || []).map(({raw, ...row}: RecordData) => row)
      } else if (app.S[key] !== undefined) next.state[key] = app.S[key]
    }
    const text = JSON.stringify(next)
    try { this.disk?.setItem(KEY, text) }
    catch { throw new StorageFailure() }
    this.data = JSON.parse(text)
  }
  reset() {
    this.disk?.removeItem(KEY)
    this.data = empty()
  }
}
