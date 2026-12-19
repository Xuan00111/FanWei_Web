import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'
import { bindings,pageNames } from './bindings.ts'

const root = import.meta.dirname
const out = resolve(root, 'dist')
await mkdir(out, { recursive: true })

// The standalone files contain everything needed for a file:// preview.
async function bundle(page, entry) {
  const [html, result] = await Promise.all([
    readFile(resolve(root, page + '.html'), 'utf8'),
    build({
      root, configFile: false, publicDir: false,
      build: {
        write: false, minify: false, cssMinify: false, target: 'es2022',
        lib: { entry: resolve(root, entry + '.ts'), formats: ['iife'], name: 'Sendex' },
        rollupOptions: { output: { inlineDynamicImports: true } },
      },
    }),
  ])
  const items = [result].flat().flatMap(x => x.output)
  const js = items.filter(item => item.type === 'chunk')
  const css = items.filter(item => item.fileName.endsWith('.css'))
  if (js.length !== 1 || css.length !== 1 || items.length !== 2) throw Error('请核对入口依赖')
  if (Object.keys(js[0].modules).some(path => /\/frontend\/src\//.test(path))) {
    throw Error('模拟入口禁止导入现有业务系统')
  }
  const policy = "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"
  const document = html.replace('</head>', () => '<meta http-equiv="Content-Security-Policy" content="'+policy+'">\n<style>\n' + css[0].source + '\n</style>\n</head>')
    .replace(/<script type="module" .*?<\/script>/, () =>
      '<script>\n' + js[0].code.replace(/<\/script/gi, '<\\/script') + '\n</script>')
  await writeFile(resolve(out, page + '.html'), document)
  console.log(page + '.html', Buffer.byteLength(document), 'bytes')
}
await Promise.all([bundle('index', 'desktop'), bundle('mobile', 'mobile')])
const [template,branding]=await Promise.all([
  readFile(resolve(root,'review/template.html'),'utf8'),
  readFile(resolve(root,'../prototype-1217/js/logo.js'),'utf8'),
])
const companyMark=branding.match(/var DEFAULT_LOGO = '(data:image\/png;base64,[A-Za-z0-9+/=]+)'/)?.[1]
if(!companyMark || !template.includes('__COMPANY_MARK__'))throw Error('请核对企业标识')
const source=JSON.stringify({bindings,pageNames}).replaceAll('<','\\u003c')
await writeFile(resolve(out,'review.html'),template.replace('__COMPANY_MARK__',companyMark).replace('__BINDINGS__',()=>source))
console.log('review.html',bindings.length,'actions')
