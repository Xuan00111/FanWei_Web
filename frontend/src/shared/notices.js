export const noticeNames={task:'发卷',assignment:'催指定',reminder:'催答卷',report:'报告开放'}
export const noticeKey=k=>k==='assignment'?'assignment_reminder':k

export function reminderDays(text) {
  const days=[...new Set(text.split(/[,，\s]+/).filter(Boolean).map(Number))]
  if(days.length>10||days.some(day=>!Number.isInteger(day)||day<1||day>30))
    throw new Error('每类最多填 10 个天数，请输入 1 到 30 之间的整数')
  return days
}
