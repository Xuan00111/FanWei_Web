import {b,e,enc,request,select,table,badge,sec,link} from '../ui.js'
import {operationKey} from '../../../src/api.ts'
import {readerType,readerControls,readerInput,readPreset} from '../../../src/readerRules.js'
import {reportReleasePayload} from '../../../src/reportLogic.ts'
import {outcomes} from '../../../src/reportDelivery.js'
import {panel,submit,bind,results,dateText} from './common.js'

const states={scheduled:'待执行',applied:'已写入拟授权',pending:'已写入拟授权',cancelled:'已取消',stale:'已失效，请重新核对'}
const local=iso=>iso?new Date(Date.parse(iso)-new Date(iso).getTimezoneOffset()*60000).toISOString().slice(0,19):''
const post=(path,body,key)=>request(path,'POST',body,{idempotencyKey:key,timeoutMs:20000})
const version=r=>e(r.subject)+' · V'+r.version
const reportPath=r=>'/reports/'+enc(r.id)
export async function singleRule(ctx,r){
  const path=reportPath(r)+'/reader-rule'
  const info=await request(path)
  if(info.revision!==r.revision)throw Error('报告版本已变动，请刷新后核对。')
  const d=panel(ctx,'单份授权设置',`<h3>${version(r)}　${badge(info.override?'单独设置':'继承项目')}</h3>
    <p class="s-help">当前候选读者　${e(info.readers.map(u=>u.name).join('、')||'暂无')}　${e(info.issues.join('、'))}</p>
    ${info.editable?'<form>'+readerControls(info.rule,ctx.roster,u=>[u.name,u.employee_no||u.id,u.department,u.position].filter(Boolean).join(' · ')).replace('5　','')+'</form>':
      '已有授权记录或已开放。请在授权名单中核对读者。'}`,
    info.editable?(info.override?'<button class="btn" type="button" data-inherit>恢复项目预设</button>':'')+submit('保存单份预设'):
      link('查看报告','my-report',r.id,'','btn'))
  if(!info.editable)return
  d.querySelector('details').open=true
  d.oninput=ev=>readerInput(ev,d)
  const inherit=d.querySelector('[data-inherit]')
  async function save(reset){
    const rule=reset?undefined:readPreset(new FormData(d.querySelector('form')))
    if(!reset&&!rule)throw Error('请选择本人、上级或指定人员。')
    if(!confirm('确认'+(reset?'恢复项目预设':'保存单份预设')+'？本次不会直接授权。'))return
    await request(path+'?revision='+r.revision,reset?'DELETE':'PUT',rule)
    location.reload()
  }
  if(inherit)inherit.onclick=async()=>{try{await save(true)}catch(error){d.querySelector('.mx-error').textContent=error.message}}
  bind(d,()=>save(false))
}
export async function grantList(ctx,r){
  const path=reportPath(r)+'/grants'
  const data=await request(path)
  if(data.revision!==r.revision||data.grant_revision!==r.grant_revision)throw Error('报告或授权已变化，请刷新。')
  const published=r.status==='published'
  const grants=new Map(data.grants.map(g=>[g.recipient_id,g]))
  const people=new Map(data.candidates.map(u=>[u.id,u]))
  for(const g of data.grants)if(!people.has(g.recipient_id)&&g.can_view)people.set(g.recipient_id,{id:g.recipient_id,name:g.name,type:g.recipient_type,active:false})
  const d=panel(ctx,'授权名单',`<h3>${version(r)}</h3><p class="s-help">${published?'保存后立即生效。新增读者将收到通知，取消勾选即可撤销权限。':'保存后写入拟授权。自动开放项目满足条件时可能立即发送。'}当前仅允许在线阅读。</p>`+
    table(['可阅读','读者','关系','授权状态'],[...people.values()].map(u=>{
      const g=grants.get(u.id)
      return [`<input type="checkbox" aria-label="${e(u.name)}" value="${e(u.id)}" ${g?.can_view?'checked':''} ${!u.active&&!g?.can_view?'disabled':''}>`,
        e(u.name)+(u.active?'':'（不可新增）'),e(readerType(u.type)),({active:'已授权',pending:'拟授权',revoked:'已撤销'})[g?.status]||'未授权']
    }),'当前没有可选读者。','keep'),submit('保存授权名单'))
  const key=operationKey()
  bind(d,async()=>{
    const changes=[...d.querySelectorAll('input')].filter(t=>t.checked!==Boolean(grants.get(t.value)?.can_view))
      .map(t=>({recipient_id:t.value,can_view:t.checked,can_download:false}))
    if(!changes.length)throw Error('请先调整读者名单。')
    if(!confirm('确认修改「'+r.subject+'」V'+r.version+' 的阅读权限？\n'+changes.map(g=>(g.can_view?'允许　':'撤销　')+people.get(g.recipient_id).name).join('\n')))return
    await request(path,'PATCH',{revision:r.revision,grant_revision:r.grant_revision,changes},{idempotencyKey:key})
    location.reload()
  })
}
export async function batchGrant(ctx,list){
  if(!list.length||list.length>250)throw Error('请勾选 1 至 250 份已有报告。')
  const path=ctx.base+'/reader-plans'
  const checked=await post(path+'/preview',{report_ids:list.map(r=>r.id)})
  const accepted=checked.filter(a=>a.snapshot&&!a.issues.length)
  const d=panel(ctx,'批量授权核对',`<p class="s-help">可办理 ${accepted.length} 份，跳过 ${checked.length-accepted.length} 份。${ctx.p.send_mode==='auto'?'自动开放条件满足时将发送通知。':'仍需手动开放并通知。'}</p>`+
    table(['被评人','版本','候选读者或跳过原因'],checked.map(v=>[e(v.subject||v.id),v.version?'V'+v.version:'—',
      v.issues.length?badge('跳过','warn')+' '+e(v.issues.join('、')):v.readers.map(u=>e(u.name)+'（'+e(readerType(u.type))+'）').join('、')]),'','keep')+
    (accepted.length?'<label class="s-field">拟授权时间（留空立即办理）<input name="planTime" type="datetime-local" step="1"></label>':''),
    accepted.length?submit('确认拟授权'):'')
  if(!accepted.length)return
  bind(d,async()=>{
    const field=d.querySelector('[name=planTime]')
    if(!field.reportValidity())return
    const at=field.value?new Date(field.value).toISOString():null
    if(at&&Date.parse(at)<=Date.now())throw Error('请选择未来时间。')
    if(!confirm((at?dateText(at):'立即')+'为 '+accepted.length+' 份报告写入拟授权？'))return
    const response=await post(path,{items:accepted.map(({id,snapshot})=>({id,snapshot})),at})
    results(d,'授权办理结果',table(['报告','结果'],response.map(v=>[version(list.find(r=>r.id===v.id)),e(states[v.status]||v.status)+' '+e(v.issues?.join('、')||'')]),'','keep'),true)
  })
}
export function release(ctx,list){
  if(!list.length||list.length>250)throw Error('请勾选 1 至 250 份已有报告。')
  const reason=r=>r.status!=='confirmed'?'仅可开放已确认报告':!r.recipient_count?'请先保存拟授权名单':
    ctx.p.open_at&&Date.parse(ctx.p.open_at)>Date.now()?'未到开放时间':''
  const ready=list.filter(r=>!reason(r))
  const d=panel(ctx,'开放并通知',`<p class="s-help">可开放 ${ready.length} 份，跳过 ${list.length-ready.length} 份。仅通知已授权读者，排队成功后可查看投递结果。</p>`+
    table(['报告','拟授权人数','核对结果'],list.map(r=>[version(r),r.recipient_count||0,reason(r)||badge('可以开放','ok')]),'','keep'),
    ready.length?submit('确认开放并通知'):'')
  if(!ready.length)return
  const key=operationKey()
  bind(d,async()=>{
    const answer=await post(ctx.base+'/send',reportReleasePayload(ready),key)
    results(d,'开放结果',table(['报告','结果'],answer.map(v=>[version(ready.find(r=>r.id===v.id)),e(outcomes[v.status]||v.status)]),'','keep'),true)
  })
}
export function delivery(ctx,plans){
  const {p,base}=ctx
  const d=panel(ctx,'发送管理',`<h3>${e(p.name)}</h3>${sec('开放设置')}
    <div class="s-tools"><label>开放方式 ${select('mode','开放方式',[['manual','手动开放'],['auto','自动开放']],p.send_mode)}</label>
      <label>最早开放时间 <input name="open" type="datetime-local" step="1" value="${local(p.open_at)}"></label></div>
    ${sec('仅手动办理')}<div class="mx-checklist">${p.participants.map(u=>`<label><input type="checkbox" name="manual" value="${e(u.id)}" ${u.manual_only?'checked':''}> ${e(u.name)} · ${e(u.department)}</label>`).join('')}</div>
    ${sec('定时授权')}${table(['被评人','版本','拟授权时间','状态','操作'],plans.map((v,i)=>[e(v.subject),'V'+v.version,dateText(v.at),e(states[v.status]||v.status),
      v.status==='scheduled'?'<button class="btn subtle" data-cancel="'+i+'">取消定时授权</button>':'—']),'暂无定时授权。','keep')}`,submit('保存发送设置'),true)
  const open=d.querySelector('[name=open]')
  d.addEventListener('click',async({target:t})=>{
    if(!t.hasAttribute('data-cancel')||!confirm('取消这份报告的定时授权？未保存的设置将丢失。'))return
    t.disabled=true
    try{await post(base+'/reader-plans/'+enc(plans[t.dataset.cancel].token)+'/cancel');location.reload()}
    catch(error){d.querySelector('.mx-error').textContent=error.message;t.disabled=false}
  })
  bind(d,async()=>{
    if(!open.reportValidity())return
    const mode=d.querySelector('[name=mode]').value
    if(!confirm('确认保存发送设置？'+(mode==='auto'?'满足条件的报告可能立即开放。':'')))return
    await request(base+'/send-policy','PUT',{mode,expected_policy_version:p.policy_version,
      open_at:open.value?new Date(open.value).toISOString():null,manual_people:[...d.querySelectorAll('[name=manual]:checked')].map(t=>t.value)})
    location.reload()
  })
}
