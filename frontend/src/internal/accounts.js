import {e, request, ico, options, enc} from '../shared/ui.js'
import {toast} from '../shared/dom.js'
import './accounts.css'

const states={all:'全部',pending:'待邀请',invited:'待注册',active:'正常',locked:'临时锁定',disabled:'已停用'}
const titles={oa:'核准 OA 登录与参评',local:'转为独立账号',activate:'首次注册',reset:'密码重置',verify:'邮箱验证',disable:'停用账号',enable:'重新启用',
  unlock:'解除锁定',revoke:'撤销凭证',email:'更换邮箱',role:'调整角色'}
const dates=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—'
const button=(action,label,kind='',value='',disabled=false)=>
  `<button type="button" class="am-btn ${kind}" data-cmd="${action}" data-value="${e(value)}" ${disabled?'disabled':''}>${label}</button>`
const badge=person=>`<span class="am-tag ${person.status}">${states[person.status]}</span>`
function mailState(person){
  if(!person.email)return '未填写邮箱'
  return person.shared?(person.oa?'共用 · 无法接收通知邮件':'共用 · 仅工号登录'):person.verified?'已验证':'未验证'
}
const select=(key,label,rows)=>`<select name="${key}" aria-label="${label}">${options([['','全部'+label],...
  [...new Set(rows.map(item=>item[key]).filter(Boolean))].sort().map(x=>[x,x])])}</select>`

export async function accountsPage(ctx){
  const {user,roles,main}=ctx
  let {items,mail_ready:mailer}=await request('/accounts')
  const dual=items.some(item=>'oa' in item)
  if(dual)states.oa='OA 登录'
  let state='all',page=1,selected=new Set(),filtered=[],visible=[]
  const size=15
  const person=id=>items.find(item=>item.id===id)
  const me=item=>item.id===user.id
  const names=list=>list.map(item=>e(item.name)+'（'+e(item.employee_no)+'）').join('、')
  let host,dialog,controls

  function display(){
    const f=Object.fromEntries(new FormData(controls))
    const query=f.term.trim().toLowerCase()
    filtered=items.filter(row=>['department','region','team_name','role'].every(k=>!f[k]||row[k]===f[k])&&
      [row.employee_no,row.name,row.english_name,row.email,row.job_title].some(v=>String(v||'').toLowerCase().includes(query)))
    host.querySelector('.am-states').innerHTML=Object.entries(states).map(([key,name])=>
      `<button type="button" data-cmd="filter" data-value="${key}" aria-pressed="${key===state}">${name} <b>${key==='all'?filtered.length:filtered.filter(p=>p.status===key).length}</b></button>`).join('')
    if(state!=='all')filtered=filtered.filter(item=>item.status===state)
    const pages=Math.max(1,Math.ceil(filtered.length/size))
    page=Math.max(1,Math.min(page,pages))
    visible=filtered.slice((page-1)*size,page*size)
    const row=item=>{
      const invite=['invited','pending'].includes(item.status)
      return `<tr><td><input type="checkbox" name="row" aria-label="选择${e(item.name)}" value="${e(item.id)}"
        ${selected.has(item.id)?'checked':''} ${me(item)||item.status==='disabled'?'disabled':''}></td>
        <td><b>${e(item.name)}</b>${me(item)?'<i>本人</i>':''}<small>${e(item.employee_no)}</small></td>
        <td>${e(item.department)}<small>${e(item.job_title||'—')} · ${item.active?'在职':'离职'}</small></td>
        <td>${e(roles[item.role])}${dual?'<small>'+(item.oa?'OA 参评':'独立账号 · 不参评')+'</small>':''}</td>
        <td>${badge(item)}${item.ticket?`<small>${titles[item.ticket.purpose]} · ${dates(item.ticket.expires_at)} 到期</small>`:''}</td>
        <td class="am-email">${e(item.email||'—')}<small class="${item.shared?'am-warn':''}">${mailState(item)}</small></td>
        <td>${dates(item.last_login)}</td>
        <td>${button('manage',invite?(item.ticket?'管理邀请':'邀请注册'):'管理','link',item.id)}</td></tr>`
    }
    host.querySelector('.am-body').innerHTML=visible.length?visible.map(row).join(''):'<tr><td colspan="8" class="am-empty">没有匹配的账号</td></tr>'
    host.querySelector('.am-pages').innerHTML=`共 ${filtered.length} 人 <span>${page} / ${pages}</span>${button('page','上一页','',-1,page===1)}${button('page','下一页','',1,page===pages)}`
    selection()
  }

  function selection(){
    const available=visible.filter(item=>!me(item)&&item.status!=='disabled')
    const all=host.querySelector('[name=all]')
    all.disabled=available.length===0
    all.checked=available.length>0&&available.every(item=>selected.has(item.id))
    all.indeterminate=!all.checked&&available.some(item=>selected.has(item.id))
    const count=selected.size
    host.querySelector('.am-bulk').innerHTML=count?`已选 ${count} 人 ${dual?button('batch','核准 OA 登录与参评','', 'oa'):''}${button('batch','批量邮件邀请','', 'activate',!mailer)}${button('batch','批量停用','danger','disable')}${button('clear','取消选择','link')}`:''
  }

  function modal(title,html){
    dialog.innerHTML=`<div class="am-top"><h2 id="am-head">${title}</h2>${button('close','关闭','link')}</div>
      <div class="am-detail">${html}<p role="alert" hidden></p></div>`
    if(!dialog.open)dialog.showModal()
    dialog.scrollTop=0
    dialog.querySelector('button').focus()
  }

  function manage(item){
    const disabled=item.status==='disabled',active=['locked','active'].includes(item.status)
    const email=mailer&&item.email&&!item.shared
    const manager=person(item.manager_id)
    const action=(name,title,kind='')=>button('choose',title,kind,name)
    const account=disabled?(item.active?action('enable','重新核准并启用','primary'):'请先通过名册核准复职。'):
      item.oa?'仅通过实达 OA 登录。'+(email&&!item.verified?action('verify-mail',item.ticket?'重发验证邮件':'发送验证邮件'):'')+
        (!mailer&&!item.verified?'请先配置账号验证邮件的发件邮箱。':''):
      active?`${item.status==='locked'?action('unlock','解除锁定','primary'):''}
        ${!me(item)?action('reset','签发重置码')+(email&&item.verified?action('reset-mail','发送密码重置邮件'):''):'<a href="?page=password">修改本人密码</a>'}
        ${email&&!item.verified?action('verify-mail','发送验证邮件'):''}`:
      `${action('activate',item.ticket?'重新签发线下码':'签发线下激活码','primary')}${email?action('activate-mail',item.ticket?'重发邮件邀请':'邮件邀请'):''}`
    modal('账号管理',`<div class="am-person"><b>${e(item.name)}</b> ${badge(item)} <span>工号 ${e(item.employee_no)}</span></div>
      <dl><dt>所在部门</dt><dd>${e([item.region,item.department,item.team_name!==item.department?item.team_name:''].filter(Boolean).join(' / '))}</dd>
        <dt>职务</dt><dd>${e(item.job_title||'—')} · ${item.active?'在职':'离职'}</dd>
        <dt>直属上级</dt><dd>${e(manager?.name||'未设置')}</dd>
        <dt>平台角色</dt><dd>${e(roles[item.role])} ${!me(item)&&!disabled?action('role','调整角色','link'):''}</dd>
        <dt>企业邮箱</dt><dd>${e(item.email||'—')}<br>${mailState(item)} ${action('email','编辑邮箱','link')}</dd>
        <dt>上次登录</dt><dd>${dates(item.last_login)}</dd></dl>
      ${item.shared?'<p class="am-callout">该邮箱关联多人，请先为此人填写独立的企业邮箱。</p>':''}
      ${item.locked_until?`<p>锁定至 ${dates(item.locked_until)}</p>`:''}
      ${item.ticket?`<p class="am-callout">${titles[item.ticket.purpose]} · ${item.ticket.channel==='mail'?'邮件链接':'线下码'}，${dates(item.ticket.expires_at)} 到期。${action('revoke','撤销凭证','link')}</p>`:''}
      <div class="am-actions">${account}</div>
      ${dual&&!disabled&&item.role!=='admin'?`<div class="am-actions">${item.oa?action('local',titles.local):action('oa',titles.oa,'primary')}</div>`:''}
      <div class="am-last">${button('history','查看操作记录','link',item.id)}
      ${!me(item)&&!disabled?action('disable','停用账号','danger'):''}</div>`)
    dialog.dataset.person=item.id
  }

  function confirmAction(command,rows){
    const [action,channel='offline']=command.split('-')
    const item=rows[0]
    if(action==='activate'&&channel==='mail'){
      const bad=rows.filter(u=>!u.email||u.shared||!['pending','invited'].includes(u.status))
      if(bad.length)throw Error('请取消选择已注册、缺邮箱或共用邮箱的人员')
    }
    const reason={
      oa:'请核实所选人员均为实达员工且工号与 OA 一致。已核准人员自动跳过。新核准人员仅可从 OA 登录并参加测评，保留测评管理权限，原密码、会话及邀请立即失效。接收测评邮件前须重新验证企业邮箱。',
      local:'转为独立账号后将关闭 OA 登录及参评资格，保留历史答卷和报告。请重新发送邮件邀请或签发激活码。仍有进行中测评的人员须等相关项目关闭后再转换。',
      activate:channel==='mail'?'将向本人邮箱发送 24 小时内有效的注册链接。':'请核实本人身份后单独交付激活码。有效期 15 分钟。',
      reset:channel==='mail'?'重置链接会发至已验证的邮箱，15 分钟内有效。':'请核实本人身份后单独交付重置码。有效期 15 分钟。',
      verify:'将向 '+e(item.email)+' 发送 15 分钟内有效的邮箱验证链接。'+(item.oa?'验证后可接收测评通知，仍须通过 OA 登录。':'验证成功后可用该邮箱登录或找回密码。'),
      revoke:'尚未使用的激活码、重置码或邮件链接将立即失效。',
      disable:'立即退出所有设备，撤销凭证、角色、项目权限及报告授权。历史答卷和报告保留。重新启用时须再次邀请并授权。',
      enable:'重新启用后按员工身份等待邀请。请重新核对该人员的角色和项目权限。',
      unlock:'确认本人身份后解除临时锁定，原密码保持有效。',
      email:'保存后原邮箱和未使用的凭证立即失效。新邮箱须重新验证。留空可移除邮箱。',
      role:'角色变更后，该账号须重新登录，未使用的凭证和项目经办权限会被撤销。'
    }
    modal(titles[action],`<p>${names(rows)}</p><p class="am-callout">${reason[action]}${['activate','reset','verify'].includes(action)?' 重新签发后旧凭证失效。':''}</p>
      ${action==='email'?`<label>新邮箱<input type="email" name="email" maxlength="254" value="${e(item.email)}"></label>`:''}
      ${action==='role'?`<label>平台角色<select name="role">${options(Object.entries(roles).filter(([key])=>!item.oa||key!=='admin'),item.role)}</select></label>`:''}
      <label class="am-check"><input type="checkbox" name="confirm">我已核对人员和本次操作</label>
      <div class="am-actions">${button('back','返回','',rows.length===1?item.id:'')}${button('apply','确认'+titles[action],action==='disable'?'danger':'primary',command,true)}</div>`)
    dialog.dataset.users=JSON.stringify(rows.map(r=>r.id))
  }

  async function apply(command){
    if(!dialog.querySelector('[name=confirm]')?.checked)return
    const [action,channel='offline']=command.split('-')
    const users=JSON.parse(dialog.dataset.users)
    const person0=person(users[0])
    const payload={action,users,channel,confirmed:true}
    if(action==='verify')payload.email=person0.email
    if(['oa','local'].includes(action))payload.numbers=Object.fromEntries(users.map(id=>[id,person(id).employee_no]))
    if(action==='email'){
      const field=dialog.querySelector('[name=email]')
      if(!field.reportValidity())return
      payload.email=field.value.trim()
    }
    let result
    if(action==='role'){
      const role=dialog.querySelector('[name=role]').value
      result=await request('/people/'+enc(person0.id)+'/role?role='+role+'&expected_role='+person0.role,'PUT')
    }else result=await request('/accounts/actions','POST',payload)
    if(result.code){
      const label=action==='activate'?'激活码':'重置码'
      modal('一次性'+label,`<p>${names([person0])}</p><p>仅显示一次，请在 ${dates(result.expires_at)} 前单独交给本人。请勿发至群聊。</p>
        <input class="am-code" aria-label="一次性${label}" value="${e(result.code)}" readonly>
        <div class="am-actions">${button('copy','复制'+label)}${button('close','已交付，关闭','primary')}</div>`)
    }else{
      dialog.close()
      if(action==='oa')toast(`新增核准 ${result.count} 人，已核准跳过 ${result.skipped||0} 人`)
      else toast(channel==='mail'?'已提交发送，请在操作记录中查看结果':'操作成功')
    }
    selected.clear()
    items=(await request('/accounts')).items
    display()
  }

  async function run(action,value){
    if(action==='filter'){state=value;page=1;selected.clear();display()}
    if(action==='page'){page+=Number(value);display()}
    if(action==='clear'){selected.clear();display()}
    if(action==='manage')manage(person(value))
    if(action==='choose')confirmAction(value,[person(dialog.dataset.person)])
    if(action==='batch')confirmAction(value==='activate'?'activate-mail':value,items.filter(i=>selected.has(i.id)))
    if(action==='apply')await apply(value)
    if(action==='back')value?manage(person(value)):dialog.close()
    if(action==='close')dialog.close()
    if(action==='copy'){
      const code=dialog.querySelector('.am-code')
      code.select()
      try{await navigator.clipboard.writeText(code.value);toast('已复制，请单独交付')}catch{toast('已选中，请手动复制')}
    }
    if(action==='history'){
      const log=await request('/accounts/history?user_id='+enc(value))
      if(!dialog.open||dialog.dataset.person!==value)return
      modal('操作记录 · '+e(person(value).name),`<ol>${log.map(row=>`<li><b>${e(row.action)}</b> · ${dates(row.created_at)}
        <small>${e(person(row.actor)?.name||row.actor)} ${e(row.detail)}</small></li>`).join('')||'暂无记录'}</ol>${button('back','返回','',value)}`)
    }
  }

  ctx.mounted=()=>{
    host=main.querySelector('.am-page')
    dialog=host.querySelector('dialog')
    dialog.onclose=()=>{dialog.replaceChildren();delete dialog.dataset.person;delete dialog.dataset.users}
    controls=host.querySelector('form')
    controls.onsubmit=event=>event.preventDefault()
    controls.oninput=()=>{page=1;selected.clear();display()}
    host.onchange=event=>{
      const el=event.target
      if(el.name==='confirm')dialog.querySelector('[data-cmd=apply]').disabled=!el.checked
      if(el.name==='row'||el.name==='all'){
        const boxes=el.name==='all'?host.querySelectorAll('[name=row]:not(:disabled)'):[el]
        for(const box of boxes){
          box.checked=el.checked
          if(el.checked)selected.add(box.value)
          else selected.delete(box.value)
        }
        selection()
      }
    }
    host.onclick=async event=>{
      const el=event.target.closest('button[data-cmd]')
      if(!el||el.disabled)return
      el.disabled=true
      try{await run(el.dataset.cmd,el.dataset.value)}
      catch(error){
        if(error.status===401)return location.reload()
        const alert=dialog.querySelector('[role=alert]')
        if(dialog.open&&alert){alert.hidden=false;alert.textContent=error.message}
        else toast(error.message,'err')
      }finally{el.disabled=false}
    }
    display()
  }
  return `<section class="am-page"><div class="am-top"><div><h1>账号管理</h1>
    <p>${mailer?'邮件邀请已启用，共用邮箱请使用线下码。':'当前使用线下码。核实本人身份后，单独交付激活码或重置码。'}</p></div>
    <a class="am-btn primary" href="?page=people">${ico('org')} 组织与人员</a></div>
    <div class="am-states" aria-label="按账号状态筛选"></div>
    <form><input type="search" name="term" placeholder="搜索姓名、工号、邮箱或职务" aria-label="搜索账号">
      ${select('region','地区',items)}${select('department','部门',items)}${select('team_name','组',items)}
      <select name="role" aria-label="角色">${options([['','全部角色'],...Object.entries(roles)])}</select></form>
    <div class="am-bulk" aria-live="polite"></div>
    <div class="am-table"><table><thead><tr><th><input type="checkbox" name="all" aria-label="全选本页"></th>
      <th>姓名 / 工号</th><th>部门 / 职务</th><th>平台角色</th><th>账号状态</th><th>企业邮箱</th><th>上次登录</th><th>操作</th>
    </tr></thead><tbody class="am-body"></tbody></table></div><div class="am-pages"></div>
    <dialog aria-labelledby="am-head"></dialog></section>`
}
