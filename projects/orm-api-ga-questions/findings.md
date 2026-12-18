# Six ORM client API questions before 8.0: findings

Checked on `main` at f93fdd8a89 (2026-12-18). The questions come from the docs audit in prisma/web#8243 (`docs/orm-docs-audit/orm-design-questions.md`).

## The rule that decides "before 8.0"

[ADR 330](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md): no later 8.x release may break code that uses a GA package; an Early Access (EA) package may change in any release. [`levels.ts`](../../packages/0-shared/publish-surface/src/levels.ts) sets the 8.0 levels: `orm-postgres`, `orm-family-sql`, `orm-framework` and `orm-toolchain` are GA; every MongoDB, MySQL, MariaDB and SQLite package is EA.

A change that makes code which runs today throw, or stop compiling, is a break. So for a GA package, turning "silently ignored" into "refused" must land before 8.0 or wait for 9.0. Turning a refusal into working behaviour later is not a break.

## 1. `upsert()`'s `conflictOn` takes values and reads only the keys

**True.** `conflictOn` is typed `UniqueConstraintCriterion` (field-to-value, shared with `whereUnique`, `connect` and `disconnect`), and `resolveUpsertConflictColumns` reads only `Object.keys(conflictOn)` ([collection-contract.ts:805](../../packages/3-extensions/sql-orm-client/src/collection-contract.ts)). A probe test ran `upsert({ create: { email: 'a@b.com', … }, conflictOn: { email: 'someone-else@example.com' } })`: the statement holds the create values and no trace of `someone-else`. `createAll()` and `createAndCount()` already take `conflictOn` as a list of field names ([collection.ts:283](../../packages/3-extensions/sql-orm-client/src/collection.ts)).

**Recommendation: a list of field names, as `createAll()` takes.** The values have no meaning: the row is found by the `create` values. Today a user can write values that disagree with `create`, and nothing tells them. A list of names removes the question, and makes one spelling for the same option across the three create calls. The other option, keeping the object and refusing values that differ from `create`, keeps an argument that exists only to be checked.

**Blocks 8.0: yes.** It changes a parameter type in `orm-family-sql` (GA).

**Decided with Will, 2026-12-18:** a list of field names, typed so it must be one complete unique key or the primary key. The values never had a use: the type was borrowed from `whereUnique()`, and SQL's conflict clause takes only column names (`ON CONFLICT (cols)`; MySQL's `ON DUPLICATE KEY` takes none). The same tighter type applies to `createAll()`'s `conflictOn`. MongoDB's ORM keeps its own form (`where(...).upsert(...)`), because there the filter's values do find the document.

## 2. Calls that ignore part of the collection's chain

**True.** A probe test ran each call and inspected the statement sent:

| Call | Ignores | Statement contains it? |
| --- | --- | --- |
| `where({ name: 'Bob' }).create(…)` | the filter | no |
| `where(…).createAll([…])` | the filter | no |
| `where(…).createAndCount([…])` | the filter | no |
| `orderBy(…).limit(1).offset(5).upsert(…)` | order, limit, offset | no |

`upsert()` already refuses `where()` (prisma/orm#31470, [collection.ts:2325](../../packages/3-extensions/sql-orm-client/src/collection.ts)). The create calls check only for a lock. The audit missed that a guard file for this class already exists: [`write-guards.ts`](../../packages/3-extensions/sql-orm-client/src/write-guards.ts) refuses a limit, offset, cursor or distinct before `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount`.

[ADR 259](../../docs/architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md) already states the rule: "A write refuses what it would ignore", whether a fragment added it or the chain did. The create calls and `upsert()` are the writes that don't follow it yet.

**Recommendation:** extend `write-guards.ts` with one guard for writes that create rows. `create`, `createAll`, `createAndCount` and `upsert` refuse a filter (other than an STI variant's own filter), a limit, an offset, a cursor, `distinct` and `distinctOn`, with `ORM.ARGUMENT_INVALID`. They accept an order, as `updateAll` does, because an order changes nothing about what they write. They accept `select` and `include`, which shape the returned row.

The cost: a "scoped repository" such as `const posts = db.orm.Post.with(notDeleted)` (ADR 293's soft-delete pattern) can no longer call `posts.create(…)`. The user writes `db.orm.Post.create(…)` instead. A later feature could make a scoped create apply the scope's equality filters as values, as Rails does; that turns a refusal into working behaviour, so it can come in any 8.x.

**Blocks 8.0: yes.** Each refusal makes code that runs today throw, in `orm-family-sql` (GA). The MongoDB ORM is EA and can follow later.

**Decided with Will, 2026-12-18, replacing the recommendation above:** a `where()` is honored, not refused. A filtered collection is a set of rows, so a create on it must write a row inside that set. `create`, `createAll`, `createAndCount` and `upsert` check every row they write against the collection's filter in the same statement (`INSERT … SELECT <values> WHERE <filter applied to the new values>`; for `upsert`, the inserted and the updated row), and throw when a row falls outside it. Any condition works, not only equality. The user still passes every value, including those the filter fixes; filling them in from the filter is a later convenience that only widens the types, so it can come in any 8.x. A limit, offset, cursor, `distinct` or `distinctOn` before these calls is still refused, because it says nothing about which row to write.

## 3. `outerFullJoin()` type-checks where the database can't run it

**True.** `outerFullJoin` has no capability check ([sql-builder types/shared.ts:73](../../packages/2-sql-family/4-lanes/sql-builder/src/types/shared.ts)), unlike `lateralJoin`, which is gated on `db.lateral`. MySQL and MariaDB refuse it only when the statement is rendered ([mysql sql-renderer.ts:823](../../packages/3-targets/mysql/1-mysql/2-adapter/src/core/sql-renderer.ts)). SQLite renders `FULL JOIN` and sends it, but FULL JOIN arrived in SQLite 3.39 and the minimum supported version is 3.38, so on 3.38 the database rejects it.

**Recommendation: a `db.fullJoin` capability, gating `outerFullJoin` as `db.lateral` gates `lateralJoin`.** Every PostgreSQL version's list has it; MySQL 8.4, MariaDB and SQLite 3.38 don't. SQLite can gain a 3.39 row with it later. This is the existing pattern ("the ORM interface adapts to the target"), not a new mechanism.

**Decided with Will, 2026-12-18:** a `db.fullJoin` capability, as recommended.

**Blocks 8.0: yes.** [ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) says a supported version's capability list does not change within a major version, because the profile hash covers it and every signed PostgreSQL database would have to be signed again. Gating the method also changes a GA type in `orm-family-sql`.

## 4. `db.runtime()` and `runtime.close()`

**Partly true.**

- `db.runtime()` returns a promise only on MongoDB (`Promise<MongoRuntime>`); Postgres, MySQL and SQLite return `Runtime` synchronously. True. MongoDB's runtime is built after awaiting the driver's connect.
- `runtime.close()` leaves the client looking open: true. The type `db.runtime()` returns is the SQL `Runtime`, which has `close()`. Calling it closes the driver (and the pool of a `{ url }` client), but the client's own closed flag stays unset. `db.runtime()` keeps returning the closed runtime, and later calls fail with "Runtime is closed" in place of "Postgres client is closed".

The runtime subsystem doc ("Shutdown", "Owners close through the runtime") says the owner of a runtime closes it. For a client's runtime the owner is the client. No published API takes a full `Runtime` as a parameter (checked in every `api.txt`), so nothing needs the `close()` that `db.runtime()` hands out.

**Recommendation:**
- The type `db.runtime()` returns leaves out `close()` on the Postgres, MySQL, SQLite and Supabase clients, so `db.close()` is the only way to close a client.
- MongoDB's `runtime()` becoming synchronous: worth doing for consistency (`await db.runtime()` keeps working), but not now.

**Decided with Will, 2026-12-18, replacing the recommendation above:** the runtime subsystem's queryable model already settles this. The runtime, a connection and a transaction are queryables, and each one's lifecycle belongs to whoever created it; code that only runs work takes the queryable type (`RuntimeScope` / `RuntimeQueryable`), never the lifecycle. `db.runtime()` returns the owner's type, `Runtime`, close included. It will return the queryable type instead, and `db.close()` stays the only close. This also drops `prepare()` (covered by `db.prepare()`) and `telemetry()` from it; check that nothing relies on `telemetry()` before building. Postgres before 8.0; MySQL, MariaDB, SQLite and Supabase in the same change.

**Blocks 8.0:** removing `close()` does, for Postgres: it is a GA type change, and code calling `db.runtime().close()` would stop compiling. The MongoDB change does not: every MongoDB package is EA.

## 5. `orm init` keeps npm's `"type": "commonjs"`

**True.** `ensureEsmModuleType` ([hygiene-package-scripts.ts:143](../../packages/1-framework/3-tooling/cli/src/commands/init/hygiene-package-scripts.ts)) keeps any explicit `type` and only warns, even in a project with no dependencies, where `existingProject` is false. A test pins this ("warns and skips when the user explicitly set "type": "commonjs""). [ADR 222](../../docs/architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md) says Prisma 8 is ESM-only and that `orm init` configures the project. Newer versions of npm's `init -y` write `"type": "commonjs"` as a default, so the warning fires on the standard quick start. (Not re-checked locally; the repository's shell hook blocks running that package manager.)

**Recommendation: in a project that declared no dependencies before `init`, treat `"commonjs"` as unset and set `"module"`, saying so in the output.** Such a project has no code of its own whose loading could change. A project with dependencies keeps its value and the warning.

**Blocks 8.0: no.** This is what `init` writes into a new project, not an API that existing code depends on. It can change in any 8.x. It's still worth doing before 8.0, because it is small and it fixes the first-run experience.

## 6. `MongoValue` leaves out the BSON scalars

**True.** `MongoValue` ([mongo-value values.ts:5](../../packages/2-mongo-family/1-foundation/mongo-value/src/values.ts)) is parameter references, `LiteralValue` (`string | number | boolean | null | Date`), documents and arrays. prisma/orm#31469 (merged) added `BsonScalar` and let the query builder's comparison operators take one through a cast ([field-accessor.ts:42](../../packages/2-mongo-family/5-query-builders/query-builder/src/field-accessor.ts)).

`MongoValue` appears only in `orm-family-mongo` and `orm-target-mongo`, both EA.

**Recommendation: add `BsonScalar` to `MongoValue` and delete the cast, but not as a GA blocker.**

**Blocks 8.0: no.** Under ADR 330 an EA package may change in any release. The roughly 410 break records the audit mentions are the compatibility check's record of the change; for EA packages they need recording but break no promise. Doing it in an 8.x release also keeps that churn out of the 8.0 release.

## Summary

| # | Question | Claim | Blocks 8.0 |
| --- | --- | --- | --- |
| 1 | `conflictOn` takes values it ignores | true | yes |
| 2 | create calls and `upsert` ignore parts of the chain | true | yes |
| 3 | `outerFullJoin` has no capability | true | yes |
| 4 | `runtime()` and `close()` | partly true | Postgres `close()`: yes; MongoDB sync: no |
| 5 | `init` keeps `"commonjs"` | true | no |
| 6 | `MongoValue` lacks BSON scalars | true | no |
