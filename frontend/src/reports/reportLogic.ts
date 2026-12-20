import type { Report, ReportContent } from '../shared/api'

export const textLabels: Record<keyof ReportContent, string> = {
  summary: '总体解读', strengths: '优势', development: '待发展项',
  actions: '发展建议', feedback: '匿名开放题反馈摘要',
}

export function latestReports(reports: Report[]): Report[] {
  const latest = new Map<string, Report>()
  for (const report of reports) {
    const key = JSON.stringify([report.project_id, report.subject_id])
    const previous = latest.get(key)
    if (!previous || report.version > previous.version) latest.set(key, report)
  }
  return [...latest.values()]
}

export function latestPublished(reports: Report[]): Report[] {
  // A newer draft must never hide the currently available published report.
  return latestReports(reports.filter(report => report.status === 'published'))
}

export function average(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((value): value is number => value != null && Number.isFinite(value))
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null
}

export function difference(a: number | null | undefined, b: number | null | undefined): number | null {
  return a == null || b == null ? null : a - b
}

export function spread(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((value): value is number => value != null && Number.isFinite(value))
  return valid.length >= 2 ? Math.max(...valid) - Math.min(...valid) : null
}

export function contentChanged(report: Report, draft: ReportContent | null): boolean {
  return draft !== null && (Object.keys(textLabels) as Array<keyof ReportContent>)
    .some(key => (report.content[key] ?? '') !== (draft[key] ?? ''))
}

type ReportRequest = (url: string, method: string, body?: ReportContent) => Promise<Report>

export async function applyReportAction(
  report: Report, draft: ReportContent, action: string, request: ReportRequest,
  saved: (report: Report) => void,
): Promise<{ report: Report; requiresReview: boolean }> {
  let current = report
  const endpoint = (action = '') => {
    const path = '/reports/' + encodeURIComponent(current.id) + action
    return current.revision == null ? path : path + '?revision=' + current.revision
  }
  if (action === 'save' || contentChanged(report, draft)) {
    current = await request(endpoint(), 'PUT', { ...draft })
    // Update local state immediately, even if the following action fails.
    saved(current)
    if (action !== 'review') return { report: current, requiresReview: action !== 'save' }
  }
  if (action !== 'save') current = await request(endpoint('/' + action), 'POST')
  return { report: current, requiresReview: false }
}

export function reportReleasePayload(reports: ReadonlyArray<Pick<Report, 'id' | 'revision' | 'grant_revision'>>) {
  if (!reports.length || reports.some(r => !Number.isSafeInteger(r.revision) || r.revision < 1)) {
    throw new Error('报告修订号缺失，请刷新后重新确认要开放的版本')
  }
  if (reports.some(r => !Number.isSafeInteger(r.grant_revision) || (r.grant_revision ?? -1) < 0))
    throw new Error('授权名单修订号缺失，请刷新后核对')
  return {
    grant_revisions: Object.fromEntries(reports.map(r => [r.id, r.grant_revision])),
    report_ids: reports.map(r => r.id),
    revisions: Object.fromEntries(reports.map(r => [r.id, r.revision])),
  }
}
