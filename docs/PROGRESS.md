# Migration progress and recovery checkpoint

Updated: 2026-12-03. This is a checkpoint, not a full Tianji acceptance report. No credentials or generated secrets belong in this file.

## Scope and work locations

- Main repository: `D:\start hunter\app-tianji-Yaki-Blake`.
- Tools, caches, temporary material and build copies: under `F:\devenv`.
- Do not commit/push or send external messages without a new explicit instruction. Keep upstream source clean; adaptations belong in patches applied to a separate build copy.
- The original migration plan is retained at `D:\start hunter\tianji迁移计划书.md`; its appended corrections supersede the historical assumptions.

## Stage 1 — complete and accepted

- Upstream submodule: https://github.com/msgbyte/tianji, tag `v2.1.0`.
- Annotated tag object: `a52283256c2c1402fba61388dfeb89cecffda8d1`.
- Commit and staged gitlink: `04052ba908ea60b7cefe9d16c6329ce280136642`.
- Upstream worktree is clean. Root `LICENSE` is an unchanged Apache-2.0 copy; SHA256: `C71D239DF91726FC519C6EB72D318EC65820627232B2F796219E87DCF35D0AB4`.
- Scaffold backend: `server.ts`, logical port `12345`; `/api/health` reports `phase: scaffold`, `upstream.started: false`, `database.started: false`. Other `/api` paths return 503; unrelated backend paths return 404.
- UI displays localized preparation state. Four core features are not implemented. No forwarding, child process, database or nonexistent `backend.files` configuration was added.
- `patches/README.md` documents the future build-time patch workflow; no patches or upstream build pipeline exist yet.

Validation used Bun 1.4.5 and acdev 1.2.3:

| Check | Exit code / result |
| --- | --- |
| `acdev doctor` | 0; one existing SDK version warning |
| `acdev check --platform windows` | 0 |
| `acdev check --platform linux` | 0 |
| `acdev build` | 0 |
| `bun test server.test.ts` | 0; 2 pass, 28 assertions |
| `git diff --check` | 0 |

Evidence: `F:\devenv\tianji-stage1-evidence.txt`. Reproduction script: `F:\devenv\tianji-stage1-verify.ps1`. No persistent scaffold process was started; project process inspection was empty at this checkpoint. Checks/build cover the scaffold, not full Tianji or Linux runtime operation. Existing `@acde/api` 0.1.3 differs from acdev 1.2.3 and remains a warning.

At stage-1 handoff, only `.gitmodules` and the upstream gitlink were staged. Adaptation files were uncommitted. Preserve those edits when resuming; no user edits existed at the initial baseline.

## Stage 2 — in progress, results pending

Two independent workers have started; no installation, build, database or VM success is claimed here:

- `tianji-upstream-build`: prepares the fixed-v2.1.0 build copy and PostgreSQL under `F:\devenv\tianji-build`.
- `dopame-vm-diagnose`: diagnoses the VM under F-drive locations.

On recovery, obtain each worker's latest report and inspect its saved evidence before advancing status or changing architecture. Keep main-repository integration coordinated with the lead.

## Corrections that constrain the next stages

1. The claim that AVX checking is a false positive is unproven. A login screen does not establish application instruction support. Historical QGA `guest-ping` returning `{"return":{}}` is a successful response, not a failed ping.
2. Windows Prisma loading does not prove Linux native-engine loading, library availability, connectivity or migrations.
3. Bundling does not inherently prove broken paths. Measure the actual artifacts and runtime paths; choose bundling or child processes after evidence. Child socket handling, inherited environment and routing must be tested.
4. Generate a random `JWT_SECRET` per fresh installation and persist it privately for reuse after restart. Do not use a shared hardcoded secret or record real secrets in repository documentation.
5. Ship migration definitions, then execute migrations against the actual empty database at first startup. Building application artifacts must not generate user runtime data as a substitute for initialization testing.
6. `USE_VM2=true` does not remove top-level `isolated-vm` imports; verify actual loading behavior for the pinned source.

## Pending acceptance

Registration/login; website creation and test-page reporting; an HTTP monitor against a test endpoint; and a status page showing monitor results are all pending. Also pending: PostgreSQL packaging and first initialization, migrations, complete upstream build/startup, Linux runtime native dependencies, VM installation/runtime, trusted forwarding if selected, and shutdown/persistence behavior.

The next update must distinguish artifact existence, build success, runtime startup and feature acceptance. Do not convert this checkpoint into a completion claim without corresponding evidence.
