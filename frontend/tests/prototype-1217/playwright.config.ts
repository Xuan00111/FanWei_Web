import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  outputDir: '../../playwright-report/prototype-1217',
  timeout: 120_000,
  workers: 2,
  fullyParallel: true,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    // 避免不同 GPU 合成图层的抗锯齿舍入差异，截图仍逐字节比较。
    launchOptions: { args: ['--disable-gpu'] },
    viewport: { width: 1440, height: 1000 },
    actionTimeout: 6000,
    screenshot: 'only-on-failure',
  },
})
