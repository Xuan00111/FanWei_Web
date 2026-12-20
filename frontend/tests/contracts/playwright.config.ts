import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  globalSetup: './serverSetup.ts',
  outputDir: '../../test-results/contracts',
  workers: 3,
  timeout: 17000,
  expect: { timeout: 5500 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure',
  },
})
