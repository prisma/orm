# Plan: Prisma 8 GA

**Goal:** ship Prisma 8 GA. How the release goes out is in [rollout-8.0.md](rollout-8.0.md).

This page lists the projects in priority order, by stream. Work the streams in parallel. Inside a stream, work from the top. The reasons behind each decision are in [decisions.md](decisions.md).

**GA column:** **Must** means GA does not ship without it. **Aim** means wanted at GA, but it can ship just after. **Later** means after GA. **Not decided** means Will has not placed it yet. A project that has started is Must, whatever it was placed as before (Will, 2026-10-16).

**Owner column:** who answers for the row. Streams 1, 2 and 5 are Will's and streams 3 and 4 are Serhii's, except where a row says otherwise (Will, 2026-10-07).

**Progress column:** one symbol, then done/total where the row has countable units. ✅ done · 🟡 code done, waiting on review or docs · 🔄 in progress · ⏳ not started · ❓ needs a decision from Will. The units are the slices, pull requests, tickets or items the Status column names; a row with no units yet has no count.

States were last checked against GitHub on 2026-12-19 by esmeralda-68. npm's `latest` names the ORM `8.0.0-rc.29`, Composer `0.45.0` and `prisma` `8.0.0-rc.45` (moved 2026-12-17), which carries Studio 0.39.0. Merged since rc.29, such as prisma/orm#31464, is on main only.

## How far from GA

Counts the projects marked Must in each stream. A project counts as done only when every part of it has merged. Recount on every refresh.

| Stream | Done | Bar | In progress | Not started |
| --- | --- | --- | --- | --- |
| Foundations and breaking changes | 8 of 8 (100%) | `██████████` | 0 | 0 |
| Upgrade path from Prisma 7 | 7 of 7 (100%) | `██████████` | 0 | 0 |
| Editor and tools | 4 of 4 (100%) | `██████████` | 0 | 0 |
| Query features | 12 of 12 (100%) | `██████████` | 0 | 0 |
| Docs and the new user's first hour | 9 of 9 (100%) | `██████████` | 0 | 0 |
| Work found along the way | 14 of 22 (64%) | `██████░░░░` | 6 | 2 |
| Compatibility policy | 8 of 8 (100%) | `██████████` | 0 | 0 |
| **All streams** | **62 of 70 (89%)** | `█████████░` | **6** | **2** |

## Stream 1: Foundations and breaking changes

**GA readiness:** 8 of 8 Must projects done (100%). 0 in progress, 0 not started.

GA is the last chance to make breaking changes, so this stream decides the date.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 6/6 | Finish ADR 254: data types own column types | Must | Will | Done 2026-10-20. |  |
| 2 | ✅ 2/2 | One CLI and one config file | Must | Will | Done 2026-10-08 |  |
| 3 | ✅ 6/6 | Early MySQL attempt, to find shared code that assumes PostgreSQL | Must | Will | Done 2026-11-20. |  |
| 4 | ✅ 6/6 | SQL expression literals | Must | Will | Done 2026-10-12 |  |
| 5 | ✅ 5/5 | PSL mixins, then remove field presets; generated values become `@onCreate` and `@onUpdate`, and type aliases become an authoring shorthand | Must | Serhii (mixins), Will (TML-3607) | Done 2026-10-27. |  |
| 6 | ✅ 1/1 | Remove `@noCheck` and `.noCheck()` | Must | Will | Done 2026-10-16 |  |
| 7 | ✅ 7/7 | Migration statements: the planner refuses data loss, the user states renames, deletes, conversions and backfills | Must | Will | Built. The close-out is not done. A follow-up, prisma/orm#31295, waits for review. |  |
| 8 | ✅ 4/4 | Client surfaces: a client takes a typed contract value, custom collections on every client and transaction | Must | Will | Done 2026-10-21. |  |

## Stream 2: Upgrade path from Prisma 7

**GA readiness:** 7 of 7 Must projects done (100%). 0 in progress, 0 not started.

Test: an existing Prisma 7 database can be signed by Prisma 8.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 9/9 | Close every urgent and high issue in the Prisma 7 contract source | Must | Will | Done 2026-10-29. |  |
| 2 | ✅ 7/7 | Prisma 8 owns migrations in a Prisma 7 project that still reads `schema.prisma` | Must | Will | Done 2026-10-29. |  |
| 3 | ✅ 7/7 | Storage a model does not map: a table may hold columns its model does not map, and a table may have no model | Must | Will | Done 2026-10-13. |  |
| 4 | ✅ | Upgrade guide rewrite | Must | Will | Done 2026-11-18. |  |
| 5 | ✅ 6/6 | Codecs for `citext`, `bit`, `varbit`, `xml`, `oid`, `money` | Must | Will | Done 2026-10-30. |  |
| 6 | ✅ 3/3 | Columns whose type has no codec | Must | Will | Done 2026-10-21. |  |
| 7 | ✅ | Adopt a Prisma 7 database without changing it: the enum membership check | Must | Will | Done. |  |
| 8 | ⏳ | Medium and low upgrade issues | Later | Will | Backlog | |
| 9 | — | `money` codec | Later | Will | Moved into row 5. |  |
| 10 | ⏳ | Views | Later | Will | Backlog | |
| 11 | ⏳ | Prisma 8 syntax for columns and tables no model maps, so `contract print` can convert a Prisma 7 schema that uses `@ignore` | Later | Will | Backlog (TML-3469). Needs a syntax design. |  |

## Stream 3: Editor and tools

**GA readiness:** 4 of 4 Must projects done (100%). 0 in progress, 0 not started.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 5/5 | Emulator controls in the `prisma` CLI: start, stop, list, reset | Must, urgent | Will | Done 2026-10-21. Reset was not built. | Decide whether a reset command is still needed |
| 1b | ✅ | A Prisma Studio command in the `prisma` CLI | Must | Serhii | Done 2026-12-08, in `prisma@8.0.0-rc.42`. | Check the docs no longer tell Prisma 8 users to run Studio from Prisma 7 |
| 2 | 🔄 2/3 | VS Code extension: go-to-definition, multi-file PSL, emulator controls | Later | Serhii | Go-to-definition and multi-file PSL are done. Emulator controls are not started; no ticket. |  |
| 2b | ⏳ | VS Code extension: the language server watches schema files itself, without notifications from the editor (prisma/orm#30535) | Later | Serhii | The PR is approved but has merge conflicts with main, and hasn't changed since 2026-10-16. |  |
| 3 | ⏳ | Make the extension's handling of local and remote Prisma Postgres match the CLI and its emulators | Later | Serhii | Not started |  |
| 4 | ✅ 1/1 | Multi-file PSL | Must | Serhii | Done 2026-09-30 | |
| 5 | ✅ 1/1 | Several `types` blocks in a schema, so type aliases can sit beside the models that use them | Must | Serhii | Done 2026-10-16. |  |

## Stream 4: Query features

**GA readiness:** 12 of 12 Must projects done (100%). 0 in progress, 0 not started.

Everything here is additive, so nothing here can block a breaking change.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 2/2 | Transaction options: isolation levels and timeouts | Must | Serhii | Done 2026-11-13. |  |
| 1b | ✅ 7/7 | Nested transactions | Must | Serhii | Done 2026-11-20. |  |
| 2 | ✅ 10/13 | Nested writes on relations: `update`, `delete`, `upsert`, `set`, `connectOrCreate` | Must | Serhii | Done for GA. Three slices continue after GA: nested `upsert`, read-back reuse, and returning the matched rows. prisma/orm#31368 (deprecated `update()` and `delete()` aliases) is approved and not merged. |  |
| 3 | ✅ 1/1 | Design the replacement for `omit` | Must (design only) | Will | Design done (Will, 2026-10-07) |  |
| 4 | ✅ 6/13 | Expressions in updates (what `increment` and `decrement` did in Prisma 7) | Must (started) | Serhii | Done for GA. Slice 3 (prisma/orm#31404) is in review; slices 7, 8 and 10 to 13 continue after GA. |  |
| 5 | ✅ 1/1 | A query that fails when nothing matches (what `firstOrThrow` did in Prisma 7) | Must | Serhii | Done 2026-10-08. |  |
| 6 | ⏳ | JSON filters and list filters | Later | Serhii | Its PR has been stalled since July. |  |
| 7 | ✅ 5/5 | Middleware sees a tree of activities | Must | Will | Done 2026-10-20. |  |
| 8 | ✅ 4/4 | Cache middleware | Must | Will | Done 2026-10-20. |  |
| 9 | ✅ 3/3 | Row locking on a select | Must | Will | Done 2026-10-07. |  |
| 10 | ✅ 4/4 | Collection classes, query fragments and indexes | Must | Will | Done 2026-10-16. |  |
| 11 | ✅ 1/1 | `variant()` selects by discriminator value | Must | Serhii | Done 2026-10-06. |  |
| 12 | ✅ 1/1 | The Postgres driver returns every column as text | Must | Will | Done 2026-10-06. |  |


## Stream 5: Docs and the new user's first hour

**GA readiness:** 9 of 9 Must projects done (100%). 0 in progress, 0 not started.

Test: the getting-started eval passes, in few steps and with no workarounds.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 2/2 | Docs and the shipped skill stop naming `prisma-composer` | Must, urgent | Will | Done 2026-10-08 |  |
| 2 | ✅ 3/3 | Correct the query reference in the shipped skill, which promises features that do not exist | Must, urgent | Will | Done 2026-11-18. |  |
| 3 | ✅ 11/11 | Docs gaps found by the eval: 11 items, 5 high | Must | Will | Done 2026-11-30. One passage is held until Composer fixes its defects. | Restore the held schema-change passage once Composer fixes prisma/composer#467 and #470; drop the `prepare: false` advice once #471 is fixed |
| 4 | ✅ 2/2 | ORM scenario for the eval: decide the project, then build it | Must | Will | Done 2026-11-10. The docs' PostgreSQL and MongoDB quickstarts run every night. |  |
| 5 | ✅ | Docs restructure, then remove the workarounds for fixed tool defects | Must | Will | Done 2026-11-28. |  |
| 6 | ✅ | Document that cursor pagination starts after the cursor row | Aim | Will | Done 2026-11-18. |  |
| 7 | 🔄 6/7 | Update the records that contradict the code | Aim | Will | One record is left: the failing-test records, which don't match the `test.fails` markers. The SQL builder's `STATUS.md` was deleted in prisma/orm#31489 (2026-12-18); its gaps are Linear tickets. | Make the failing-test records match the `test.fails` markers |
| 8 | ⏳ | The Supabase page of the Prisma ORM 8 docs | Later | Will | Waits on Ankur's draft, prisma/web#8131. Supabase is Early Access at 8.0. |  |
| 9 | ⏳ | Example repositories in prisma/prisma-examples, one folder per starting state, with their versions bumped in each docs sync | Later | Will | The shape is decided. No PR. |  |
| 10 | ✅ 3/3 | Fix the Prisma tool defects that the docs work around. A fixed list, set 2026-12-18 by balto-40: each item gives a reader who follows the 8.0 docs broken code or a wrong result. New findings go to Linear, not to this list | Must (started) | Will | Done 2026-12-18. The ORM fixes merged (prisma/orm#31490, #31271) and the docs dropped their workarounds (prisma/web#9188, #9189). Follow-ups for after 8.0 are in Linear: TML-4223, TML-4225 (six Next.js deploy pages), TML-4226 and TML-4227. |  |
| 11 | ✅ | The docs say what an application installs now that it lists the platform packages. Since prisma/orm#31204 an application's `package.json` lists the package for its database and each platform package that one is built from, so that it has one copy of each; `prisma orm init` writes those lines. Every page with an install step or a `package.json` sample is affected: the install step, the quick start and the upgrade guide from Prisma 7 | Must | Will | Done 2026-12-03. Two tool problems it found are still open: an Early Access app pinned to 8.0 with a tilde breaks once `prisma@latest` is 8.1, and `orm init` may no longer add `"type": "module"`. |  |
| 12 | ✅ | The docs name each database's maturity level with the four level names. Today `apps/docs/content/docs/orm/supported-databases.mdx` and `supported-versions.mdx` in prisma/web call MySQL and MariaDB "early preview" and SQLite "experimental". At release 8.0 all three are Early Access, and "preview" clashes with the Preview level | Must | Will | Done 2026-11-30. |  |
| 13 | ✅ | Three ORM pages leave databases out of their lists, contradicting `supported-databases`: `orm/fundamentals/advanced-queries.mdx` and `orm/reference/index.mdx` leave MariaDB out of the SQL query builder's list, `orm/reference/index.mdx` leaves it out of the ORM client's, and `orm/migrations/applying-a-migration.mdx` leaves MySQL and MariaDB out of the databases `db migrate` runs on | Aim | Will | Done 2026-11-30. |  |
| 14 | ✅ | Remove the feature scoreboard: `scorecard.md`, the `scorecard/` folder, and the links to it in the README (twice), `CONTRIBUTING.md`, the project intent and the PR triage guide | Must | Will | Done: prisma/orm#31455 removed the scoreboard; links now point to the `prisma-8` skill. |  |

## Stream 6: Work found along the way

**GA readiness:** 14 of 22 Must projects done (64%). 6 in progress (rows 20, 22, 27, 29, 33, 35), 2 not started (rows 34, 36).

Work found after the plan was made goes here, so the first five streams keep the scope they started with (Will, 2026-10-21).

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ✅ 1/1 | Remove the `unbound` / `__unbound__` namespace alias, keeping one name | Must | Serhii | Done 2026-12-15. The namespace is `unbound` everywhere, with an upgrade script (prisma/orm#31427). |  |
| 1b | ⏳ | `contract print` writes a relation into another contract space (TML-3326), and an extension pack says how its entity kind is printed (TML-3323, needs an ADR first) | Later | Will | Backlog. |  |
| 2 | ✅ 1/1 | Shrink the generated contract files, so a PR's line count shows the change and not the regenerated `contract.d.ts` and `contract.json` | Must | Will | Done 2026-11-10. |  |
| 3 | ✅ 6/6 | Date and time usability: `DateTime`, `Date`, `Time` and `Duration` convenience types over the explicit database types; string codecs return ISO strings; a Prisma 7 `@default(now())` keeps filling the value on create | Must | Will | Done 2026-10-29. |  |
| 4 | — | Maturity per package: design the policy and document it publicly | Moved to stream 7 | Will | Moved into stream 7, row 6. |  |
| 5 | ✅ 6/6 | Database change policies: a database records whether `db update` may change it and whether a change may lose data, and the commands obey it | Must | Will | Done 2026-12-15. |  |
| 6 | ✅ 4/4 | Convenience date and time types (`DateTime`, `Date`, `Time`, `Duration`) on SQLite, MySQL and MongoDB, as PostgreSQL has them | Must | Will | Done 2026-11-11. |  |
| 7 | ✅ 2/2 | Convenience types `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean` and `Bytes` on PostgreSQL, over explicit types that take the database's names | Must | Will | Done 2026-11-20. The breaking work it left is in rows 9, 11 and 12. |  |
| 8 | ✅ | Complete or remove the `budgets` and `lints` middleware of the SQL runtime. Both check one statement at a time, so they flag any `SELECT` without a `LIMIT`, including ones the ORM client sends itself | Must | Serhii | Done 2026-12-18: removed in prisma/orm#31473 (TML-3873). |  |
| 9 | ✅ 2/2 | Decimals, dates, times and durations read as values the application can compute with, not as strings | Must (started) | Will | Done for GA. `Decimal` reads as a `BigNumber` (merged 2026-12-10, breaking). Dates, times and durations keep reading as strings by default, because the runtime needs a global `Temporal`, which Node 26, Bun 1.3 and Deno 2.6 lack, and a JavaScript `Date` is often the wrong type. An application that wants `Date` or `Temporal` values chooses the existing codecs for them. Decided by Will, 2026-12-21. |  |
| 10 | ✅ 4/4 | Capabilities by database version: the contract states the database version and the connection capabilities it requires, the target declares what each version provides, a database is signed only if it provides what the contract requires, and the client checks its stack against the contract | Must | Will | All parts have merged, including the docs clean-up (prisma/orm#31269) and the capabilities block in a Prisma schema (prisma/orm#31447, 2026-12-16) and the warning when a contract leaves out its driver's capabilities (prisma/orm#31471, 2026-12-17). Done for GA 2026-12-17. After GA: a way to quiet that warning, MongoDB, and the project's close-out. Removing the release-candidate stopgap is rollout item 31. prisma/orm#31483 (merged 2026-12-18) is in no release yet; checking it on the GA release candidate is rollout item S2. |  |
| 11 | ⏳ | `Json` fields store a value as `JSON.stringify` would, on every database: a `Date` becomes text, an `undefined` member is dropped, `NaN` becomes `null`. PostgreSQL and SQLite already do this; MySQL, MariaDB and MongoDB refuse such a value, and change to match | Later | Will | Decided with Will on 2026-12-21: follow `JSON.stringify`, as node-postgres, Drizzle, Kysely, TypeORM and Prisma 7 do, so PostgreSQL does not change. The databases that change are Early Access at 8.0, and they change from refusing to accepting, so this can ship in any 8.x. TML-3778 | Make MySQL, MariaDB and MongoDB store `Json` values as `JSON.stringify` would |
| 12 | ✅ | Remove the deprecated type names before GA: PostgreSQL's `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit`, MongoDB's `Int64`, SQLite's `BigIntNumber` and `sql.String` | Must | Will | Done 2026-12-17 (prisma/orm#31474). |  |
| 13 | ✅ | Querying other contract spaces: two bug fixes. Type a relation into another contract space as `never` in the TypeScript builder, and refuse at run time to follow one (today it can read the application's own table of the same name and return the wrong rows) | Later | Will | faust-64 found on 2026-12-18 that neither must land before 8.0: the run-time fix turns wrong data into an error, which is a bug fix allowed in any 8.x, and the type fix only stops code that always fails at run time. The run-time fix is still worth doing soon, because it returns wrong data. A draft design for the feature is on branch `design/cross-space-queries`; it is not agreed. Done 2026-12-18: both fixes merged in prisma/orm#31497. |  |
| 13b | ⏳ | Querying other contract spaces: an application's queries reach the models of another space, such as an extension pack's | Later | Will | Designed (same design as row 13); not built. |  |
| 14 | ⏳ | A time limit on each wait for a table lock while migrations run on PostgreSQL. Today the runner waits with no limit, so a migration blocked by a long query blocks every query on that table behind it. It can ship in any 8.x: off by default first, or on after a release that warns | Later | Will | Not started by us. The design is in issue prisma/orm#31182. An outside contributor's PR, prisma/orm#31265, implements it and needs review. | Review prisma/orm#31265 against the design |
| 14b | ⏳ | The rest of safe migrations on large tables: a migration states which groups of its operations run in a transaction (so `CREATE INDEX CONCURRENTLY` is possible), operations that take the low-lock form of a change, and table size estimates given at plan time | Later | Will | Not started. |  |
| 15 | ⏳ | Finish renaming "extension pack" to "extension" in the docs, the code and the docs site | Later | Will | Not started. |  |
| 16 | ⏳ | Report a `contract.json` that is out of date with the source it was emitted from. `contract.json` is emitted from the contract source (a Prisma schema file or a TypeScript `defineContract`). If the source changes, or the installed Prisma release changes what emitting produces, and nobody emits again, then the client, signing and the command-line tool all work from the old file, and each reports a symptom of that as if it were the real problem. Example: the client's capabilities warning names a capability an earlier release wrote into `contract.json`, and the user looks for it in a source that no longer lists it. This is one problem whatever made the file stale, so it gets its own detection, and individual messages do not try to diagnose it | Later | Will | Not started. No design, no ticket. |  |
| 17 | ✅ | The client's default logger writes to the console. Today, when an application passes no `log`, the SQL runtime (`noopLog` in `packages/2-sql-family/5-runtime/src/sql-runtime.ts`) and the MongoDB runtime (`packages/2-mongo-family/7-runtime/src/mongo-runtime.ts`) drop every message. So with `postgres({ contract, url })` these are silent: a database never signed, a database signed for another contract, a signature that cannot be read (added by prisma/orm#31198), a connection that lacks a capability the contract requires (added by prisma/orm#31218), and the lint and budget middleware warnings. For the signature warnings, silence is the only report a running application gives that it is pointed at the wrong database | Must | Will | Done 2026-11-28. With no `log`, warnings and errors go to standard error. |  |
| 18 | ✅ | A project chooses the schema an extension pack's PostgreSQL extension is installed in. Today a pack (pgvector, PostGIS, citext, ParadeDB) declares its extension in the `unbound` namespace and its migration runs `CREATE EXTENSION IF NOT EXISTS "<name>"` with no `WITH SCHEMA` (for example `packages/3-extensions/citext/migrations/20261106T1401_install_citext_on_search_path/ops.json`), so PostgreSQL puts it in the connection's current schema. That is often not the one the user expects: PostgreSQL's default search path, `"$user", public`, puts a schema named after the connecting role first. The project has no way to choose | Must | Will | Done 2026-12-18 (morgoth-84). The application declares every PostgreSQL extension, in the schema it chooses; pgvector, PostGIS, citext and ParadeDB carry no contract space; commands remove the contract signatures of extensions a project no longer has; an extension in the unbound namespace is refused in Prisma's schema `prisma`. prisma/orm#31495, prisma/orm-extension-paradedb#21, close-out prisma/orm#31502. Follow-ups TML-4228, TML-4229, TML-4230. |
| 20 | 🔄 | Measure how long TypeScript takes to check a Prisma 8 project with a large schema, before the types are frozen at 8.0. Prisma 8's types lean on conditional types, which can make type checking slow on large schemas, and a fix that changes a public type is breaking after 8.0. Today nothing measures it: prisma/type-benchmarks (attest, with CI on instantiation counts and `tsc` time) still tests Prisma 6.15, and prisma/orm has only one-off counts in decision records such as ADR 270. The release candidate's design asked for this before the type freeze (`projects/prisma-8-rc1/design-notes.md`) and it was never built | Must | Serhii | In progress (2026-12-17): Serhii is building the type-check benchmarks. No pull request yet. Run them also on the filter types that prisma/orm#31494 added to main on 2026-12-21 (row 27). |  |
| 21 | ✅ | Re-run the database benchmark against the current release candidate before GA. prisma/prisma-orm-benchmarks (Prisma 8, Prisma 7, Drizzle and raw `pg` over 13 HTTP endpoints under k6) is pinned to `@prisma/orm-postgres` `8.0.0-rc.8` and was last run on 2026-08-31; it runs by hand and has no CI. A runtime slowdown can be fixed in any 8.x, so GA needs only a check that nothing has slowed since August | Must | Serhii | Done 2026-12-21 (Serhii). Runs on Prisma Compute and Prisma Postgres gave no usable numbers, because every app hit its limit before the ORMs differed, so he ran it on his laptop. Nothing has slowed since August: Prisma 8 and raw `pg` got closer, as did Prisma 7 and Prisma 8, within noise. The bundle is twice the size it was at the blog post, mostly from new features; about 40 KB was an accident, since fixed on main. Numbers in prisma/benchmarks-site#25 |  |
| 22 | 🔄 3/4 | Indexes keep their sort order (`DESC`, `NULLS FIRST`/`LAST`). An index in the SQL contract is only a list of columns, so `contract infer` drops `DESC`, `db sign` accepts a database whose index order differs, and recreating the index from the contract makes it ascending with no warning. Needs sort order in the contract, PSL (`@@index([createdAt(sort: Desc)])`), TypeScript authoring, PostgreSQL and MySQL introspection, comparison and DDL, and the storage hash | Must | Serhii | Slices 1, 2 and the Prisma 7 import have merged: the contract, PSL and PostgreSQL carry `DESC` and `NULLS` ordering (prisma/orm#31444), MySQL, MariaDB and SQLite create and verify `DESC` columns (prisma/orm#31476), and a Prisma 7 index field with `sort:` imports with its direction (prisma/orm#31475). Slice 3, TypeScript `sort()` and the refusals at emit, is prisma/orm#31506: open, CI failing, no review yet. Adding it after 8.0 would make `db verify` start rejecting databases it accepts today | Get prisma/orm#31506 green, reviewed and merged |
| 23 | ✅ | Audit and clean up old Drive projects, `gotchas.md`, `deferred.md` and similar files across the repository: close or delete finished projects, and turn open items into tickets or drop them | Must | Will | Done 2026-12-18 in prisma/orm#31487: 43 project folders deleted, decisions moved into ADRs, open items filed as Linear tickets. prisma/orm#31489 (merged 2026-12-18) deleted the remaining lists (`gotchas.md`, the Drive findings logs, the SQL builder's `STATUS.md`); open items live only in Linear. |  |
| 24 | — | A value for the database's current time, such as `fns.now()`, usable wherever a value is written (client, query builder, migration backfills); each adapter writes its own SQL. Today a PostgreSQL backfill that touches an `@onUpdate(now())` field stamps rows with the time the migration was compiled, and each recompile changes the migration's hash. `@onUpdate(now())` keeps using the application's clock | Later | Serhii | Dropped until further notice (Serhii, 2026-12-21). The result has to fit several codecs, which needs overloads on the return type that we can't express yet. `fns.now().returns(<codec>)` would add little over `fns.raw` with `NOW` and `.returns(<codec>)`, which already works. |  |
| 26 | ✅ | The Supabase extension's admin client, `db.asServiceRole().supabase`, may not be able to read the `auth` tables on a real Supabase project. ADR 237 says `service_role` has privileges on `auth`; the shipped skill (`skills/prisma-8/references/supabase.md`) says it has none and tells users to run `GRANT` statements that, by Supabase's own troubleshooting page, change nothing when run as `postgres`. It also asks users to change grants by hand | Later | Will | Confirmed on a live Supabase project on 2026-12-18: `service_role` has no rights on `auth.users` or `auth.sessions`, and the admin client failed with "permission denied". prisma/orm#31486 makes `.supabase` run as the login role with no API change, and corrects ADR 237, the README and the skill; merged 2026-12-18. It changes behaviour for an app that logs in as a custom role and granted `service_role` access to `auth`. Supabase is Early Access at 8.0. |  |
| 27 | 🟡 6/6 | A bulk write whose filter has only `undefined` values changes every row: on SQL, `where({ id: undefined }).deleteAll()` compiles and deletes the whole table. Prisma 7 had `strictUndefinedChecks` for this. Fixing it after 8.0 changes which code compiles or what it does, so it is a breaking change | Must | Will | Code done in both ORMs: a filter value that may be `undefined` is refused at compile time and at run time, an optional filter is written `.with((q) => status !== undefined && q.where({ status }))` or `.with(optionalFilters({ status }))`, a write with no condition is refused, and changing every row is written `where(all())`. Merged 2026-12-21: prisma/orm#31494, #31517, #31518 (SQL), #31523 (`optionalFilters`), #31524 (MongoDB), #31527 (clearer messages). Close-out prisma/orm#31533 in review. Open: no release carries it yet (8.0.0-rc.29 does not; 8.0.1-dev.124 and later do); the docs page is prisma/web#9218, a draft that merges once that release is out and the error reference is regenerated from it; then re-run the opening example from the published release. Owner rhea-77. Tickets TML-3425 and TML-3909. | Cut the next release candidate, then merge prisma/web#9218 |
| 28 | ✅ 4/4 | Six ORM client API questions the docs audit found. Each changes a public type or behaviour, so after 8.0 each is a breaking change: (1) `upsert()`'s `conflictOn` takes an object of values but reads only its keys; proposal: a list of field names, as `createAll()` takes. (2) `create()`, `createAll()` and `createAndCount()` ignore a preceding `where()`, and `upsert()` ignores order, skip, take and cursor; proposal: one guard that refuses every such call, as `lock-guards.ts` does for locking. (3) `outerFullJoin()` type-checks on MySQL and SQLite, which have no FULL JOIN, then throws; proposal: a `db.fullJoin` capability. (4) `db.runtime()` returns a promise only on MongoDB, and `runtime.close()` leaves the client looking open; proposal: `runtime()` is synchronous everywhere and its type leaves out `close()`. (5) `orm init` keeps the `"type": "commonjs"` that `npm init -y` writes, though Prisma 8 is ESM-only; proposal: set `"module"` in a project with no prior dependencies. (6) `MongoValue` leaves out the BSON scalars (`ObjectId`, `Decimal128` and others) that the adapter sends; proposal: add them, about 410 API-break records across the MongoDB packages | Must | Will | Not started. Handed over 2026-12-18 by balto-40 from the docs audit; details and code references in `docs/orm-docs-audit/orm-design-questions.md` on prisma/web branch `docs/orm8-docs-audit-design` (draft prisma/web#8243), sections "ORM client" and "MongoDB". Checked against the code on 2026-12-18 by session `orm-api-questions` (queequeg-52): all six claims hold, (4) only partly. Four must land before 8.0, because they change GA packages: (1) `conflictOn` as a list of field names; (2) one guard refusing `create`, `createAll`, `createAndCount` and `upsert` after a filter or pagination, as ADR 259 already requires; (3) a `db.fullJoin` capability; (4) on PostgreSQL, the type `db.runtime()` returns leaves out `close()`. Three can ship in any 8.x: the `orm init` CommonJS fix (its output is not an API), and MongoDB's synchronous `runtime()` and BSON scalars in `MongoValue` (Early Access). Findings: `projects/orm-api-ga-questions/findings.md` on the session's branch. Agreed with Will on 2026-12-18, and being built: (1) `conflictOn` takes one complete unique key or the primary key, as a list of field names, and `createAll()` takes the same type; (2) reversing the audit's proposal, `create`, `createAll`, `createAndCount` and `upsert` honour a preceding `where()`, checking each written row against it in the same statement and throwing when a row falls outside it, while limit, offset, cursor and distinct stay refused; (3) `db.fullJoin` gates `outerFullJoin()`; (4) `db.runtime()` returns the queryable type that the runtime, a connection and a transaction share, so `db.close()` is the only close. `upsert()` ignoring `where()` is already fixed (prisma/orm#31470). Question 6 may not need to land before 8.0: `MongoValue` is in the MongoDB packages, which are Early Access at 8.0, and any 8.x release may change those. |  |
| 29 | 🔄 0/9 | Make polymorphism (model variants: `@@base`, `.variant()`) production-ready on PostgreSQL. Its API is GA at 8.0 | Must | Will | Design agreed with Will; the session menelaus-48 is building it. Checking found 18 defects, among them calls that lose data: `db.Bug` reading, updating and deleting rows of every variant in the shared table, a `db.Feature` delete leaving its `Task` row behind, and an upsert through one variant overwriting another variant's row. The fix is 9 pull requests, and all must land before 8.0, because each changes what compiles or what a call does. The first, prisma/orm#31516 (refuse a custom collection class for a variant model, with the spec and plan), is open as a draft. The second, prisma/orm#31520, is open as a draft: PostgreSQL enforces required fields of variants that share a table, with a backfill for existing rows; it changes the storage hash and reserves a check constraint name, so it is breaking. They build on three open pull requests from Serhii's bot, prisma/orm#31105, #31117 and #31118; if those have not merged by 2026-12-23, menelaus-48 redoes their changes in its own pull requests, credited to their author. TML-4108 | Merge prisma/orm#31516 |
| 30 | ⏳ | A strict `Json` codec that an application can choose, which refuses a value `JSON.stringify` would change (a `Date`, `NaN`, an `undefined` member) | Later | Will | Not started. It only adds a choice, so it can ship in any 8.x. |  |
| 31 | ⏳ | Per-column operator classes on index columns (`vector_cosine_ops`, `gin_trgm_ops`, `gin__int_ops`), verified like `sort()`. Today an operator class can only be written in an `expression` index, and `db verify` compares an expression index by its name only (ADR 243), so an index recreated by hand with a different operator class passes verification and queries silently stop using it. Additive, so it can ship in any 8.x. Do not instead start comparing expression bodies after 8.0: that makes `db verify` reject databases it accepts today | Later | Will | Not started. Raised by portia-56 (Postgres extensions planning), 2026-12-21. Until then the docs say expression indexes are verified by name only. |  |
| 32 | ⏳ | PostgreSQL introspection loses an index's operator class when it is not the column type's default (pgvector `vector_cosine_ops`, pg_trgm `gin_trgm_ops`, intarray `gin__int_ops`). `contract infer` then writes `@@index([embedding], type: "hnsw", map: "…")`, which signs the existing database but cannot build a new one (hnsw and trigram fail; intarray silently gets the default `array_ops`), and a `map:` index declared with an expression never matches. Exists today for any adopted Prisma 7 or hand-made database with such an index. A bug fix, so it can ship in any 8.x, but only if `db verify` keeps accepting the column-form contracts `contract infer` already wrote; otherwise it rejects databases it accepts today and must land before 8.0 | Later | Will | Not started. Raised by portia-56 (Postgres extensions planning), 2026-12-21. Needs a change to the PostgreSQL target. |  |
| 33 | 🔄 | PostgreSQL introspection reports tables an extension owns, such as PostGIS's `spatial_ref_sys`, as ordinary tables the contract doesn't declare. So after `db init` on any PostGIS database, the next `db update` or `migration plan` against it plans `dropTable.spatial_ref_sys`, and applying it fails because PostgreSQL won't drop a table an extension owns. Fix: introspection skips relations an extension owns (`pg_depend` with `deptype = 'e'`). Fixing it after 8.0 would not break anyone, but PostGIS is GA at 8.0 and every PostGIS user hits this on day one, and the fix is small | Must | Will | In progress: marvin-76 (GA checklist code changes) built the fix on branch wmadden-electric/postgres-skip-extension-owned-tables; in review. Raised by portia-56 (Postgres extensions project), 2026-12-22. |  |
| 34 | ⏳ | When a contract declares a table an extension owns, which a Prisma 7 project gets for PostGIS's `spatial_ref_sys` from `db pull`, the planner migrates it like any other table. Against PostGIS 15 a plain `db update` plans `ALTER TABLE "public"."spatial_ref_sys" DROP CONSTRAINT "spatial_ref_sys_srid_check"`, classed as widening, so PostgreSQL allows it and PostGIS's own check is silently removed. The planner must leave out or refuse to change an extension-owned table even when the contract declares it, which needs a design. Required for GA because PostGIS is GA at 8.0 and every Prisma 7 PostGIS project that upgrades hits it | Must | Will | Not started. Linear TML-4248 (High). Found by marvin-76 while fixing row 33; marvin-76 builds it next. A test marked as a known gap is in prisma/orm#31548. |  |
| 35 | 🔄 | `prisma orm init` fails under pnpm 12 with `ERR_PNPM_IGNORED_BUILDS`, and the advice it prints hits the same error. Init is every new project's first step, so every pnpm 12 user's first hour fails. A fix after 8.0 breaks nobody, but a broken first command for a major package manager should not ship as GA. Linear TML-4249 | Must | Will | In progress: session machiavelli-95. Cause: `@prisma/orm-toolchain` lists esbuild, which has a postinstall script, as a runtime dependency nothing at runtime uses; pnpm 11 and 12 refuse unapproved build scripts by default. Proposed fix: make it a dev dependency, plus a nightly check. |  |
| 36 | ⏳ | Query operation results follow the nullability of the column they are called on. Today every SQL query operation types its result as never null: the PostgreSQL target's operations, pgvector's distances, PostGIS's functions and the new contrib packs. PostgreSQL returns null for a null argument, so `p.body.trgmSimilarity('x')` on a nullable `body` is typed `number` but can be null at run time. Changing `number` to `number | null` after 8.0 breaks the compilation of user code | Must | Will | Not started; a session is starting on it. Raised by portia-56 (Postgres extensions project), 2026-12-22, after reviewers flagged it on four of its pull requests. Design to be settled with Will. |  |

## Stream 7: Compatibility policy

**GA readiness:** 8 of 8 Must projects done (100%). 0 in progress, 0 not started.

**Goal:** from `8.0.0`, an application built on Prisma 8 upgrades to any later `8.x` release with no changes to its code, its generated files or its database. Upgrading becomes routine, so users stay on the latest release and we maintain one release line for each major. It is always clear to a user what they can rely on. A project belongs in this stream when it removes a reason for a user to hesitate before upgrading.

**More information:** the [policy](https://github.com/prisma/orm/blob/ga-compatibility/projects/ga-compatibility/spec.md), the [maturity levels](https://github.com/prisma/orm/blob/ga-compatibility/projects/ga-compatibility/maturity-levels.md) and the [plan](https://github.com/prisma/orm/blob/ga-compatibility/projects/ga-compatibility/plan.md), which gives each project's purpose and scope, are on the branch `ga-compatibility`.

Each project brings its code changes, its checks and its documentation together, so what is on `main` is what is in force. Project 4 comes before project 3, which needs it.

**Rollout checklist:** 8.0 launches in two steps: a soft launch, where the GA release candidate goes to npm's `latest` with the GA docs, and then promotion of the same code to GA as `8.0.1`. Everything that has to happen before or at either step is listed, with an owner and a check, in [rollout-8.0.md](rollout-8.0.md). A project that creates such work adds its item there.

| # | Progress | Project | GA | Owner | Status | Next |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | — | Document the compatibility policy in the repository | Moved into the other projects | Will | Dropped. Each project documents its own part of the policy. |  |
| 2 | ✅ 4/4 | Make later releases read the files and database records of earlier releases | Must | Will | Done 2026-11-30, shipped in `8.0.0-rc.26`. The upgrade check from rc.25 to rc.28 passed on PostgreSQL and MongoDB. | Rerun the upgrade check from `8.0.0-rc.25` on `8.0.0-rc.29` |
| 3 | ✅ 5/5 | Minimize the exported TS APIs of GA packages and guarantee them until the next major version | Must | Will | Done 2026-12-16. The GA packages publish only names used outside them, and only facades re-export other packages' names (prisma/orm#31361, #31426, #31431, #31435, #31439, #31448). Closed out in prisma/orm#31452. | Check the spec's opening example against the published `8.0.0-rc.29` packages |
| 4 | ✅ 2/2 | Catch breaking changes and accidental new exports in CI, by comparing each package's API with the last release | Must | Will | Done 2026-11-27. CI fails on any unrecorded API break against the last release. |  |
| 5 | ✅ 7/7 | Prevent new error codes, built-in names and builder methods from breaking user code | Must | Will | Done 2026-12-15. A later 8.x can add error codes, set values, client and collection members, query operations, control policies and extension operations without breaking 8.0 code (prisma/orm#31425; close-out prisma/orm#31436). |  |
| 6 | ✅ 8/8 | Show whether something is GA in a package's version and an API's name, and release each package at its own level | Must | Will | Done 2026-12-03. Levels at 8.0: PostgreSQL and its extensions (except Supabase), the cache middleware and Better Auth are GA. MySQL, MariaDB, SQLite, MongoDB and Supabase are Early Access. | Clean up right after 8.0 |
| 7 | ✅ | Bring Prisma's own database tables up to date in each release, so no upgrade fails on them | Must | Will | Done: the close-out, prisma/orm#31457, merged 2026-12-17. The extension pack install schema moved to stream 6, row 18. TML-4084 and TML-4085 are in the 8.0 rollout checklist. |  |
| 8 | ⏳ | Define promised behaviour in reference documentation shipped inside each package | Later | Will | Not started | |
| 9 | ✅ | Classify every change to behaviour in its pull request, and list it by class in the release notes | Aim | Will | Done 2026-12-17 (prisma/orm#31460). | |
| 10 | ⏳ | Make the changes an upgrade needs with a deterministic tool, not a guide | Later | Will | Not started | |
| 11 | ⏳ | Follow each maker's lifetime for supported versions of Node.js, TypeScript and databases, and test them in CI | Later | Will | Not started | |
| 12 | ✅ | Publish one versioning and compatibility policy for Prisma's open-source products, and a page for each product that applies it | Must | Will | Done 2026-12-18. The shared policy page is live with sections for Composer (prisma/web#9127) and the `prisma` tool (prisma/web#9155, #9187). Deno is no longer supported. Publishing the extensions registry page (prisma/web#8969) is a launch step: rollout item 21. CI for the minimum MongoDB and Bun versions (TML-4018) is not planned. |  |
| 13 | ✅ | Keep scripts and agents that drive the `prisma` command-line tool working, by designing every command's flags, exit codes and machine-readable output before `8.0.0` and checking them in CI | Must | Will | Done 2026-12-16. Every command's `--json` prints one envelope with a published JSON Schema, and the ORM's command results have one shape (prisma/orm#31440, #31446). `prisma` takes the ORM's major and minor version (prisma/prisma-cli#467). |  |

## Databases

| Database | At GA |
| --- | --- |
| Framework (ORM core) | Release candidate today. Its own maturity level since 2026-10-30 |
| PostgreSQL | Ready |
| SQLite, MongoDB, MySQL/MariaDB | Can finish after GA. Labelled release candidate or early access until ready. They start once stream 1 has stopped changing what targets build on. |

Outside the streams: MongoDB contracts written in TypeScript, PSL or Prisma 6 build through one builder (TML-3616), merged 2026-10-23; its close-out merged 2026-10-28. Follow-ups to client surfaces (row 8 of stream 1), all merged: a Supabase client shuts down like a Postgres client (prisma/orm#30828, 2026-10-22); a closed client's members reject instead of throwing at the call (prisma/orm#30840, 2026-10-23); MongoDB queries take an execution context like SQL queries (TML-3686, prisma/orm#30865, 2026-10-29); `mongo()` creates its driver from the execution stack like `postgres()` (TML-3763, prisma/orm#30906, 2026-10-30). Plans for ORM writes (TML-3684) cancelled 2026-10-30 (Will): no user need. Left in the backlog until a user asks: TML-3682 (Supabase cannot stream large reads). MongoDB's `prepare` (TML-3792) is done: slice 1 merged 2026-11-11, prepared ORM reads (prisma/orm#31054) merged, and the close-out merged 2026-11-17. MariaDB ORM reads and writes, and ORM aggregates on MySQL, merged 2026-11-18 (prisma/orm#31082).

## Beside the streams

| Progress | Item | Owner | Status | Priority |
| --- | --- | --- | --- | --- |
| ✅ | Manifesto | Will | Published | |
| 🔄 | One lowering for PSL and the TypeScript contract builder | Serhii | Serhii and WhyAsh (prisma-idb) | Not a GA item unless Will says so |
| 🔄 | Asks | Will | Ongoing | Lower, in parallel with GA |
| 🔄 | Eval harness | Will | Ongoing | Lower, in parallel with GA |
| ⏳ | Platform faults found by the eval | Will, as platform lead | Not started | Not an ORM priority unless they delay GA |

## After GA

Query linting, building querying across contract spaces (the research into whether it needs a breaking change is before GA: stream 6, row 13), performance work, migration runner service, the BetterAuth flow, referential actions on MongoDB. `@hint(was: oldName)` was listed here; migration statements replace it (stream 1, row 7).

## Never

`$extends`, the fluent relation API, `P2002`-style error codes, `Prisma.skip`, `omit` under that name, automatic batching, relation load strategy, `relationMode = "prisma"`, splitting large `IN` lists, soft delete, validation rules, lifecycle hooks, read replicas.
