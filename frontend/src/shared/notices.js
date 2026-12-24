export const noticeNames={task:'发卷',assignment:'催指定',reminder:'催答卷',report:'报告开放'}
export const noticeKey=k=>k==='assignment'?'assignment_reminder':k

export const automaticNotices=[
  ['launch','指定评价人','发布后立即通知直属主管一次'],
  ['assignment','催指定','每天或按提前天数提醒未完成指定的主管'],
  ['release','发卷通知','名单通过且到达开始时间后，通知每位评价人一次'],
  ['answer','催作答','按下方设置提醒未提交的评价人，含退回重填'],
  ['anomaly','异常答卷','触发异常规则时通知项目 HR'],
  ['return','退回重填','HR 退回时立即通知原评价人'],
  ['report','报告授权','手动或自动授权生效时，仅通知获授权的读者']
]

export function channelOptions(flags){
  const oa=flags.demo?'OA（模拟）':flags.internal&&!flags.oa_push?'OA（未启用）':'OA'
  return [['off','停用'],['inbox','仅站内'],['oa','站内 + '+oa],['oa_only','仅'+oa]]
}

export function currentChannel(config,key){
  return config[key+'_channel']||(key==='return'&&config.release_channel)||'oa'
}

export function channelHelp(flags){
  if(!flags.internal)return '每类通知可单独设置渠道。停用通知后，待办任务仍会保留。'
  return flags.oa_push?'只有核准 OA 登录的在职人员可接收泛微消息。独立账号仅接收选中的站内通知。':
    '此环境未启用泛微消息。“站内 + OA”仅发送站内通知，“仅 OA”会跳过。'
}

export function reminderDays(text) {
  const days=[...new Set(text.split(/[,，\s]+/).filter(Boolean).map(Number))]
  if(days.length>10||days.some(day=>!Number.isInteger(day)||day<1||day>30))
    throw new Error('每类最多填 10 个天数，请输入 1 到 30 之间的整数')
  return days
}
