import {e,enc,b,ico,link,request,field,sec,select,stats,metric,table,badge} from '../shared/ui.js'
import {readPreset,describePreset} from '../reports/readerRules.js'
import {latestReports} from '../reports/reportLogic.ts'
import {stateName} from '../shared/api.ts'
import {toast} from '../shared/forms.js'
import {reminderDays} from '../shared/notices.js'
import {singleRule} from '../management/authorization.js'
import {projectHeader,anchor,modal,submit,search,input,has,info,time,index} from '../operations/common.js'
import {check,note,panels,bindPanels,guardForms,lookup,footer} from './common.js'

const entry=(title,body)=>`<div class="adm-line"><span>${title}</span><div>${body}</div></div>`
const person=u=>[u.name,u.employee_no||u.id,u.department,u.position].filter(Boolean).join(' · ')
const readerType=r=>r.status==='published'||r.grant_revision||r.recipient_count?'保留原名单':r.override?'独立预设':'项目默认'

export const readerFields=rule=>`${sec('默认对象',b(ico('my-history')+' 清除预设','clearReaders','','subtle',' type="button"'))}
    ${entry('被评价者',check('readerSelf','被评价者本人',rule?.include_self))}
    ${entry('上级范围',check('readerAll','全部上级',rule?.all_managers)+
      '<div class="adm-levels">'+input('readerLevels','上级层级',rule?.manager_levels.join(','),'maxlength="400" '+(rule?.all_managers?'disabled':''))+
      '<small>第 1 级为直属上级，多级用逗号分隔</small></div>')}
    ${entry('指定对象','<div data-chips="readerId" class="s-tools"></div>')}
    ${note('未设置默认对象时，可在报告确认后逐份选择授权对象。已有授权的报告保留原名单。')}
`
export function openingFields(p,modeKey='mode',dateKey='open'){
  const radio=(mode,name)=>`<label class="adm-check"><input type="radio" name="${modeKey}" value="${mode}" ${(p.send_mode||'manual')===mode?'checked':''}>${name}</label>`
  return `${sec('开放方式','北京时间')}
    ${entry('开放方式','<div class="s-tools" role="radiogroup" aria-label="开放方式">'+radio('manual','手动开放')+radio('auto','自动开放')+'</div>')}
    ${entry('计划开放时间',input(dateKey,'计划开放时间',p.open_at?time(p.open_at).replace(' ','T'):'','type="datetime-local" step="1"')+
      '<small>留空不限制最早开放时间</small>')}
    ${entry('仅手动开放','<div data-chips="manual" class="s-tools"></div><small>名单内的被评价者不参与自动开放。</small>')}`
}

function policyForm(p,notify){
  return `<form data-editor="policy">
    ${readerFields(p.reader_rule)}
    ${openingFields(p)}
    ${entry('开放通知',notify)}
    ${footer('保存设置不会直接开放报告',b('保存授权设置','savePolicy','','primary'))}
  </form>`
}

function scheduleForm(s,notify){
  return `<form data-editor="schedule">${sec('自动提醒',notify)}
    ${note('填写距截止日的天数，多个数字用逗号分隔。留空只取消提前提醒，每日催办单独设置。')}
    <div class="adm-grid">
      ${field('催指定（提前天数）',input('assign','催指定（天）',s.assignment_days_before?.join(',')))}
      ${field('催答卷（提前天数）',input('answers','催答卷（天）',s.days_before.join(',')))}
      ${check('assignment_daily','每天催指定',s.assignment_daily)}${check('answers_daily','每天催答卷',s.answers_daily)}
      ${field('每日开始小时（北京时间）',input('hour','每日开始小时',String(s.local_hour??''),'type="number" min="0" max="23"'))}
    </div>${footer('提醒时间按北京时间计算',b('保存提醒时间','saveWindow','','primary'))}</form>`
}

export function bindReaders(ctx,form,roster,p,changed){
  const {action}=ctx
  const sources={readerId:index(roster),manual:index(p.participants)}
  const chosen={readerId:new Set(p.reader_rule?.specified_ids),manual:new Set(p.participants.filter(u=>u.manual_only).map(u=>u.id))}
  const title={readerId:'指定对象',manual:'仅手动开放的被评价者'}
  const chips=name=>{
    const cards=[...chosen[name]].map(id=>{
      const label=sources[name].get(id)?.name||id+'（已停用）'
      return `<span class="adm-chip"><input type="checkbox" checked hidden name="${name}" value="${e(id)}">${e(label)}
        ${b(ico('close'),'removeReader',id,'subtle',' type="button" aria-label="移除'+e(label)+'"')}</span>`
    })
    form.querySelector('[data-chips="'+name+'"]').innerHTML=cards.join('')+
      b(ico('plus')+(name==='readerId'?' 添加人员':' 调整名单'),'pickReaders',name,'sm',' type="button"')
  }
  for(const k of Object.keys(chosen))chips(k)
  const all=lookup(form,'readerAll'),levels=lookup(form,'readerLevels')
  all.onchange=()=>{levels.disabled=all.checked}
  action('clearReaders',()=>{
    all.checked=lookup(form,'readerSelf').checked=levels.disabled=false
    levels.value='';chosen.readerId.clear();chips('readerId');changed()
  })
  action('removeReader',(id,el)=>{
    const key=el.closest('[data-chips]').dataset.chips
    chosen[key].delete(id);chips(key);changed()
  })
  action('pickReaders',name=>{
    const pending=new Set(chosen[name])
    const {d,save,close}=modal(ctx,title[name],`<div class="s-row">${search('filter','姓名、部门、工号或账号')}<span data-n></span></div><div class="adm-picker"></div>`,submit('确认选择'))
    d.classList.add('adm')
    const members=[...sources[name].values()]
    for(const id of pending)if(!sources[name].has(id))members.unshift({id,name:'已停用，请移除'})
    const box=d.querySelector('.adm-picker'),q=lookup(d,'filter')
    const countSelected=()=>{d.querySelector('[data-n]').textContent='已选 '+pending.size+' 人'}
    function draw(){
      box.innerHTML=members.filter(u=>has(q.value,person(u),u.id)).map(u=>check('candidate',person(u),pending.has(u.id),u.id)).join('')||'<p>没有符合条件的人员。</p>'
      countSelected()
    }
    q.oninput=draw
    box.onchange=ev=>{
      if(ev.target.checked)pending.add(ev.target.value)
      else pending.delete(ev.target.value)
      countSelected()
    }
    draw()
    save(()=>{
      if(name==='readerId'&&pending.size>250)throw Error('最多可指定 250 位授权对象')
      if([...pending].some(id=>!sources[name].has(id)))throw Error('请移除已停用的人员')
      chosen[name]=pending;chips(name);changed();close()
    })
  })
  return participants=>{
    sources.manual=index(participants)
    for(const id of chosen.manual)if(!sources.manual.has(id))chosen.manual.delete(id)
    chips('manual')
  }
}

function bindRules(ctx,guard,roster,preview){
  const {p,action,main,base}=ctx
  const form=main.querySelector('[data-editor=policy]')
  bindReaders(ctx,form,roster,p,()=>guard.mark(form))
  action('savePolicy',()=>{
    if(!form.reportValidity())return
    const data=new FormData(form),rule=readPreset(data)
    if(!confirm('更新后续报告的默认对象和开放方式？已有授权记录的报告保留原范围。'))return
    return guard.save(form,async f=>{
      const saved=await request(base+'/send-policy','PUT',{mode:f.get('mode'),open_at:f.get('open')?new Date(f.get('open')+'+08:00').toISOString():null,
        reader_rule:rule,manual_people:f.getAll('manual'),expected_policy_version:p.policy_version})
      Object.assign(p,saved)
      toast('授权设置已保存');preview()
    })
  })
  action('saveWindow',(_,el)=>guard.save(el.closest('form'),async f=>{
    await request(base+'/reminder-schedule','PUT',{days_before:reminderDays(f.get('answers')),assignment_days_before:reminderDays(f.get('assign')),
      local_hour:f.get('hour')===''?null:Number(f.get('hour')),assignment_daily:f.has('assignment_daily'),answers_daily:f.has('answers_daily')})
    toast('提醒时间已保存')
  }))
}

export async function render(ctx){
  const {p,base,main,action,query}=ctx
  const [roster,schedule,versions,jobs]=await Promise.all([request('/assignable'),request(base+'/reminder-schedule'),
    request('/reports?project='+enc(p.id)),request(base+'/report-jobs?overview=true')])
  const reports=latestReports(versions).map(r=>({...r,...jobs.versions[r.id]}))
  const overrides=reports.filter(r=>r.override)
  const notify=anchor(ico('notify')+' 通知与提醒','notify',{project:p.id})
  const channels=anchor('设置通知渠道、催办间隔和评价人范围 '+ico('right'),'notify',{project:p.id,tab:'policy'})
  const manage=link('报告管理','reports','',p.id)
  const summary=stats(...['项目默认','独立预设','保留原名单'].map(title=>metric(title,reports.filter(r=>readerType(r)===title).length)))
  const title={policy:'项目默认规则',exceptions:['单份例外',overrides.length],schedule:'自动提醒'}
  const selectReport=reports.length?select('previewReport','选择预览报告',reports.map(r=>[r.id,r.subject+' · V'+r.version])):''
  const views={
    policy:`<div class="adm-cols adm-rules">${policyForm(p,channels)}<aside>
      ${sec('授权影响',manage)}${summary}<small>共 ${reports.length} 位被评人已有报告，按每人最新版本统计。</small>
      ${sec('授权对象预览',badge('已保存的设置','gray'))}${selectReport}<div data-preview-readers aria-live="polite"></div>
      </aside></div>`,
    exceptions:sec('单份例外',manage)+note('单独设置的报告优先使用本份预设。可在报告管理中为其他报告设置例外。')+
      table(['被评人','版本','授权范围','审核状态','操作'],overrides.map(r=>[e(r.subject),'V'+r.version,e(describePreset(r.rule,roster)),
        e(stateName[r.status]||r.status),b('查看设置','singleRule',r.id,'subtle')]),'本项目暂时没有单独设置的报告。','keep'),
    schedule:scheduleForm(schedule,channels)
  }
  action('singleRule',id=>singleRule({...ctx,roster},reports.find(r=>r.id===id)))
  ctx.mounted=()=>{
    bindPanels(main)
    const picker=lookup(main,'previewReport'),box=main.querySelector('[data-preview-readers]')
    let serial=0
    async function preview(){
      const ticket=++serial
      if(!picker){
        box.innerHTML=info([['项目预设',describePreset(p.reader_rule,roster)]])+note('生成报告后可逐份核对候选对象。')
        return
      }
      box.textContent='正在核对授权对象…'
      const r=reports.find(item=>item.id===picker.value)
      try{
        const data=await request('/reports/'+enc(r.id)+'/reader-rule')
        if(ticket!==serial)return
        box.innerHTML=info([['使用规则',readerType(r)],['候选对象',data.readers.map(row=>row.name).join('、')||'暂无'],
          ['审核状态',stateName[r.status]||r.status],['开放状态',r.status==='published'?'已开放':'未开放']])+
          (data.issues.length?note(e(data.issues.join('、'))):'')+
          note('实际授权请在报告管理中核对。')+b('查看单份设置','singleRule',r.id,'subtle')
      }catch(err){if(ticket===serial)box.textContent=err.message}
    }
    if(picker)picker.onchange=preview
    bindRules(ctx,guardForms(ctx),roster,preview)
    preview()
  }
  return projectHeader(ctx,link('查看进度','progress','',p.id)+notify+manage)+panels(title,query.get('tab'),views,
    `<div class="s-tools s-right">${anchor('项目审计记录','audit',{reference:p.id})}${link('返回项目详情','projects','',p.id)}</div>`)
}
