import type { Prototype, Action, RecordData } from '../runtime.ts'

export function field(id:string) {
  return (document.getElementById(id) as HTMLInputElement | null)?.value.trim() || ''
}
export function requireRole(app:Prototype,...roles:string[]) {
  if (!roles.some(role=>app.hasRole(role))) throw Error('当前演示身份不能执行这项操作。')
}

export function setBrand(app:Prototype,meta:RecordData) {
  if (!window.BRAND) return
  const { defaultName:name,defaultLogo:logo,defaultLogoH:logoH }=window.BRAND
  if (meta.brandChanged) Object.assign(window.BRAND,app.DB.SETTINGS.brand)
  else if (name && logo) Object.assign(window.BRAND,{name,logo,logoH})
}

export function roleFields(app:Prototype) {
  const cards = document.querySelectorAll('.main .card')
  cards.forEach((card,i)=>{
    const role = app.DB.ROLES[i]
    if (!role) return
    card.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((input,j)=>{
      input.dataset.change = 'checkbox'
      input.dataset.arg = i+'|'+j
    })
  })
  document.querySelector('.page-head .sub')!.textContent = '勾选后保存本地权限方案。演示账号和实际可操作范围保持不变。'
}

export function changeRole(app:Prototype,cmd:Action) {
  requireRole(app,'admin')
  const [i,j] = cmd.arg.split('|').map(Number)
  const role = app.DB.ROLES[i]
  const key = Object.keys(role.perms)[j]
  if (!key) throw Error('未找到权限项。')
  const checked = (cmd.el as HTMLInputElement).checked
  role.perms[key] = Number(checked)
  app.logAudit('保存权限方案',role.name,true,key + (checked?' · 选中':' · 取消'))
  app.render()
  app.toast('权限方案已保存在本机，不改变当前账号权限。','ok')
}

export function parameter(name:string,raw:string) {
  if (!raw || raw.length>200) throw Error('请填写 1 到 200 个字符。')
  if (['答卷自动保存间隔','AI 调用超时'].includes(name)) {
    const n = Number(raw.replace(/\s*秒$/,''))
    if (!Number.isInteger(n) || n<=0) throw Error('时间请输入正整数秒。')
    return n+' 秒'
  }
  if (['最小有效样本量','评价人总数上限'].includes(name)) {
    const n = Number(raw)
    if (!Number.isInteger(n) || n<1) throw Error('数量须为正整数。')
    return String(n)
  }
  return raw
}

export function settings(app:Prototype,cmd:Action,meta:RecordData,original:()=>void) {
  requireRole(app,'admin')
  const { event,id } = cmd.binding
  const { SETTINGS } = app.DB
  if (event==='brandFile') {
    const file = (cmd.el as HTMLInputElement).files?.[0]
    if (!file) return
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || !file.size || file.size>2097152) {
      throw Error('请使用 2 MB 以内的 PNG、JPG 或 WebP 图片。')
    }
    const captures = {name:field('brand-name'),height:field('brand-h')}
    const image = new Image()
    const url = URL.createObjectURL(file)
    image.onerror = () => { URL.revokeObjectURL(url); app.toast('无法读取这张图片。','err') }
    image.onload = () => {
      URL.revokeObjectURL(url)
      if (app.S.route!=='settings' || app.S.setTab && app.S.setTab!=='brand') return
      const scale = Math.min(1,880/image.width,240/image.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1,Math.round(image.width*scale))
      canvas.height = Math.max(1,Math.round(image.height*scale))
      canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
      app.S.brandPending=canvas.toDataURL('image/png')
      app.render()
      for (const [key,val] of [['brand-name',captures.name],['brand-h',captures.height]]) {
        const el = document.getElementById(key) as HTMLInputElement
        if (el) el.value=val
      }
      app.toast('已生成本地预览，保存后生效。','ok')
    }
    image.src=url
    return
  }
  if (event==='brandSave' || event==='brandReset') {
    if (event==='brandSave') {
      const h = Number(field('brand-h'))
      if (!field('brand-name') || field('brand-name').length>80) throw Error('请填写 1 到 80 个字符的企业名称。')
      if (!Number.isInteger(h) || h<16 || h>60) throw Error('标识高度为 16 到 60 像素。')
    }
    original()
    meta.brandChanged = true
    return
  }
  if (event!=='noop') return original()
  const i = (cmd.el.closest('tr') as HTMLTableRowElement)?.sectionRowIndex
  if (id==='B524') {
    const ch = SETTINGS.channels[i]
    if (!ch) throw Error('未找到通知渠道。')
    const time = app.today()+' '+app.nowTime()
    const result = ch.on?'样例配置已启用，可在本机模拟通知。':'样例配置未启用。'
    meta.channelChecks = {...meta.channelChecks,[ch.name]:{time,result}}
    app.modal('渠道自检 · '+app.esc(ch.name),'<p>'+result+'</p><p>'+time+
      '</p><div class="mock-note">只检查本地配置，未测试网络，也没有发送消息。</div>',app.btn('关闭','closeModal'))
    app.logAudit('本地渠道自检',ch.name,false,result)
    return
  }
  const dict = id==='B522'
  const item = dict ? SETTINGS.dict[i] : SETTINGS.params[i]
  if (!item) throw Error('当前条目不存在，请刷新。')
  const name = item.type || item.k
  if (!cmd.confirmed) {
    cmd.prompt={title:dict?'编辑数据字典':'修改系统参数',button:'保存本地配置',
      body:'<p class="mock-muted">'+(dict?'多个字典项用 / 分隔。':'只更新本地参数样例，不重算既有项目。')+'</p>',
      field:name,initial:dict?item.items:item.v}
    return
  }
  if (dict) {
    const values = cmd.input!.split('/').map(s=>s.trim())
    if (values.some(v=>!v) || values.length!==new Set(values).size) throw Error('字典项不能为空或重复。')
    item.items=values.join(' / ')
  } else item.v=parameter(name,cmd.input!)
  app.logAudit(dict?'修改数据字典':'修改模拟参数',name,true)
  app.render()
  app.toast('本地配置已保存。','ok')
}

export function editBars(app:Prototype,cmd:Action) {
  requireRole(app,'hr','admin')
  const code = app.S.mockBarsCode
  const modelId=app.DB.QBANKS.find((q:RecordData)=>q.id===app.S.qbId)?.modelId
  const model=app.DB.MODELS.find((m:RecordData)=>m.id===modelId)
  if (!model || !code) throw Error('请重新打开行为锚点。')
  const item = model.bars[code] || {}
  if (!cmd.confirmed) {
    cmd.prompt={title:'编辑行为锚点 · '+app.esc(code),button:'保存',body:'<p>按 5 分、3 分、1 分的顺序，每项一行。</p>',
      field:'评分参考',initial:[5,3,1].map(n=>item[n] || '').join('\n')}
    return
  }
  const lines=cmd.input!.split('\n').map(v=>v.trim())
  if (lines.length!==3 || !lines.every(Boolean)) throw Error('请分别填写三个评分锚点。')
  model.bars[code]={...item,5:lines[0],3:lines[1],1:lines[2]}
  app.logAudit('编辑模拟评分锚点',model.name+' · '+code)
  app.toast('该模型的评分锚点已保存。','ok')
  app.render()
}
