import assert from 'node:assert/strict'
import test from 'node:test'
import { createLeaveGuards } from '../src/shared/navigationGuard.ts'

test('取消离开可阻止导航，页面卸载后不会留下旧拦截器', () => {
  const guards = createLeaveGuards()
  let dirty = true
  const dispose = guards.register(() => !dirty)
  assert.equal(guards.allow(), false)
  dirty = false
  assert.equal(guards.allow(), true)
  dirty = true
  dispose()
  assert.equal(guards.allow(), true)
})
