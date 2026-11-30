import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { api, RequestError } from './routes.mjs'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const origin = process.env.APP_ORIGIN
if (!origin || new URL(origin).origin !== origin) throw new Error('Set APP_ORIGIN to the exact public origin, without a trailing slash')
if (process.env.NODE_ENV === 'production' && !origin.startsWith('https://')) {
  throw new Error('Production APP_ORIGIN must use HTTPS')
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' }

async function serve(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new RequestError(405, 'Method not allowed.')
  let file = resolve(dist, '.' + decodeURIComponent(url.pathname))
  if (file !== dist && !file.startsWith(dist + sep)) throw new RequestError(404, 'Page not found.')
  if (!extname(file)) file = resolve(dist, 'index.html')
  const metadata = await stat(file).catch(() => null)
  if (!metadata?.isFile()) throw new RequestError(404, 'Page not found.')
  res.writeHead(200, {
    'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
    'Content-Length': metadata.size,
    'Cache-Control': file.startsWith(resolve(dist, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

const server = createServer({ requestTimeout: 30_000 }, async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  try {
    const url = new URL(req.url, origin)
    if (!url.pathname.startsWith('/api/')) return await serve(req, res, url)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const result = await api(req, res, url)
    if (Buffer.isBuffer(result)) {
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Disposition', 'attachment; filename="alumni-cv.pdf"')
      res.setHeader('Content-Length', result.length)
      res.setHeader('Content-Security-Policy', 'sandbox')
      res.end(result)
    } else {
      res.end(JSON.stringify(result))
    }
  } catch (error) {
    if (!(error instanceof RequestError)) console.error('Request failed', error.code ?? error.name)
    res.writeHead(error instanceof RequestError ? error.status : 500, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify({ error: error instanceof RequestError ? error.message : 'Something went wrong. Try again.' }))
  }
})
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '0.0.0.0')
