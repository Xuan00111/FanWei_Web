import {reminderDays} from './notices.js'

export function mailOptions(mail){
  const modes={ready:'已配置，可实际发送',simulated:'仅演练',missing:'未配置或配置有误'}
  const senders=[['company','公司邮箱 · '+modes[mail.company]]]
  if(mail.personal)senders.push(['personal','我的 HR 邮箱 · '+modes[mail.personal]])
  if(mail.sender==='keep')senders.push(['keep','保留原 HR 邮箱 · '+modes[mail.current]])
  return senders
}

export const mailEvents=[['launch','项目启动'],['release','发卷通知'],['anomaly','异常答卷'],
  ['assignment','催指定'],['answer','催作答'],['return','退回重填'],['report','报告授权']]

export function pendingMailHint(mail){
  const counts=mail.pending_mailboxes
  if(!counts?.total)return ''
  const issues=[]
  if(counts.unverified)issues.push(counts.unverified+' 人未验证')
  if(counts.missing)issues.push(counts.missing+' 人缺少邮箱')
  if(counts.inactive)issues.push(counts.inactive+' 人账号未启用')
  const summary='待答人员 '+counts.total+' 人，邮箱已验证 '+counts.verified+' 人'
  return summary+(issues.length?'，'+issues.join('，')+'。请管理员在「账号管理」核对账号和邮箱，向未验证人员发送验证邮件。':'。')
}

export function mailValues(panel){
  const find=name=>panel.querySelector('[name="'+name+'"]')
  return {
    email_events:[...panel.querySelectorAll('[name=email_events]:checked')].map(el=>el.value),
    email_sender:find('email_sender').value,
    email_days:reminderDays(find('email_days').value),
    email_overdue:find('email_overdue').checked
  }
}

export function mailSaved(panel,saved){
  panel.querySelector('[name=email_days]').value=saved.email_days.join(',')
  const select=panel.querySelector('[name=email_sender]')
  if(select.value!=='keep')select.querySelector('option[value=keep]')?.remove()
}
