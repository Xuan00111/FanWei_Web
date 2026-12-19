import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { aggregate, weighted, analyze } from '../../mock-1217/services/calculation.ts'
import { bindingFor } from '../../mock-1217/services/registry.ts'
import { parameter } from '../../mock-1217/services/preferences.ts'
import { scoreDiff } from '../../mock-1217/services/rules.ts'
import { csv } from '../../mock-1217/services/exports.ts'
import { recipients } from '../../mock-1217/services/notices.ts'
import type { Prototype } from '../../mock-1217/runtime.ts'

test('同名按钮按页面、选择内容和导入类型分别匹配',()=>{
  const app={S:{route:'export',ex:{kinds:{report:true,raw:true}}}} as Prototype
  const match=(event:string,arg='')=>bindingFor(app,'pc',event,arg)?.id
  assert.equal(match('doExportSel'),'B356')
  assert.equal(match('doExport','raw|csv'),'B359')
  assert.equal(match('doExport','report|pdf'),'B357')
  app.S.ex.kinds.report=false
  assert.equal(match('doExportSel'),'B358')
  app.S.route='settings'
  for (const [tab,id] of [['dict','B522'],['param','B523'],['channel','B524']]) {
    app.S.setTab=tab
    assert.equal(match('noop'),id)
  }
  app.S.route='todo'
  assert.equal(match('go','my-history'),'B020')
  assert.equal(match('go','my-report'),'B021')
  assert.equal(match('go','workbench'),'B001')
})

test('仅计有效答卷，匿名门槛分别作用于平级与下属，缺样不填零',()=>{
  const tasks=['up','peer','peer','self','peer','down'].map((roleKey,i)=>({
    id:String(i),roleKey,status:i===4?'进行中':'已提交',review:i===5?'pending':'valid'
  }))
  const answers=Object.fromEntries(tasks.map((t,i)=>[t.id,{Q1:[5,3,2,4,1,5][i],Q2:3}]))
  const questions=[{comp:'A'},{comp:'A'}],weights={self:25,up:30,peer:20,down:25}
  const result=aggregate(questions,tasks,answers,3,weights)
  assert.equal(result.groups.valid,4)
  assert.equal(result.groups.total,6)
  assert.equal(result.items[0].peer,null)
  assert.equal(result.items[0].down,null)
  assert.equal(result.items[0].up,4)
  assert.equal(result.items[0].self,3.5)
  assert.equal(result.other,4)
  assert.equal(result.total,3.77)
  assert.equal(aggregate(questions,tasks,answers,2,weights).items[0].peer,2.75)
  assert.equal(weighted({self:null,peer:null,up:null,down:null},weights),null)
})

test('异常规则按开关判定，耗时和同分占比边界独立',()=>{
  const rules={straight:{on:true,pct:75},fast:{on:true,secPerQ:2},open:{on:true}}
  assert.deepEqual(analyze(rules,[1,1,1,3],['。'],10,5).findings,['直线作答','开放题待核对'])
  assert.deepEqual(analyze(rules,[1,2,3,4],['说明'],9,5).findings,['作答过快'])
  assert.deepEqual(analyze({},[1,1,1,1],['。'],1,5).findings,[])
})

test('调分申请拒绝越界、未变值与缺样项，原始成绩不变',()=>{
  const items=[{code:'A',self:4.5,up:null}]
  const request=(key:string,raw:string)=>scoreDiff(items,[{code:'A',key,raw}])
  assert.throws(()=>request('self','5.1'),/1 到 5/)
  assert.throws(()=>request('self','4.5'),/没有分值变化/)
  assert.throws(()=>request('up','4'),/缺样/)
  assert.deepEqual(request('self','3'),[{code:'A',key:'self',before:4.5,after:3}])
  assert.equal(items[0].self,4.5)
})

test('通知只投给当前项目符合条件的模拟账号并去重',()=>{
  const app={DB:{PROJECT:{id:'P1'},TASKS:[
    {rater:'m',status:'已提交'},{rater:'a'},{rater:'a'},{pid:'P2',rater:'z'}
  ]},S:{relations:[{subject:'s',by:'m',status:'draft'},{subject:'t',by:'a',status:'approved'}]}} as unknown as Prototype
  assert.deepEqual(recipients(app,'P1',0,[]),['a'])
  assert.deepEqual(recipients(app,'P1',1,[]),['m'])
  assert.deepEqual(recipients(app,'P1',2,[]),['s','t'])
  assert.deepEqual(recipients(app,'P1',3,['z','m','a','m']),['m','a'])
})

test('本地表格导出保留中文和引号，避免公式，参数校验正整数',()=>{
  assert.equal(csv([['=1+1','@data','a"b','小组,主管']]),'\uFEFF"\'=1+1","\'@data","a""b","小组,主管"')
  assert.equal(parameter('答卷自动保存间隔','50 秒'),'50 秒')
  assert.throws(()=>parameter('最小有效样本量','-1'))
})
