import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { bindings, operations } from '../../mock-1217/bindings.ts'
import { LocalStore, Conflict, KEY } from '../../mock-1217/mocks/store.ts'
import { checkRoster, issueInvitations, saveAnswers } from '../../mock-1217/services/assessment.ts'
import { lookup, steps, bindingFor } from '../../mock-1217/services/registry.ts'
import { validateWizard } from '../../mock-1217/services/project.ts'
import type { Prototype, Action } from '../../mock-1217/runtime.ts'

test('12/17 清单全部 560 条操作各自匹配，保留页面别名和同名事件', () => {
  assert.deepEqual(bindings.map(x=>x.id),Array.from({length:560},(_,i)=>'B'+String(i+1).padStart(3,'0')))
  const counts = {}
  for (const b of bindings) {
    assert.equal(lookup(b.page.startsWith('m-')?'mobile':'pc',b.page,b.event,b.id)?.id,b.id)
    counts[b.category]=(counts[b.category]||0)+1
    assert.ok(b.endpoints.every(e => operations[e]))
  }
  assert.deepEqual(counts, {直接复用:89,组合复用:41,需修改:30,建议新增:35,规则待确认:29,纯前端:327,仅演示:9})
  assert.equal(bindings.filter(x => x.page.startsWith('m-')).length,36)
  assert.notEqual(lookup('mobile','m-msg','mOpenSurvey'),lookup('mobile','m-task','mOpenSurvey'))
  assert.equal(lookup('pc','anomaly','dropSheet')?.category,'规则待确认')
  const app={S:{route:'import',importLogs:[{id:'t',kind:'数据结果'},{id:'f',kind:'报告'}]}} as Prototype
  assert.equal(bindingFor(app,'pc','impDel','f')?.id,'B454')
  assert.equal(bindingFor(app,'pc','impDel','t')?.id,'B453')
})

test('新建和续编只走其中一种，发布预检位于发布之前', () => {
  const cmd = {binding:lookup('pc','project','wizDone')} as Action
  const app = {S:{wiz:{}}} as Prototype
  assert.deepEqual(steps(cmd,app),['E28','E34','E36','E37','E31','E32'])
  app.S.wiz.draftId='D1'
  assert.deepEqual(steps(cmd,app),['E29','E34','E36','E37','E31','E32'])
  const w={name:'考核',qbankId:'b',scoreRule:{up:30,down:25,peer:20,self:25},start:'2026-12-01',end:'2026-12-30'}
  const bank={id:'b',modelId:'m',on:true,qbank:[{}]}
  assert.throws(()=>validateWizard(w,[{...bank,qbank:[]}],[]),/量表题/)
  assert.throws(()=>validateWizard(w,[bank],[{id:'m',on:false}]),/停用/)
  validateWizard(w,[bank],[{id:'m',on:true}])
})

test('问卷不串账号，保留版本和提交回执，不接受空白或重复交卷', () => {
  const t={id:'q',subject:'s',rater:'a',roleKey:'up',status:'未开始',answered:0,lastSave:''}
  const save=(user,answers,submit)=>saveAnswers(t,user,answers,['1','2'],submit,'10:00')
  assert.throws(()=>save('b',{},false),/本人/)
  assert.equal(save('a',{'1':3},false).revision,1)
  assert.throws(()=>save('a',{'1':3,'2':'  '},true),/必答/)
  assert.equal(save('a',{'1':4,'2':'示例'},true).revision,2)
  assert.equal(t.receipt,'mock:q:1')
  assert.throws(()=>save('a',{},true),/已提交/)
})

test('指定名单检查重复和总数限制，同项目不重复邀请，跨项目不误去重', () => {
  const r={by:'m',subject:'s',up:['m'],peer:['a'],down:['b'],status:'draft'}
  checkRoster(r,'m',4)
  assert.throws(()=>checkRoster(r,'z',4))
  assert.throws(()=>checkRoster({...r,down:['m']},'m',4))
  assert.throws(()=>checkRoster(r,'m',3))
  const list=[]
  assert.equal(issueInvitations(list,r,{id:'p'},{}),4)
  assert.equal(issueInvitations(list,r,{id:'p'},{}),0)
  assert.equal(issueInvitations(list,{...r,pid:'p2'},{id:'p'},{}),4)
})

test('只保存业务字段，已读状态按账号隔离，旧标签页不能覆盖新状态或重置', () => {
  const data=new Map([['other','untouched']])
  const disk={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
  const store=new LocalStore(disk)
  const old=new LocalStore(disk)
  const app = { S:{ ident:'a',read:{one:true},answers:{a:4},tmp:'不要写入' },DB:{} } as Prototype
  store.save(app,['read','answers'],{})
  assert.throws(()=>old.save(app,['read'],{}),Conflict)
  assert.ok(!data.get(KEY).includes('不要写入'))
  app.S.ident='b'
  store.load(app)
  assert.deepEqual(app.S.read,{})
  app.S.ident='a'
  store.loadInbox(app)
  assert.deepEqual(app.S.read,{one:true})
  const another = new LocalStore(disk)
  store.reset()
  assert.throws(()=>another.save(app,['answers'],{}),Conflict)
  assert.deepEqual([...data.keys()],['other'])
})
