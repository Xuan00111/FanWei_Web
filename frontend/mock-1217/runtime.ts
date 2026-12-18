import type { Binding } from './bindings.ts'

export type Device = 'pc' | 'mobile'
export type Handler = (arg: string, el: HTMLElement, event?: Event) => void

// The baseline is plain JS. Its page renderers close over App.S and DB, so retain
// their root identities when restoring a snapshot or reverting a failed edit.
export type RecordData = Record<string, any>
export interface Prototype {
  S: RecordData
  DB: RecordData
  actions: Record<string, Handler>
  on(name: string, fn: Handler): void
  route(name:string,def:{render:(p:RecordData)=>string}):void
  comp(code:string):RecordData
  table(columns:RecordData[],rows:unknown[][]):string
  pageHead(title:string,sub?:string,actions?:string):string
  repTabs(tab:string):string
  stat(value:string|number,label:string,note?:string):string
  tag(label:string,style?:string):string
  go(page: string, params?: RecordData): void
  afterRender(fn: () => void): void
  render(): void
  esc(text: unknown): string
  toast(message: string, kind?: string): void
  logAudit(action: string, subject: string, sensitive?: boolean, note?: string): void
  confirm(title: string, body: string, button: string, accept: () => void): void
  modal(title: string, body: string, footer: string, width?: string): void
  closeModal(): void
  user(id: string): RecordData
  uname(id: string): string
  rel(id: string): RecordData | null
  inbox(uid?:string): RecordData[]
  today(): string
  nowTime(): string
  qTotal(): number
  countAnswered(taskId: string): number
  cycleState(project?: string): string
  questions(): RecordData[]
  reportsOf(pid: string): RecordData[]
  repOf(pid: string, uid: string): RecordData | undefined
  hasRole(role: string): boolean
  ident(): RecordData
  authDue(pid:string,uid:string): boolean
  unreadCount(uid?:string): number
  btn(text:string, action:string, arg?:string|null, style?:string): string
  canView(cid:string|undefined, uid:string, viewer:string): {ok:boolean, why:string}
}

export type Action = {
  binding: Binding
  arg: string
  el: HTMLElement
  confirmed?: boolean
  channel?: string[]
  note?: string
  origin?: string
  project?: string
  result?: string
  afterSave?: () => void
  prompt?: { title:string, body:string, button:string, field?:string, initial?:string, optional?:boolean }
  input?: string
  draft?: RecordData
}

declare global {
  interface Window {
    DB: RecordData
    BRAND: RecordData
    Hist: {cycle:(id:string)=>RecordData,scFor:(id:string,cid:string)=>RecordData}
    ReportView: (user:RecordData,sc:RecordData,viewer:string,cycle?:RecordData)=>string
    openReportWindow: (uid:string, viewer:string, cycle?:string) => boolean
    watermarkText: () => string
    downloaderText: () => string
    App: Prototype
    XlsxWriter: { download: (filename: string, sheets: RecordData[]) => Uint8Array }
    ImportView: { previewRows: () => RecordData[] }
    ScoreRule: { of: (pid: string) => RecordData, total: (result: RecordData, weights: RecordData) => number | null }
    ProjUtil: {pick:(key:string,kv?:string[][])=>string}
  }
}
