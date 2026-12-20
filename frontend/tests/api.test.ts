import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { request, RequestError } from '../src/shared/api.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

test('超时中止请求，不自动重复写入', async () => {
  let calls = 0
  globalThis.fetch = async (url, options) => {
    calls++
    return new Promise((resolve, reject) => options!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
  }
  await assert.rejects(request('/reports/one/review', 'POST', undefined, { timeoutMs: 10 }), error => {
    assert.ok(error instanceof RequestError)
    assert.equal(error.kind, 'timeout')
    return true
  })
  assert.equal(calls, 1)
})

test('HTTP 冲突保留状态码和服务端提示，校验错误可读', async () => {
  globalThis.fetch = async () => Response.json({ detail: '当前报告已发布' }, { status: 409 })
  await assert.rejects(request('/reports/one', 'PUT', {}), error => {
    assert.ok(error instanceof RequestError)
    assert.equal(error.status, 409)
    assert.equal(error.message, '当前报告已发布')
    return true
  })
  globalThis.fetch = async () => Response.json({ detail: [{ msg: '总体解读不能为空' }] }, { status: 422 })
  await assert.rejects(request('/reports/one', 'PUT', {}), /总体解读不能为空/)
})

test('网络断开不自动重发；成功请求仍保持原有调用方式', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(request('/reports'), error => error instanceof RequestError && error.kind === 'network')
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/reports')
    assert.equal(options!.credentials, 'same-origin')
    return Response.json([{ id: 'one' }])
  }
  assert.deepEqual(await request('/reports'), [{ id: 'one' }])
})
