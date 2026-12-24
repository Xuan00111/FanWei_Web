import {e,b,link,enc,ico,request,sec,table,stats,metric,badge,count,uniq} from '../shared/ui.js'
import {info,anchor,modal,submit,search,has,selectAll,identity} from '../operations/common.js'
import {officerPanel} from '../catalog/officers.js'
import {toast} from '../shared/forms.js'
import {filters,paginated,check,note,status,listHost} from './common.js'

const descriptions={
  'tasks.own':'本人任务','reports.read':'获授权报告','messages.own':'本人消息','relations.assign':'指定评价人',
  'people.read':'查看人员','projects.manage':'受托项目管理','relations.review':'关系审核','scores.manage':'计分',
  'projects.correct':'跨项目编辑项目与问卷','scores.correct':'更正个人评分并同步报告',
  'reports.grants':'报告授权','reports.edit':'编辑报告','reports.review':'审核报告','reports.confirm':'确认报告',
  'reports.send':'开放报告','deliveries.retry':'投递重试','organization.import':'组织导入','people.role':'角色分配'
}
const scopes={employee:'本人',manager:'本人及直属下属',hr:'经办项目',admin:'系统管理及全部项目更正'}
const icons=['person','team-result','todo','users']
const tones=['','ok','warn','bad']

export async function render(ctx){
  const {id,roles,admin,main,query,people,root,action}=ctx
  const matrix=await request('/roles')
  const rows=[...people.values()],keys=Object.keys(matrix)
  const list=keys.map(k=>rows.filter(u=>u.role===k).length)
  const managers=new Set(rows.filter(u=>u.active&&u.manager_id).map(u=>u.manager_id))
  const pending=admin?rows.filter(u=>u.active&&u.role==='employee'&&managers.has(u.id)):[]
  const review=pending.length?note('有 '+pending.length+' 位直属上级尚无指定评价人的权限。请核对汇报关系，确认后点击姓名授予主管角色。'+
    pending.slice(0,8).map(u=>link(u.name,'people',u.id,'','btn subtle')).join(' ')+
    (pending.length>8?' 其余人员见下方“待核对主管”标记。':'')):''
  const all=uniq(Object.values(matrix).flat())
  const overview=stats(...keys.map((k,i)=>metric(roles[k],list[i],'人',icons[i],tones[i])))
  action('roleMatrix',()=>{
    const {d}=modal(ctx,'角色与权限配置',note('基础权限由系统配置。项目经办范围及个人导出限制需单独核对。')+
      table(['功能权限',...keys.map(k=>roles[k])],all.map(key=>[e(descriptions[key]||key),...keys.map(k=>
        matrix[k].includes(key)?'<span class="adm-yes" aria-label="有权限">'+ico('check')+'</span>':'—')]),'暂无配置','keep adm-matrix'),'',true)
    d.classList.add('adm-wide')
  })
  if(admin){
    const panel=officerPanel(root,action)
    action('manageOfficers',()=>{
      const {d}=modal(ctx,'项目经办权限',panel,'',true)
      d.classList.add('adm-officers')
      d.querySelector('details').open=true
      d.querySelector('[data-act=loadOfficers]').click()
    })
  }
  const openPerson=async key=>{
    const person=people.get(key)
    if(!person)return toast('当前人员不在列表中')
    const url='/people/'+enc(person.id)+'/permissions'
    const result=admin?await request(url):null
    const role=result?.role||person.role,permissions=result?.permissions||matrix[role]||[]
    const intro=`<div class="s-row adm-profile"><span>${e(person.name[0])}</span><div><strong>${e(person.name)}</strong>
      ${status(person)}<small>${e([person.department,person.position,person.employee_no].filter(Boolean).join(' · '))}</small></div>
      ${link(admin&&person.id!==ctx.user.id?'调整角色':'查看组织信息','people',person.id,'','btn s-right')}</div>`
    const fields=[['账号',key],['工号',person.employee_no],['部门',person.department],['岗位',person.position],['层级',person.level],
      ['直属上级',identity(people,person.manager_id)]]
    const permit=sec('角色授权',badge(roles[role]))+info([['数据范围',scopes[role]],['基础权限',permissions.map(k=>descriptions[k]||k).join('、')]])+
      sec('导出限制')+(admin?check('disabled','禁止导出匿名统计',result.data.export_disabled):'请联系超级管理员调整。')+
      note('取消限制后仍需具备相应项目的管理权限，并满足匿名统计人数要求。')
    const {d,save,close,setDirty}=modal(ctx,'用户详情',intro+`<div class="adm-cols"><div>${sec('基本信息')}${info(fields)}</div><div>${permit}</div></div>`,
      admin?submit('保存限制'):'',true)
    d.classList.add('adm-wide')
    if(admin){
      const box=d.querySelector('[name=disabled]')
      box.onchange=()=>setDirty(box.checked!==result.data.export_disabled)
      save(async()=>{
        await request(url,'PUT',{revision:result.revision,export_disabled:box.checked})
        close();toast('导出限制已保存')
      })
    }
  }
  action('personPermissions',openPerson)
  const heading=`<div class="s-row adm-title"><h2>角色权限</h2>${b('查看基础权限 '+ico('right'),'roleMatrix','','subtle')}
    <div class="s-right s-tools">${anchor(ico('org')+' 组织与人员','people',{},'btn')}
    ${admin?link('问卷与评分','corrections','','','btn')+b(ico('compare')+' 项目经办权限','manageOfficers','',''):''}
    ${b(ico('score-adjust')+' 角色与权限配置','roleMatrix','','primary')}</div></div>`
  const departments=uniq(rows.map(u=>u.department).filter(Boolean)).map(k=>[k,k])
  ctx.mounted=()=>{
    paginated(main,f=>rows.filter(u=>(!f.role||f.role===u.role)&&(!f.state||f.state===String(u.active))&&
      (!f.department||f.department===u.department)&&has(f.keyword,u.name,u.id,u.employee_no,u.department,u.position)),
    show=>table(['姓名 / 工号','部门','岗位','层级','状态','平台角色','数据范围','操作'],show.map(u=>[
      b(e(u.name),'personPermissions',u.id,'subtle adm-name')+'<small>'+e([u.employee_no,u.id].filter(Boolean).join('　·　'))+'</small>',
      e(u.department),e(u.position||'—'),e(u.level||'—'),status(u),e(roles[u.role])+(pending.includes(u)?badge("待核对主管"):""),e(scopes[u.role]),
      (admin?link(u.id===ctx.user.id?'角色详情':'角色授权','people',u.id,'','btn subtle')+'<i class="adm-divider"></i>':'')+
        b(admin?'导出限制':'详情','personPermissions',u.id,'subtle')
    ]),'没有符合条件的人员。','keep adm-users'),found=>{main.querySelector('.s-heading .s-count').textContent=found.length})
    if(id)main.querySelector('[data-person-entry]').click()
    else if(admin&&query.get('action')==='officers')main.querySelector('[data-act=manageOfficers]').click()
  }
  return heading+overview+review+sec('人员权限 '+count(rows.length),ico('org')+' 账号与部门信息来自组织名册')+
    filters(search('keyword','姓名、工号、账号、部门或岗位')+selectAll('department','部门',Object.fromEntries(departments))+
      selectAll('role','角色',roles)+selectAll('state','状态',{true:'在职',false:'停用'}))+listHost+
    (id?b('查看用户','personPermissions',id,'',' hidden data-person-entry'):'')
}
