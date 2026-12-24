import {e,request,ico} from '../shared/ui.js'
import artwork from '../details/login-art.svg'
import '../details/login.css'
import './login.css'

const labels={login:'账号登录',activate:'首次注册',forgot:'忘记密码',reset:'重置密码',verify:'验证邮箱'}
const submit={login:'登录',activate:'完成注册',forgot:'发送重置链接',reset:'确认重置',verify:'确认验证'}
const secret=(name,label,fresh=false)=>`<label class="ia-field"><span>${label}</span>
  <span class="ia-control"><input name="${name}" type="password" required maxlength="128" ${fresh?'minlength="15"':''}
    autocomplete="${fresh?'new':'current'}-password" placeholder="${fresh?(name==='confirmation'?'请再次输入新密码':'15 至 128 位，支持中文'):'请输入密码'}">
    <button type="button" data-reveal aria-label="显示${label}">显示</button></span></label>`
const newPasswords=()=>secret('password','设置新密码',true)+secret('confirmation','确认新密码',true)
const toggle=(view,label)=>`<button type="button" data-view="${view}">${label}</button>`
const input=(name,label,placeholder,autocomplete='username')=>`<label class="ia-field"><span>${label}</span>
  <input type="text" name="${name}" required maxlength="${name==='identifier'?254:64}" placeholder="${placeholder}"
    autocapitalize="none" spellcheck="false" autocomplete="${autocomplete}"></label>`

function bind(form,submitForm,onSwitch){
  const status=form.querySelector('[role=status]')
  const button=form.querySelector('[type=submit]')
  form.onclick=event=>{
    const target=event.target.closest('button')
    if(!target||button.disabled)return
    if(target.hasAttribute('data-reveal')){
      const field=target.previousElementSibling
      field.type=field.type==='password'?'text':'password'
      target.textContent=field.type==='text'?'隐藏':'显示'
      target.setAttribute('aria-label',target.textContent+target.closest('label').firstElementChild.textContent)
      field.focus()
    }else if(target.dataset.view)onSwitch(target.dataset.view)
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    if(button.disabled)return
    const data=Object.fromEntries(new FormData(form))
    button.disabled=true
    status.textContent=''
    try{
      if('confirmation' in data){
        if(data.confirmation!==data.password)throw Error('两次输入的密码不一致')
        if(data.password.trim().length<15)throw Error('密码至少需要 15 个字符')
        delete data.confirmation
      }
      await submitForm(data)
    }catch(err){
      status.textContent=err.message
      status.className='ia-error'
    }finally{button.disabled=false}
  }
}

export function internalLogin({root,brand,productName,mark,mobile,target,ticket,user}){
  root.classList.add('ev-login','ia-login')
  if(mobile)root.classList.add('ia-mobile')
  root.innerHTML=`<header>${mark}<nav>${ticket?'':`<a href="${mobile?'./':'./mobile.html'}?${e(target)}">切换至${mobile?'电脑':'手机'}端</a>`}
    <details><summary>登录帮助</summary><div>请使用花名册中的工号。首次使用请联系管理员获取邀请。共用邮箱或没有邮箱时，请本人向管理员领取一次性激活码或重置码。</div></details></nav></header>
    <main class="login-wrap"><div class="login-card"><section class="ev-art">
      <div><h1>${e(brand.name)}</h1><p>企业内部管理者发展诊断平台</p></div>
      <img src="${artwork}" alt=""></section>
      <section class="ev-auth"><div class="ia-site">${e(productName)} <span>内部版</span></div>
        <form class="ia-form"></form></section></div></main>
    <footer>仅限已获邀请的企业成员使用</footer>`
  let account=''
  const form=root.querySelector('form')
  function show(mode,message=''){
    const identify=mode==='login'||mode==='forgot'
    const fromMail=ticket?.purpose===mode
    const help=mode==='forgot'?'输入工号或已验证邮箱。没有独立邮箱时，请联系管理员领取重置码。':
      mode==='verify'?'输入本人工号，验证接收测评通知的邮箱。验证不会改变登录方式。':
      fromMail?'已读取邮件中的一次性链接，请核对本人工号并设置密码。':
      mode==='activate'?'请使用管理员单独交给你的一次性激活码。':
      mode==='reset'?'请使用管理员核验身份后签发的重置码。':''
    form.innerHTML=`<div class="ia-title"><h2>${labels[mode]}</h2>
      ${mode==='login'?toggle('activate','首次注册 '+ico('right')):toggle('login','返回登录')}</div>
      ${help?`<p>${help}</p>`:''}
      <div role="status" class="ia-success">${e(message)}</div>
      ${identify?input('identifier','工号或邮箱','工号或已验证的邮箱'):input('employee_no','工号','请输入本人工号')}
      ${mode==='login'?secret('password','密码'):''}
      ${!identify&&!fromMail?input('code',mode==='reset'?'重置码':'激活码','请输入 16 位一次性码','one-time-code'):''}
      ${['reset','activate'].includes(mode)?newPasswords():''}
      <button type="submit" class="ia-primary">${submit[mode]}</button>
      ${mode==='login'?toggle('forgot','忘记密码？'):mode==='forgot'?toggle('reset','已有线下重置码') :''}`
    form.elements[identify?'identifier':'employee_no'].value=account.includes('@')&&!identify?'':account
    bind(form,async data=>{
      if(mode==='login'){
        await request('/auth/login','POST',data)
        const phone=!mobile&&window.matchMedia('(max-width: 680px)').matches
        location.replace((phone?'./mobile.html':location.pathname)+(target.size?'?'+target:''))
      }else if(mode==='forgot'){
        const result=await request('/auth/forgot','POST',data)
        show('reset',result.message)
      }else{
        const result=await request('/auth/redeem','POST',{...data,purpose:mode,code:fromMail?ticket.code:data.code.trim().toUpperCase()})
        ticket=null
        account=data.employee_no
        if(result.oa){
          form.innerHTML='<div class="ia-title"><h2>邮箱验证成功</h2></div><p role="status">此邮箱可接收测评通知。请返回实达 OA 打开测评系统。</p>'
          return
        }
        if(user){
          location.replace(location.pathname)
          return
        }
        show('login',mode==='activate'?'注册成功，请使用新密码登录。':mode==='reset'?'密码已重置，请重新登录。':'邮箱验证成功，现可用它登录。')
      }
    },next=>{
      account=form.elements[identify?'identifier':'employee_no'].value.trim()
      if(next==='login')ticket=null
      show(next)
    })
  }
  show(ticket?.purpose||'login')
}

export function passwordPage(ctx){
  ctx.mounted=()=>{
    const form=ctx.main.querySelector('form')
    bind(form,async data=>{
      await request('/auth/password','POST',data)
      location.replace(location.pathname)
    })
  }
  return `<form class="ia-form ia-change"><h1>修改密码</h1><p>${e(ctx.user.name)} · 修改成功后，所有设备都需重新登录。</p>
    ${secret('current','原密码')}${newPasswords()}<div role="status"></div>
    <button type="submit" class="ia-primary">保存并重新登录</button></form>`
}
