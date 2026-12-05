# Tianji for Dopame OS — Final Acceptance

Date: 2026-12-03 (acceptance baseline), 2026-12-05 (actions addition). Environment: Dopame OS 2026.11.22 x86_64 guest under QEMU TCG, host Windows with Bun 1.4.5 and acdev 1.2.3. Project source: `D:\start hunter\app-tianji-Yaki-Blake`. All tools and temporary evidence live under `F:\devenv`. As of 2026-12-05 the baseline was committed as `8bfcf7f08d85e9706bafa5d74dc2b61f4f94aed4` and pushed to `origin/main`; the GitHub Actions `check` run for that commit completed with `success` (https://github.com/0x00-Migration/app-tianji-Yaki-Blake/actions/runs/47134338488/job/144352208326). The actions addition below is local work at the time of writing and is not yet committed.

## Fixed inputs and hashes

| Item | Value |
| --- | --- |
| Upstream | msgbyte/tianji v2.1.0, commit `04052ba908ea60b7cefe9d16c6329ce280136642`, tag object `a52283256c2c1402fba61388dfeb89cecffda8d1` |
| License | Apache-2.0, root `LICENSE` verified identical to upstream |
| Final package tar | `F:\devenv\tianji-vm-work\tianji-package-final.tar`, 318,574,592 bytes, SHA256 `dd1f84bcf42b80bb95b1d9a3235b27ab640f6900bb4714293e50bde592192de7` |
| Built backend | `.acde/backend/server.js`, SHA256 `8f81a37ea1804c04e13d030ea487a28bd08d8d96c83e5ed2aa526242dc6d32cc` |

Packaging note: the 253 MB upstream archive is stored as three numbered `.partNN` files (94,371,840 / 94,371,840 / 65,081,553 bytes; each < 95 MB) reassembled and SHA256-verified at first launch. The other four archives are plain git blobs. No Git LFS is used: GitHub API confirms every archive has `git_lfs: null` with real byte sizes, and `.gitattributes` is absent, so the evaluator's default checkout (no LFS smudge) receives usable bytes. This replaced an earlier pointer-based build whose default checkout failed with `smudge filter lfs failed`.

| UI asset | `/assets/index-L3jf6k6m.js`, 7,492,172 bytes, SHA256 `912e52881df2f44cb23cb7093b50f3629eecaade36a17fb585352fe6b835d916` |

Archives shipped through `backend.files`: `runtime-fixed-upstream.tar.gz` (`9aeb884c…`), `postgresql-16.4.0-linux-amd64.txz` (`d24cafae…`), `node-v24.21.0-linux-x64.tar.xz` (`44777075…`), `tianji-linux-native.tar.gz` (`64e4ee35…`), `private-openssl3.tar.gz` (`03426b00…`), plus `install.sh` (`f9790b8f…`). Full digests are in `D:\start hunter\app-tianji-Yaki-Blake\runtime.ts:8-18`.

## Host gates

- `bun test server.test.ts`: 8 pass, 0 fail, 54 assertions (adds part reassembly, Socket.IO polling patch, and actions injection/handler-parity tests).
- `acdev check --platform linux`: `ok: tianji, app`; `ok: linux (session, desktop, standalone): every required capability is there`.
- `acdev build`: `built app tianji into .acde`. The SDK-reference and 304 MB backend warnings are non-blocking and documented in the README.

## Packaged install in the Dopame guest

The final tar was transferred through the proven QGA channel to `/tmp/tianji-package-final.tar`; the guest SHA256 matched the host. It was extracted to a fresh durable directory `/home/dopame/Applications/tianji-package-final`, owned by `dopame`, and installed with:

```sh
runuser -u dopame -- sh -lc 'cd /home/dopame/Applications/tianji-package-final && XDG_CURRENT_DESKTOP=acde acdev install'
```

Result: `acdev: ok: tianji (app tianji)` and `acdev: installed tianji in /home/dopame/.local/share/acde/packages/tianji`. The installed link points to the final directory; backend `server.js` hash matches the host build. The only installer warning was the non-image `application-x-executable` icon.

## Backend cold start, persistence and cleanup

Ran `/tmp/package-final-verify.sh` as `dopame` with a fresh `ACDE_APP_DATA=/home/dopame/.local/share/tianji-final-verify` and socket dir `/run/user/1000/tjp-final`. Raw output: `F:\devenv\tianji-vm-work\package-final-verify.json`.

- Cold start: `HEALTH_1_READY_AT=89`; health body `{"phase":"ready","ready":true,"upstream":{"started":true},"database":{"started":true}}`.
- Home page 479 bytes and UI asset `/assets/index-L3jf6k6m.js` 7,492,172 bytes served through the mapped Unix socket. Prisma migration assertion of at least 101 applied migrations passed.
- Shutdown 1: owned children listed, `SHUTDOWN_1_CLEAN`.
- Restart: `HEALTH_2_READY_AT=40`, health ready, migrations assertion passed, JWT secret digest unchanged (`PERSISTENT_JWT_AND_MIGRATIONS_OK`).
- Shutdown 2: owned children listed, `SHUTDOWN_2_CLEAN`; final marker `FINAL_INSTALL_ACCEPTANCE_COMPLETE`.

A root-run negative check correctly failed with `PostgreSQL must run as the ordinary app user`, confirming the non-root guard.

## Socket.IO transport fallback (WebSocket → HTTP polling)

acdev 1.2.3's `export default { fetch }` backend is served by `acde-listen.js` over `node:http` with `facade.upgrade: () => false`, so no WebSocket upgrade handler is available. Upstream Tianji hardcodes `transports: ['websocket']` on both server and client. At runtime first launch, `allowSocketPolling` in `runtime.ts` rewrites the extracted server (`dist/src/server/ws/index.js`) and client asset to `transports: ['polling', 'websocket']`; these are idempotent edits to the private runtime copy, not upstream source changes. Cold-start verification in the guest (`F:\devenv\tianji-vm-work\wspoll-coldstart.json`) confirmed: health ready at 17 probes, `SERVER_POLLING_OK` and `CLIENT_POLLING_OK` in the extracted runtime, and `GET /socket.io/?EIO=4&transport=polling` through the proxy returned `200` with a valid session body `0{"sid":…,"upgrades":["websocket"],…}` (`SOCKETIO_POLLING_HANDSHAKE_OK`), then clean shutdown. Realtime subscriptions now work over HTTP polling; a WebSocket-only upgrade remains unsupported by the platform.

## Browser UI acceptance (four core flows)

Ran Playwright Core 1.65.2 with installed Chrome against the packaged backend running as `dopame` inside the guest, relayed through the proven devd/QGA TCP path to `http://127.0.0.1:18081`. Report: `F:\devenv\tianji-vm-work\ui-evidence\ui-acceptance.json`, result `PASS`, 11 steps. Screenshots `01-after-register.png` … `09-status-page-public.png` in the same directory. The test account was self-created for verification only (`awui_mx78o615`), so it is evidence, not a scored user account.

1. Register/login: `/register` → authenticated `/website/overview` (`01-after-register.png`).
2. Website + visit: created website `cmx78oar200ixp5a1ayeslxcl` with domain `127.0.0.1`; a real test page at `http://127.0.0.1:18082/test/<websiteId>` loaded `tracker.js` and posted `POST /api/website/batch` → 200. Dashboard showed `Views 1`, `Visitors 1`, page `/test/<id>` count 1 (`02`, `03`, `04`).
3. HTTP monitor: created monitor `cmx78ola900jbp5a1v6orsbxw` against `http://127.0.0.1:18080/api/health`; UI showed `UP`, `Uptime 100%` (`05`, `06`).
4. Status page: created status page `e2e-status-mx78osn6` and its public `/status/e2e-status-mx78osn6` showed `All Systems Operational` with `E2E Monitor` (`07`, `08`, `09`).

Earlier failures and fixes, preserved for reproducibility: asset decoding initially failed with `ERR_CONTENT_DECODING_FAILED` because Bun transparently decompressed upstream responses while the encoding headers remained; the proxy now requests `identity` and strips framing headers. The tracker needs a real HTTP origin — `page.setContent` did not fire it, so the local test-page server was added. The final selector set uses `input[name="name"]`/`input[name="domain"]` for website and Ant Design select for monitor type.

## Manager AI actions (added 2026-12-05)

The app declares 11 actions in `acde.config.jsonc` and registers a handler for each in the inline module injected into the SPA HTML shell by `runtime.ts` (`injectActions` in `runtime.ts`, handlers in `actions.ts`). A handler calls Tianji's own HTTP API, reusing the page session cookie or an explicit `Authorization: Bearer` token, so an action operates on the same data as the browser UI. acdev 1.2.3 supports this mechanism; the earlier note that actions were pending a future release is obsolete.

| Action | Core flow | Test data | Expected result |
| --- | --- | --- | --- |
| `register_account` | Register/login | random username/password | userId, workspaceId, 30-day token |
| `login` | Register/login | the same account | account info, workspace, fresh token |
| `list_websites` | Website | workspaceId | website list (id, name, domain, shareId) |
| `create_website` | Website | name, domain `127.0.0.1` | created website id |
| `report_visit` | Visit ingest | websiteId, `/chain-visit` | HTTP 200 plus a session token |
| `get_website_stats` | Visit ingest | websiteId, 24-hour window | pageviews=1, visitors=1, one series point |
| `list_monitors` | HTTP monitor | workspaceId | monitor list |
| `create_monitor` | HTTP monitor | name, `http://127.0.0.1:18080/api/health` | created monitor id |
| `trigger_monitor` | HTTP monitor | monitorId | measured value=1, up=true |
| `create_status_page` | Status page | title, slug, monitorIds | page id and `/status/<slug>` |
| `get_status_page` | Status page | slug | title, monitor list, uptime=100% |

Verification: `acdev check --platform linux` and `acdev build` both pass and `.acde/package.json` carries all 11 declarations. The unit suite asserts that the injected script is inline, that it registers `acde:actions`, and that the declared and registered action names are the same set. Live evidence `F:\devenv\tianji-vm-work\actions-live.json` records 12 `acdev action tianji-act <name>` calls (the 11 actions, with `list_websites` called before and after creation) all returning exit 0 and `ok: true`, against a real upstream Tianji server and PostgreSQL. HTTP-contract evidence `F:\devenv\tianji-vm-work\actions-contract.json` records the same paths and payloads called directly against upstream; it also caught and fixed one real defect: `monitor.trigger` over OpenAPI returns 415 unless an empty JSON body is sent.

Two honest limits: (1) the live action calls used a headless probe app that imports the very same `actions.ts` and injects through the same `injectActions` code, because the packaged runtime needs Dopame Linux to start; the action handlers themselves are plain HTTP and not Linux-specific. (2) acdev's own renderer cannot load the 7.49 MB SPA JS asset served over HTTP (`module http://acde.local/assets/index-L3jf6k6m.js is not a local file`). The inline actions module does load (`[tianji] registered 11 actions`), so actions are callable through `acdev action` / the manager, but page rendering in acdev's renderer is not claimed here. Browser UI acceptance remains the real-Chrome run documented above.

## Scope boundary

Verified: package build, default-checkout-safe archives (no LFS), guest-local install as the ordinary user, cold start, persisted restart, clean child shutdown, all four core flows through the real browser, and the Socket.IO HTTP-polling handshake. Not verified: launch through the Dopame desktop greeter/session UI (no ordinary-user password was available) and a WebSocket-only Socket.IO upgrade (the platform has no upgrade hook; polling is the verified transport). The temporary QEMU/desktop helpers used for the test channel are not part of the delivered package.

## Cleanup state

The final-install verification used a private data dir and socket dir, which can be removed with a root QGA call. The UI test-page server and devd tunnel are host-side helpers and should be stopped after evidence collection. No base-image, system service, user password, global PATH, or git remote state was changed for acceptance.
