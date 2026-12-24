import * as dom from '../shared/dom.js'
import {e,b,ico,enc,request,link,select,table,empty,day,count,sec} from '../shared/ui.js'
import {search,modal,submit,has,template} from './common.js'
import {readRoster,rosterHint} from './roster.js'
import {officerPanel} from './officers.js'

const changes={added:'新增',changed:'变更',disabled:'停用',restored:'恢复',unchanged:'未变化'}
const fields={name:'姓名',active:'在职状态',department:'部门',department_id:'部门编号',parent_id:'上级部门',
  position:'岗位',employee_no:'工号',level:'职级',manager_id:'直属上级',email:'企业邮箱',
  region:'地区',team_name:'组',job_title:'职务',english_name:'英文名'}
const sources={daily:'定时同步',manual:'手动同步',import:'文件导入'}
const states={running:'处理中',success:'已完成',failed:'失败'}
const status=u=>`<span class="ct-dot ${u.active?'on':''}">${u.active?'在职':'停用'}</span>`
const breakdown=counts=>Object.entries(counts||{}).map(([k,n])=>(changes[k]||k)+' '+n).join('　')
function buildTree(units,rows){
  const tree=new Map(units.map(u=>[u.id,{...u,children:[],n:0}]))
  for(const u of rows){
    const id=u.department_id||u.department
    if(!tree.has(id))tree.set(id,{id,name:u.department||'未分部门',n:0,children:[]})
    u.path=[]
    let current=tree.get(id)
    while(current&&!u.path.includes(current.id)){
      current.n++;u.path.unshift(current.id);current=tree.get(current.parent_id)
    }
  }
  const roots=[]
  for(const item of tree.values()){
    const parent=tree.get(item.parent_id)
    if(parent&&parent!==item)parent.children.push(item)
    else roots.push(item)
  }
  return {tree,roots}
}
function rosterImport(ctx){
  const {d,save,report,close}=modal(ctx,'导入员工花名册',`<p class="s-help">支持原始花名册（工号、中文名、部门、主管、邮箱地址）。如使用模板，请替换示例员工。人员 ID、姓名和部门必填，直属上级一栏填写对应人员 ID。选填列留空沿用原值，职级不会授予系统权限。${ctx.flags.internal?'新增人员须填写唯一工号，可加地区、组、职务和英文名。导入后请到账号管理核准并邀请。':''}</p>
    <div class="s-tools">${template('roster','下载花名册模板')}<input type="file" id="rosterFile" aria-label="员工花名册" accept=".xlsx,.xls,.csv,.json"></div>
    <div id="rosterPreview" hidden></div>`,submit('预检并导入花名册'),true)
  const box=d.querySelector('#rosterPreview'),file=d.querySelector('#rosterFile'),btn=d.querySelector('[data-save]')
  let ready
  file.onchange=()=>{ready=null;box.hidden=true;btn.textContent='预检并导入花名册';report('')}
  save(async()=>{
    const source=file.files[0]
    if(!source)throw Error('请先选择 Excel、CSV 或 JSON 花名册。')
    if(!ready||ready.file!==source){
      const {records,lines,warning}=await readRoster(source,ctx.flags.internal)
      let plan
      try{plan=await request('/organization/import-preview','POST',records)}
      catch(err){throw rosterHint(err,lines)}
      if(source!==file.files[0])return
      const summary=(warning||'')+'共 '+records.length+' 人　'+breakdown(plan.counts)
      ready={records,file:source,revision:plan.revision,summary}
      box.innerHTML=sec('导入前核对')+'<p>'+e(summary)+'。尚未写入。</p>'+
        (plan.offline_only?.length?'<p>有 '+plan.offline_only.length+' 人缺少邮箱或共用邮箱，须使用线下码。共用地址的原验证将失效。</p>':'')+
        (ctx.flags.internal&&plan.counts.disabled?'<p>离职人员的登录、权限和未使用凭证将立即撤销。复职后须重新授权。</p>':'')+
        (records.length>20?'<small>以下预览前 20 人</small>':'')+
        table(['人员 ID','姓名',...(ctx.flags.internal?['工号','邮箱']:[]),'部门','岗位','直属上级 ID','状态'],records.slice(0,20).map(u=>
          [e(u.id),e(u.name),...(ctx.flags.internal?[e(u.employee_no||'—'),e(u.email||'—')]:[]),
          e(u.department),e(u.position||'—'),e(u.manager_id||'—'),u.active==null?'未填':u.active?'在职':'停用']),'','keep')
      box.hidden=false;btn.textContent='确认导入';return
    }
    if(!confirm(ready.summary+'。确认导入这批人员记录？'))return
    const body=ready;ready=null;btn.textContent='重新预检'
    const result=await request('/organization/import?expected_revision='+enc(body.revision),'POST',body.records)
    window.alert('已更新 '+result.imported+' 条员工记录。')
    close();location.reload()
  })
}
export async function people(ctx){
  const {action,roles,user,main,query,root}=ctx
  const admin=user.role==='admin'
  const [rows,units,info,batches]=await Promise.all(['/people','/departments?flat=true','/integrations/status','/organization/batches'].map(k=>request(k)))
  const {tree,roots}=buildTree(units,rows)
  const users=new Map(rows.map(u=>[u.id,u]))
  const manager=u=>users.get(u.manager_id)?.name||u.manager_id||'—'
  const permits=admin?officerPanel(root,action):''
  const params={q:query.get('keyword')||'',role:'',state:'',dept:query.get('department_id')||'',children:true,page:1,size:10}
  const storeKey='sendex.directory.'+user.id
  if(performance.getEntriesByType('navigation')[0]?.type==='back_forward'||query.has('batch')){
    try{Object.assign(params,JSON.parse(sessionStorage.getItem(storeKey)||'{}'))}catch{}
  }
  if(!tree.has(params.dept))params.dept=roots.length===1?roots[0].id:''
  window.addEventListener('pagehide',()=>{try{sessionStorage.setItem(storeKey,JSON.stringify(params))}catch{}})
  const folded=new Set()
  const find=s=>main.querySelector(s)
  const online=info.roster_configured&&info.roster_daily
  function drawTree(){
    const q=find('[name=deptQuery]').value.trim()
    function branch(node,depth){
      const hide=!q&&folded.has(node.id)
      const child=hide?'':node.children.map(g=>branch(g,depth+1)).join('')
      if(!child&&q&&!has(q,node.name,node.id))return ''
      return `<div class="ct-unit ${node.id===params.dept?'selected':''}" style="--depth:${depth}">
        ${node.children.length?b(ico(hide?'right':'down'),'foldUnit',node.id,'subtle',' aria-label="'+(hide?'展开':'收起')+e(node.name)+'" aria-expanded="'+!hide+'"'):'<span class="ct-stem"></span>'}
        <button type="button" data-act="selectUnit" data-arg="${e(node.id)}" aria-pressed="${node.id===params.dept}" title="${e(node.name+' · '+node.id)}">
          ${ico(depth?node.children.length?'project':'team-result':'org')}<span>${e(node.name)}</span><small>${node.n}</small></button></div>${child}`
    }
    const all=roots.length>1?b('全部部门','selectUnit','','subtle'):''
    find('[data-tree]').innerHTML=all+(roots.map(u=>branch(u,0)).join('')||empty('未找到部门。'))
    find('[data-act=foldAll]').textContent=folded.size?'全部展开':'全部收起'
  }
  function drawRows(){
    const list=rows.filter(u=>(!params.dept||(params.children?u.path.includes(params.dept):u.path.at(-1)===params.dept))&&
      (!params.role||u.role===params.role)&&(!params.state||String(u.active)===params.state)&&
      has(params.q,u.name,u.employee_no,u.department,u.position,u.level,u.id,manager(u)))
    const active=list.filter(u=>u.active).length,n=list.length,last=Math.ceil(n/params.size)||1
    params.page=Math.min(Math.max(params.page,1),last)
    const start=(params.page-1)*params.size
    find('[data-stats]').innerHTML=count(n)+'<span>在职 '+active+'　停用 '+(n-active)+'</span>'
    find('[data-people]').innerHTML=table(['工号','姓名','部门','岗位','层级','直属上级','状态','角色','操作'],
      list.slice(start,start+params.size).map(u=>[e(u.employee_no||'—'),'<b>'+e(u.name)+'</b>',e(u.department),e(u.position||'—'),e(u.level||'—'),
        e(manager(u)),status(u),e(roles[u.role]),b('详情','personDetail',u.id,'subtle')]),'没有符合条件的人员。','keep ct-person-table')
    const states=[...new Set([1,params.page-1,params.page,params.page+1,last].filter(n=>n>=1&&n<=last))].sort((a,b)=>a-b)
    find('[data-pages]').innerHTML=`共 ${n} 人　当前 ${n?start+1:0}–${Math.min(start+params.size,n)} 人<div class="s-tools s-right">
      ${select('size','每页人数',[10,20,50,100].map(n=>[n,n+' 人 / 页']),params.size)}
      ${b(ico('back'),'jump',params.page-1,'sm',' aria-label="上一页"'+(params.page===1?' disabled':''))}
      ${states.map((n,i)=>(i&&states[i-1]+1<n?' … ':'')+b(String(n),'jump',n,'sm'+(params.page===n?' primary':''))).join('')}
      ${b(ico('right'),'jump',params.page+1,'sm',' aria-label="下一页"'+(params.page===last?' disabled':''))}</div>`
  }
  const resetPage=()=>{params.page=1;drawRows()}
  const read=()=>{params.q=find('[name=keyword]').value;params.role=find('[name=role]').value;params.state=find('[name=state]').value;params.children=find('[name=children]').checked;resetPage()}
  main.addEventListener('input',({target:t})=>{
    if(t.name==='deptQuery')drawTree()
    else if(t.name==='size'){params.size=Number(t.value);resetPage()}
    else if(['keyword','role','state','children'].includes(t.name))read()
  })
  action('foldUnit',id=>{folded.has(id)?folded.delete(id):folded.add(id);drawTree()})
  action('foldAll',()=>{
    if(folded.size)folded.clear()
    else for(const r of tree.values())if(r.children.length)folded.add(r.id)
    find('[name=deptQuery]').value='';drawTree()
  })
  action('selectUnit',id=>{params.dept=id;drawTree();resetPage()})
  action('jump',n=>{params.page=Number(n);drawRows()})
  action('searchPeople',read)
  action('resetPeople',()=>{
    for(const k of ['deptQuery','keyword','state','role'])find('[name='+k+']').value=''
    find('[name=children]').checked=true
    params.dept=roots.length===1?roots[0].id:'';folded.clear();drawTree();read()
  })
  function personDetail(id){
    const u=users.get(id),canEdit=admin&&id!==user.id
    const pairs=[['人员 ID',u.id],['工号',u.employee_no],['所在部门',u.path.map(k=>tree.get(k)?.name).join(' / ')||u.department],
      ['部门 ID',u.department_id],['岗位',u.position],['职级',u.level],['直属上级',manager(u)],...(admin?[['企业邮箱',u.email]]:[])]
    const {d,save,close}=modal(ctx,'人员详情',`<h2>${e(u.name)}　${status(u)}</h2>
      <dl class="ct-kv">${pairs.map(([k,v])=>'<dt>'+k+'</dt><dd>'+e(v||'—')+'</dd>').join('')}</dl>
      <div class="s-row"><b>账号角色</b> ${canEdit?select('personRole','账号角色',Object.entries(roles).filter(([key])=>!u.oa||key!=='admin'),u.role):e(roles[u.role])}
      ${admin?link('用户与权限','users',id,'','s-right'):''}</div>
      <p class="s-help">组织、岗位和上级关系由花名册或 OA 同步维护。职级不会自动改变账号权限。</p>`,canEdit?submit('保存角色'):'')
    if(canEdit)save(async()=>{
      const role=d.querySelector('select').value
      if(role===u.role){close();return}
      if(!confirm('确认将'+u.name+'的角色改为'+roles[role]+'？'))return
      const result=await request('/people/'+enc(id)+'/role?role='+enc(role)+'&expected_role='+enc(u.role),'PUT')
      u.role=result.role;close();drawRows();dom.toast('角色已更新')
    })
  }
  action('personDetail',personDetail)
  const diffLink=(id,cursor,title)=>`<a href="?page=people&amp;batch=${enc(id)}&amp;cursor=${cursor}">${title}</a>`
  function historyList(){
    return table(['开始时间','来源','状态','采纳人数','差异或失败原因','操作'],batches.map(r=>[day(r.started_at,false,true),
      e(sources[r.source]||r.source),e(states[r.status]||r.status),r.imported,e(r.error||breakdown(r.counts)),r.status==='success'?diffLink(r.id,0,'查看差异'):'—']),'暂无同步记录。','keep')
  }
  action('syncLog',()=>modal(ctx,'组织同步记录',historyList(),'',true))
  const latest=batches.find(r=>r.status==='success')
  action('syncDiff',()=>{if(latest)location.assign('?page=people&batch='+enc(latest.id));else modal(ctx,'同步差异报告',empty('暂时没有成功的同步批次。'))})
  action('oaFields',()=>modal(ctx,'OA 维护字段','<p>工号、姓名、部门、岗位、职级、直属上级和在职状态由组织数据提供。需修正源数据时，请联系组织管理员。账号角色由超级管理员单独维护。</p>'))
  if(admin){
    action('rosterImport',()=>rosterImport(ctx))
    action('manageOfficers',()=>{const {d}=modal(ctx,'项目经办权限',permits,'',true);d.querySelector('details').open=true;d.querySelector('[data-act=loadOfficers]').click()})
    action('syncDirectory',async()=>{
      if(!info.roster_configured||!confirm('确认从已配置的泛微 OA 同步员工？'))return
      const r=await request('/organization/sync','POST')
      window.alert('已更新 '+r.imported+' 条员工记录。');location.reload()
    })
  }
  const batch=query.get('batch')
  const diff=batch?await request('/organization/batches/'+enc(batch)+'?cursor='+enc(query.get('cursor')||'0')):null
  ctx.mounted=()=>{
    drawTree();drawRows()
    if(diff){
      const {d}=modal(ctx,'同步差异报告',`<h3>批次 ${e(diff.id)} · 差异 ${diff.total} 人</h3>${table(['人员 ID','变更类型','涉及字段'],diff.items.map(r=>[e(r.user_id),e(changes[r.kind]||r.kind),r.fields.map(k=>e(fields[k]||k)).join('、')||'—']),'未发现差异。','keep')}
        ${diff.next_cursor!=null?diffLink(batch,diff.next_cursor,'下一页差异'):''}`,'',true)
      d.addEventListener('close',()=>{const q=new URLSearchParams(query);q.delete('batch');q.delete('cursor');history.replaceState(null,'','?'+q)})
    }
    if(ctx.id&&users.has(ctx.id)&&!batch)personDetail(ctx.id)
  }
  return `<div class="s-strip ct-source"><span class="s-symbol">${ico('org')}</span><div><div class="s-tools"><b>${ctx.flags.internal?'内部花名册':'泛微 OA'}</b>${b(ico('audit')+' 同步记录','syncLog','','subtle')}</div>
    <div class="s-tools">${ctx.flags.internal?'<small>导入仅更新档案，账号须单独核准</small>':'<small>每日 00:00 自动同步 · '+(online?'已启用':'未启用')+'</small>'+b('OA 维护字段','oaFields','','subtle')}</div></div>
    <div class="s-tools s-right">${admin?b('项目经办权限','manageOfficers')+(info.roster_configured?b('从 OA 同步','syncDirectory'):'')+b(ico('import')+' 导入花名册','rosterImport','','primary'):''}
      ${link('人员变动','changes','','','btn')}${b(ico('my-report')+' 同步差异报告','syncDiff')}</div></div>
    <div class="ct-directory"><aside>${sec('组织架构',b('全部收起','foldAll','','subtle'))}
      ${search('deptQuery','部门名称或 ID')}<div data-tree></div><small class="ct-bottom">部门人数包含下级部门</small></aside>
    <section>${sec('人员列表 <span data-stats></span>',`<label><input type="checkbox" name="children" ${params.children?'checked':''}> 包含下级部门</label>`)}
      <div class="s-tools ct-filters">${search('keyword','姓名、工号、部门、岗位、职级或人员 ID',params.q)}
        ${select('state','人员状态',[['','全部状态'],['true','在职'],['false','停用']],params.state)}
        ${select('role','人员角色',[['','全部角色'],...Object.entries(roles)],params.role)}
        ${b('查询','searchPeople','','primary')}${b('重置','resetPeople','','subtle')}</div>
      <div data-people></div><div class="s-row ct-bottom" data-pages></div></section></div>`
}
