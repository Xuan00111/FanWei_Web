import {request,link,empty,table} from '../shared/ui.js'
import '../operations/operations.css'
import './shared.css'

const parents={'my-report':'reports',templates:'reports',archives:'import','rel-hr':'relations',survey:'tasks',todo:'tasks',me:'inbox'}
const views={
  templates:()=>import('./templates.js'),archives:()=>import('./archives.js'),talent:()=>import('./talent.js'),
  'my-report':()=>import('./report.js'),survey:()=>import('./participation.js'),todo:()=>import('./participation.js'),
  'rel-hr':()=>import('./participation.js'),me:()=>import('./participation.js')
}

export async function desktopDetail(ctx,original){
  const {page,root,main}=ctx
  root.classList.add('op','ev')
  const item=k=>root.querySelector('.s-nav [href="?page='+k+'"]')
  const parent=item(page)||item(parents[page])||item('settings')
  if(parent){
    parent.setAttribute('aria-current','page')
    const crumb=root.querySelector('.s-breadcrumb>span')
    if(!item(page)&&crumb)crumb.firstChild.textContent=parent.getAttribute('aria-label')+' '
    if(page==='rel-hr'&&ctx.project){
      // A review can arrive by message for a project other than the default.
      parent.search=new URLSearchParams({page:'relations',project:ctx.project})
      if(crumb){
        const back=document.createElement('a')
        back.href=parent.href
        back.textContent=parent.getAttribute('aria-label')
        crumb.firstChild.replaceWith(back)
      }
    }
    for(const group of root.querySelectorAll('.s-nav-group')){
      if(!group.contains(parent)&&!group.contains(item('inbox')))group.firstElementChild.setAttribute('aria-expanded','false')
    }
  }
  if(innerWidth<=1160)root.querySelector('.s-fold')?.click()
  const scoped=['archives','talent'].includes(page)
  const [screen,projects]=await Promise.all([views[page](),scoped?request('/projects'):[]])
  if(scoped){
    ctx.projects=projects
    ctx.p=ctx.project?projects.find(r=>r.id===ctx.project):projects[0]
    if(!ctx.p)return empty(ctx.project?'项目不存在或当前账号没有项目权限。':'暂无可经办的项目。')+
      link(projects.length?'返回可用项目':'查看项目总览',projects.length?page:'projects','','','btn')
    main.addEventListener('change',ev=>{
      if(ev.target.name!=='project')return
      const project=ev.target.value
      ev.target.value=ctx.p.id
      location.assign('?'+new URLSearchParams({page,project}))
    })
  }
  ctx.grid=(heads,rows)=>table(heads,rows,'暂无记录。','keep')
  return screen.render(ctx,original)
}
