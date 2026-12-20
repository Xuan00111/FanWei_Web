import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTemplate } from '../src/catalog/bankTemplate.js'

const header = ['题号','一级维度','二级维度','子维度','子维度定义','题目陈述（行为描述）','1\n几\n乎\n从\n不','2很少','3有时','4经常','5几乎总是']
const row = ['B-01-01','管理','计划','分解','说明','说明目标']

test('题本识别分组、换行锚点与标题差异', () => {
  const result = parseTemplate([{ name:'模板', rows:[['共 2 题'],header,['【维度1】计划｜达标参照：示例'],row] },{name:'空白',rows:[]}])
  assert.deepEqual(result.errors, [])
  assert.equal(result.warnings.length, 1)
  assert.equal(result.items[0].options[1], '几乎从不')
  assert.equal(result.items[0].benchmark, '示例')
  assert.equal(result.items[0].dimension, '计划')
})
test('重复、缺列、已填写答卷与错误锚点定位到行', () => {
  const { errors } = parseTemplate([{name:'坏表',rows:[header.slice(0,10), row, [...row,5], ['B-02']]}])
  for (const text of ['K 列','第 3 行 · 题号重复','题目陈述重复','含作答内容','第 4 行 · 一级维度缺失'])
    assert.ok(errors.some((message:string) => message.includes(text)))
})
test('拒绝无法确定唯一工作表的输入', () => {
  const sheet = { name:'模板',rows:[header,row] }
  assert.throws(() => parseTemplate([sheet,sheet]))
  assert.throws(() => parseTemplate([]))
})

import { checkPilot, pilotList, frequencyLabels, dimensionSummary } from '../src/catalog/bankTemplate.js'

test('一期逐题对照，85 题中混入一题备选即显示缺项与多项', () => {
  const options = Object.fromEntries(frequencyLabels.map((v:string,i:number) => [i+1,v]))
  const sample = pilotList.map((q:object) => ({ ...q, options, required:true, kind:'scale' }))
  assert.equal(sample.length,85)
  assert.deepEqual(checkPilot(sample),[])
  assert.match(dimensionSummary(sample),/推动执行 11 题/)
  sample[0] = {...sample[0],id:'C-11-01',dimension:'合规守则'}
  assert.deepEqual(checkPilot(sample),['清单外题号 C-11-01','缺少题号 C-01-01'])
  sample[1] = {...sample[1],dimension:'测试',options:{1:'符合'}}
  const warnings = checkPilot(sample).join(' ')
  assert.match(warnings,/应归入系统化思考/)
  assert.match(warnings,/五级频率/)
})
