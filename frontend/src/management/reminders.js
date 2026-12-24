import {e,enc,request,badge,table,empty} from '../shared/ui.js'
import {operationKey} from '../shared/api.ts'
import {manualChannel} from '../shared/notices.js'
import {panel,submit,bind,results,due,person} from './common.js'

export function reminders(ctx,rows,kind,task){
  const assignment=kind==='assignment'
  const targets=rows.filter(u=>assignment?due(u)&&u.manager_id:u.outstanding>0)
  const label=assignment?'催指定':'催答卷'
  if(!targets.length)return panel(ctx,label,empty(assignment?'没有可催办的直属主管。':'所选范围暂无待补交答卷。'))
  const groups=new Map()
  for(const u of targets){
    const key=assignment?u.manager_id:u.id
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(u)
  }
  const list=[...groups.values()]
  const d=panel(ctx,assignment?'按主管催指定':'催办未完成答卷',
    `<h3>${e(ctx.p.name)}</h3><p class="s-help">${assignment?'仅提醒直属主管指定评价人。':'仅催办未交和待重填的答卷。'}催办间隔内的重复任务由系统跳过。排队后可到消息投递核对结果。</p>
    ${table(['选择',assignment?'指定主管':'被评价者',assignment?'需指定的被评价者':'待补交'],list.map((g,i)=>[
      `<input type="checkbox" name="target" aria-label="选择${e(assignment?g[0].manager:g[0].name)}" value="${i}" checked>`,
      assignment?e(g[0].manager):person(g[0]),assignment?g.map(u=>e(u.name)).join('、'):task?e(task.name)+' · 第 '+task.attempt+' 轮':g[0].outstanding+' 份'
    ]),'','keep')}
    <div class="s-tools"><b>提醒渠道</b><label><input type="checkbox" name="channel" value="oa" checked> ${manualChannel(ctx.flags)}</label><label><input type="checkbox" name="channel" value="email"> 邮件（按项目发件配置发送）</label></div>
      ${!assignment?`<label class="s-field">附加说明（可选）<textarea maxlength="500" name="note" rows="2"></textarea></label>`:''}
    <div class="s-row"><button data-toggle type="button" class="btn subtle">取消全选</button><b class="s-right" data-summary></b></div>`,submit('确认催办'))
  const inputs=Array.from(d.querySelectorAll('[name=target]'))
  const selected=()=>inputs.filter(el=>el.checked).flatMap(el=>list[Number(el.value)])
  function draw(){
    const group=selected()
    d.querySelector('[data-summary]').textContent=assignment?'已选 '+inputs.filter(el=>el.checked).length+' 位主管，涉及 '+group.length+' 人':
      '已选 '+group.length+' 位被评价者，共 '+(task?group.length:group.reduce((n,r)=>n+r.outstanding,0))+' 份待补交'
    d.querySelector('[data-toggle]').textContent=inputs.every(el=>el.checked)?'取消全选':'全选'
  }
  d.onchange=draw
  d.querySelector('[data-toggle]').onclick=()=>{const value=!inputs.every(el=>el.checked);inputs.forEach(el=>el.checked=value);draw()}
  draw()
  const keys=new Map()
  bind(d,async()=>{
    const group=selected()
    if(!group.length||group.length>250)throw Error('请勾选 1 至 250 位被评价者。')
    const channels=[...d.querySelectorAll('[name=channel]:checked')].map(el=>el.value)
    if(!channels.length)throw Error('请至少选一个提醒渠道。')
    const options=assignment?{channels}:{channels,note:d.querySelector('[name=note]').value.trim()}
    let path='/reminders/scoped',body={...options,kind,subjects:Object.fromEntries(group.map(u=>[u.id,assignment?u.manager_id:null]))}
    if(assignment&&group.length===1&&!channels.includes('email')){
      path='/relations/'+enc(group[0].id)+'/reminders/queue'
      body=undefined
    }else if(!assignment&&group.length===1){
      path='/remind?'+(task?'task_id='+enc(task.id):'subject='+enc(group[0].id))
      body=options
    }
    const signature=path+JSON.stringify(body)
    if(!keys.has(signature))keys.set(signature,operationKey())
    const result=await request(ctx.base+path,'POST',body,{idempotencyKey:keys.get(signature)})
    if(assignment&&!result.results)result.results={[group[0].id]:result.queued?'queued':'recent'}
    const failed=group.filter(u=>result.results?.[u.id]&&!['queued','recent'].includes(result.results[u.id]))
    results(d,'催办结果',`<h3>已排队 ${result.queued} 项，跳过 ${result.skipped} 项</h3>
      ${assignment?table(['被评价者','指定主管','结果'],group.map(u=>{
        const state=result.results[u.id]
        return [e(u.name),e(u.manager),state==='queued'?badge('已排队','ok'):state==='recent'?badge('催办间隔内','gray'):e(state)]
      }),'','keep'):''}
      ${failed.length?'<button class="btn" data-retry>重试未排队的名单</button>':''}
      <a href="?page=deliveries&amp;project=${enc(ctx.p.id)}">查看投递结果</a>`)
    if(failed.length)d.querySelector('[data-retry]').onclick=()=>{d.close();reminders(ctx,failed,kind)}
  })
}
