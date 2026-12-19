import '../prototype-1217/css/app.css'
import '../src/platform.css'
import './style.css'
import './init.js'
import {request} from '../src/api.ts'

// Both desktop builds must load the same helpers before shell.js binds its actions.
export async function startWorkspace({root,mobile,query,flags,user}){
  await Promise.all([import('../prototype-1217/js/logo.js'),import('../prototype-1217/js/core.js')])
  window.App.S.ident=''
  const [brand,{start},accounts]=await Promise.all([
    request('/branding'), import('./shell.js'), flags.demo?request('/auth/demo-users'):[]
  ])
  return start({root,mobile,query,flags,user,accounts,brand})
}
