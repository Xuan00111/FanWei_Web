import { defineConfig } from '@playwright/test'

const python=process.env.SENDEX_PYTHON || (process.platform==='win32'?'../backend/.venv/Scripts/python.exe':'../backend/.venv/bin/python')
const baseURL='http://127.0.0.1:18017'
const reference=/prototype\.spec\.ts$/
export default defineConfig({
  workers:1, timeout:65000, expect:{timeout:8500},
  // Check the original fixture before any shared demo data is reviewed or returned.
  projects:[
    {name:'reference',testMatch:reference},
    {name:'connected',testIgnore:reference,dependencies:['reference']},
  ],
  outputDir:'./../../test-results/connected-1217',
  use:{baseURL,browserName:'chromium',channel:process.env.PLAYWRIGHT_CHANNEL||undefined,
    viewport:{width:1440,height:1000},screenshot:'only-on-failure',trace:'retain-on-failure'},
  webServer:{command:`"${python}" ../tools/run_connected.py --temporary --port 18017`,
    cwd:process.cwd(),url:baseURL+'/api/health',reuseExistingServer:false,timeout:45000,stdout:'pipe',stderr:'pipe'},
})
