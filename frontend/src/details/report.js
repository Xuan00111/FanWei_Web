import {b,e,ico,link,sec,select,table,badge,fmt,bar,reportFile} from '../shared/ui.js'
import {anchor,stamp,modal} from '../operations/common.js'
import {stateName} from '../shared/api.ts'
import {difference,textLabels,contentChanged} from '../reports/reportLogic.ts'
import {reportRadar} from '../reports/reportRadar.js'
import {readerControls} from '../reports/readerRules.js'
import {note,pairs} from './common.js'
import './report.css'

const chapters={start:'测评说明',overview:'总体结果',dimensions:'能力项明细',strengths:'优势与待发展',feedback:'开放题反馈',actions:'发展建议'}
const stages=['draft','review','customer','confirmed','published']
const stageNames=['报告生成','提交审核','审核通过','客户确认','开放报告']
const stageStatus=['草稿','待审核','待客户确认','待开放','已开放']
const asStatus=r=>stageStatus[stages.indexOf(r.status)]||(r.status==='superseded'?'历史版本':stateName[r.status]||r.status)
const intro=r=>r.template?.intro||'请结合岗位要求和日常观察解读测评结果。'
const tint=r=>/^#[0-9a-f]{6}$/i.test(r.template?.color)?r.template.color:'#164e88'
const warnState=r=>['review','customer'].includes(r.status)?'warn':r.status==='published'?'ok':'blue'
const parts={all:'整份报告',...textLabels}
const sources={correction:'超管更正同步',prototype:'演示样例',original:'恢复初稿',template:'本地模板',ai:'已配置模型',template_fallback:'回退模板',failed:'生成失败'}

function overview(r,metrics){
  const entries=Object.entries(r.score.dimensions||{})
  const series=[{name:'自评',color:'#d9951f',data:entries.map(([,v])=>v.self)},
    {name:'他评',color:'#145aab',data:entries.map(([,v])=>v.other)}].filter(s=>s.data.some(Number.isFinite))
  const chart=series.length&&entries.length>=3&&entries.length<=12?
    `<div class="report-radar">${reportRadar(entries.map(([name])=>name),series,e)}
      <div class="ev-keys">${series.map(s=>'<span style="--key:'+s.color+'">'+s.name+'</span>').join('')}</div></div>`:''
  const weights=r.score.weights
  const names={self:'自评',up:'上级',peer:'平级',down:'下属'}
  const facts=[['有效答卷',Number.isFinite(r.score.valid_count)?r.score.valid_count+' 份':'—']]
  if(weights)facts.push(['计分权重',Object.entries(weights).map(([k,n])=>(names[k]||k)+' '+n+'%').join('　')])
  if(r.published_at)facts.push(['开放时间',new Date(r.published_at).toLocaleString('zh-CN')])
  return `<div class="ev-overview">${chart}<div><div class="report-metrics">${metrics}</div>${pairs(facts)}</div></div>`
}
function dimensionRows(score){
  const dims=Object.entries(score.dimensions||{})
  const weighted=!!score.weights||'other_overall' in score||dims.some(([,d])=>Number.isFinite(d.weighted))
  const groups=['up','peer','down'].filter(k=>dims.some(([,d])=>Number.isFinite(d.groups?.[k])))
  const names={up:'上级',peer:'平级',down:'下属'}
  const headers=['能力项','自评',...groups.map(k=>names[k]),'他评均分',...weighted?['加权分']:[],'自评 − 他评']
  return table(headers,dims.map(([name,d])=>{
    const delta=difference(d.self,d.other)
    return [e(name),fmt(d.self),...groups.map(k=>fmt(d.groups?.[k])),
      (Number.isFinite(d.other)?bar(d.other,5):'')+fmt(d.other),...weighted?[fmt(d.weighted)]:[],
      `<span class="${Math.abs(delta)>=.5?'ev-gap':''}">${delta>0?'+':''}${fmt(delta)}</span>`]
  }),'暂无可展示的维度分数。','keep ev-scores')+
    '<p class="ev-sub">他评不含自评。缺项以“—”表示，图中省略对应点，不按零分计算。</p>'
}
function management(ctx,r,extra){
  const {rule,diff,logs,roster,status}=extra
  const pos=stages.indexOf(r.status)
  const steps=pos<0?note('历史版本，仅供查阅。'):`<ol class="ev-stages">${stageNames.map((title,i)=>
    `<li class="${i<=pos?'complete':i===pos+1?'current':''}"><i>${i<=pos?ico('check'):i+1}</i>${title}
    ${i===pos+1?badge(['待提交','待审核','待确认','待开放'][pos],'warn'):''}</li>`).join('')}</ol>`
  ctx.action('viewLogs',()=>modal(ctx,'生成记录',table(['时间','内容','来源','耗时','说明'],logs.map(v=>[
    stamp(v.time),e(parts[v.section]||v.section),e(sources[v.source]||v.source),e(v.elapsed_ms)+' ms',e(v.reason||'—')
  ]),'暂无生成记录。','keep'),link('项目生成记录','jobs','',r.project_id,'btn'),true))
  const range=rule.editable?`<div class="live-form ev-scope">
    ${readerControls(rule.rule,roster,u=>[u.name,u.department,u.id].join(' · ')).replace('5　','').replace('发布后锁定可选范围。','已有授权保持不变。')}
    <div class="s-tools">${b('设为独立预设','setLocalRule','set','sm')}${rule.override?b('恢复继承','setLocalRule','inherit','sm'):''}</div></div>`:''
  const detail=`${sec('审核与确认',badge(asStatus(r),warnState(r)))}${steps}
    ${sec('读者与开放',link('授权设置','rules','',r.project_id))}
    ${pairs([['预设范围',rule.override?'独立预设':'继承项目设置'],['候选读者',rule.readers.map(u=>u.name).join('、')||'暂无'],
      ['授权人数',r.recipient_count+' 人'],['开放方式',r.manual_only?'仅手动开放':'按项目规则'],['通知状态',stateName[r.notification_status]||'暂无通知']])}
    ${rule.issues.length?note(e(rule.issues.join('、'))):''}${range}
    ${sec('计分核对',link('查看计分','scores','',r.project_id))}
    ${pairs([['计分状态',status],['原分 / 现分',fmt(diff.original)+' / '+fmt(diff.current)]])}`
  return detail
}
function renderPage(ctx,view,extra){
  const {report:r,metrics,note:scoreNote,staff,text,tools,grants,editable}=view
  const {main,action,root}=ctx
  const editor=editable&&r.access.can_edit
  const nav=Object.entries(chapters).map(([key,title])=>b(title,'jumpSection',key,'subtle')).join('')
  const heading=(key,no,actions='')=>sec('<span class="ev-no">'+no+'</span> '+chapters[key],actions)
  const editButton=key=>editor?b('编辑','editChapter',key,'subtle'):''
  const content=key=>`<div class="ev-text" data-read="${key}">${e(r.content[key]?.trim()||(key==='feedback'?'暂无开放题反馈':'—'))}</div>`
  const title=e(r.subject)+'的 360 度评估报告'
  const versions=`<span id="reportVersions">${b('查看版本','reportVersions','','subtle')}</span>`
  const sections=`<section id="rp-start">${heading('start','01',badge('仅限授权查阅','gray'))}
      <div class="ev-text" style="--tint:${tint(r)}">${r.template?.title?'<b class="ev-caption">'+e(r.template.title)+'</b>':''}${e(intro(r))}</div></section>
    <section id="rp-overview">${heading('overview','02',editButton('summary'))}
      ${overview(r,metrics)}${content('summary')}<details class="ev-score-note"><summary>计分与样本说明</summary><p>${e(scoreNote)}</p></details></section>
    <section id="rp-dimensions">${heading('dimensions','03','自评与他评相差 0.50 分及以上时标记')}${dimensionRows(r.score)}</section>
    <section id="rp-strengths">${heading('strengths','04',editButton('strengths'))}
      <div class="ev-split"><div><h4>优势</h4>${content('strengths')}</div><div><h4>待发展项</h4>${content('development')}</div></div></section>
    <section id="rp-feedback">${heading('feedback','05',editButton('feedback'))}${content('feedback')}</section>
    <section id="rp-actions">${heading('actions','06',editButton('actions'))}${content('actions')}</section>`
  const editing=editor?`<aside class="ev-editor" hidden>${sec('内容编辑',badge('得分只读','gray'))}
    <div class="ev-editor-row s-row">${select('section','编辑章节',Object.entries(textLabels))}
      ${b(ico('back'),'stepChapter','-1','sm',' aria-label="上一节"')}${b(ico('right'),'stepChapter','1','sm',' aria-label="下一节"')}</div>
    ${Object.keys(textLabels).map(key=>`<div data-chapter="${key}" hidden>${text(key)}
      <div class="ev-tools">${b('分节生成','sectionPreview',key+'/new','sm')}${b('恢复初稿','sectionPreview',key+'/restore','sm')}
      <small class="s-right" data-length></small></div></div>`).join('')}
    ${note('编辑区的内容会同步显示在左侧。保存修订后生效，已送审的报告修改后需重新审核。')}</aside>`:''
  const side=staff?management(ctx,r,extra):''
  ctx.mounted=()=>{
    const get=s=>main.querySelector(s)
    const move=key=>{
      for(const btn of main.querySelectorAll('[data-act=jumpSection]'))btn.classList.toggle('chosen',btn.dataset.arg===key)
      get('#rp-'+key).scrollIntoView({block:'start'})
    }
    action('jumpSection',move)
    if(!editor)return
    const picker=get('[name=section]'),rootView=get('.ev-report')
    const keys=Object.keys(textLabels)
    function show(key){
      picker.value=key
      for(const el of main.querySelectorAll('[data-chapter]'))el.hidden=el.dataset.chapter!==key
      const i=keys.indexOf(key)
      for(const btn of main.querySelectorAll('[data-act=stepChapter]')){
        btn.disabled=!keys[i+Number(btn.dataset.arg)]
        btn.setAttribute('aria-disabled',String(btn.disabled))
      }
    }
    function toggle(edit,key){
      rootView.classList.toggle('writing',edit)
      get('.ev-management').hidden=edit;get('.ev-editor').hidden=!edit
      get('[data-act=editReport]').textContent=edit?'预览报告':'进入编辑'
      root.querySelector('[data-crumb]').textContent=edit?'报告编辑':'HR 报告详情'
      if(edit)show(key||picker.value)
      get('.ev-report').scrollIntoView({block:'start'})
    }
    function sync(){
      const draft={}
      for(const key of keys){
        const value=get('#report-'+key).value
        draft[key]=value
        get('[data-read='+key+']').textContent=value.trim()||(key==='feedback'?'暂无开放题反馈':'—')
        get('[data-chapter='+key+'] [data-length]').textContent=value.length+' / 4000'
      }
      const dirty=contentChanged(r,draft)
      get('[data-edited]').hidden=!dirty
      const save=get('#reportTools [data-arg=save]')
      if(save)save.hidden=!dirty&&!rootView.classList.contains('writing')
    }
    action('editReport',()=>{toggle(!rootView.classList.contains('writing'));sync()})
    action('editChapter',key=>{toggle(true,key);sync()})
    action('stepChapter',offset=>show(keys[keys.indexOf(picker.value)+Number(offset)]||picker.value))
    picker.onchange=()=>show(picker.value)
    get('.ev-editor').oninput=sync
    show('summary');sync()
    if(ctx.query.get('edit')==='1'){toggle(true);sync()}
  }
  if(staff)root.querySelector('[data-crumb]').textContent='HR 报告详情'
  const back=staff?link('返回报告管理','reports','',r.project_id,'btn'):link('返回报告汇总','reports','','','btn')
  return `<article class="ev-report ${staff?'ev-staff':''}">
    <div class="ev-header"><div><div class="s-row"><span class="ev-title">${title}</span>${badge('V'+r.version,'gray')}${badge(asStatus(r),warnState(r))}${versions}</div>
       <small>${e(r.department)}　·　${e(r.project)}　·　修订 ${e(r.revision)}</small></div>
       <div class="s-tools">${staff?b(ico('my-history')+' 生成记录','viewLogs'):reportFile(r)}
       ${editor?b('进入编辑','editReport'):''}<small data-edited hidden>修订尚未保存</small>
       <div id="reportTools" class="s-tools">${tools}</div></div></div>
    <div class="${staff?'ev-split ev-rail':''}"><div class="ev-body">
      <nav class="ev-sections">${nav}</nav>${sections}${grants}</div>
      ${staff?'<aside class="ev-management">'+side+'</aside>'+editing:''}</div>
    <div class="ev-foot">${back}<span class="s-right"></span>
      ${staff?anchor('查看项目生成记录','jobs',{project:r.project_id}):link('反馈与IDP','idp',r.subject_id,r.project_id,'btn primary')}</div>
  </article>`
}

export function render(ctx,original){
  ctx.reportLayout=view=>view.staff?view:renderPage(ctx,view)
  ctx.managementPanel=(view,extra)=>renderPage(ctx,view,extra)
  return original(ctx)
}
