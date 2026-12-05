import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { actionsScript } from './actions'

type Child = ReturnType<typeof Bun.spawn>
// The large upstream archive exceeds GitHub's 100 MB single-file limit, so it is
// stored as numbered parts that reassemble to the exact original bytes. `parts`
// is the count of sibling .partNN files; they are concatenated before extraction.
export const archives = [
  ['runtime-fixed-upstream.tar.gz', '9aeb884c45bad1fc2c12e135a7853a75577ddcbdac1b9aa5369f1854afbc5e1a', 'app', 3],
  ['postgresql-16.4.0-linux-amd64.txz', 'd24cafae863e1ba9502bdc27942661391748ce60345725e7a15429be637fc8b6', 'postgres', 0],
  ['node-v24.21.0-linux-x64.tar.xz', '447770750f42e5fb00442e48e6b30fe97e980539c6398d09e1cf132c2720cfac', 'node', 0],
  ['tianji-linux-native.tar.gz', '64e4ee356a6c27513767349b6a2589d12c09d8a3d2347eb81e9352f4faa29061', 'native', 0],
  ['private-openssl3.tar.gz', '03426b005570339c3eef35e0b3691204342bf119e4683ce3f3dde563d45fe78a', 'openssl', 0],
] as const
// Files outside the archives that upstream reads relative to its app root.
export const support = [
  ['install.sh', 'f9790b8f2f36e69f34ee8d84c191168eebcc3e7633d9061e3489f87f1398ed8d', 'app/scripts/install.sh'],
] as const
const revision = createHash('sha256').update(JSON.stringify([archives, support])).digest('hex').slice(0, 16)
const exists = async (path: string) => stat(path).then(() => true, () => false)

export async function verifyArchive(path: string, expected: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw new Error(`Archive SHA256 mismatch: ${path}`)
}

// Reconnect numbered parts into the original archive at `target`, then verify the
// combined SHA256. Parts are streamed, never buffered whole in memory.
export async function assembleArchive(resources: string, name: string, digest: string, parts: number, target: string) {
  if (parts <= 0) {
    const source = join(resources, name)
    await verifyArchive(source, digest)
    await copyFile(source, target)
    return
  }
  const output = createWriteStream(target)
  try {
    for (let i = 0; i < parts; i++) {
      const part = join(resources, `${name}.part${String(i).padStart(2, '0')}`)
      for await (const chunk of createReadStream(part)) output.write(chunk)
    }
    await new Promise<void>((resolve, reject) => {
      output.end(() => resolve())
      output.once('error', reject)
    })
  } catch (error) {
    output.destroy()
    throw error
  }
  await verifyArchive(target, digest)
}

export async function persistentSecret(path: string): Promise<string> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  try { await writeFile(path, randomBytes(48).toString('hex'), { flag: 'wx', mode: 0o600 }) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  await chmod(path, 0o600)
  const secret = (await readFile(path, 'utf8')).trim()
  if (!/^[a-f0-9]{96}$/.test(secret)) throw new Error('Invalid persisted JWT secret; preserve and inspect the private data directory')
  return secret
}

// acdev's fetch backend has no WebSocket upgrade hook, so Socket.IO cannot
// complete a WebSocket handshake here. Enable HTTP polling on both sides;
// polling requests are ordinary HTTP and pass through the fetch proxy.
// Core features do not depend on Socket.IO, so a missing target only warns.
export async function allowSocketPolling(app: string) {
  const socketServer = join(app, 'dist/src/server/ws/index.js')
  if (await exists(socketServer)) {
    const source = await readFile(socketServer, 'utf8')
    const wsOnly = "transports: ['websocket']"
    const wsPolling = "transports: ['polling', 'websocket']"
    if (source.includes(wsOnly)) await writeFile(socketServer, source.replace(wsOnly, wsPolling))
    else if (!source.includes(wsPolling)) console.warn('[tianji] socket server transport patch target not found')
  }
  const assetDir = join(app, 'public/assets')
  for (const name of await readdir(assetDir).catch(() => [] as string[])) {
    if (!name.endsWith('.js')) continue
    const path = join(assetDir, name)
    const source = await readFile(path, 'utf8')
    const wsOnly = 'transports:["websocket"]'
    const wsPolling = 'transports:["polling","websocket"]'
    if (source.includes(wsOnly)) await writeFile(path, source.replace(wsOnly, wsPolling))
  }
}

export class TianjiRuntime {
  phase = 'idle'
  error: string | undefined
  port: number | undefined
  private startup: Promise<void> | undefined
  private stopping = false
  private children = new Set<Child>()
  private database: Child | undefined
  private application: Child | undefined
  private logs = new Map<string, string>()
  private output = new WeakMap<Child, Promise<unknown>>()
  constructor(private resources: string, private data: string, private sockets: string) {}

  start(): Promise<void> {
    return this.startup ??= this.boot().catch(async error => {
      this.error = error instanceof Error ? error.message : String(error)
      console.error('[tianji] startup failed:', this.error)
      await this.stop()
      this.phase = 'failed'
      throw error
    })
  }

  private spawn(name: string, args: string[], env: Record<string, string | undefined>, cwd?: string): Child {
    if (this.stopping) throw new Error('Runtime is stopping')
    const child = Bun.spawn(args, { cwd, env, stdout: 'pipe', stderr: 'pipe' })
    this.children.add(child)
    const collect = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder()
      for await (const chunk of stream) {
        const text = decoder.decode(chunk, { stream: true })
        this.logs.set(name, ((this.logs.get(name) ?? '') + text).slice(-12000))
        console.log(`[tianji:${name}] ${text.trimEnd()}`)
      }
    }
    this.output.set(child, Promise.all([collect(child.stdout), collect(child.stderr)]).catch(console.error))
    void child.exited.then(code => {
      this.children.delete(child)
      if (!this.stopping && (child === this.application || child === this.database)) {
        this.error = `${name} exited (${code}); ${this.logs.get(name) ?? ''}`
        this.phase = 'failed'
        void this.stop().then(() => { this.phase = 'failed' })
      }
    })
    return child
  }

  private async run(name: string, args: string[], env: Record<string, string | undefined>, cwd?: string, timeoutMs = name === 'extract' ? 1800000 : name === 'migrations' ? 600000 : 180000) {
    const child = this.spawn(name, args, env, cwd)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    try {
      const code = await child.exited
      await this.output.get(child)
      this.output.delete(child)
      if (code !== 0) throw new Error(`${name} failed (${code}): ${this.logs.get(name) ?? ''}`)
    } finally { clearTimeout(timer) }
  }

  private canConnect(path: string): Promise<boolean> {
    return new Promise(resolve => {
      const socket = connect(path)
      let settled = false
      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        socket.destroy()
        resolve(ok)
      }
      socket.once('connect', () => finish(true))
      socket.once('error', () => finish(false))
      socket.setTimeout(2000, () => finish(false))
    })
  }

  private async until(name: string, probe: () => Promise<boolean>, child: Child, timeout = 120000) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (this.stopping) throw new Error('Runtime is stopping')
      if (child.exitCode !== null) throw new Error(`${name} exited (${child.exitCode}): ${this.logs.get(name) ?? ''}`)
      if (await probe()) return
      await Bun.sleep(250)
    }
    throw new Error(`${name} readiness timed out: ${this.logs.get(name) ?? ''}`)
  }

  private async boot() {
    if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Packaged runtime requires Dopame Linux x86_64')
    if (!this.data || !this.sockets) throw new Error('ACDE_APP_DATA and ACDE_APP_SOCKETS are required')
    if (process.getuid?.() === 0) throw new Error('PostgreSQL must run as the ordinary app user')
    this.phase = 'extracting'
    await mkdir(this.data, { recursive: true, mode: 0o700 })
    await mkdir(this.sockets, { recursive: true, mode: 0o700 })
    const root = join(this.data, `runtime-${revision}`)
    if (!(await exists(join(root, '.complete')))) {
      const staging = `${root}.tmp`
      await rm(staging, { recursive: true, force: true })
      await mkdir(staging, { recursive: true, mode: 0o700 })
      for (const [file, digest, folder, parts] of archives) {
        const archive = join(staging, '.assembled-' + file)
        await assembleArchive(this.resources, file, digest, parts, archive)
        const destination = join(staging, folder)
        await mkdir(destination)
        await this.run('extract', ['tar', '-xf', archive, '-C', destination], process.env)
        await rm(archive, { force: true })
      }
      for (const [file, digest, target] of support) {
        const source = join(this.resources, file)
        await verifyArchive(source, digest)
        const destination = join(staging, target)
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
        await copyFile(source, destination)
      }
      const required = ['app/src/server/dist/src/server/main.js', 'app/src/server/public/index.html', 'app/scripts/install.sh', 'postgres/bin/postgres', 'node/node-v24.21.0-linux-x64/bin/node', 'native/generated-linux-client/libquery_engine-debian-openssl-3.0.x.so.node', 'native/native-runtime/schema-engine-debian-openssl-3.0.x', 'openssl/libssl.so.3']
      for (const file of required) if (!(await exists(join(staging, file)))) throw new Error(`Runtime file missing: ${file}`)
      await writeFile(join(staging, '.complete'), revision)
      await rename(staging, root)
    }
    const app = join(root, 'app/src/server')
    const pg = join(root, 'postgres')
    const pgdata = join(this.data, 'postgresql')
    const node = join(root, 'node/node-v24.21.0-linux-x64/bin/node')
    const env: Record<string, string | undefined> = { ...process.env,
      NODE_OPTIONS: undefined, NODE_PATH: undefined, NODE_ENV: 'production',
      LD_LIBRARY_PATH: `${pg}/lib:${root}/openssl`,
      PRISMA_QUERY_ENGINE_LIBRARY: join(root, 'native/generated-linux-client/libquery_engine-debian-openssl-3.0.x.so.node'),
      PRISMA_SCHEMA_ENGINE_BINARY: join(root, 'native/native-runtime/schema-engine-debian-openssl-3.0.x'),
      JWT_SECRET: await persistentSecret(join(this.data, 'private/jwt-secret')),
      DATABASE_URL: `postgresql://tianji@localhost/tianji?host=${encodeURIComponent(this.sockets)}&port=5432`,
      USE_VM2: 'true', ALLOW_REGISTER: 'true', ALLOW_OPENAPI: 'true', PORT: '0',
    }
    const mqPath = join(app, 'dist/src/server/mq/shared.js')
    const mqSource = await readFile(mqPath, 'utf8')
    const mqOriginal = "'tcp://127.0.0.1:12351'"
    const mqPatched = 'process.env.TIANJI_MQ_URL'
    if (!mqSource.includes(mqOriginal) && !mqSource.includes(mqPatched)) throw new Error('Unexpected upstream MQ module')
    await writeFile(mqPath, mqSource.replace(mqOriginal, mqPatched))
    env.TIANJI_MQ_URL = `ipc://${join(this.sockets, 'mq')}`
    // The optional GeoLite2 database is not shipped; local requests skip lookups.
    const detectPath = join(app, 'dist/src/server/utils/detect.js')
    const detectSource = await readFile(detectPath, 'utf8')
    const geoOriginal = 'lookup = await maxmind.open(libraryPath.geoPath);'
    const geoPatched = 'try { lookup = await maxmind.open(libraryPath.geoPath); } catch { return; }'
    if (detectSource.includes(geoOriginal)) await writeFile(detectPath, detectSource.replace(geoOriginal, geoPatched))
    else if (!detectSource.includes(geoPatched)) throw new Error('Unexpected upstream geo lookup module')
    await allowSocketPolling(app)
    this.phase = 'database'
    if (!(await exists(join(pgdata, 'PG_VERSION')))) {
      const temporary = `${pgdata}.init`
      await rm(temporary, { recursive: true, force: true })
      await this.run('initdb', [join(pg, 'bin/initdb'), '-D', temporary, '-U', 'tianji', '--auth-local=trust', '--auth-host=reject', '--encoding=UTF8', '--locale=C'], env)
      await rename(temporary, pgdata)
    }
    this.database = this.spawn('postgres', [join(pg, 'bin/postgres'), '-D', pgdata, '-h', '', '-k', this.sockets, '-p', '5432'], env)
    // The packaged PostgreSQL distribution ships only initdb, pg_ctl and postgres.
    await this.until('postgres', () => this.canConnect(join(this.sockets, '.s.PGSQL.5432')), this.database, 120000)
    const prismaCli = join(app, 'node_modules/prisma/build/index.js')
    const encodedSockets = encodeURIComponent(this.sockets)
    const postgresUrl = `postgresql://tianji@localhost/postgres?host=${encodedSockets}&port=5432`
    const tianjiUrl = `postgresql://tianji@localhost/tianji?host=${encodedSockets}&port=5432`
    const checkSql = join(this.data, 'private/db-check.sql')
    const createSql = join(this.data, 'private/db-create.sql')
    await writeFile(checkSql, 'SELECT 1;\n', { mode: 0o600 })
    await writeFile(createSql, 'CREATE DATABASE tianji;\n', { mode: 0o600 })
    await this.until('postgres-ready', async () => {
      const child = this.spawn('db-check', [node, prismaCli, 'db', 'execute', '--url', postgresUrl, '--file', checkSql], env, app)
      return await child.exited === 0
    }, this.database, 180000)
    // CREATE DATABASE has no IF NOT EXISTS; an existing database makes this fail harmlessly.
    await this.run('create-db', [node, prismaCli, 'db', 'execute', '--url', postgresUrl, '--file', createSql], env, app).catch(() => {})
    await this.until('database', async () => {
      const child = this.spawn('db-check-tianji', [node, prismaCli, 'db', 'execute', '--url', tianjiUrl, '--file', checkSql], env, app)
      return await child.exited === 0
    }, this.database, 60000)
    this.phase = 'migrating'
    await this.run('migrations', [node, prismaCli, 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], env, app, 600000)
    // Node's V8 addons need Node24; only this child uses the private runtime.
    const portFile = join(this.sockets, 'tianji-port')
    await rm(portFile, { force: true })
    const preload = join(this.data, 'listen.cjs')
    await writeFile(preload, `const net=require('node:net'),fs=require('node:fs');const udp=require('node:dgram');const bind=udp.Socket.prototype.bind;udp.Socket.prototype.bind=function(...args){if(typeof args[0]==='number')args.splice(0,2,0,'127.0.0.1');return bind.apply(this,args)};const listen=net.Server.prototype.listen;net.Server.prototype.listen=function(...args){if(this instanceof require('node:http').Server){const cb=typeof args.at(-1)==='function'?args.at(-1):undefined;this.once('listening',()=>fs.writeFileSync(${JSON.stringify(portFile)},String(this.address().port)));return listen.call(this,{port:0,host:'127.0.0.1'},cb)}return listen.apply(this,args)};`)
    this.phase = 'starting'
    this.application = this.spawn('upstream', [node, '--require', preload, 'dist/src/server/main.js'], env, app)
    await this.until('upstream', async () => {
      try {
        const value = Number(await readFile(portFile, 'utf8'))
        if (!Number.isInteger(value) || value < 1 || value > 65535) return false
        this.port = value
        return await this.healthy()
      } catch { return false }
    }, this.application)
    this.phase = 'ready'
  }

  async healthy(): Promise<boolean> {
    if (!this.port || this.application?.exitCode !== null || this.database?.exitCode !== null) return false
    try {
      const response = await fetch(`http://127.0.0.1:${this.port}/health/`, { signal: AbortSignal.timeout(3000) })
      const body = await response.json() as { status?: string }
      return response.ok && body.status === 'healthy'
    } catch { return false }
  }

  async status() {
    const ready = this.phase === 'ready' && await this.healthy()
    return { phase: ready ? 'ready' : this.phase === 'ready' ? 'unhealthy' : this.phase, ready,
      upstream: { started: !!this.application && this.application.exitCode === null },
      database: { started: !!this.database && this.database.exitCode === null },
      ...(this.error ? { error: this.error } : {}) }
  }

  async stop() {
    this.stopping = true
    this.phase = 'stopping'
    // Stop the HTTP worker before PostgreSQL; SIGINT requests a fast clean PG shutdown.
    const children = [...this.children]
    const timer = setTimeout(() => {
      for (const child of this.children) if (child.exitCode === null) child.kill('SIGKILL')
    }, 2200)
    for (const child of children) if (child !== this.database && child.exitCode === null) child.kill('SIGTERM')
    if (this.application?.exitCode === null) await Promise.race([this.application.exited, Bun.sleep(500)])
    if (this.database?.exitCode === null) this.database.kill('SIGINT')
    await Promise.all(children.map(child => child.exited))
    clearTimeout(timer)
    this.phase = 'stopped'
  }
}

// The manager AI calls the app through `acde:actions`, which only exists in a page. The upstream UI is a prebuilt
// SPA, so the handlers are injected as one inline module script into the HTML shell the backend serves. The script
// must be inline: acdev's renderer refuses to import a module served over HTTP ("is not a local file").
export function injectActions(html: string, script = actionsScript): string {
  if (html.includes('data-tianji-actions')) return html
  const tag = `<script type="module" data-tianji-actions>${script}</script>`
  for (const anchor of ['</body>', '</html>']) {
    const index = html.lastIndexOf(anchor)
    if (index !== -1) return html.slice(0, index) + tag + html.slice(index)
  }
  return html + tag
}

export function createHandler(runtime: Pick<TianjiRuntime, 'start' | 'status' | 'healthy' | 'port'>) {
  return async (request: Request): Promise<Response> => {
    void runtime.start().catch(() => { /* status retains the actionable startup failure */ })
    const state = await runtime.status()
    if (new URL(request.url).pathname === '/api/health') return Response.json(state, { status: state.ready ? 200 : 503 })
    if (!state.ready || !runtime.port) {
      if (request.method === 'GET' && (new URL(request.url).pathname === '/' || request.headers.get('accept')?.includes('text/html'))) {
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Tianji is starting</title><body><main><h1>Tianji is starting</h1><p>The private runtime and database are being prepared. This page refreshes automatically.</p><p>For startup diagnostics, open <a href="/api/health">runtime health</a>.</p></main></body></html>`, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '3', 'cache-control': 'no-store' } })
      }
      return Response.json({ error: 'upstream_not_ready', ...state }, { status: 503, headers: { 'retry-after': '3' } })
    }
    const url = new URL(request.url)
    url.protocol = 'http:'
    url.hostname = '127.0.0.1'
    url.port = String(runtime.port)
    try {
      const headers = new Headers(request.headers)
      headers.set('host', new URL(request.url).host)
      headers.set('x-forwarded-host', new URL(request.url).host)
      headers.set('x-forwarded-proto', new URL(request.url).protocol.slice(0, -1))
      // Bun fetch transparently decodes compressed upstream responses while
      // leaving the encoding headers in place. Ask upstream for identity and
      // strip framing headers so the browser never tries to decode plain bytes.
      headers.set('accept-encoding', 'identity')
      const response = await fetch(new Request(url, { method: request.method, headers, body: request.body, duplex: 'half', signal: request.signal } as RequestInit), { redirect: 'manual' })
      const responseHeaders = new Headers(response.headers)
      for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']) responseHeaders.delete(name)
      const location = response.headers.get('location')
      if (location) {
        const destination = new URL(location, url)
        if (destination.origin === url.origin && /^https?:\/\//.test(location)) {
          const original = new URL(request.url)
          destination.protocol = original.protocol
          destination.hostname = original.hostname
          destination.port = original.port
          responseHeaders.set('location', destination.href)
          return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders })
        }
      }
      // Only the HTML shell gets the actions module; assets and API responses pass through untouched.
      const contentType = responseHeaders.get('content-type') ?? ''
      if (request.method === 'GET' && contentType.includes('text/html')) {
        const html = await response.text()
        responseHeaders.delete('content-length')
        return new Response(injectActions(html), { status: response.status, statusText: response.statusText, headers: responseHeaders })
      }
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders })
    } catch { return Response.json({ error: 'upstream_connection_failed' }, { status: 502 }) }
  }
}
