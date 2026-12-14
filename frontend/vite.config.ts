import { defineConfig } from 'vite'
export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'mobile.html'] } },
  preview: { proxy: { '/api': 'http://127.0.0.1:8000' } },
  server: { host: '127.0.0.1', proxy: {
    '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false },
  } },
})
