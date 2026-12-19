import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const root = import.meta.dirname
export default defineConfig({
  root, publicDir: false,
  server: { host: '127.0.0.1', port: 5176, strictPort: true, fs: {allow: [resolve(root,'..')]},
    proxy: { '/api': 'http://127.0.0.1:18019' } },
  build: {
    rollupOptions: {input: ['index.html','mobile.html'].map(page => resolve(root,page))},
  },
  plugins: [{
    name:'assessment-templates',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (/^\/templates\/(roster|model|questions)\.xlsx$/.test(req.url))
          req.url = '/@fs/' + resolve(root,'../public' + req.url).replaceAll('\\','/')
        next()
      })
    },
    generateBundle() {
      for (const name of ['model','questions','roster']) {
        const fileName = 'templates/'+name+'.xlsx'
        this.emitFile({type:'asset', fileName, source:readFileSync(resolve(root,'../public',fileName))})
      }
    }
  }]
})
