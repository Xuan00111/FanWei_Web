import '../../prototype-1217/css/app.css'
import '../../prototype-1217/js/logo.js'
import '../../prototype-1217/js/data.js'

// The reference marks three self evaluations as ready but pre-fills only one.
// Seed the other ready tasks independently, before the two UIs copy the data.
const { TASKS, ANSWERS, QBANK, OPEN_Q } = window.DB
for (const task of TASKS) {
  if (task.roleKey !== 'self' || task.status !== '待提交' || ANSWERS[task.id]) continue
  const sample: Record<string, number | string> = {}
  for (let i=0; i<QBANK.length; i++) sample['Q'+(i+1)] = 3 + (i+Number(task.id.slice(1))) % 3
  for (const item of OPEN_Q) sample[item.id] = item.required ? '本地自评示例，提交前可继续编辑。' : ''
  ANSWERS[task.id] = sample
  task.answered = QBANK.length + OPEN_Q.filter((q: {required:boolean})=>q.required).length
}
