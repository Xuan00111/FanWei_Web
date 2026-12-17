import type { Prototype, RecordData } from '../runtime.ts'

export const KEY = 'sandex:1217:mock:v1'
export type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export interface LocalData {
  version: string
  state: RecordData
  database: RecordData
  read: Record<string, Record<string, boolean>>
  metadata: RecordData
}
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
    storage.getItem(KEY)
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
  load(app: Prototype) {
    for (const [key, value] of Object.entries(this.data.database)) app.DB[key] = structuredClone(value)
    for (const [key, value] of Object.entries(this.data.state)) app.S[key] = structuredClone(value)
    this.loadInbox(app)
  }
  loadInbox(app: Prototype) {
    app.S.read = { ...this.data.read[app.S.ident] }
  }
  get metadata(): RecordData { return this.data.metadata }
  get version() { return this.data.version }

  // A complete user action is committed with one setItem. Keep form input,
  // open dialogs, callbacks and uploaded files out of the persistent data.
  save(app: Prototype, fields: readonly string[], metadata: RecordData) {
    if (this.isStale()) throw new Conflict()
    const next = { ...this.data, state: { ...this.data.state }, database: { ...this.data.database },
      read: { ...this.data.read }, metadata, version: crypto.randomUUID() }
    for (const key of fields) {
      if (key === 'read') next.read[app.S.ident] = { ...app.S.read }
      else if (key.startsWith('DB.')) {
        const field = key.slice(3)
        if (app.DB[field] !== undefined) next.database[field] = app.DB[field]
      } else if (key === 'importLogs') {
        next.state.importLogs = (app.S.importLogs || []).filter((r: RecordData) => r.kind === '数据结果')
          .map(({raw, ...row}: RecordData) => row)
          .concat((app.DB.IMPORT_LOGS || []).filter((r: RecordData) => r.kind !== '数据结果'))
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
