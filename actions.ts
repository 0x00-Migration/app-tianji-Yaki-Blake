// The manager AI reaches the app through `acde:actions`: the page registers a handler per action declared in
// `acde.config.jsonc`, and `acdev action tianji <name>` (or the manager) calls it. The upstream Tianji UI is a
// 7.49 MB prebuilt SPA, so the handlers are not compiled into it; this module is the inline module script that
// `runtime.ts` injects into the SPA shell, where `acde:actions` is importable.
//
// The script must stay inline: acdev's renderer refuses to import a module served over HTTP
// (`module http://acde.local/actions.js is not a local file`), and only an inline module runs in the page.
// It is written as plain ES2022 without template literals so it survives being embedded in this file.

export const actionsScript = `(async () => {
  const STORE_KEY = 'acde.tianji.actions.session'
  const ok = (output) => ({ ok: true, output: output === undefined ? {} : output })
  const fail = (code, message) => ({ ok: false, error: { code: code, message: message } })

  const readSession = () => {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      return raw ? JSON.parse(raw) : {}
    } catch (error) {
      return {}
    }
  }
  const writeSession = (patch) => {
    const next = Object.assign({}, readSession(), patch)
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next))
    } catch (error) {
      // A full quota only costs persistence, not the call.
    }
    return next
  }

  // Every Tianji API call goes to the app's own backend, which proxies to the upstream Tianji server; a logged-in
  // page therefore carries its session cookie, and an explicit token is used when the manager has one.
  const call = async (path, options) => {
    const settings = options || {}
    const session = readSession()
    const headers = { accept: 'application/json' }
    const token = settings.token || session.token
    if (token) headers.authorization = 'Bearer ' + token
    let body
    if (settings.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(settings.body)
    }
    const response = await fetch(path, {
      method: settings.method || 'GET',
      headers: headers,
      body: body,
      credentials: 'same-origin',
    })
    const text = await response.text()
    let data
    try {
      data = text ? JSON.parse(text) : null
    } catch (error) {
      data = text
    }
    if (!response.ok) {
      const message = data && data.message ? data.message : (typeof data === 'string' ? data.slice(0, 400) : 'HTTP ' + response.status)
      const error = new Error(message)
      error.status = response.status
      throw error
    }
    return data
  }

  const needWorkspace = (args) => {
    const workspaceId = args.workspaceId || readSession().workspaceId
    if (!workspaceId) throw new Error('No workspace: pass workspaceId, or call login or register_account first')
    return workspaceId
  }

  const describeUser = (payload) => {
    const info = payload && payload.info ? payload.info : {}
    const workspaces = Array.isArray(info.workspaces) ? info.workspaces : []
    const current = workspaces.filter((item) => item.workspace && item.workspace.id === info.currentWorkspaceId)[0] || workspaces[0]
    const workspace = current && current.workspace ? current.workspace : {}
    return {
      userId: info.id,
      username: info.username,
      role: info.role,
      workspaceId: info.currentWorkspaceId || workspace.id,
      workspaceName: workspace.name,
      token: payload && payload.token,
    }
  }

  const handle = async (name, work) => {
    try {
      return ok(await work())
    } catch (error) {
      const status = error && error.status ? error.status : 0
      const code = status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : status ? 'http_' + status : 'failed'
      return fail(code, error && error.message ? error.message : String(error))
    }
  }

  const registry = {
    register_account: (args) => handle('register_account', async () => {
      const payload = await call('/open/register', { method: 'POST', body: { username: args.username, password: args.password } })
      const user = describeUser(payload)
      writeSession({ token: user.token, workspaceId: user.workspaceId, username: user.username })
      return user
    }),
    login: (args) => handle('login', async () => {
      const payload = await call('/open/login', { method: 'POST', body: { username: args.username, password: args.password } })
      const user = describeUser(payload)
      writeSession({ token: user.token, workspaceId: user.workspaceId, username: user.username })
      return user
    }),
    list_websites: (args) => handle('list_websites', async () => {
      const workspaceId = needWorkspace(args || {})
      const websites = await call('/open/workspace/' + encodeURIComponent(workspaceId) + '/website/all', { token: (args || {}).token })
      return {
        websites: (websites || []).map((item) => ({ id: item.id, name: item.name, domain: item.domain, shareId: item.shareId })),
      }
    }),
    create_website: (args) => handle('create_website', async () => {
      const workspaceId = needWorkspace(args || {})
      const website = await call('/open/workspace/' + encodeURIComponent(workspaceId) + '/website/add', {
        method: 'POST',
        token: args.token,
        body: { name: args.name, domain: args.domain },
      })
      return { id: website.id, name: website.name, domain: website.domain, workspaceId: website.workspaceId }
    }),
    report_visit: (args) => handle('report_visit', async () => {
      const payload = {
        website: args.websiteId,
        url: args.url || '/',
        title: args.title || 'Tianji action visit',
        hostname: args.hostname || '127.0.0.1',
        referrer: args.referrer || '',
        language: args.language || 'en-US',
        screen: args.screen || '1280x800',
      }
      const response = await fetch('/api/website/send', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ type: 'event', payload: payload }),
      })
      const token = await response.text()
      if (!response.ok) return { status: response.status, token: '', error: token.slice(0, 400) }
      return { status: response.status, token: token }
    }),
    get_website_stats: (args) => handle('get_website_stats', async () => {
      const workspaceId = needWorkspace(args || {})
      const base = '/open/workspace/' + encodeURIComponent(workspaceId) + '/website/' + encodeURIComponent(args.websiteId)
      const endAt = args.to ? Date.parse(args.to) : Date.now()
      const startAt = args.from ? Date.parse(args.from) : endAt - 24 * 60 * 60 * 1000
      const query = '?startAt=' + startAt + '&endAt=' + endAt
      const stats = await call(base + '/stats' + query, { token: args.token })
      const series = await call(base + '/pageviews' + query, { token: args.token })
      const pageviews = stats && stats.pageviews ? stats.pageviews.value : 0
      const uniques = stats && stats.uniques ? stats.uniques.value : 0
      return {
        pageviews: pageviews,
        visitors: uniques,
        sessions: Array.isArray(series && series.sessions) ? series.sessions.length : 0,
        series: Array.isArray(series && series.pageviews) ? series.pageviews : [],
      }
    }),
    list_monitors: (args) => handle('list_monitors', async () => {
      const workspaceId = needWorkspace(args || {})
      const monitors = await call('/open/workspace/' + encodeURIComponent(workspaceId) + '/monitor/all', { token: (args || {}).token })
      return {
        monitors: (monitors || []).map((item) => ({ id: item.id, name: item.name, type: item.type, active: item.active })),
      }
    }),
    create_monitor: (args) => handle('create_monitor', async () => {
      const workspaceId = needWorkspace(args || {})
      const monitor = await call('/open/workspace/' + encodeURIComponent(workspaceId) + '/monitor/upsert', {
        method: 'POST',
        token: args.token,
        body: {
          name: args.name,
          type: 'http',
          interval: args.interval || 20,
          payload: { url: args.url, method: (args.method || 'get').toLowerCase() },
        },
      })
      return { id: monitor.id, name: monitor.name, type: monitor.type, workspaceId: monitor.workspaceId }
    }),
    trigger_monitor: (args) => handle('trigger_monitor', async () => {
      const workspaceId = needWorkspace(args || {})
      const base = '/open/workspace/' + encodeURIComponent(workspaceId) + '/monitor/' + encodeURIComponent(args.monitorId)
      // The OpenAPI handler rejects a bodyless POST with 415, so send an empty JSON object.
      await call(base + '/trigger', { method: 'POST', token: args.token, body: {} })
      let value = -1
      for (let attempt = 0; attempt < 20; attempt++) {
        const recent = await call(base + '/recentData?take=1', { token: args.token })
        if (Array.isArray(recent) && recent.length > 0 && typeof recent[0].value === 'number') {
          value = recent[0].value
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      return { monitorId: args.monitorId, value: value, up: value > 0 }
    }),
    create_status_page: (args) => handle('create_status_page', async () => {
      const workspaceId = needWorkspace(args || {})
      const monitorIds = Array.isArray(args.monitorIds) ? args.monitorIds : []
      const children = monitorIds.map((id) => ({ key: id, id: id, type: 'monitor', showCurrent: false, showDetail: true }))
      const body = {
        groups: [
          {
            key: 'default',
            title: args.description || 'Default',
            children: children,
          },
        ],
      }
      const page = await call('/open/workspace/' + encodeURIComponent(workspaceId) + '/page/create', {
        method: 'POST',
        token: args.token,
        body: { slug: args.slug, title: args.title, type: 'status', description: args.description || '', body: body },
      })
      return { id: page.id, slug: page.slug, title: page.title, url: '/status/' + page.slug }
    }),
    get_status_page: (args) => handle('get_status_page', async () => {
      const page = await call('/open/page/' + encodeURIComponent(args.slug), { token: args.token })
      if (!page) return { slug: args.slug, title: '', type: 'missing', monitors: [] }
      const groups = page.body && Array.isArray(page.body.groups) ? page.body.groups : []
      const monitors = []
      for (const group of groups) {
        const children = Array.isArray(group.children) ? group.children : []
        for (const child of children) {
          if (child.type !== 'monitor') continue
          let up = false
          let uptime = 0
          try {
            const summary = await call('/open/workspace/' + encodeURIComponent(page.workspaceId) + '/monitor/' + encodeURIComponent(child.id) + '/publicSummary', { token: args.token })
            const rows = Array.isArray(summary) ? summary : []
            let upCount = 0
            let total = 0
            for (const row of rows) {
              upCount += row.upCount || 0
              total += row.totalCount || 0
            }
            uptime = total > 0 ? Math.round((upCount / total) * 1000) / 10 : 0
            up = total > 0 ? upCount === total : false
          } catch (error) {
            uptime = 0
          }
          monitors.push({ id: child.id, name: child.id, up: up, uptime: uptime })
        }
      }
      return { slug: page.slug, title: page.title, type: page.type, monitors: monitors }
    }),
  }

  try {
    const mod = await import('acde:actions')
    const actions = mod.actions || mod.default
    if (!actions || typeof actions.handle !== 'function') {
      console.warn('[tianji] acde:actions is not available; the manager cannot call app functions here')
      return
    }
    for (const name of Object.keys(registry)) actions.handle(name, registry[name])
    console.log('[tianji] registered ' + Object.keys(registry).length + ' actions')
  } catch (error) {
    console.warn('[tianji] acde:actions unavailable: ' + (error && error.message ? error.message : String(error)))
  }
})()
`
