// A shared URL can represent a reader page or an unrelated administrator page.
export const isManagement=(page,role,mobile=false)=>!mobile&&['hr','admin'].includes(role)
  &&['relations','progress','scores','reports'].includes(page)

export const isCatalog=(page,role,mobile=false)=>!mobile&&['hr','admin'].includes(role)
  &&['people','model','qbank'].includes(page)

export const isOperations=(page,role,mobile=false)=>!mobile&&['hr','admin'].includes(role)
  &&['notify','deliveries','audit','import','export'].includes(page)

export const isAdministration=(page,role,mobile=false)=>!mobile&&['hr','admin'].includes(role)
  &&['users','settings','changes','rules','jobs'].includes(page)

export function inCore(page,role,mobile=false){
  if(isAdministration(page,role,mobile))return true
  if(isOperations(page,role,mobile))return true
  if(isCatalog(page,role,mobile))return true
  if(isManagement(page,role,mobile))return true
  if(page==='reports')return role==='employee'||role==='manager'
  if(page==='talent')return role==='manager'
  if(page==='projects')return role==='hr'||role==='admin'
  if(page==='team'||page==='compare')return ['manager','hr','admin'].includes(role)
  return ['inbox','tasks','idp','history'].includes(page)
}
// The standard entry already has its own survey, report detail and administration views.
// Only supply destinations missing from its router when following workspace links.
export function desktopWorkspace(page,role){
  return inCore(page,role)||['progress','relations','notify','rules','model','qbank','templates',
    'jobs','archives','changes','import','export','settings','users'].includes(page)
}

