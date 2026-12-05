import { test, expect } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler, persistentSecret, verifyArchive, assembleArchive, allowSocketPolling, injectActions, TianjiRuntime } from './runtime'
import { actionsScript } from './actions'
import { createHash } from 'node:crypto'

test('persistent secret is random, stable, and rejects corrupted saved data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tianji-secret-'))
  try {
    const path = join(dir, 'private/jwt')
    const first = await persistentSecret(path)
    expect(first).toHaveLength(96)
    expect(await persistentSecret(path)).toBe(first)
    expect(await readFile(path, 'utf8')).toBe(first)
    await writeFile(path, 'invalid')
    await expect(persistentSecret(path)).rejects.toThrow('Invalid persisted JWT')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('archive verification blocks mismatched bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tianji-hash-'))
  try {
    const path = join(dir, 'sample')
    await writeFile(path, 'abc')
    await verifyArchive(path, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    await expect(verifyArchive(path, '0'.repeat(64))).rejects.toThrow('SHA256 mismatch')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('numbered parts reassemble to the exact archive and reject corruption', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tianji-parts-'))
  try {
    const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')
    const digest = createHash('sha256').update(payload).digest('hex')
    const name = 'bundle.tar.gz'
    await writeFile(join(dir, `${name}.part00`), payload.subarray(0, 20))
    await writeFile(join(dir, `${name}.part01`), payload.subarray(20))
    const target = join(dir, 'reassembled')
    await assembleArchive(dir, name, digest, 2, target)
    expect(await readFile(target)).toEqual(payload)
    await writeFile(join(dir, `${name}.part01`), 'corrupted')
    await expect(assembleArchive(dir, name, digest, 2, target)).rejects.toThrow('SHA256 mismatch')
    const single = 'single.tar.gz'
    const singleTarget = join(dir, 'single-reassembled')
    await writeFile(join(dir, single), payload)
    await assembleArchive(dir, single, digest, 0, singleTarget)
    expect(await readFile(singleTarget)).toEqual(payload)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('socket transports fall back to HTTP polling on a runtime copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tianji-socket-'))
  try {
    const wsDir = join(dir, 'dist/src/server/ws')
    await mkdir(wsDir, { recursive: true })
    await writeFile(join(wsDir, 'index.js'), "const io = new Server({ transports: ['websocket'] })")
    const assetDir = join(dir, 'public/assets')
    await mkdir(assetDir, { recursive: true })
    await writeFile(join(assetDir, 'app.js'), 'lookup(`/${id}`,{transports:["websocket"],forceNew:!0})')
    await writeFile(join(assetDir, 'other.css'), 'transports:["websocket"]')
    await allowSocketPolling(dir)
    expect(await readFile(join(wsDir, 'index.js'), 'utf8')).toContain("transports: ['polling', 'websocket']")
    expect(await readFile(join(assetDir, 'app.js'), 'utf8')).toContain('transports:["polling","websocket"]')
    expect(await readFile(join(assetDir, 'other.css'), 'utf8')).toBe('transports:["websocket"]')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('startup is a single promise and failed readiness returns 503', async () => {
  const runtime = new TianjiRuntime('missing', '', '')
  const first = runtime.start()
  expect(runtime.start()).toBe(first)
  await expect(first).rejects.toThrow()
  const response = await createHandler(runtime)(new Request('http://app/api/health'))
  expect(response.status).toBe(503)
  expect((await response.json()).ready).toBe(false)
})

test('first launch responds while initialization is still pending', async () => {
  const handler = createHandler({ start: () => new Promise<void>(() => {}), port: undefined,
    healthy: async () => false,
    status: async () => ({ phase: 'extracting', ready: false, upstream: { started: false }, database: { started: false } }) })
  const response = await handler(new Request('http://app/'))
  expect(response.status).toBe(503)
  expect(response.headers.get('retry-after')).toBe('3')
  expect(await response.text()).toContain('http-equiv="refresh"')
  const health = await handler(new Request('http://app/api/health'))
  expect(health.status).toBe(503)
  expect((await health.json()).phase).toBe('extracting')
})

test('proxy preserves HTML assets cookies method bodies and redirects at original origin', async () => {
  const upstream = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async request => {
    const url = new URL(request.url)
    if (url.pathname === '/absolute') return Response.redirect(`http://127.0.0.1:${upstream.port}/login`, 302)
    if (url.pathname === '/redirect') return new Response(null, { status: 302, headers: { location: '/login', 'set-cookie': 'session=fixture; HttpOnly; Path=/' } })
    if (url.pathname === '/asset.js') return new Response('console.log(1)', { headers: { 'content-type': 'text/javascript' } })
    if (url.pathname === '/encoded') return new Response('plain bytes', { headers: { 'content-length': '999', 'transfer-encoding': 'chunked' } })
    if (url.pathname === '/encoding') return Response.json({ accept: request.headers.get('accept-encoding') })
    if (url.pathname === '/post') return Response.json({ body: await request.text(), cookie: request.headers.get('cookie'), host: request.headers.get('x-forwarded-host'), proto: request.headers.get('x-forwarded-proto') })
    return new Response('<html><script src="/asset.js"></script></html>', { headers: { 'content-type': 'text/html' } })
  } })
  const handler = createHandler({ start: async () => {}, port: upstream.port, healthy: async () => true,
    status: async () => ({ phase: 'ready', ready: true, upstream: { started: true }, database: { started: true } }) })
  try {
    const html = await handler(new Request('https://app.example/'))
    const shell = await html.text()
    expect(shell).toContain('src="/asset.js"')
    expect(shell).toContain('data-tianji-actions')
    expect(shell.trimEnd().endsWith('</html>')).toBe(true)
    expect((await handler(new Request('https://app.example/asset.js'))).headers.get('content-type')).toBe('text/javascript')
    const redirect = await handler(new Request('https://app.example/redirect'))
    expect(redirect.status).toBe(302)
    expect(redirect.headers.get('location')).toBe('/login')
    expect(redirect.headers.get('set-cookie')).toContain('session=fixture')
    const absolute = await handler(new Request('https://app.example/absolute'))
    expect(absolute.headers.get('location')).toBe('https://app.example/login')
    const encoded = await handler(new Request('https://app.example/encoded', { headers: { 'accept-encoding': 'br, gzip' } }))
    expect(encoded.headers.get('content-encoding')).toBeNull()
    expect(encoded.headers.get('content-length')).toBeNull()
    expect(encoded.headers.get('transfer-encoding')).toBeNull()
    expect(await encoded.text()).toBe('plain bytes')
    const encoding = await handler(new Request('https://app.example/encoding', { headers: { 'accept-encoding': 'br, gzip' } }))
    expect(await encoding.json()).toEqual({ accept: 'identity' })
    const posted = await handler(new Request('https://app.example/post', { method: 'POST', body: 'payload', headers: { cookie: 'session=fixture' } }))
    expect(await posted.json()).toEqual({ body: 'payload', cookie: 'session=fixture', host: 'app.example', proto: 'https' })
  } finally { upstream.stop(true) }
})

test('injected actions module registers every declared action and stays inline', async () => {
  const html = injectActions('<!doctype html><html><body><div id="root"></div></body></html>')
  expect(html).toContain('<script type="module" data-tianji-actions>')
  expect(html.trimEnd().endsWith('</body></html>')).toBe(true)
  expect(injectActions(html)).toBe(html)
  // The script must be self-contained: it may not be served as its own module, which acdev's renderer refuses.
  expect(actionsScript).not.toContain('</script>')
  expect(actionsScript).toContain("await import('acde:actions')")
  expect(actionsScript).toContain('/open/register')
  expect(actionsScript).toContain('/api/website/send')
  // The declared actions in acde.config.jsonc and the registered handlers must be the same set.
  const config = await readFile(join(import.meta.dir, 'acde.config.jsonc'), 'utf8')
  const declared = [...config.matchAll(/^\s{6}"name": "([a-z0-9_]+)",?$/gm)].map(match => match[1])
  expect(declared.length).toBe(11)
  for (const name of declared) expect(actionsScript).toContain(`${name}: (args)`)
  expect([...actionsScript.matchAll(/^    ([a-z0-9_]+): \(args\) =>/gm)].map(match => match[1]).sort()).toEqual([...declared].sort())
})
