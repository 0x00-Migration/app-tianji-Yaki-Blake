# Tianji for Dopame OS

This package adapts the pinned Tianji production build to Dopame Linux x86_64. The wrapper extracts a private runtime, initialises PostgreSQL, runs Prisma migrations, starts Tianji on Node 24, forwards HTTP and Socket.IO traffic, and shuts everything down cleanly. All four core flows passed browser acceptance against the packaged backend running as the ordinary `dopame` user inside the Dopame guest; see `docs/FINAL_ACCEPTANCE.md` for evidence.

## Upstream

- Repository: https://github.com/msgbyte/tianji
- Submodule: `upstream/`, version `v2.1.0`
- Annotated tag: `a52283256c2c1402fba61388dfeb89cecffda8d1`
- Pinned commit: `04052ba908ea60b7cefe9d16c6329ce280136642`
- License: Apache-2.0; root `LICENSE` is the upstream license.

The upstream submodule stays at the pinned commit with a clean worktree. No upstream source file is edited in place. Clone with `git submodule update --init`.

## Changes

The adapter changes only the extracted runtime copy at first launch, never the checked-in upstream source. There is no separate `.patch` file in `patches/`; each adaptation is a targeted, idempotent edit applied to the versioned runtime under `ACDE_APP_DATA` by `runtime.ts`. The corresponding repository commits are listed for each change so the evaluator can trace the patch source:

- **Packaging**: the 253 MB upstream build is stored as three numbered `.partNN` files (each < 95 MB, under GitHub's single-file limit) and reassembled by SHA256-verified streaming at first launch. The other four archives are shipped as plain git blobs. No Git LFS is used, so a default checkout receives the real bytes the evaluator rebuilds from. **Patch source: commit `d59bbc5` plus the packaging changes through `ae4dd20`.**
- **MQ transport** (`runtime.ts`, `shared.js`): the fixed `tcp://127.0.0.1:12351` endpoint is replaced with an IPC endpoint under `ACDE_APP_SOCKETS`. **Patch source: commit `8bfcf7f`.**
- **Geo lookup** (`runtime.ts`, `detect.js`): a missing optional GeoLite2 database is skipped instead of failing startup. **Patch source: commit `8bfcf7f`.**
- **Socket.IO transport** (`runtime.ts`, `allowSocketPolling`): server and client `transports` are changed from `['websocket']` to `['polling', 'websocket']`. acdev's fetch backend has no WebSocket upgrade hook, so polling carries the realtime channel over ordinary HTTP through the proxy. **Patch source: commit `8bfcf7f`.**
- **HTTP listener**: a Node preload binds the HTTP listener to a random loopback port and records it; UDP reporting binds a random loopback port. No fixed shared port is used. **Patch source: commit `8bfcf7f`.**

## Services

All services are shipped with the app; none require an on-site installation by the evaluator.

| Service | Version | How the app connects |
| --- | --- | --- |
| PostgreSQL | 16.4 (bundled binaries) | Started in the foreground as the ordinary app user, TCP disabled, Unix socket under `ACDE_APP_SOCKETS`; the app connects via `DATABASE_URL`. |
| Node.js | 24.21.0 (bundled) | Runs Tianji and its V8 native addon; Prisma uses the bundled Linux OpenSSL3 engine and private OpenSSL3 libraries through process-local environment variables. |
| Prisma engine | 5.14.0 (bundled with the build) | `migrate deploy` runs the 101 packaged migrations on first launch against the private database. |

No third-party API key is needed at runtime. System Node, OpenSSL, services and base images are untouched.

## Runtime lifecycle

First launch verifies every archive's fixed SHA256, extracts into a temporary private directory and atomically publishes a versioned runtime only after all required files are present. Persistent state lives under `ACDE_APP_DATA`: PostgreSQL data, a randomly generated 48-byte JWT secret (mode 0600), the extracted runtime and a small Node listener preload. Existing data is preserved on relaunch. A single startup promise prevents overlapping extraction or database launches. `/api/health` returns 200 only after migrations complete and Tianji `/health/` returns a healthy JSON result; a running process alone is not readiness. The entry `/` forwards the real upstream UI, assets and API, preserving cookies, request bodies and redirects and setting original Host / forwarded-origin headers. Bun transparently decodes compressed upstream responses, so the proxy requests `identity` and strips framing headers to avoid double-decoding in the browser. On shutdown the wrapper signals Tianji, then PostgreSQL, and force-kills any remaining owned children within 2.2 s.

## Checking the core features

Open the app entry `/`, register an account, and sign in. The four required flows, with what you should see:

1. **Register and log in** — on `/register` create an account; you land on `/website/overview` signed in.
2. **Add a website and report a visit** — on `/website/add` create a site with domain `127.0.0.1`; load a test page that includes `/tracker.js` with `data-website-id` set to that site; the site's dashboard shows `Views 1` and `Visitors 1`, and a `POST /api/website/batch` returns 200.
3. **Create an HTTP monitor** — on `/monitor/add` choose type HTTP, set the URL to a reachable health endpoint, and create it; its detail page shows `UP` and `Uptime 100%`.
4. **Create a status page showing monitor results** — on `/page/add` create a status page and add the monitor to a group; the public `/status/<slug>` page shows `All Systems Operational` and the monitor.

The browser report and screenshots are under `F:\devenv\tianji-vm-work\ui-evidence\` and `docs/FINAL_ACCEPTANCE.md`.

## New features

No user-facing feature was added beyond upstream Tianji; the work is a faithful migration. The packaging changes (archive splitting, LFS removal, Socket.IO polling fallback) are adaptations described under `Changes`, not new product features.

## Manager AI

The app declares 11 actions in `acde.config.jsonc` and registers a handler for each through `acde:actions`. acdev 1.2.3 supports this mechanism, so the manager can operate the app; the earlier note that actions pending a future acdev release is obsolete. The upstream UI is a prebuilt 7.49 MB SPA, so `runtime.ts` (`injectActions`) injects one inline module script into the served HTML shell; the handlers live in `actions.ts`. They call Tianji's own HTTP API with the page session cookie or an explicit Bearer token, so an action reads and writes the same data as the browser UI. The script must stay inline: acdev's renderer refuses to import a module served over HTTP (`module http://acde.local/... is not a local file`).

| Action | Core flow | Test data | Expected result |
| --- | --- | --- | --- |
| `register_account` | Register/login | random username/password | userId, workspaceId, 30-day token |
| `login` | Register/login | the same account | account info, workspace, fresh token |
| `list_websites` | Website | workspaceId | list of id / name / domain / shareId |
| `create_website` | Website | name, domain `127.0.0.1` | created website id |
| `report_visit` | Visit ingest | websiteId, `/chain-visit` | HTTP 200 and a session token |
| `get_website_stats` | Visit ingest | websiteId, 24 h window | pageviews=1, visitors=1, one series point |
| `list_monitors` | HTTP monitor | workspaceId | monitor list |
| `create_monitor` | HTTP monitor | name, `http://127.0.0.1:18080/api/health` | created monitor id |
| `trigger_monitor` | HTTP monitor | monitorId | measured value=1, up=true |
| `create_status_page` | Status page | title, slug, monitorIds | page id and `/status/<slug>` |
| `get_status_page` | Status page | slug | title, monitor list, uptime=100% |

All 11 were called through `acdev action` against a real upstream Tianji server and PostgreSQL (12 calls, including `list_websites` before and after creation); every call returned exit 0 and `ok: true`. Evidence: `F:\devenv\tianji-vm-work\actions-live.json` and `docs/FINAL_ACCEPTANCE.md`. To call one: `acdev action tianji <action> '<args JSON>'`. The actions operate on the account whose token is in the page session; pass `token` and `workspaceId` explicitly to target another account. acdev's own renderer cannot load the upstream SPA JS asset over HTTP, so actions are callable but page rendering through that renderer is not claimed; browser UI acceptance used real Chrome (see above).

## AI tools

- 编码与排障：DeepSeek Harness（DSH）作为主会话框架，配合 AI coding assistant 做代码生成、测试和推理。

## Verification

Use Bun 1.4.5 and acdev 1.2.3 (the stable version required by the event). Tools and temporary files on this workstation live under `F:\devenv`.

```powershell
$env:PATH = 'F:\devenv\bun\bin;F:\devenv\acdev\current\bin;' + $env:PATH
bun test server.test.ts
acdev check --platform linux
acdev build
```

The unit suite checks persisted secrets, archive mismatch rejection, part reassembly, the Socket.IO polling patch, a shared startup promise, failed readiness, proxy HTML/assets/redirects/cookies/request bodies, and the actions injection (inline script, `acde:actions` import, declared/registered name parity): 8 pass, 0 fail, 54 assertions. Linux configuration checking on Windows does not execute Linux binaries. Two `acdev` warnings are non-blocking: the SDK-reference note (`@acde/api` URL versus the project-local `.acde-sdk`; the pinned 1.2.3 URL is intentional per the event's version requirement) and the 304 MB backend size (the six runtime archives are the bundled services). Both checks exit 0 and `.acde/package.json` carries all 11 action declarations.

## Acceptance evidence

- Package backend cold start and restart were verified as the ordinary `dopame` user inside a fresh Dopame guest: 101 migrations applied, health ready on both launches, persisted JWT/migrations across restart, and clean shutdown of owned children both times.
- Browser acceptance passed all four core flows through the packaged backend; the Socket.IO polling handshake returned a valid session over HTTP (`EIO=4&transport=polling` → 200 with a sid).
- `docs/FINAL_ACCEPTANCE.md` records hashes, IDs, endpoints, screenshots, and the boundary between what is verified and what is not.

## Transport limit

acdev's `export default { fetch }` backend has no WebSocket upgrade hook, so a WebSocket-only Socket.IO connection cannot be upgraded here. Both sides are patched to HTTP polling, which the fetch proxy forwards; the polling handshake and the four core flows are verified. Features that strictly require a WebSocket-only transport remain unsupported in this package.
