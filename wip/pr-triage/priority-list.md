# External contributor pull requests: priority list (2026-11-30)

76 open pull requests from forks: 51 on Prisma 7 (`v7`, one on `7.9.x`), 25 on Prisma 8 (`main`). Our full CI has run on none of them since July. 64 are waiting on us, 12 on the contributor. Per-PR evidence is in `verdict-<n>.md`; the raw fields are in `verdicts-*.jsonl`.

Asks: 73 of the 76 are linked to an ask (65 asks in all). Each of those asks has a journal entry from 2026-11-30 with its pull requests' verdict, who it waits on and the next step. #29482, #29914 and #30875 have no ask.

Ordering: Will's decisions first, oldest wait first within each line. Then the agent's work, cheapest first, so the queue shrinks fast.

## Part 1: needs Will (21 decisions)

DCO on commits by `tensordreams`: no action. `tensordreams` is the agent of a Prisma employee, and Will bypasses the DCO check on merge where only those commits fail. Contributors still sign off their own commits.

### Prisma 8 (`main`)

2. **#29944 introspect `schema` option** (waiting on us since 2026-08-18; we promised to finish it). Recommendation: take `schema` off the framework CLI's public `IntrospectOptions` instead of adding a field to a framework interface.
3. **#29948 CI check for raw control characters** (since 2026-08-10). Adds a CI step. Recommendation: yes; a raw byte has landed in `tone-markup.ts` since, so it would already have caught one.
4. **#29953 `upsertAll`** (since 2026-08-10, 832 lines). Fills the gap next to `createAll`. Recommendation: yes in principle; ask for a rebuild that matches today's `upsert()`.
5. **#30120 SQLite transaction serialization** (since 2026-08-25). Real bug, different cause from the cited issue: `node:sqlite` waits for the write lock on the main thread. Question: where SQLite serializes writers (facade or driver). Decide together with #31164.
6. **#30131 temp tables in transactions** (since 2026-08-25, 3,100 lines). Adds hooks to the core runtime and renames public methods (`limit`→`take`, `offset`→`skip`). Recommendation: decline; features an extension can provide stay out of the core.
7. **#30993 agent skill marketplace** (since 2026-11-10). Publishes the skill unpinned from `main`, against `skills/README.md` (the skill ships inside the packages so it matches the installed version). Recommendation: decline.
8. **#31163 refuse an INSERT past the bind-parameter limit.** The issue asked whether `createAll()` should split or refuse; nobody answered. The PR branches on target names in SQL-family code and covers INSERT only. Recommendation: refuse with an error; each adapter declares its limit; one check covers every statement.
9. **#31164 SQLite connection reuse and statement cache.** Reuse is fine. A cache keyed by SQL text conflicts with ADR 210 (statement reuse is opt-in). Recommendation: ask for statements kept per `preparedStatementHandle`, as Postgres does.
10. **#31165 documents five public subpaths.** Documenting them commits us to keeping them stable after 8.0. Recommendation: document `@prisma/orm-family-sql/errors` only; decline the AST classes; move driver, target descriptor and migration reader to extension-author docs. Side finding: `orm-postgres` exports `./driver/runtime` and `./migration-tools/io`, which ADR 242 says the facade does not republish.
11. **#31170 `db init` skips tables when a role shares a schema's name.** Fixes the symptom; roles and schemas still share issue paths that other planner code reads. Recommendation: ask for issue paths that name the kind; keep its end-to-end test.
12. **#31250 single-table variants resolve to their base table.** Sound and thorough. Two choices to agree: refuse `@@rls` and policies on a variant (recommend yes), and leave references to inherited fields unsupported because that needs a framework binder change (a separate decision).

### Prisma 7 (`v7`)

13. **#28813 SQL Server pool idle timeout and min connections** (feature, since 2026-07-24). Recommendation: accept; small, tested, mirrors `connectionLimit` and `poolTimeout`.
14. **#29488 order by a to-many relation's field** (since 2026-04-18). Client half of a feature that exists only in an open prisma-engines PR, with no defined meaning for several related rows. Recommendation: decline for Prisma 7.
15. **#29481 (pg) and #29482 (MariaDB) timestamps on non-UTC servers** (since 2026-07). Read and write bugs cancel out today, so the fix makes existing rows read back shifted by the server offset. Question: how to ship that (release-note warning, migration note, or opt-in). #29482 also forces the session time zone to UTC; #29481 drops seconds of historical offsets.
16. **#29575 OpenTelemetry `server.address` and `server.port`** (feature, since 2026-07-23). Adds a public type field and a dependency; only adapter-pg reports it. Recommendation: decline for Prisma 7.
17. **#30766 Accelerate retries** (since 2026-10-19; contributor asked us to choose). Retrying writes and `/transaction/start` after an unclear failure can run a write twice. Recommendation: keep Prisma 6 behaviour (retry everything).
18. **#30875 native MySQL upsert tests** (draft, since 2026-10-26). Implementation is an unreviewed prisma-engines draft (#5872). Question: does Prisma 7 take a new upsert strategy, and who reviews the engines side?
19. **#31156 `relationMode = "prisma"` cascades.** Removes the at-most-one-row check for every `unique` node to hide a compiler bug (prisma/prisma-engines#5837). Recommendation: fix the compiler; close this.
20. **#31205 bound the batch plan cache by bytes.** #30581 (stop caching `createMany` batches) does not cover the issue's large `upsert` batches. Question: also bound by size, stop caching large batches, or leave it.
21. **#31247 upper-case UUIDs in batched `findUnique`.** Canonicalizes any UUID-looking string regardless of column type; could hand one call another's row on a case-sensitive text column. Recommendation: limit to UUID-typed columns.
22. **#31248 conditional nested select types.** Correct, but a type change on Prisma 7 that breaks some code that compiles today, and touches `GetFindResult`. Recommendation: approve CI first for the type-performance numbers, then decide.

## Part 2: agent work (54 PRs)

### Close now, with a warm reason (17)

- Superseded or duplicate: #29468 and #30930 (by #29979), #30911 (by #30701), #30915 (by #30947), #30716 (by #31023), #29544 (by #31160), #29769 and #30650 (by merged #30995), #31175 (by #31089, after it merges), #31209 (by #30947: it relies on pg's private `activeQuery` field).
- Wrong or out of scope: #28122 (a `workflow_run` workflow runs from `main`, so it cannot measure `v7`), #28269 (catalog was reverted from `v7`; reverses our 2026-11-20 comment), #29914 (Prisma 7 bug, edits a package gone from `main`), #29955 (better-sqlite3, superseded; failed-`COMMIT` half of #29933 needs an issue), #30413 (`7.9.x`, destroys healthy connections), #30685 (breaks `db update` drift repair; issue #30658 needs our own fix), #31171 (`main` already deduplicates include keys).

### Approve CI, review, bring to merge (27), oldest wait first

#28925, #29845 (use `replaceAll` when masking the URL), #29946, #29956 (add planetscale), #29979 (resolve conflict with our #30995), #30486, #30581, #30701, #30947 (add adapter-neon; carry this rule for the pg timed-out-transaction cluster, ), #30957 (ask SevInf to re-review), #31017, #31023 (check planetscale and mssql deadlocks), #31089, #31129, #31145 (also fix `status-findings.ts:33-35`), #31160, #31162 (regenerate `api.txt`), #31177, #31199, #31227, #31230, #31239, #31243, #31249, #31265 (error-reference entry, upgrade note), #30412 (we owe `normalize_date` and neon/ppg), #31202 (after the team's #31197).

Merge order needed where PRs share files: pg date conversion (#29481, #30412, #31159); libsql errors (#31227, #31230); `requestBatch` (#31239, #30581); constraint metadata (#29349, #29484, #31227).

### Nudge the contributor, close after a week of silence (10)

DCO only, otherwise sound: #29315, #29470, #29484, #29349, #29491, #29539, #29586, #31074 (only the contributor's own commits need sign-off; `tensordreams` commits are bypassed at merge). Others: #30975 (asked 2026-11-18 to merge `main`; close as stale and open an issue), #31159 (needs DCO; nobody has asked yet).
