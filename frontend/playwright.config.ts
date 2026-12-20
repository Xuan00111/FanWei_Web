import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:18027'
const reference = /prototype\.spec\.ts$/
export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/e2e',
  workers: 1,
  timeout: 65000,
  expect: { timeout: 8500 },
  projects: [
    { name: 'reference', testMatch: reference },
    { name: 'connected', testIgnore: reference, dependencies: ['reference'] },
  ],
  use: {
    baseURL, browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure', trace: 'retain-on-failure',
  },
  globalSetup: './tests/e2e/setup.ts',
})
