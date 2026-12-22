import {logoHtml} from '../shared/brand.js'
import {e,ico,b,request,sec,link,field,badge,select,metric,stats} from '../shared/ui.js'
import {lines,base64,toast} from '../shared/forms.js'
import {noticeNames} from '../shared/notices.js'
import {anchor,input,time} from '../operations/common.js'
import {panels,bindPanels,guardForms,footer,note,lookup} from './common.js'

const labels={branding:'企业标识',dictionary:'数据字典',parameters:'系统参数',watermark:'水印设置'}
const channels={sso:'单点登录',roster:'组织同步',delivery:'OA 待办',email:'邮件',ai:'报告模型'}
const numeric=(name,title,v,min,max)=>field(title,input(name,title,v,'type="number" required min="'+min+'" max="'+max+'"'))
const area=(name,title,value,rows,max)=>field(title,`<textarea name="${name}" maxlength="${max}" rows="${rows}">${e(value)}</textarea>`)
const version=item=>`<span class="s-count" data-revision>V${item.revision}</span>`
const mode=(name,label,data)=>field(label,select(name,label,[['optional','显示 · 可选'],['required','显示 · 必填'],['hidden','隐藏 · 使用预设值']],data[name]||'optional'))

function branding(item){
  const {name,height}=item.data
  return `<div class="adm-cols adm-brand">
    <div>${sec('企业信息 '+version(item))}
      ${field('企业名称',input('name','企业名称',name,'maxlength="100" required'))}
      <div class="s-field"><span>企业标识（Logo）</span>
        <div class="adm-upload"><div data-image></div><div><small data-file></small>
          <div class="s-tools"><label class="btn">${ico('import')} 更换标识<input name="logo" type="file" accept="image/png" aria-label="更换标识"></label>
          ${b('恢复默认标识','clearLogo','','subtle',' type="button"')}</div></div></div>
        <small>仅支持 PNG，最大 290 KB，宽高均不超过 2048 像素。</small>
      </div>
      <div class="s-tools">${numeric('height','显示高度',height,16,60)}<span>16–60 px，按原比例缩放</span></div>
    </div>
    <div>${sec('显示预览')}
      <p>浅色背景 <small>登录页、报告及导出文件</small></p>
      <div class="adm-preview"><div class="s-row" data-preview></div><div>个人 360 测评报告</div></div>
      <p>深色背景 <small>系统顶栏、报告工具栏</small></p>
      <div class="adm-preview dark"><div class="s-row" data-preview></div>${ico('bell')}</div>
    </div></div>
    ${sec('生效范围',link('查看审计日志','audit'))}
    <div class="adm-scope">${stats(metric('登录页和系统顶栏','平台用户','','workbench'),
      metric('个人 360 测评报告','报告展示','','my-report','ok'),metric('导出文件','新下载的文件','','export','warn'))}</div>
    ${note('保存后使用新标识。已下载的文件保持原样。')}`
}

function globalSettings(key,item,admin){
  const v=item.data
  if(!admin)return sec('系统参数',badge('只读','gray'))+
    stats(metric('匿名统计最低人数',v.min_sample,'人','team-result'),metric('新项目默认评价人数上限',v.max_raters,'人','person','ok'),
      metric('问卷自动保存间隔',v.autosave,'秒','my-history','warn'))+note('如需调整系统参数，请联系超级管理员。')
  let content
  if(key==='branding')content=branding(item)
  else{
    const controls={
      dictionary:()=>area('levels','职级，每行一项',v.levels.join('\n'),11,8200)+area('categories','能力维度，每行一项',v.categories.join('\n'),11,8200),
      parameters:()=>numeric('min_sample','匿名统计最低人数（3–25 人）',v.min_sample,3,25)+
        numeric('max_raters','新项目默认评价人数上限（2–25 人）',v.max_raters,2,25)+numeric('autosave','问卷自动保存间隔（2–120 秒）',v.autosave,2,120),
      watermark:()=>field('统计导出水印',input('text','统计导出水印',v.text,'required maxlength="100"'))+
        note('下载时会附加经办人和导出时间。')
    }
    content=sec(labels[key]+' '+version(item))+`<div class="adm-grid ${key}">${controls[key]()}</div>`
  }
  return `<form data-editor="${key}">${content}${footer('仅超级管理员可修改',b('保存'+(key==='branding'?'企业标识':'设置'),'saveSettings',key,'primary'))}</form>`
}

function notifications(templates){
  return note('用于新建项目。已有项目继续使用原通知内容。')+
    `<div class="adm-notices">${Object.entries(templates).map(([key,item])=>{
      const data=item.data
      return `<form data-editor="${key}" class="live-form">${sec(noticeNames[key]+' '+version(item),b('保存模板','saveNotice',key,'primary sm'))}
        ${field('标题',input('title','标题',data.title,'maxlength="80"'))}${mode('title_mode','新建项目时的标题',data)}
        ${area('message','正文',data.message,3,500)}${mode('message_mode','新建项目时的正文',data)}
        <small data-dirty hidden>尚未保存</small></form>`
    }).join('')}</div>`
}
function services(config,internal){
  return sec('渠道配置检查',link('消息投递','deliveries'))+note('仅检查本机是否填写了所需配置，不会向外部服务发送请求。')+
    Object.entries(channels).filter(([key])=>!internal||['email','ai'].includes(key)).map(([k,title])=>`<div class="adm-service s-row">${ico(k==='roster'?'org':k==='sso'?'users':'notify')}
      <b>${title}</b><span aria-live="polite">${ready(config[k+'_configured'])}</span>${b('检查'+title,'checkService',k,'s-right')}</div>`).join('')
}
const ready=value=>value==null?badge('待检查','gray'):value?badge('已配置','ok'):badge('未配置','warn')

function logoEditor(ctx,brand,guard){
  const form=ctx.main.querySelector('[data-editor=branding]'),file=lookup(form,'logo')
  let logo=brand.logo,serial=0
  function preview(){
    const height=Math.max(16,Math.min(60,Number(lookup(form,'height').value)||30))
    const image=dark=>logo?`<img src="${e(logo)}" height="${height}" alt="企业标识">`:logoHtml(height,dark)
    form.querySelector('[data-image]').innerHTML=image(false)
    form.querySelector('[data-file]').textContent=file.files[0]?.name||(logo?'当前企业标识':'系统默认标识')
    form.querySelectorAll('[data-preview]').forEach((node,i)=>{
      node.innerHTML=image(!!i)+'<strong>'+e(lookup(form,'name').value)+'</strong>'
    })
  }
  form.addEventListener('input',preview)
  file.onchange=async()=>{
    const f=file.files[0],ticket=++serial
    if(!f)return
    file.setCustomValidity('正在读取标识')
    try{
      if(f.type!=='image/png'||!f.size||f.size>296960)throw new Error('请选择 290 KB 以内的 PNG 文件')
      const data=await base64(f,296960)
      const img=new Image()
      img.src=data
      await img.decode().catch(()=>{throw new Error('无法读取这张图片')})
      if(img.width>2048||img.height>2048)throw new Error('图片宽高不能超过 2048 像素')
      if(ticket===serial)logo=data
    }catch(err){if(ticket===serial){file.value='';toast(err.message)}}
    finally{if(ticket===serial){file.setCustomValidity('');preview()}}
  }
  ctx.action('clearLogo',()=>{
    serial++;logo='';file.value='';file.setCustomValidity('');guard.mark(form);preview()
  })
  preview()
  return ()=>logo
}

export async function render(ctx){
  const {admin,main,query,action}=ctx
  const configs=admin?Object.keys(labels):['parameters']
  const readAll=async(list,path)=>Object.fromEntries(await Promise.all(list.map(async k=>[k,await request(path+k)])))
  const [settings,templates,config]=await Promise.all([readAll(configs,'/settings/'),readAll(Object.keys(noticeNames),'/notification-templates/'),
    admin?request('/integrations/status'):null])
  const titles=admin?{...labels,notice:'通知渠道',services:'接口配置'}:{notice:'通知渠道',parameters:'系统参数'}
  const views={notice:notifications(templates)}
  for(const key of configs)views[key]=globalSettings(key,settings[key],admin)
  if(admin)views.services=services(config,ctx.flags.internal)
  const extra=`<div class="s-tools s-right">${anchor(ico('my-history')+' 变更记录','audit')}
    <details class="s-menu"><summary>相关页面 ${ico('down')}</summary><div>${link('报告模板','templates')}${link('消息投递','deliveries')}${link('用户与权限','users')}</div></details></div>`
  ctx.mounted=()=>{
    bindPanels(main)
    const guard=guardForms(ctx)
    const getLogo=admin&&logoEditor(ctx,settings.branding.data,guard)
    function persist(key,el,notice){
      const form=el.closest('form')
      return guard.save(form,async values=>{
        const store=notice?templates:settings
        const data=Object.fromEntries(values)
        if(key==='branding')data.logo=getLogo()
        if(key==='dictionary')for(const name in data)data[name]=lines(data[name])
        const path=notice?'/notification-templates/':'/settings/'
        store[key]=await request(path+key,'PUT',{revision:store[key].revision,data})
        form.querySelector('[data-revision]').textContent='V'+store[key].revision
        toast(notice?'模板已保存，新建项目可使用':key==='branding'?'企业标识已保存，刷新后更新顶栏':'设置已保存')
      })
    }
    action('saveNotice',(key,el)=>persist(key,el,true))
    if(admin){
      action('saveSettings',(key,el)=>persist(key,el,false))
      action('checkService',async(key,el)=>{
        const result=await request('/integrations/'+key+'/check','POST')
        el.closest('.adm-service').querySelector('[aria-live]').innerHTML=ready(result.configured)+'　'+time(result.checked_at)
      })
    }
  }
  return panels(titles,query.get('tab'),views,extra)
}
