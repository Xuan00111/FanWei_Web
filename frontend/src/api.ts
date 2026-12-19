export class RequestError extends Error {
  code?: string
  requestId?: string
  details?: unknown[]
  status: number
  kind: 'http' | 'timeout' | 'network'
  constructor(message: string, status = 0, kind: 'http' | 'timeout' | 'network' = 'http') {
    super(message)
    this.name = 'RequestError'
    this.status = status
    this.kind = kind
  }
}

// randomUUID is unavailable on some plain HTTP intranet deployments.
export function operationKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function request<T>(url: string, method = 'GET', body?: unknown, config: {timeoutMs?: number; idempotencyKey?: string} = {}): Promise<T> {
  const options: RequestInit = { method, credentials: 'same-origin' }
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }
  if (config.idempotencyKey) {
    options.headers = { ...options.headers, 'Idempotency-Key': config.idempotencyKey }
  }
  const controller = config.timeoutMs ? new AbortController() : null
  if (controller) options.signal = controller.signal
  const timer = controller ? setTimeout(() => controller.abort(), config.timeoutMs) : null
  try {
    const response = await fetch('/api' + url, options)
    if (!response.ok) {
      const value = await response.json().catch(() => ({}))
      const message = Array.isArray(value.detail)
        ? value.detail.map((issue: {msg: string}) => issue.msg).join('；')
        : value.detail
      const error = new RequestError(typeof message === 'string' ? message : `请求失败（${response.status}）`, response.status)
      error.code = value.code
      error.requestId = value.request_id
      error.details = value.details
      throw error
    }
    return await response.json() as T
  } catch (error) {
    if (error instanceof RequestError) throw error
    if (controller?.signal.aborted) throw new RequestError('请求超时，请重新读取状态后再操作。', 0, 'timeout')
    throw new RequestError('网络或响应异常，请检查连接后重新读取状态。', 0, 'network')
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

export type Person = {department_id?:string; position?:string|null; employee_no?:string|null; level?:string|null;  id:string; name:string; role:string; department:string; manager_id?:string; active:boolean }
export type CurrentUser = Person & {
  user_id: string
  roles: string[]
  permissions: string[]
  scope: { assignment: 'all' | 'direct' | 'none'; cross_department: 'disabled' | 'synthetic_only' }
  synced_at: string | null
  org_snapshot_id: string | null
}
export type Page<T> = {items:T[]; total:number; next_cursor:number|null}
export type Candidate = {user_id:string; display_name:string; department_name:string; selectable:boolean; reason_code:string|null}
export type Department = {id:string; name:string; parent_id:string|null}

export function getCandidates(project:string, subject:string, params:URLSearchParams) {
  return request<Page<Candidate>>('/projects/' + encodeURIComponent(project) + '/relations/' +
    encodeURIComponent(subject) + '/candidates?' + params)
}
export type Capabilities = {demo:boolean; sso:boolean}
export type Participant = {id:string; name:string; department:string; review:string; manual_only:boolean}
export type Weights = {up:number; self:number; peer:number; down:number}
export const defaultWeights:Weights = {up:30,self:25,peer:20,down:25}
export type Project = {rules:{weights:Weights}; id:string; name:string; bank_id:string; status:string; start_at:string|null; end_at:string|null; open_at:string|null; send_mode:string; participants:Participant[]; notice_templates:Record<string,string>}
export type Progress = Participant & {assigned:number; submitted:number}
export type Question = {id:string; dimension:string; prompt:string; kind:'scale'|'text'; required:boolean; options:Record<string,string>; role_prompts:Record<string,string>}
export type Bank = {id:string; name:string; version:number; version_label?:string; items:Question[]}
export function catalogVersion(item: {version:number; version_label?:string}) {
  return item.version_label?.trim() || 'V' + item.version
}
export type Task = {id:string; subject_id:string; started_at:string|null; end_at:string|null; project:string; project_id:string; subject:string; relation:string; status:string; attempt:number}
export type TaskDetail = Task & {rework_mode?:'FULL_RETAKE'|'SUBJECTIVE_ONLY'|null; writable:boolean; revision:number; allow_na:boolean; items:Question[]; bank_version:number; answers:Record<string,string|number|null>}
export type Dimension = {weighted?:number|null; other:number|null; self:number|null; groups:Record<string,number|null>}
export type Score = {other_overall?:number|null; weights?:Weights; overall:number|null; dimensions:Record<string,Dimension>; valid_count:number}
export type ScoreRow = Score & {subject_id:string; subject:string}
export type ReportContent = {summary:string; strengths:string; development:string; actions:string; feedback:string}
export type Report = {grant_revision?:number; recipient_count?:number; access?:{can_view:boolean;can_download:boolean;can_edit:boolean;can_manage_grants:boolean}; id:string; revision:number; project_id:string; project:string; subject_id:string; subject:string; department:string; version:number; status:string; source:string; content:ReportContent; score:Score; notification_status:string|null; manual_only:boolean; confirmed_at:string|null; published_at:string|null}
export const relationName: Record<string,string> = {self:'自评',up:'上级评价',peer:'平级评价',down:'下属评价'}
export const stateName: Record<string,string> = {draft:'草稿',review:'待审核',customer:'待客户确认',confirmed:'待发送',published:'已发布',returned:'已退回',approved:'已审核',active:'作答中',closed:'已关闭',pending:'待处理',submitted:'已提交',valid:'有效',excluded:'已剔除',queued:'待通知',skipped:'已跳过',sent:'已通知',simulated:'演示通知',failed:'通知失败',sending:'通知中'}
