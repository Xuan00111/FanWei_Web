import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import type { FullConfig } from '@playwright/test'

export default async function start(config: FullConfig) {
  const local = process.platform === 'win32' ? '../backend/.venv/Scripts/python.exe' : '../backend/.venv/bin/python'
  const python = process.env.SENDEX_PYTHON || (existsSync(local) ? local : 'python')
  const url = new URL(config.projects[0].use.baseURL!)
  // A private pipe controls the temporary server. Closing it also works on Windows with a venv launcher.
  const child = spawn(python, ['-X', 'utf8', '../tools/run_connected.py', '--temporary', '--port', url.port, '--stdin'], {
    stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
  })
  const done = once(child, 'exit')
  try {
    const ready = once(child.stdout, 'data')
    await Promise.race([ready, done.then(() => { throw Error('测试服务无法启动') })])
    for (let i = 0; i < 150 && child.exitCode == null; i++) {
      const result = await fetch(url.origin + '/api/health', {signal: AbortSignal.timeout(1000)}).catch(() => null)
      if (result?.ok) return async () => {
        child.stdin.end()
        const [code] = await done
        if (code !== 0) throw Error('测试服务异常退出')
      }
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw Error('测试服务未就绪')
  } catch (error) {
    child.stdin.end()
    throw error
  }
}
