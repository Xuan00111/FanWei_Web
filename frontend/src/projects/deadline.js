import {dialog,enc,e,day,request} from '../shared/ui.js'

export function extend(ctx,p,label=p.name,scope={},old=p.end_at){
  const base='/projects/'+enc(p.id)
  const d=dialog(ctx,'调整测评周期',`<h3>${e(label)}</h3><p class="s-help">当前截止时间　${day(old,false,true)}（北京时间）</p>
    <label class="s-field">新截止时间（北京时间）<input type="datetime-local" name="deadline" required></label>
    <label class="s-field">延期原因<textarea name="reason" maxlength="500" required></textarea></label><p role="alert"></p>`,
    '<button type="button" class="btn primary" data-submit>预览延期影响</button>')
  const apply=d.querySelector('[data-submit]')
  apply.onclick=async()=>{
    const input=d.querySelector('input'),reason=d.querySelector('textarea')
    if(!input.reportValidity()||!reason.reportValidity()||!reason.value.trim())return
    const payload={...scope,end_at:new Date(input.value+':00+08:00').toISOString(),previous_end_at:p.end_at,reason:reason.value.trim()}
    apply.disabled=true
    try{
      const preview=await request(base+'/deadline','PATCH',{...payload,preview:true})
      if(d.open&&confirm('将延期 '+preview.affected+' 份问卷，通知 '+preview.pending+' 份待交。确认提交？')){
        await request(base+'/deadline','PATCH',payload);location.reload()
      }
    }catch(error){d.querySelector('[role=alert]').textContent=error.message}
    finally{apply.disabled=false}
  }
}
