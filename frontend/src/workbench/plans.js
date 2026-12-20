import {b,e,link,sec,badge,bar,stats,metric,table,day,ico,empty,enc,request} from '../shared/ui.js'
import {area,check,field,select as fieldSelect,tools} from '../shared/forms.js'

const planPath=p=>'/projects/'+enc(p.project)+'/idp/'+enc(p.subject)+'/plans'
export async function plansView(ctx,people,active,records,attachment){
  const {main,user,action}=ctx
  const periods=people.filter(p=>p.subject===active.subject)
  const data=await Promise.all(periods.map(p=>p===active?records:request(planPath(p))))
  const entries=data.flat()
  const nDone=entries.reduce((n,r)=>n+r.feedback.length,0)
  const progress=plans=>{
    const actions=plans.flatMap(p=>p.goals.flatMap(g=>g.actions))
    if(plans.length===1)return plans[0].progress
    return actions.length?Math.round(100*actions.filter(a=>a.done).length/actions.length):0
  }
  const header=`<div class="s-row"><h1>${e(active.person)}</h1>${user.id===active.subject?badge('本人'):''}
    ${fieldSelect('entry','',people.map((p,i)=>[String(i),p.name+' · '+p.person]),String(people.indexOf(active)))}
    <div class="s-tools s-right">${records.length?b(ico('plus')+' 新增反馈','focusPlan','feedback'):''}${b(ico('idp')+' 制订 / 补充 IDP','focusPlan','goal','primary')}</div></div>`
  const history=table(['测评期次','制订状态','目标数','执行进度','材料','反馈记录','操作'],periods.map((p,i)=>{
    const plans=data[i],n=progress(plans)
    return ['<div>'+e(p.name)+' '+(p===active?badge('当前'):'')+'</div>',plans.length?badge('已制订','ok'):badge('未制订','gray'),
      plans.reduce((sum,r)=>sum+r.goals.length,0),plans.length?'<div>'+bar(n,100,'green')+'　'+n+'%</div>':'—',
      plans.reduce((sum,r)=>sum+r.materials.length,0),plans.reduce((sum,r)=>sum+r.feedback.length,0),
      p===active?'<a href="#planDetails">'+(plans.length?'查看计划':'制订计划')+'</a>':link(plans.length?'查看计划':'制订计划','idp',p.subject,p.project)]
  }))
  const create=`<details class="s-plan-form live-form" ${records.length?'':'open'} id="planCreate">
    <summary>新建个人发展计划</summary>${field('title','计划名称','','maxlength="100"')+area('reason','发展方向或报告建议','',600)}
    ${tools(b('创建计划','createPlan',null,'primary'),link('查看已有报告','reports','',active.project))}</details>`
  action('focusPlan',target=>{
    const node=main.querySelector('[data-plan="'+target+'"]')||main.querySelector('#planCreate')
    if(node.matches('details'))node.open=true
    node.scrollIntoView({block:'center'});node.querySelector('input,textarea')?.focus()
  })
  main.addEventListener('change',({target:t})=>{
    if(t.name==='entry'){
      const next=people[Number(t.value)]
      location.assign('?page=idp&id='+enc(next.subject)+'&project='+enc(next.project))
    }
  })
  return header+stats(metric('已参评期次',periods.length,' 期','project'),metric('已制订 IDP',data.filter(x=>x.length).length,' / '+data.length+' 期','todo'),metric('当前执行进度',records.length?progress(records)+'%':'—','','check','ok'),metric('反馈记录',nDone,' 条','workbench'))+
    sec('历次 IDP 制订与落实情况',link('查看已有报告','reports','',active.project))+history+
    '<div id="planDetails">'+sec('当前 IDP 计划详情')+records.map((r,i)=>{
      const used=new Set(r.feedback.flatMap(row=>row.attachments))
      const owned=r.materials.filter(m=>m.owner===user.id)
      const goals=r.goals.map((g,j)=>`<section><h3>${g.competency?badge(g.competency)+' ':''}${e(g.title)}</h3>
        <small>${ico('calendar')} ${e(g.due)} 截止　·　已完成 ${g.actions.filter(a=>a.done).length} / ${g.actions.length} 项</small>
        ${g.actions.map((a,k)=>`<div class="s-action-line">${b(a.done?'已完成 · 撤销':'标记完成','markProgress',[i,j,k].join('-'),a.done?'sm':'sm primary')}
        ${a.done?'<s>'+e(a.text)+'</s>':e(a.text)}</div>`).join('')}</section>`).join('')
      const feedback=r.feedback.map(f=>`<article class="s-log"><div class="s-tools"><b>${e(f.author)}</b>${badge(f.kind)}<small>${day(f.at,false,true)}</small></div><p>${e(f.note)}</p>
        ${r.materials.filter(m=>f.attachments.includes(m.id)).map(m=>attachment(m)).join(' · ')}</article>`).join('')
      return `<section class="s-plan"><div class="s-row"><h3>${e(r.title)}</h3>${bar(r.progress,100,'green')}<b>${r.progress}%</b>
        <small>${e(r.reason)}</small></div><div class="s-pair">${goals}</div>
        <details class="s-plan-form live-form"><summary>发展材料 · ${r.materials.length}</summary>
        ${r.materials.map(m=>tools(attachment(m),!used.has(m.id)&&m.owner===user.id?b('移除','removeFile',m.id):'')).join('')}
        ${field('label','材料说明')+field('file','PDF、DOCX 或 XLSX，最大 2 MB','','type="file" accept=".pdf,.docx,.xlsx"')+tools(b('上传材料','uploadFile',i))}</details>
        ${sec('反馈记录')}${feedback||empty('本期暂无反馈。')}
        <div class="s-pair s-inputs">
        <div class="live-form" data-plan="goal"><h3>补充发展目标</h3>${field('goal','目标')+field('due','完成日期','','type="date"')+area('actions','行动，每行一项')+tools(b('添加目标','addGoal',i))}</div>
        <div class="live-form" data-plan="feedback"><h3>新增反馈</h3>${fieldSelect('kind','反馈类型',[['进展','进展'],['辅导','辅导'],['复盘','复盘']])+area('feedback','反馈内容')+
          owned.map(m=>check('attachment',m.label,false,m.id)).join('')+tools(b('提交反馈','addFeedback',i,'primary'))}</div>
        </div></section>`
    }).join('')+create+'</div>'
}
