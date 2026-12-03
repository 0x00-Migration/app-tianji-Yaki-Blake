# Tianji for Dopame OS

This package adapts the pinned Tianji production build to Dopame Linux x86_64. The wrapper implements extraction, private PostgreSQL initialization, Prisma migration, Node24 startup, HTTP forwarding and shutdown. Browser acceptance of all four core flows has passed against the packaged backend running as the ordinary `dopame` user inside the Dopame guest; see `docs/FINAL_ACCEPTANCE.md` for the recorded evidence and the remaining transport limit.

## Upstream

- Repository: https://github.com/msgbyte/tianji
- Submodule: `upstream/`, version `v2.1.0`
- Annotated tag: `a52283256c2c1402fba61388dfeb89cecffda8d1`
- Pinned commit: `04052ba908ea60b7cefe9d16c6329ce280136642`
- License: Apache-2.0; root `LICENSE` is the upstream license.

Clone with submodules or run `git submodule update --init`. Keep the submodule pinned and clean. The adapter changes only the extracted runtime copy; it does not edit upstream source.

## Runtime lifecycle

The backend runs on Bun. `backend.files` ships five compressed archives plus one support file exactly once, alongside the bundled backend; the static public directory is intentionally empty. First launch verifies every file's fixed SHA256, extracts into a temporary private directory and atomically publishes a versioned runtime only after all required files are present. The compressed archives remain compressed in the installed package.

Persistent state lives under `ACDE_APP_DATA`: PostgreSQL data, a randomly generated 48-byte JWT secret (private file mode 0600), extracted runtime and a small Node listener preload. PostgreSQL runs as the ordinary app user with a Unix socket under `ACDE_APP_SOCKETS` and TCP disabled. Startup waits for the Unix socket to accept connections, creates the private database with `prisma db execute` when absent, and runs `prisma migrate deploy` (101 packaged migrations). The shipped PostgreSQL 16.4 distribution contains only `initdb`, `pg_ctl` and `postgres` — no `pg_isready`/`psql` — so readiness uses direct socket connects and Prisma instead. Existing database data is preserved on relaunch.

The private Node 24.21.0 runtime loads Tianji and its V8 native addon. Prisma uses the packaged Linux OpenSSL3 engine and private OpenSSL3 libraries through process-local environment variables. System Node, OpenSSL, services and base images are untouched.

Two small adaptations apply only to the extracted build:

- The exact fixed MQ endpoint is replaced with an environment-provided IPC endpoint under `ACDE_APP_SOCKETS`.
- A Node preload makes the HTTP listener use a random loopback port and records the selected port. UDP reporting also binds a random loopback port; external UDP reporting is not exposed by the desktop package.

A single startup promise prevents overlapping extraction or database launches. `/api/health` returns 200 only after migrations complete and Tianji `/health/` returns a healthy JSON result. Failed startup/readiness returns 503 with diagnostics; a running process alone is not readiness. The app entry `/` forwards the real upstream UI, assets and API, preserving cookies, request bodies and redirects and setting original Host / forwarded-origin headers. Bun transparently decodes compressed upstream responses, so the proxy requests `identity` and strips framing headers to avoid double-decoding in the browser.

Closing the last window triggers child shutdown. The wrapper sends SIGTERM to Tianji, allows up to 500 ms for application drain, then sends SIGINT (fast clean shutdown) to PostgreSQL. Remaining owned children are killed at 2.2 seconds within Dopame's three-second process-group deadline.

## Verification

Use Bun 1.4.5 and acdev 1.2.3. Tools and temporary files on this workstation live under `F:\devenv`.

```powershell
$env:PATH = 'F:\devenv\bun\bin;F:\devenv\acdev\current\bin;' + $env:PATH
bun test server.test.ts
acdev check --platform linux
acdev build
```

The host unit suite checks persisted secrets, archive mismatch rejection, a shared startup promise, failed readiness, and proxy HTML/assets/redirects/cookies/request bodies. Linux configuration checking on Windows does not execute Linux binaries. The existing SDK reference currently produces an acdev warning and has not been upgraded as part of runtime work.

## Acceptance evidence

- Package backend cold start and restart were verified as the ordinary `dopame` user inside the Dopame guest: 101 migrations applied, health ready on both launches, persisted JWT/migrations across restart, clean shutdown of owned children both times.
- Browser acceptance passed for all four core flows (register/login, website + tracker visit with persisted stats, HTTP monitor with uptime result, status page showing the monitor) through the packaged backend; screenshots and a structured report live at `F:\devenv\tianji-vm-work\ui-evidence\`.
- `docs/FINAL_ACCEPTANCE.md` records exact hashes, IDs, endpoints, screenshots and the boundary between what is verified and what remains.

## Remaining transport limit

The current fetch backend forwards HTTP and Socket.IO's HTTP polling. WebSocket upgrade forwarding is not implemented; features that require a WebSocket-only transport need a separate adapter before claiming support. Browser acceptance exercised the HTTP-polling transport, so the four target core flows are covered.
