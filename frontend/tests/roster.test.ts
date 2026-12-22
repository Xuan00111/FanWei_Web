import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRoster, rosterHint } from '../src/catalog/roster.js'

const head = ['人员 ID','姓名','部门','工号','直属上级ID','在职状态','企业邮箱']
const original = ['地区','部门','组','工号','中文名','英文名','性别','岗位','职务','主管','邮箱地址']
test('原始名册保留文本工号，单个自指需预览提示，不导入角色或无关信息',()=>{
  const boss=['区','甲部','组','0001','甲','','','主管','管理员','甲(0001)','']
  const person=['区','乙部','','0002','乙','','','','','甲（0001）','test@example.invalid']
  const {records,warning}=parse(original,boss,[],person)
  assert.deepEqual(records,[{id:'0001',employee_no:'0001',department:'甲部',name:'甲',position:'主管',manager_id:null},
    {id:'0002',employee_no:'0002',department:'乙部',name:'乙',manager_id:'0001',email:'test@example.invalid'}])
  assert.match(warning,/第 2 行/)
  assert.throws(()=>parse(original,boss,[...person.slice(0,9),'乙(0002)']),/自指/)
  assert.throws(()=>parse(original,[...person.slice(0,9),'甲']),/主管须/)
  assert.throws(()=>parse(original,boss,person,person),/重复/)
})

const person = ['a',' 甲 ','销售','001','mgr','在职','a@example.invalid']
const parse = (...rows: string[][]) => parseRoster([{ name:'花名册', rows }])

test('名册按列名读取，保留工号前导零和空行之后的行号', () => {
  const { records, lines } = parse(head, [], person, ['b','乙','销售','','','停用'])
  assert.deepEqual(lines,[3,4])
  assert.deepEqual(records[0], {id:'a',name:'甲',department:'销售',employee_no:'001',
    manager_id:'mgr',active:true,email:'a@example.invalid'})
  assert.deepEqual(records[1],{id:'b',name:'乙',department:'销售',active:false})
  assert.match(rosterHint({details:[{loc:['body',1,'email']}]},lines).message,/第 4 行的企业邮箱/)
})

test('名册有歧义时拒绝导入，保留真实行号', () => {
  assert.throws(()=>parse(head,person,[],person),/第 4 行与第 2 行/)
  assert.throws(()=>parse(head,['a','甲','销售','','a']),/直属上级/)
  assert.throws(()=>parse(head,['a','甲','销售','','','离岗']),/在职状态/)
  assert.throws(()=>parse([...head,'账号角色'],person),/不支持/)
  assert.throws(()=>parse([...head,'姓名'],person),/重复列名/)
  assert.throws(()=>parse(head,['a','','销售']),/缺少人员/)
  assert.throws(()=>parseRoster([{rows:[head,person]}, {rows:[head,person]}]),/一张/)
  assert.throws(()=>parse(head),/5000/)
})

test('内部版扩展组织字段，保留分段工号及跨部门主管，拒绝重复工号',()=>{
  const columns=[...head,'地区','组','职务','英文名']
  const row=[...person,'总部','销售一组','部员','Taylor']
  const manager=['mgr','主管','总办','1.0.0']
  const result=parseRoster([{rows:[columns,row,manager]}],true)
  assert.equal(result.records[0].team_name,'销售一组')
  assert.equal(result.records[1].employee_no,'1.0.0')
  assert.throws(()=>parseRoster([{rows:[columns,row,[],['b','乙','部门','001']]}],true),/第 4 行与第 2 行的工号重复/)
  assert.throws(()=>parse(columns,row),/不支持/)
})
