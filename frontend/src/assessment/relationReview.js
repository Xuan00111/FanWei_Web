import {request} from '../shared/api.ts'

// Submission requires exactly one 'up' assignment, and its rater must be the
// submitting direct manager. Do not address a notice by name or role alone.
function applicant(record) {
  const up = record.assignments.filter(a => a.relation === 'up')
  return up.length === 1 && up[0].rater_id === record.manager_id ? record.manager_id : null
}

async function notifyApproval(project, path, before, key) {
  const id = applicant(before)
  const after = await request(path,'GET',undefined,{timeoutMs:10000})
  if (!id || applicant(after) !== id || before.subject_id !== after.subject_id ||
      !['ready','approved'].includes(after.review) || after.exemption?.state !== 'approved')
    throw Error('无法核实申请人或豁免结果，未发送提醒。')
  const person = after.candidates.find(p => p.id === after.subject_id)
  if (!person || !after.manager) throw Error('人员资料不完整，未发送提醒。')
  const body = {
    target:'selected', people:[id], title:'评价人数豁免已通过',
    message:'您为' + person.name + '提交的人数豁免申请已通过。' +
      (after.review === 'ready' ? '请等待 HR 统一发卷。' : '作答任务已生成。')
  }
  const url = '/projects/' + encodeURIComponent(project) + '/notifications'
  const preview = await request(url,'POST',body,{timeoutMs:10000})
  if (!preview.snapshot || preview.count !== 1 || preview.skipped !== 0 ||
      preview.recipients?.length !== 1 || preview.recipients[0] !== after.manager)
    throw Error('收件人核对未通过，未发送提醒。')
  const sent = await request(url,'POST',{...body,snapshot:preview.snapshot},
    {idempotencyKey:key + '-notice',timeoutMs:10000})
  if (sent.sent !== 1 || !sent.batch_id) throw Error('未收到单人通知回执。')
}

export async function submitReview(project, record, decision, body, key, prompt) {
  const notify = decision === 'approve' && record.exemption?.state === 'pending'
  const note = notify ? '\n通过后将核对申请人并发送站内提醒。' : ''
  if (!confirm(prompt + note)) return
  const path = '/projects/' + encodeURIComponent(project) + '/relations/' + encodeURIComponent(record.subject_id)
  const result = await request(path + '/' + decision,'POST',body,{idempotencyKey:key})
  if (notify) {
    // Approval has committed independently. A failed notice must not invite
    // the reviewer to approve again, or be reported as a successful delivery.
    if (!['ready','approved'].includes(result.review)) {
      window.alert('审核结果未确认，未发送站内提醒。请刷新核对名单。')
    } else {
      try { await notifyApproval(project,path,record,key) }
      catch (err) { window.alert('名单已核准，申请人的站内提醒未确认。' + err.message) }
    }
  }
  location.reload()
}
