import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageFor, sectionFor } from '../src/app/routes.js'

test('员工与主管的报告和九宫格不进入管理页面', () => {
  for (const mobile of [true, false]) {
    assert.equal(sectionFor('reports', 'employee', mobile), 'shared')
    assert.equal(sectionFor('talent', 'manager', mobile), 'shared')
    assert.equal(sectionFor('talent', 'employee', mobile), null)
    for (const page of ['__proto__', 'constructor', 'users', 'projects', 'rel-hr', 'audit', 'scores'])
      assert.equal(sectionFor(page, 'employee', mobile), null)
  }
  assert.equal(sectionFor('reports', 'hr', false), 'management')
  assert.equal(sectionFor('reports', 'hr', true), 'mobile')
})

test('保留 OA 旧地址，缺少人员或报告 ID 时进入列表', () => {
  const page = (search: string) => pageFor(new URLSearchParams(search), 'hr', false)
  assert.equal(page('page=project&project=p'), 'projects')
  assert.equal(page('page=org'), 'people')
  assert.equal(page('page=todo'), 'tasks')
  assert.equal(page('page=rel-hr'), 'relations')
  assert.equal(page('page=my-report'), 'reports')
  assert.equal(page('page=my-report&id=r'), 'my-report')
})

test('只有超管的旧调分地址和新入口进入问卷与评分', () => {
  const query = new URLSearchParams('page=score-adjust')
  for (const mobile of [true, false]) {
    assert.equal(pageFor(query, 'admin', mobile), 'corrections')
    assert.equal(sectionFor('corrections', 'admin', mobile), 'corrections')
    assert.equal(pageFor(query, 'hr', mobile), 'changes')
    for (const role of ['employee', 'manager', 'hr']) {
      assert.equal(sectionFor('corrections', role, mobile), null)
    }
  }
})
