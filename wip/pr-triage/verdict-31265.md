# #31265 fix(postgres): bound migration table lock waits

Author: IMRANDIL. Base: `main`. Opened 2026-11-29. No reply from the team yet.

## What it changes

After the Postgres migration runner holds its marker lock, it sets `lock_timeout` to 5 seconds for the rest of its transaction, unless the session already has a value that did not come from the server default. A lock timeout (SQLSTATE `55P03`) in an operation, a precheck or postcheck, the commit, or the control-table setup becomes a new `MIGRATION.LOCK_TIMEOUT` failure that names the operation, step and table, with the database unchanged.

## Evidence

- **Issue real, open, matching.** #31182, opened by `wmadden-electric` (team) 2026-11-23, open, after a 20-minute deploy outage. It proposes exactly this: 5 s default set after the marker lock, keep a value the session already has, its own error code with the advice to rerun, cover prechecks, postchecks and control-table setup, and exclude `55P03` from `failedTypeChangeOf`.
- **Bug in current source.** `packages/3-targets/postgres/1-target/src/core/migrations/runner.ts` on `main` sets `lc_monetary` and takes the marker lock but never sets `lock_timeout`.
- **Right layer.** Yes, the runner, inside its transaction (`set_config(..., true)`), after the marker lock, so replicas still wait for one another on the marker lock as the issue wants.
- **What the PR covers.** Operations, check steps, the execute and commit catch blocks, and `55P03` is checked before `failedTypeChangeOf` in the operation catch. The policy-check path also sets the timeout after its own `acquireLock`.
- **Missing.**
  - `MIGRATION.LOCK_TIMEOUT` is a new error code with no entry in `docs/reference/error-reference.md`; the error-reference and error-code compatibility checks in CI will likely fail.
  - No skill update and no upgrade fragment, although the PR body itself has an upgrade note: migrations that today succeed only by waiting more than 5 s will now fail.
  - The real-Postgres test runs only when `PRISMA_REAL_POSTGRES_LOCK_TEST_URL` is set, so CI will not run it. The PGlite tests mock the error.
  - The test table name embeds the issue number (`prisma_31182_lock_timeout_…`); the repo rule `no-transient-project-ids-in-code.mdc` asks for none.
- **Step 6.** MySQL has the same gap (`lock_wait_timeout` defaults to a year); the issue scopes that as its own issue, so it is not required here.
- **Safety.** Runner code and tests. The sweep's `process.env` hit only reads an optional test URL.
- **Direction.** Aligned: the manifesto value "safe to delegate", and the design is the issue's.

## Verdict: Approve CI and review

The design matches the issue. It needs the error-reference entry, a skill note and an upgrade fragment before it can merge; an agent can ask for them or add them.

## Draft reply

Thank you, this follows the issue's proposal closely, including keeping the marker lock's wait unbounded. Before we merge, three things: `MIGRATION.LOCK_TIMEOUT` needs an entry in `docs/reference/error-reference.md`; the 5-second default changes behaviour for migrations that wait longer today, so please add an upgrade fragment under `upgrade-instructions/pending/` and a line in the `prisma-8` skill's migration guide; and the real-Postgres test only runs when its environment variable is set, so a PGlite or docker-backed version that CI runs would help, if one is possible. Small one: please leave the issue number out of the test table name.
