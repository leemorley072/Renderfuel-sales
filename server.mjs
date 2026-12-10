// Production host for the RenderFuel Sales pilot build.
// Serves the built client assets and hands everything else to the
// TanStack Start server entry. In the AI Studio deployment this file is
// not used - the Studio hosting serves the project the same way it
// serves the Ops app.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

// Load .env into process.env (keys already set win). In the Studio
// deployment, environment variables come from the project settings instead.
try {
  for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]
  }
} catch {
  /* no .env file - rely on the real environment */
}
const clientDir = join(root, 'dist', 'client')
const { default: app } = await import(join(root, 'dist', 'server', 'server.js'))

const MIME = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
}

const port = Number(process.env.PORT || 4173)

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    // Try a static client file first.
    const filePath = normalize(join(clientDir, decodeURIComponent(url.pathname)))
    if (filePath.startsWith(clientDir) && url.pathname !== '/') {
      try {
        const st = await stat(filePath)
        if (st.isFile()) {
          const body = await readFile(filePath)
          res.writeHead(200, { 'content-type': MIME[extname(filePath)] || 'application/octet-stream' })
          res.end(body)
          return
        }
      } catch {
        /* not a static file - fall through to the app */
      }
    }
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (v) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    })
    const response = await app.fetch(request)
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
    if (response.body) {
      for await (const chunk of response.body) res.write(chunk)
    }
    res.end()
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end(`Server error: ${err instanceof Error ? err.message : String(err)}`)
  }
}).listen(port, () => {
  console.log(`RenderFuel Sales listening on http://localhost:${port}`)
})
