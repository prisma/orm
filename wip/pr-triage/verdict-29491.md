# #29491 fix(adapter-mssql): surface socket errors as typed MappedError instead of throwing raw (v7, matingathani)

**What it changes.** The SQL Server adapter maps socket errors (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, and `mssql`'s own `ESOCKET`) to typed Prisma errors (P1001 and friends), and wraps the pool's `connect()` so a connection failure reaches the user as a Prisma error, not a raw one. Adds unit tests and an end-to-end test against `localhost:1`.

**Safety (step 0).** Adapter source, unit tests, and a new e2e project. I read the e2e `package.json` and `_steps.ts`: they follow the existing e2e pattern (local tarballs under `/tmp`, `mssql@12.2.0` from the registry, `pnpm install`, `prisma generate`, `jest`). No hooks. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. No linked issue; a process gap only.
2. Bug in current source: `packages/adapter-mssql/src/errors.ts:3-13` on `v7` only maps errors with a numeric `number`, and rethrows everything else raw. `mssql.ts` `connect()` awaits `pool.connect()` unwrapped.
3. Right layer: yes, the same place `adapter-pg` handles its socket errors.
4. Tests: unit tests per code and the e2e `adapter-mssql-socket-error` fail without the change. CI on 2026-07-24/27: `🧪 / Lint` and `Client E2E (shard 3/3)` failed. The e2e failure may be this new test; the logs have likely expired, so it needs a fresh run.

**Weak points.**
- `ESOCKET` is mapped to `DatabaseNotReachable` in every case, but `mssql` also uses `ESOCKET` when an open connection drops mid-session, which should be `ConnectionClosed`.
- `mssql`'s own codes for a connection timeout and a closed connection (`ETIMEOUT`, `ECONNCLOSED`) are not mapped; only Node's `ETIMEDOUT` is.

**Step 6.** On `v7`, no adapter apart from `adapter-pg` maps socket errors (`neon`, `libsql`, `mariadb`, `planetscale`, `ppg` have no such mapping). The sibling PRs #29489 (neon) and #29490 (libsql) were closed on 2026-07-21, the neon one because its driver reports a WebSocket error instead. Not a reason to hold this one.

**Mechanics.** Conflicts with `v7`. No commit signed off; one non-merge commit (`945c2db5`) is by `tensordreams` and needs his own sign-off. #31227 also edits `adapter-mssql/src/errors.ts`.

**Wait.** On 2026-11-19 our team account asked for DCO sign-off; eleven days without a reply.

**Verdict: Blocked on contributor** — DCO sign-off. After it, the team should split `ESOCKET` by cause, add `ETIMEOUT` and `ECONNCLOSED`, and check the e2e job.

**Draft reply**

> Hi @matingathani, a gentle reminder on the DCO sign-off (`git rebase --signoff origin/v7`, then force-push). After that we will resolve the conflict with `v7` and tidy up two cases: an `ESOCKET` from a connection that dropped mid-session, and `mssql`'s own `ETIMEOUT` and `ECONNCLOSED` codes.
