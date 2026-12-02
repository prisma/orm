# #29468 fix(adapter-pg): serialize queries within a transaction (v7, matingathani)

**What it changes.** Adds an `async-mutex` to `PgTransaction` so a transaction's queries on its single `pg` client run one at a time, which stops `pg`'s "client is already executing a query" deprecation warning (a hard error in `pg@9`).

**Safety (step 0).** `adapter-pg` source, a test, `package.json` and the lockfile. The lockfile hunk only adds `async-mutex@0.5.0` to the `adapter-pg` importer; the package entry already exists from other adapters. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issue #29407 is open and filed by someone else; more reports on #29979 and in this thread.
2. Bug in current source: `PgTransaction.performIO` at `packages/adapter-pg/src/pg.ts:147-160` on `v7` passes concurrent calls straight to one `pg.PoolClient`.
3. Right layer: only partly. `aqrln` (admin) asked on 2026-07-28 to move the serialization into the base `PgQueryable`, because any single `pg` client has this limit, not only a transaction. The contributor has not responded.
4. Tests for serialization and lock release on error were added by `tensordreams`. Not executed; CI green on 2026-07-27 except `🧪 / Lint`.

**Overlap.** #29979 (gadcam) does exactly what `aqrln` asked: serialization in `PgQueryable`, the pool path left parallel, no new dependency, signed-off commits, and it credits this PR. #30930 (praveen-kumary) is a later third attempt at the same thing. #29979 is the one to take forward; whoever reviews it should also check `adapter-neon`'s transaction client, which has the same single-connection shape.

**Mechanics.** Conflicts with `v7`. No commit signed off. No DCO request was sent here.

**Wait.** Our admin's review on 2026-07-28 was the last word; four months without a reply.

**Verdict: Close** as superseded by #29979, with credit.

**Draft reply**

> Thank you for finding this and for the first fix, and sorry for the slow reviews. @aqrln asked for the lock to live in the base `PgQueryable`, and #29979 now does that, building on your work and crediting you. To keep one fix under review, we are closing this one in its favour. Thank you again.
