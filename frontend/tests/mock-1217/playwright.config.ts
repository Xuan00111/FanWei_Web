import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../playwright-report/mock-1217',
  workers: 2,
  timeout: 60000,
  fullyParallel: true,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    offline: true,
    actionTimeout: 5000,
    viewport: { width:1440, height:1000 },
    screenshot:'only-on-failure',
  },
})
