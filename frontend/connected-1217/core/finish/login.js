import artwork from './login-art.svg'
import {ico} from '../icons.js'
import './login.css'

// Authentication stays with the two entry points. Only the desktop presentation is shared.
export function desktopLogin({root,brand,mark,flags,accounts,roles,target,signIn}){
  const {esc:e,btn}=window.App
  root.classList.add('ev-login')
  const sso=flags.sso?btn('通过泛微OA登录 '+ico('right'),'sso',null,'primary ev-oa'):''
  const demo=flags.demo===true
  const description=flags.sso?'使用企业账号登录后，系统会自动识别你的身份。':
    demo?'选择演示账号，操作将保存到本机测试库。':'泛微 OA 单点登录尚未配置，请联系平台管理员。'
  const choices=demo?`<div class="roles">${sso?'<p>选择演示账号</p>':''}
    <div class="acct-list">${accounts.map(u=>`<button class="acct" data-act="${signIn}" data-arg="${e(u.id)}">
      <i aria-hidden="true">${e(u.name.slice(0,1))}</i><b>${e(u.name)}</b><span>${e(u.department)}</span>
      <em>${e(roles[u.role]||u.role)}</em>${ico('right')}</button>`).join('')}</div></div>`:''
  root.innerHTML=`<header>${mark}<nav><a href="/mobile.html?${e(target)}">切换至手机端</a>
    <details><summary>登录帮助</summary><div>${flags.sso?'请使用所在企业的泛微 OA 账号登录。':'如需使用企业账号，请联系管理员配置泛微 OA 登录。'}
      如果从待办链接进入，登录后会返回对应的测评任务。</div></details></nav></header>
    <main class="login-wrap"><div class="login-card">
      <section class="ev-art"><div><h1>${e(brand.name)}</h1><p>企业内部管理者发展诊断平台</p></div>
        <img src="${artwork}" alt=""></section>
      <section class="ev-auth"><h2>欢迎登录</h2><p>${e(description)}</p>${sso}${choices}</section>
    </div></main>
    <footer>${demo?'本机演示环境 <a href="?preview=1" target="_blank" rel="noopener">对照原型 '+ico('right')+'</a>':''}</footer>`
}
