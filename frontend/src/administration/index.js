import {request,empty,link,enc,sec,ico} from '../shared/ui.js'
import {index,anchor} from '../operations/common.js'
import '../operations/operations.css'
import './admin.css'

const screens={
  users:()=>import('./users.js'), settings:()=>import('./settings.js'), changes:()=>import('./changes.js'),
  rules:()=>import('./rules.js'), jobs:()=>import('./jobs.js')
}

export async function administration(ctx){
  const {page,root,main,user}=ctx
  root.classList.add('op','adm')
  ctx.admin=user.role==='admin'
  const related={rules:'projects',jobs:'reports',changes:'projects',users:'settings'}
  const nav=k=>root.querySelector('.s-nav [href="?page='+k+'"]')
  const parent=nav(page)||nav(related[page])||nav('users')
  if(parent){
    parent.setAttribute('aria-current','page')
    const crumb=root.querySelector('.s-breadcrumb>span')
    if(crumb&&!nav(page))crumb.firstChild.textContent=parent.getAttribute('aria-label')+' '
    for(const group of root.querySelectorAll('.s-nav-group')){
      if(!group.contains(parent)&&!group.querySelector('[href="?page=inbox"],[href="?page=corrections"]'))
        group.firstElementChild.setAttribute('aria-expanded','false')
    }
  }
  if(window.innerWidth<=1160)root.querySelector('.s-fold')?.click()
  const scoped=['changes','rules','jobs'].includes(page)
  const [screen,projects,people]=await Promise.all([screens[page](),scoped?request('/projects'):[],
    ['changes','jobs','users'].includes(page)?request('/people'):[]])
  ctx.people=index(Array.isArray(people)?people:people.items)
  if(scoped){
    ctx.projects=projects
    ctx.p=ctx.project?projects.find(p=>p.id===ctx.project):projects[0]
    if(!ctx.p){
      const message=ctx.project?'项目不存在或当前账号没有项目权限。':'当前账号暂无可经办的项目。'
      return sec({changes:'待确认事项',jobs:'报告生成记录',rules:'报告授权设置'}[page])+
        '<div class="adm-empty">'+empty(message)+'<div class="s-tools">'+
        (ctx.admin&&page==='changes'?link('直接修改问卷与评分','corrections','',ctx.project,'btn primary'):'')+
        (projects.length?link('查看已授权项目',page,'',projects[0].id,'btn primary'):link('项目总览','projects','','','btn'))+
        (ctx.admin?anchor(ico('users')+' 管理项目经办权限','users',{action:'officers'},'btn primary'):'')+'</div></div>'
    }
    ctx.base='/projects/'+enc(ctx.p.id)
    main.addEventListener('change',ev=>{
      if(ev.target.name!=='project')return
      const project=ev.target.value
      ev.target.value=ctx.p.id
      location.assign('?'+new URLSearchParams({page,project}))
    })
  }
  return screen.render(ctx)
}
