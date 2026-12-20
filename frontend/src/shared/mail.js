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
