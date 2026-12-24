import {relationName} from '../shared/api.ts'
import {request} from '../shared/ui.js'

const states={valid:'有效',pending:'待复核',excluded:'无效'}

// A sheet per project keeps different questionnaires and identically numbered questions apart.
export async function downloadEvaluations(scope){
  const [data]=await Promise.all([
    request('/exports/evaluations?preview=false','POST',scope),
    import('../../reference/js/xlsx-write.js')
  ])
  if(!data.items?.length||!data.watermark)throw Error('未收到原始评价数据，请刷新后重试。')
  const writer=window.XlsxWriter
  const head=c=>({c,s:writer.S.HEAD,h:32})
  const cells=c=>({c,s:writer.S.DATA})
  const reference=[head(['项目','题本编号','题号','题型','能力项','题目','自评题干','上级题干','平级题干','下属题干','水印'])]
  let count=0
  const sheets=data.items.map((item,i)=>{
    const {project,questions,responses}=item
    if(!questions?.length||!responses?.length)throw Error('答卷或题本信息不完整，已停止导出。')
    const columns=['测评项目','项目编号','被评价者','被评价者工号','部门','评价关系','答卷序号','有效状态']
    const widths=[36,24,15,18,21,14,12,13]
    const keys=new Set()
    for(const q of questions){
      keys.add(q.id)
      const text=q.kind==='text'
      columns.push(q.id+' · '+(text?'开放题':q.dimension||'评分题'))
      widths.push(text?48:18)
      reference.push(cells([project,item.bank_id,q.id,text?'开放题':'评分题',q.dimension,q.prompt,
        ...['self','up','peer','down'].map(role=>q.role_prompts?.[role]||q.prompt),data.watermark]))
    }
    if(columns.length+1>16384||responses.length+1>1048576||reference.length>1048576)
      throw Error('超出 Excel 单表容量，请缩小导出范围。')
    const rows=[head([...columns,'水印'])]
    for(const r of responses){
      if(!r.answers||Object.keys(r.answers).some(id=>!keys.has(id)))throw Error('答卷与题本不匹配，已停止导出。')
      for(const [key,prompt] of Object.entries(r.prompts||{})){
        const q=questions.find(item=>item.id===key)
        if(q)reference.push(cells([project+' · 答卷 '+rows.length,item.bank_id,key,q.kind==='text'?'开放题':'评分题',
          q.dimension,prompt,'','','','',data.watermark]))
      }
      // Scores remain numbers for Excel formulas. Open answers and employee numbers stay inline strings.
      rows.push(cells([project,item.project_id,r.subject,r.employee_no||r.subject_id,r.department,
        relationName[r.relation]||r.relation,rows.length,states[r.disposition]||'待复核',
        ...questions.map(q=>Object.hasOwn(r.answers,q.id)?r.answers[q.id]??'':''),data.watermark]))
    }
    count+=responses.length
    return {name:(i+1)+' '+project,widths:[...widths,45],freeze:1,rows}
  })
  if(reference.length>1048576)throw Error('题目对照超出 Excel 单表容量，请缩小导出范围。')
  sheets.push({name:'题目对照',widths:[36,24,12,12,20,46,46,46,46,46,45],freeze:1,rows:reference})
  const label=scope.projects.length===1?scope.projects[0]:sheets.length-1+'个项目'
  writer.download('原始评价数据-'+label+'.xlsx',sheets)
  return {count,projects:data.items.length}
}
