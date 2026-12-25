import {e,ico} from '../shared/ui.js'
import {unreadCount} from '../workbench/inbox.js'
import './core.css'
import './pages.css'
const iconKeys={inbox:'workbench',tasks:'todo',projects:'project',relations:'rel-hr',scores:'anomaly',accounts:'person',
  reports:'my-report',history:'my-history',team:'team-result',talent:'ninebox',people:'org',changes:'score-adjust',corrections:'score-adjust'}
const glyph=(k,staff)=>ico(staff&&k==='reports'?'report-list':iconKeys[k]||k)
export function frame(env,nav){
  const {root,user,flags,mobile}=env
  const {page,labels,groups,brand,switcher,staff}=nav
  const title=labels[page],group=groups.find(g=>g.slice(1).includes(page))
  const crumb=page==='projects'&&env.query.get('project')?'项目详情':title
  const badge=k=>`<span data-badge="${k}" class="sx-badge" hidden></span>`
  const sidebar=groups.map(([name,...keys])=>`<section class="s-nav-group"><button type="button" aria-expanded="true">${e(name)}${ico('down')}</button>
    <div>${keys.map(k=>`<a href="?page=${k}" aria-label="${e(labels[k])}" ${page===k?'aria-current="page"':''}>${glyph(k,staff)}<span>${e(labels[k])}</span>${badge(k)}</a>`).join('')}</div></section>`).join('')
  const selected=['tasks','inbox'].includes(page)?page:'me'
  const profile=`<details class="s-profile"><summary><i>${e(user.name.slice(0,1))}</i><span>${e(user.name)}</span>${ico('down')}</summary>
    <div><b>${e(user.name)}</b><small>${e([user.department,user.position||nav.role].filter(Boolean).join(' · '))}</small>${switcher}
    <a href="${mobile?'./':'./mobile.html'}?${e(env.query)}">切换至${mobile?'电脑端':'手机端'}</a>
    ${flags.demo?'<a href="?preview=1" target="_blank" rel="noopener">对照原型</a>':''}
    ${flags.internal&&!user.oa?'<a href="?page=password">修改密码</a>':''}
    ${flags.internal&&user.role==='admin'?'<a href="?page=accounts">账号管理</a>':''}
    <button data-act="logout">${ico('logout')} 退出登录</button></div></details>`
  root.classList.add('sx')
  root.classList.toggle('s-phone',mobile)
  root.innerHTML=`<header class="topbar s-head ${mobile?'ph-head':''}">
    <div class="s-brand">${brand}<button type="button" class="s-fold" aria-label="收起侧栏">${ico('collapse')}</button></div>
    <div class="s-breadcrumb"><span>${e(group?.[0]||'工作台')} ${ico('right')}</span><strong data-crumb>${e(crumb)}</strong></div>
    <div class="s-head-actions">${flags.demo?'<a class="s-demo" href="?preview=1" target="_blank" rel="noopener">对照原型</a>':''}
    <a class="s-bell" data-inbox href="?page=inbox" aria-label="消息提醒">${ico('bell')}${badge('inbox')}</a>${profile}</div></header>
    <nav class="sidebar s-nav" aria-label="业务导航"><label>${ico('search')}<input type="search" placeholder="搜索菜单" aria-label="搜索菜单"><kbd>/</kbd></label>
    ${sidebar}<p hidden>没有匹配的菜单</p></nav><main data-view="${page}"></main>
    <nav class="tabbar" aria-label="底部导航">${[['inbox','消息','workbench'],['tasks','任务','todo'],['me','我的','person']].map(([k,t,icon])=>`<a href="${mobile?'':'./mobile.html'}?page=${k}" class="${selected===k?'on':''}">${ico(icon)}${t}</a>`).join('')}</nav>`
  const bar=root.querySelector('.s-nav'),search=bar.querySelector('input'),fold=root.querySelector('.s-fold')
  for(const el of bar.querySelectorAll('section>button'))el.onclick=()=>{
    el.setAttribute('aria-expanded',String(el.getAttribute('aria-expanded')!=='true'))
  }
  function collapse(on){
    root.classList.toggle('s-compact',on)
    fold.innerHTML=ico(on?'expand':'collapse')
    fold.setAttribute('aria-label',on?'展开侧栏':'收起侧栏')
    for(const a of bar.querySelectorAll('a')){
      if(on)a.title=a.getAttribute('aria-label')
      else a.removeAttribute('title')
    }
  }
  fold.onclick=()=>collapse(!root.classList.contains('s-compact'))
  search.oninput=()=>{
    const term=search.value.trim().toLowerCase()
    let found=false
    for(const group of bar.querySelectorAll('section')){
      const btn=group.firstElementChild
      const match=btn.textContent.toLowerCase().includes(term)
      for(const a of group.querySelectorAll('a'))a.hidden=!(match||a.textContent.toLowerCase().includes(term))
      group.hidden=!group.querySelector('a:not([hidden])')
      if(!group.hidden)found=true
      if(term)btn.setAttribute('aria-expanded','true')
    }
    bar.querySelector('p').hidden=found
  }
  search.onfocus=()=>collapse(false)
  document.addEventListener('keydown',ev=>{
    if(ev.key==='/'&&!ev.target.closest('input,select,textarea,[contenteditable],dialog')&&!root.querySelector('dialog[open]')){
      ev.preventDefault();collapse(false);search.focus()
    }
    if(ev.target===search&&ev.key==='Enter')bar.querySelector('section:not([hidden]) a:not([hidden])')?.click()
    if(ev.key==='Escape'){
      if(ev.target===search){search.value='';search.oninput()}
      root.querySelector('.s-profile').open=false
    }
  })
  document.addEventListener('click',ev=>{
    for(const d of root.querySelectorAll('.s-profile[open],.s-menu[open]'))if(!d.contains(ev.target))d.open=false
  })
  if(page!=='inbox')unreadCount(user).then(n=>setBadge(root,'inbox',n)).catch(()=>{})
}
export function setBadge(root,key,n){
  for(const item of root.querySelectorAll('[data-badge="'+key+'"]')){
    item.textContent=n>99?'99+':String(n||0)
    item.hidden=!n
  }
}
