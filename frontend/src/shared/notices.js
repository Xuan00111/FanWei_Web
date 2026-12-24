export const noticeNames={task:'发卷',assignment:'催指定',reminder:'催答卷',report:'报告开放'}
export const noticeKey=k=>k==='assignment'?'assignment_reminder':k

export const moreTemplates=[
  ['launch_title','指定评价人标题','请为下属{{被评价人}}指定评价人'],
  ['launch','指定评价人正文','{{上级姓名}}，您好！请在 {{截止日期}} 前为{{被评价人}}指定评价人。\n{{指定链接}}'],
  ['anomaly_title','异常答卷标题','请及时处理异常答卷'],
  ['anomaly','异常答卷正文（仅项目 HR 站内及邮件）','{{测评管理员姓名}}，您好！《{{项目名称}}》中{{评价人}}的答卷触发异常规则，请登录系统复核。\n{{异常答卷处理链接}}'],
  ['return_title','退回重填标题','【{{项目名称}}】答卷退回重填'],
  ['return_message','退回重填说明','您对{{被评价人}}的答卷已退回。原因是{{异常类型及触发依据}}，请重新作答。\n{{作答链接}}'],
  ['reminder_self','催作答 · 本人自评','您的自评尚未完成，请在截止前提交。\n{{作答链接}}'],
  ['report_other','报告授权 · 其他获授权读者','{{获授权的人员姓名}}，您好！{{被评价人}}（{{部门}} {{岗位}}）在《{{项目名称}}》中的报告已向您开放。\n{{报告链接}}']
]

export const moreTemplateHelp='留空沿用通用模板或系统正文。指定人数按项目规则补充，退回原因由 HR 填写。异常复核推送至 OA 时仅提供通用提醒和处理入口。'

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

export function manualChannel(flags={}){
  if(flags.internal&&!flags.oa_push)return '站内（OA 未启用）'
  return flags.demo?'站内 + 泛微 OA（模拟）':'站内 + 泛微 OA'
}

export function reminderDays(text) {
  const days=[...new Set(text.split(/[,，\s]+/).filter(Boolean).map(Number))]
  if(days.length>10||days.some(day=>!Number.isInteger(day)||day<1||day>30))
    throw new Error('每类最多填 10 个天数，请输入 1 到 30 之间的整数')
  return days
}
