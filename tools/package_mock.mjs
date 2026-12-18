/**
 * node tools/package_mock.mjs --platform all --out dist/review
 * Portable frontend only. No server binaries, shell downloads or application data.
 * Tested with Node 24. The mock builder requires at least Node 22.18.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile, lstat, realpath, access } from 'node:fs/promises'
import { resolve, relative, join, sep, extname, basename } from 'node:path'
import { parseArgs } from 'node:util'
import { crc32, deflateRawSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '..')
const front = join(root, 'frontend')
const assets = join(root, 'tools', 'offline-1217')
const pages = ['review.html', 'index.html', 'mobile.html']
const { values: args } = parseArgs({options:{
  platform: {type:'string',default:'all'},
  out: {type:'string',default:join(root, 'dist', 'review')},
  prepare: {type:'boolean'}, check: {type:'boolean'},
  'skip-build': {type:'boolean'},
}})
const targets = {windows:'Windows',macos:'macOS'}
const platforms = args.platform==='all' ? Object.keys(targets) : [args.platform]
if (platforms.some(p=>!Object.hasOwn(targets,p))) throw Error('Use --platform windows, macos or all.')
const [major,minor] = process.versions.node.split('.').map(Number)
if (major<22 || major===22 && minor<18) throw Error('Node.js 22.18+ is required.')
const output = resolve(args.out)
const digest = buffer=>createHash('sha256').update(buffer).digest('hex')

function run(program, argv) {
  const child=spawnSync(program,argv,{cwd:front,stdio:'inherit',windowsHide:true})
  if (child.error) throw child.error
  if (child.status!==0) throw Error('Build step did not finish. Check the output above.')
}

async function build() {
  const installed = await access(join(front,'node_modules','vite','package.json')).then(()=>true,()=>false)
  if (!installed && args.prepare) {
    // Never remove or replace a developer's existing node_modules tree.
    const existing = await lstat(join(front,'node_modules')).then(()=>true,()=>false)
    if (existing) throw Error('Incomplete dependencies. Check source/frontend/node_modules before rebuilding.')
    const npmArgs=['ci','--no-fund','--no-audit']
    if (process.platform==='win32') run('cmd.exe',['/d','/c','npm.cmd',...npmArgs])
    else run('npm',npmArgs)
  }
  run(process.execPath,['mock-1217/build.mjs'])
}

// Small, deterministic ZIP32 writer. UTF-8 names, fixed timestamp, no data
// descriptors. Finder reads the Unix mode from the central directory.
function zip(entries) {
  const local=[], central=[]
  let offset=0
  if (entries.length>65535) throw Error('Too many files for ZIP32')
  for (const [path,raw] of entries) {
    const name=Buffer.from(path,'utf8')
    const data=deflateRawSync(raw,{level:9})
    if (name.length>65535 || raw.length>0xffffffff || offset+data.length>0xffffffff) throw Error('ZIP32 size exceeded')
    const common=Buffer.alloc(26)
    common.writeUInt16LE(20,0)
    common.writeUInt16LE(0x800,2)
    common.writeUInt16LE(8,4)
    common.writeUInt16LE((46<<9)|(12<<5)|17,8) // 2026-12-17
    common.writeUInt32LE(crc32(raw),10)
    common.writeUInt32LE(data.length,14)
    common.writeUInt32LE(raw.length,18)
    common.writeUInt16LE(name.length,22)
    const header=Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50,0)
    common.copy(header,4)
    local.push(header,name,data)
    const index=Buffer.alloc(46)
    index.writeUInt32LE(0x02014b50,0)
    index.writeUInt16LE(0x0314,4)
    common.copy(index,6)
    const mode=path.endsWith('.command') ? 0o100755 : 0o100644
    index.writeUInt32LE(mode*0x10000,38)
    index.writeUInt32LE(offset,42)
    central.push(index,name)
    offset+=header.length+name.length+data.length
  }
  const table=Buffer.concat(central)
  const last=Buffer.alloc(22)
  last.writeUInt32LE(0x06054b50,0)
  last.writeUInt16LE(entries.length,8)
  last.writeUInt16LE(entries.length,10)
  last.writeUInt32LE(table.length,12)
  last.writeUInt32LE(offset,16)
  return Buffer.concat([...local,table,last])
}

// Include only the two frontend modules, their test suite, and the packaging
// files. Never recurse into build directories, hidden files or user settings.
async function files(dir) {
  const items=await readdir(dir,{withFileTypes:true})
  const batches=await Promise.all(items.map(async item=>{
    if (item.name.startsWith('.') || ['node_modules','dist','test-results','playwright-report'].includes(item.name)) return []
    if (item.isSymbolicLink()) throw Error('Unexpected symlink: '+item.name)
    if (item.isDirectory()) return files(join(dir,item.name))
    if (!item.isFile() || !['.ts','.js','.mjs','.html','.css','.md'].includes(extname(item.name)) && item.name!=='tsconfig.json') return []
    return [relative(root,join(dir,item.name)).split(sep).join('/')]
  }))
  return batches.flat()
}

async function sources() {
  const directories = ['mock-1217','prototype-1217','tests/mock-1217']
  const lists=await Promise.all(directories.map(dir=>files(join(front,dir))))
  const paths=[...lists.flat(),'frontend/package.json','frontend/package-lock.json','frontend/tsconfig.json',
    'tools/package_mock.mjs',...['README.txt','start.cmd','start.command','package.cmd','package.command'].map(name=>'tools/offline-1217/'+name)]
  const base=await realpath(root)
  const entries=await Promise.all(paths.sort().map(async path=>{
    const file=join(root,path)
    const [pathOnDisk,meta]=await Promise.all([realpath(file),lstat(file)])
    if (!pathOnDisk.startsWith(base+sep) || !meta.isFile() || meta.isSymbolicLink()) throw Error('Invalid source '+path)
    let text=(await readFile(file,'utf8')).replace(/\r\n?/g,'\n')
    if (path.endsWith('.command') || path.endsWith('.cmd')) text=text.trimEnd()+'\n'
    if (path.endsWith('.cmd')) text=text.replaceAll('\n','\r\n')
    if (path==='frontend/package.json') {
      const config=JSON.parse(text)
      config.scripts=Object.fromEntries(Object.entries(config.scripts).filter(([name])=>
        name.endsWith(':mock') || ['dev:prototype','build:prototype'].includes(name)))
      text=JSON.stringify(config,null,2)+'\n'
    }
    return ['source/'+path,Buffer.from(text)]
  }))
  return new Map(entries)
}

async function pagesAt(dir) {
  const all=await Promise.all(pages.map(async file=>{
    const html=await readFile(join(dir,file),'utf8')
    // The bundled renderer contains tag-shaped strings for its child window.
    // Inspect the actual entry tags, not the source text inside inline scripts.
    const markup=html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi,'$1</script>')
    if (!markup.includes("connect-src 'none'") || /<script\b[^>]*\bsrc\s*=/i.test(markup) || /<link\b[^>]*\bhref\s*=/i.test(markup)) {
      throw Error(file+' is not a standalone offline page')
    }
    if (file==='review.html') {
      const json=html.match(/<script type="application\/json" id="source">([\s\S]*?)<\/script>/)?.[1]
      if (!json || JSON.parse(json).bindings.length!==560) throw Error('Incomplete operation list')
    }
    return [file,Buffer.from(html)]
  }))
  return new Map(all)
}

async function packageOne(platform,source,html) {
  const folder='Sandex360-'+targets[platform]
  const suffix=platform==='windows'?'cmd':'command'
  const bundle=new Map(html)
  for (const name of ['README.txt','start.'+suffix,'package.'+suffix]) {
    bundle.set(name,source.get('source/tools/offline-1217/'+name))
  }
  for (const [path,data] of source) bundle.set(path,data)
  const hashes=[...bundle].map(([path,data])=>digest(data)+'  '+path)
  bundle.set('SHA256SUMS.txt',Buffer.from(hashes.join('\n')+'\n'))
  const contents=zip([...bundle].map(([path,data])=>[folder+'/'+path,data]))
  const dest=join(output,folder+'.zip')
  await writeFile(dest,contents)
  const sha=digest(contents)
  await writeFile(dest+'.sha256',sha+'  '+basename(dest)+'\n')
  console.log(basename(dest),bundle.size,'files',contents.length,'bytes',sha)
}

if (args.check) {
  const [source,html]=await Promise.all([sources(),pagesAt(resolve(root,'..'))])
  console.log('Sandex 360:',source.size,'source files;',html.size,'offline pages.')
} else {
  if (!args['skip-build']) await build()
  const [source,html]=await Promise.all([sources(),pagesAt(join(front,'mock-1217','dist'))])
  await mkdir(output,{recursive:true})
  await Promise.all(platforms.map(p=>packageOne(p,source,html)))
}
