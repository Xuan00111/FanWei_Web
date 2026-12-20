import {request} from '../shared/ui.js'
import './catalog.css'

export async function catalogPage(ctx){
  const {main,page,root}=ctx
  root.classList.add('ct')
  for(const section of root.querySelectorAll('.s-nav-group')){
    if(!section.querySelector('[aria-current]')&&!section.querySelector('[href="?page=inbox"]'))
      section.querySelector('button').setAttribute('aria-expanded','false')
  }
  if(window.innerWidth<=1160)root.querySelector('.s-fold')?.click()
  main.addEventListener('toggle',event=>{
    const menu=event.target
    if(!menu.matches('.ct-menu[open]'))return
    const list=menu.querySelector('div'),anchor=menu.querySelector('summary').getBoundingClientRect()
    const y=anchor.bottom+list.offsetHeight+8>innerHeight?anchor.top-list.offsetHeight-4:anchor.bottom+4
    list.style.top=Math.max(8,y)+'px'
    list.style.left=Math.max(6,Math.min(innerWidth-list.offsetWidth-8,anchor.right-list.offsetWidth))+'px'
  },true)
  const closeMenus=()=>{for(const el of main.querySelectorAll('.ct-menu[open]'))el.open=false}
  window.addEventListener('scroll',closeMenus,true)
  window.addEventListener('resize',closeMenus)
  main.addEventListener('click',ev=>{if(ev.target.closest('.ct-menu>div button'))closeMenus()})
  if(page==='people'){
    const {people}=await import('./people.js')
    return people(ctx)
  }
  const [models,banks,projects,settings,module]=await Promise.all([request('/competency-models'),request('/banks'),
    request('/projects'),request('/settings/dictionary'),page==='model'?import('./models.js'):import('./banks.js')])
  const byBank=new Map(banks.map(v=>[v.id,v.model?.id]))
  const first=projects.map(p=>byBank.get(p.bank_id)).find(Boolean)
  if(first)models.sort((a,b)=>Number(b.id===first)-Number(a.id===first))
  return module.renderPage(ctx,{models,banks,projects,dictionary:settings.data})
}
