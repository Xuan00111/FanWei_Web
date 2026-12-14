import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/serverSetup.ts',
  fullyParallel: true,
  timeout: 30000,
  expect: { timeout: 6000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    // Set PLAYWRIGHT_CHANNEL=msedge to use installed Edge on Windows.
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
})
