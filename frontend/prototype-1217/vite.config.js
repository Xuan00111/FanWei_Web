import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const root = import.meta.dirname
const read = file => readFileSync(resolve(root, file), 'utf8').replaceAll('\r\n', '\n')

export default defineConfig({
  root,
  publicDir: false,
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  build: {
    cssMinify: false,
    rollupOptions: { input: ['index.html', 'mobile.html'].map(file => resolve(root, file)) },
  },
  plugins: [{
    name: 'standalone-prototype',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html, { filename }) {
        let css = read('css/app.css')
        if (filename.endsWith('mobile.html')) {
          // 乙方移动端单文件在末尾再次声明外壳样式，打包时从同一份 CSS 提取。
          const shell = css.match(/^\.mshell.*$/gm)
          css += '\n\n/* ---------- 独立版外壳 ---------- */\n' + shell.join('\n') + '\n'
        }
        // 原型脚本按顺序在 window 上注册。单文件版保留执行顺序，可离线双击打开。
        return html
          .replace('<link rel="stylesheet" href="css/app.css">', () => `<style>\n${css}\n</style>`)
          .replace(/<script src="(js\/[\w-]+\.js)"><\/script>/g,
            (_, file) => `<script>\n/* ===== ${file} ===== */\n${read(file)}\n</script>`)
      },
    },
  }],
})
