import {e,enc,request,b,ico,field,select,sec,link,badge,table} from '../shared/ui.js'
import {toast} from '../shared/forms.js'
import {modal,submit,projectHeader,anchor,identity,info,time,stamp,input,selectAll,search,has} from '../operations/common.js'
import {check,filters,paginated,note,listHost,lookup,countedTab} from './common.js'

const types={score:'计分调整',organization:'发布后组织变动',reopen:'重新开放项目',review:'审核规则',delivery:'发送规则',access:'授权范围',other:'其他'}
const names={...types,archive:'删除外部报告'}
const attrs={active:'在职状态',manager_id:'直属上级',department_id:'部门',position:'岗位'}
const state={pending:'待确认',withdrawn:'已撤回'}
const glyphs={score:'score-adjust',organization:'org',review:'audit',delivery:'notify',access:'users',archive:'my-report',reopen:'project'}

function create(ctx,diff,initial,done){
  const {p,people,base}=ctx
  const members=p.participants.map(u=>[u.id,u.name+' · '+(people.get(u.id)?.employee_no||u.id)])
  const {d,save,close,setDirty}=modal(ctx,'发起申请',note('提交后保留原始记录和理由。不会直接修改成绩、项目状态或读者权限。')+
    `<form class="adm-grid">
      ${field('事项',select('kind','事项',Object.entries(types),initial?'organization':'score'))}
      ${field('关联被评人',select('subject','关联被评人',[['','整个项目'],...members],members.find(([key])=>key===initial)?.[0]))}
      <label class="s-field"><span data-target-title></span><input name="target" maxlength="100" value="${e(initial)}"></label>
      ${field('建议分值',input('value','建议分值','','type="number" min="0" max="100" step="0.01"'))}
      <datalist id="adm-diff">${diff.map(row=>`<option value="${e(row.user_id)}">${e(identity(people,row.user_id))}</option>`).join('')}</datalist>
      <div class="adm-span">${field('申请理由','<textarea name="reason" maxlength="1500" rows="4" required placeholder="说明变更原因和建议"></textarea>')}</div>
    </form>`,submit('提交申请'))
  const form=d.querySelector('form'),{kind,target,subject,value}=form.elements
  form.onsubmit=ev=>ev.preventDefault()
  function update(){
    const score=kind.value==='score',org=kind.value==='organization'
    value.closest('label').hidden=value.disabled=!score
    value.required=subject.required=score
    subject.options[0].textContent=score?'请选择被评人':'整个项目'
    form.querySelector('[data-target-title]').textContent=score?'指标名称':org?'组织差异人员编号':'变更对象'
    target.placeholder=score?'留空表示综合分':org?'填写编号或从差异中选择':'选填'
    if(org)target.setAttribute('list','adm-diff')
    else target.removeAttribute('list')
  }
  update()
  kind.onchange=()=>{target.value='';value.value='';update()}
  form.oninput=()=>setDirty()
  save(async()=>{
    if(!form.reportValidity())return
    const reason=lookup(form,'reason').value.trim()
    if(!reason)throw Error('请填写申请理由')
    const body={kind:kind.value,subject:subject.value||null,target:target.value.trim()||null,
      value:kind.value==='score'?Number(value.value):null,reason}
    const path=body.kind==='score'?'/score-adjustments':body.kind==='organization'&&body.target?
      '/organization-changes/'+enc(body.target)+'/decision':'/requests'
    const result=await request(base+path,'POST',body)
    close();done(result)
  })
}

export async function render(ctx){
  const {action,p,base,main,people,user}=ctx
  const [items,snapshot]=await Promise.all([request(base+'/requests'),p.org_snapshot_id?request(base+'/organization-changes'):null])
  const diff=snapshot?.items||[]
  const target=r=>r.before.name||r.before.file||(r.details.kind==='organization'&&r.details.target?identity(people,r.details.target):'')||r.details.target||p.name
  const change=r=>r.details.value!=null?(r.before.value??'—')+' → '+r.details.value+' 分':r.details.target||'—'
  const author=r=>identity(people,r.author)
  const own=r=>r.author===user.id
  let phase='',draw
  function tabs(){
    main.querySelector('[data-scope]').innerHTML=Object.entries({'':'全部申请',...state}).map(([k,v])=>
      countedTab(v,items.filter(r=>!k||k===r.state).length,k,k===phase,'state')).join('')
  }
  action('createRequest',key=>create(ctx,diff,key||'',row=>{
    items.unshift(row);phase='';tabs();main.querySelector('[data-filter]').reset()
    toast('申请已提交，等待确认')
  }))
  action('withdrawRequest',async key=>{
    const i=items.findIndex(r=>r.id===key)
    if(i<0||!own(items[i])||items[i].state!=='pending'||!confirm('撤回「'+names[items[i].details.kind]+'」申请？'))return
    items[i]=await request(base+'/requests/'+enc(key)+'?revision='+items[i].revision,'DELETE')
    tabs();draw();toast('申请已撤回')
  })
  action('requestDetail',key=>{
    const r=items.find(item=>item.id===key)
    modal(ctx,'申请详情',sec(e(names[r.details.kind]),badge(state[r.state]))+info([
      ['申请时间',time(r.created_at)],['申请人',author(r)],['项目',p.name],['对象',target(r)],
      ['关联指标或编号',r.details.target],['原值 / 建议',change(r)],['申请理由',r.details.reason],['申请编号',r.id]
    ])+note('申请只作记录，已提交的内容不会自动生效。'))
  })
  action('differences',()=>{
    const {d}=modal(ctx,'组织差异',note(snapshot?'对比项目发布时的组织快照与当前名册。':'项目发布并生成组织快照后可查看差异。')+
      table(['姓名 / 账号','变化字段','操作'],diff.map(row=>[
        e(identity(people,row.user_id))+'<small>'+e(row.user_id)+'</small>',e(row.fields.map(k=>attrs[k]||k).join('、')),
        b('发起申请','createRequest',row.user_id,'subtle')]),'暂无组织差异。','keep'))
    d.addEventListener('click',ev=>{if(ev.target.closest('[data-act=createRequest]'))d.close()})
  })
  ctx.mounted=()=>{
    tabs()
    const filter=f=>items.filter(r=>(!phase||phase===r.state)&&(!f.kind||f.kind===r.details.kind)&&(!f.mine||own(r))&&
      has(f.q,target(r),author(r),r.details.reason,r.details.target,r.details.subject,people.get(r.details.subject)?.employee_no))
    const firstRequest=`<div class="adm-blank"><span class="s-symbol">${ico('todo')}</span><strong>这个项目还没有申请</strong>
      <span>可发起计分调整、组织变动或授权范围等申请，提交后在这里查看记录。</span>
      ${b('填写第一份申请 '+ico('right'),'createRequest','','subtle')}</div>`
    draw=paginated(main,filter,rows=>!items.length?firstRequest:table(['申请时间 ↓','事项','对象','原值 / 建议','申请理由','申请人','状态','操作'],rows.map(r=>[
      stamp(r.created_at),`<span class="adm-kind">${ico(glyphs[r.details.kind]||'todo')}${e(names[r.details.kind])}</span>`,
      e(target(r))+'<small>'+e(people.get(r.details.subject)?.department||'')+'</small>',e(change(r)),
      '<span class="adm-clamp" title="'+e(r.details.reason)+'">'+e(r.details.reason)+'</span>',e(author(r)),
      badge(state[r.state]||r.state,r.state==='pending'?'warn':'gray'),b('查看详情','requestDetail',r.id,'subtle')+
        (r.state==='pending'&&own(r)?'<i class="adm-divider"></i>'+b('撤回','withdrawRequest',r.id,'subtle'):'')
    ]),'没有符合筛选条件的申请。','keep adm-requests'))
    main.querySelector('[data-scope]').onclick=ev=>{
      const btn=ev.target.closest('[data-state]')
      if(btn){phase=btn.dataset.state;tabs();draw(true)}
    }
  }
  return projectHeader(ctx,(ctx.admin?link('直接修改问卷与评分','corrections','',p.id,'btn'):'')+
      anchor(ico('my-report')+' 外部报告归档','archives',{project:p.id},'btn')+
      b(ico('plus')+' 发起申请','createRequest','','primary'))+
    `<div class="s-tabs"><div class="s-row" data-scope></div><div class="s-right">${b(ico('org')+' 组织差异（'+diff.length+' 人）','differences','','subtle')}</div></div>`+
    filters(search('q','搜索对象、工号、申请人或理由')+selectAll('kind','事项',names)+check('mine','只看我申请的'))+listHost+
    note('申请只登记变更建议，不会直接修改成绩、项目状态或权限。 '+link('查看项目详情','projects','',p.id))
}
