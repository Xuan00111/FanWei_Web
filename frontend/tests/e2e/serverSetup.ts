import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Serve the production build inside the test runner, without a detached dev server.
// Every API request is mocked by each test; this server only serves static assets.
export default async function setup() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist')
  const mime: Record<string,string> = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}
  const server = createServer((req,res) => {
    void (async () => {
      const pathname = decodeURIComponent(new URL(req.url!, 'http://127.0.0.1').pathname)
      const path = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!path.startsWith(root + sep)) {res.writeHead(403);res.end();return}
      const content = await readFile(path)
      res.writeHead(200, {'Content-Type':mime[extname(path)] || 'application/octet-stream'})
      res.end(content)
    })().catch(() => {res.writeHead(404);res.end()})
  })
  await new Promise<void>((done,reject) => {
    server.once('error',reject)
    server.listen(4173,'127.0.0.1',done)
  })
  return async () => {
    const closed = new Promise<void>((done,reject) => server.close(error => error ? reject(error) : done()))
    server.closeAllConnections()
    await closed
  }
}
