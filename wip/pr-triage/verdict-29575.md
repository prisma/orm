# #29575 feat: Added server.address and server.port otel attributes

Base `v7`, author `jsumners-nr`, opened 2026-05-21. Commits by the author and `tensordreams`, none signed off.

**What it changes.** Adds optional `serverAddress` and `serverPort` to the public `ConnectionInfo` type in `@prisma/driver-adapter-utils`. `adapter-pg` fills them from the pool config or by parsing the connection string with a new direct dependency, `pg-connection-string`. The runtime adds them to `db_query` spans as the OpenTelemetry attributes `server.address` and `server.port`. Unit tests and a change to the tracing functional test.

**Safety.** `packages/adapter-pg/package.json` adds a dependency, and `pnpm-lock.yaml` changes. The lockfile entries point to the registry, with integrity hashes. No install hooks, no network calls in tests (`pg.Pool` does not connect until a query runs). Nothing addressed to a reviewer.

**Scope.** This is a feature on Prisma 7, not a fix. `docs/oss/versioning.md` and ADR 295 (amended 2026-10-23) allow a community feature on Prisma 7 if it fits Prisma 7's design and a maintainer decides it does. No maintainer has said so on this PR. `tensordreams` fixed CI on it in July, but that is not a decision on direction.

**Gaps if we want it.**
- Only `adapter-pg` reports the attributes. neon, ppg, mariadb, mssql, better-sqlite3, libsql, d1 and planetscale do not, so spans differ by adapter.
- It adds a field to a published public type and a dependency to a maintenance line.
- The lockfile diff is stale: `v7` now has `pg-connection-string` 2.7.0 and 2.9.1, so it must be regenerated.
- Sign-off is missing on every commit, including two of ours.
- The author said they asked an AI to write it, could not run it, and that we may close it and do it differently.

**Verdict: Blocked on us.** It needs a maintainer decision on whether Prisma 7 takes this feature. Waiting on us since 2026-07-23.

**My recommendation:** it is small and follows the semantic conventions the spans already use (`db.system.name`, `db.query.text`). But it covers one adapter of nine and adds public surface to a maintenance line. I would decline it for Prisma 7 unless someone wants it on every adapter.

**Draft reply (if declined):**
> Thank you for this, and sorry it sat so long. Prisma 7 is in maintenance now, and we've decided not to add new span attributes there, partly because only the pg adapter could report them. If you'd like these attributes in Prisma 8, please open an issue on `main` and we'll look at how they'd fit there.
