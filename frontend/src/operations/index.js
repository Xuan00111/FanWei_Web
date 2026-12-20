import {request,empty} from '../shared/ui.js'
import {index} from './common.js'
import './operations.css'

export async function operations(ctx){
  const {page,root}=ctx
  root.classList.add('op')
  const active=page==='deliveries'?(ctx.user.role==='admin'?'settings':'notify'):page
  const parent=root.querySelector('.s-nav [href="?page='+active+'"]')
  if(page==='deliveries'&&parent){
    parent.setAttribute('aria-current','page')
    const crumb=root.querySelector('.s-breadcrumb>span')
    if(crumb)crumb.firstChild.textContent=parent.getAttribute('aria-label')+' '
  }
  for(const group of root.querySelectorAll('.s-nav-group')){
    if(!group.contains(parent)&&!group.querySelector('[href="?page=inbox"]'))
      group.firstElementChild.setAttribute('aria-expanded','false')
  }
  if(window.innerWidth<=1160)root.querySelector('.s-fold')?.click()
  const modules={
    notify:()=>import('./notify.js'),deliveries:()=>import('./deliveries.js'),audit:()=>import('./audit.js'),
    import:()=>import('./import.js'),export:()=>import('./export.js')
  }
  const [projects,people,screen]=await Promise.all([request('/projects'),page==='export'?[]:request('/people'),modules[page]()])
  ctx.projects=projects;ctx.people=index(people)
  ctx.p=ctx.project?projects.find(p=>p.id===ctx.project):projects[0]
  if(['notify','import'].includes(page)&&ctx.project&&!ctx.p)return empty('项目不存在或当前账号没有项目权限。')
  return (screen.render||screen[page])(ctx)
}
