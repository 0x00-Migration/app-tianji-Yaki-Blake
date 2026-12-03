# Upstream patches

Keep `upstream/` at the pinned v2.1.0 commit with a clean worktree. This stage adds no patches and makes no upstream source changes.

Later stages must store each adaptation as a numbered `.patch` file here, document its purpose and order, and apply it at build time to a separate build worktree/copy under `F:\devenv`. Verify applicability with `git apply --check` before applying; do not apply patches in the upstream submodule itself. The build process must fail if a patch does not apply.

No patch application or Tianji build pipeline is implemented in stage 1. PostgreSQL packaging, upstream startup and socket forwarding remain pending runtime verification.
