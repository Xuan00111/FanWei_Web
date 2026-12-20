import * as dom from '../shared/dom.js'
// Use the audited, project-scoped export and keep its six columns unchanged.
const headers = ['答卷编号','被评人','关系','题目','答案','有效状态']

export function answerExport(action, project, style = '') {
  action('exportAnswerExcel', async (_, button) => {
    const id = typeof project === 'function' ? project(button) : project
    if (!id) throw Error('请先选择项目')
    const response = await fetch('/api/projects/' + encodeURIComponent(id) + '/answers.csv', {
      credentials: 'same-origin', cache: 'no-store', headers: {Accept:'text/csv'}
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw Error(typeof error.detail === 'string' ? error.detail : '无法读取答卷（' + response.status + '）')
    }
    if (!/^text\/csv(?:;|$)/i.test(response.headers.get('content-type') || ''))
      throw Error('未收到答卷明细，请检查登录状态或导出接口')
    const [text, {parseCSV}] = await Promise.all([response.text(), import('../shared/workbook.js')])
    const rows = parseCSV(text, true)
    if (!rows.length || rows.some(row => row.length !== headers.length) || headers.some((name,i) => rows[0][i] !== name))
      throw Error('答卷明细字段不完整，已停止导出')
    if (rows.length === 1) throw Error('当前项目暂无已提交的答卷明细')
    if (rows.length > 1048576) throw Error('明细超过 Excel 单表行数上限，请下载 CSV')
    await import('../../reference/js/xlsx-write.js')
    const writer = window.XlsxWriter
    // Inline strings preserve leading zeroes and do not execute formula-like text.
    writer.download('答卷原始数据-' + id + '.xlsx', [{
      name:'已交答卷明细', widths:[38,22,12,22,55,16], freeze:1,
      rows:rows.map((c,i) => i ? {c,s:writer.S.DATA} : {c,s:writer.S.HEAD,h:25})
    }])
  })
  return dom.btn('导出原始数据（Excel）','exportAnswerExcel',null,style,
    ' type="button" title="本项目已提交答卷的逐题明细，不含评价人身份"')
}
