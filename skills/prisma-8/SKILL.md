---
name: prisma-8
description: >-
  Use when working in a project that depends on @prisma/orm-postgres,
  @prisma/orm-sqlite, or @prisma/orm-mongo (Prisma 8, formerly Prisma Next): editing
  contract.prisma or a contract.ts builder, running `prisma contract emit`,
  planning, applying or repairing migrations, merging `main` into a branch
  with a Prisma 8 migration, editing migration.ts, writing db.orm /
  db.sql / db.query queries, wiring db.ts or middleware, integrating a build
  tool, using the Supabase extension or RLS, or reading a dotted error code
  such as MIGRATION.HASH_MISMATCH. Use when the user asks "what is Prisma
  8", "where do I start", or compares it to another ORM. Use when the user
  asks to upgrade or bump Prisma 8 in an app or an extension package. Use when
  you see @prisma/orm-* imports, prisma.config.ts with
  definePrismaConfig, or contract.json / contract.d.ts. Do not use for Prisma
  ORM 7 or earlier (schema.prisma + @prisma/client), unless prisma.config.ts
  uses prisma7Schema or prisma6Schema.
metadata:
  library: '@prisma/orm-postgres'
  library_version: '8.0.1'
  version: '2026-09-12'
---

# Prisma 8 (Prisma 8)

> **Edit your data contract. Prisma handles the rest.**

Prisma 8 moves fast, and your training data about it is very likely outdated. This skill ships inside the installed Prisma packages, so it describes the exact version this project has — treat it and its reference files as the source of truth, over anything you remember about Prisma.

## Pre-conditions

Check these before acting on anything below. Halt on the first one that fails and tell the user what is missing. Pre-conditions 1 and 3 describe an application that is already set up. Check only pre-condition 2 in a package that builds a target or is a Prisma extension, and when setting up a new project, which creates what 1 and 3 check.

1. **The project is on Prisma 8.** `prisma.config.ts` exports `definePrismaConfig({ orm: ... })`, and `package.json` depends on the package for its database: `@prisma/orm-postgres`, `@prisma/orm-mongo`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, or another package that `prisma.config.ts` imports `defineConfig` from. A project whose `prisma.config.ts` uses `prisma7Schema` or `prisma6Schema` meets this check too: it is moving to Prisma 8, or has moved and kept its schema file, and this skill applies to its Prisma 8 code. Any other project with `schema.prisma` and `@prisma/client` is Prisma 7 or earlier; this skill does not apply to it, and its instructions will break such a project. To move it to Prisma 8, follow the public guide for [PostgreSQL](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql) or [MongoDB](https://www.prisma.io/docs/guides/upgrade-prisma-orm/mongodb); this skill applies once the project meets this check. If its schema has an `Unsupported("vector(...)")` or `Unsupported("geometry(...)")` column, or an index with `ops: raw("gin_trgm_ops")`, also read the Prisma 7 section of that extension's README before you start: "Prisma 7 projects" in `@prisma/orm-extension-pgvector`, "Moving from Prisma 7" in `@prisma/orm-extension-postgis`, and "Prisma 7 projects" under "Using pg_trgm" in `@prisma/orm-postgres-contrib`. The guide does not cover them.
2. **The skill matches the installed version.** Compare `metadata.library_version` in this file's frontmatter with the installed `@prisma/orm-*` version in `package.json`. If they differ, run `prisma skills sync` and re-read this file before continuing. If no `@prisma/orm-*` package is installed, as in a project not set up yet, this check passes. During an upgrade it does not apply: the upgrade references have you read the skill of the newest published release, which is meant to be newer than the installed packages, and sync only when the upgrade is done ([`references/upgrade-app.md`](references/upgrade-app.md#step-0--read-the-newest-releases-skill), [`references/upgrade-extension.md`](references/upgrade-extension.md#step-0--read-the-newest-releases-skill)).
3. **The contract artefacts exist.** `contract.json` and `contract.d.ts` sit next to the contract source named by `prisma.config.ts`. If they are missing or older than the source, run `prisma contract emit` first; every query and migration instruction below assumes current artefacts.

**Import paths in the references.** The reference files name the published packages an application installs: `@prisma/orm-<target>/<subpath>` (`@prisma/orm-postgres/runtime`, `@prisma/orm-mongo/config`, `@prisma/orm-sqlite/runtime`) and `@prisma/orm-extension-<name>/<subpath>` (`@prisma/orm-extension-pgvector/control`). Some older per-transition instructions under `upgrading/` name a package by the Prisma repository's workspace name, which is not published; find the `@prisma/orm-*` entry that carries the same module before writing it into user code. The `metadata.library_version` in this file's frontmatter is the version it was published with; if it does not match the project's installed Prisma packages, run `prisma skills sync` and re-read, except during an upgrade, as pre-condition 2 says.

Prisma 8 is a contract-first data layer. This skill routes every Prisma 8 task to the right reference file — open the reference before writing code; do not answer from this file alone.

## Never reset or drop a database

Never reset or drop a database to fix a migration, contract signature or contract problem, and never propose it. A database can always be moved to the contract you want:

- **When its change policy permits `db update`,** reconcile it with `prisma db update`. If that refuses because a pending migration of an extension transforms data (`MIGRATION.POLICY_VIOLATION`), `prisma db migrate` can run it where the policy permits migrations.
- **When it permits only migrations, as production's should,** author the migrations that bring it there.
- **The database records its change policy,** and `db update` refuses one that permits only migrations; never edit a ref's `policies` or pass `--permit-policy-change` to get past that.
- **While the contract source is `prisma6Schema`, Prisma 6 owns the database,** and neither route applies: change the database with Prisma 6, then run only `prisma contract emit` and `prisma db sign`, never `prisma db init` or `prisma db update`, whatever an error says. This ends when the project moves to a Prisma 8 schema.
- **With `prisma7Schema`, look in `migrations/app/`,** or in `app/` in the folder that `migrations.dir` in `prisma.config.ts` names. While it holds no migration, Prisma 7 owns the database, and neither route applies: change it with Prisma 7, then run only `prisma contract emit` and `prisma db sign`, never `prisma db init` or `prisma db update`, whatever an error says. The first `prisma migration plan` hands it to Prisma 8, although the contract source stays the same, so run that only when the user wants to stop migrating with Prisma 7.
- **A deploy that says there is no migration path, or `MIGRATION.SIGNATURE_NOT_IN_GRAPH`,** is covered in [`references/migrations.md`](references/migrations.md) § *Workflow — A database whose contract signature is not in the migration graph*.

Dropping an empty scratch database you created in this task for a check, such as a deploy rehearsal, is not a recovery, so this rule does not cover it: drop it when you are done.

## Never edit a migration a `migrate`-only database has passed; add one

A deploy compares contracts, not files: it follows the migration graph from the contract the database records, and never runs again a migration the database has passed. So an edit to a migration never reaches a database that has passed it, and an edit that moves where the migration ends can strand that database (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`). Whether that matters is the database's change policy ([ADR 307](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)): a database that permits only migrations, as production should, can be changed only by a new migration, so to change what a migration it passed did, add one. A database whose policy permits `db update` can be brought to the edited migration's contract with `db update`. One edit is safe for every database: a repair that keeps the migration's end contract and the schema and data it leaves, as when a deploy is refused because someone changed the database by hand. [`references/deployed-migrations.md`](references/deployed-migrations.md) says how to tell which databases passed a migration, and how to do each.

## The canonical model (one paragraph)

You author a **data contract** (a `contract.prisma` file, or a TypeScript builder). The framework emits machine-readable artifacts (`contract.json`, `contract.d.ts`) and gives you two runtime surfaces on SQL targets: a typed SQL query builder (`db.sql.<ns>.<table>`) and a typed ORM client (`db.orm.<ns>.<Model>`). On MongoDB targets only the ORM lane exists, and its keys are collection storage names (`db.orm.users`) rather than PSL model names — [`references/queries.md`](references/queries.md) § *MongoDB ORM addressing* covers the rule. Migrations are planned from the contract diff; you review them, optionally edit the `migration.ts` for data transforms, and apply.

Three steps the user does:

1. **Edit your data contract.** ([`references/contract.md`](references/contract.md))
2. **The system plans the migrations for you.** ([`references/migrations.md`](references/migrations.md))
3. **If you need a data migration, you write a `dataTransform` in `migration.ts` and execute it.** Inserts, updates and deletes go there, not in a `rawSql` step; the reference has the exception for SQLite and MySQL. ([`references/migrations.md`](references/migrations.md))

Everything else — queries, runtime wiring, build integration, debugging, feedback — sits on top of those three.

One cross-cutting migration fact: `migration plan` does **not** chain from the newest migration on disk. Its origin is `--from`, else the `db` ref, else an empty database — so a project with no ref keeps planning from scratch. Over existing migrations the CLI refuses that (`MIGRATION.PLAN_ORIGIN_UNKNOWN`) instead of writing a full-create package; choose the exit that matches your intent rather than reflexively passing `--from @empty`. [`references/migration-model.md`](references/migration-model.md) § *The trap* explains which to choose.

## Routing table

Open the reference whose triggers match the task. If more than one matches, open each — they are written to compose.

| Task | Reference | Triggers |
| --- | --- | --- |
| Adopt / set up / first steps | [`references/quickstart.md`](references/quickstart.md) | new project, existing database, "what can I do with Prisma 8", "where do I start", "just ran createprisma", `npx create-prisma`, first steps, first query, `prisma orm init` greenfield setup, `contract infer` + `db sign` brownfield adoption, connect-write-read first arc, day-to-day commands (`contract emit`, `db init`, `db update`, `migration plan`, `db migrate`, `db schema`, `db verify`), flags `--target` / `--authoring` / `--schema-path` / `--probe-db` / `--output` |
| Connect or obtain a database | [`references/database-connection.md`](references/database-connection.md) | no database yet, missing `DATABASE_URL`, placeholder connection string, connection refused, `CONFIG.DB_CONNECTION_REQUIRED`, `DRIVER.CONNECTION_FAILED`, deploy or share an app that uses a `create-db` database, `CLAIM_URL`, database deleted or expiring |
| Edit the data contract | [`references/contract.md`](references/contract.md) | schema, models, fields, attributes, relations, indexes, enums, value objects (composite types), type aliases, namespaces (Postgres schemas), cross-contract foreign keys (cross-space FK), polymorphic types (`@@discriminator` / `@@base`), extension namespaces (`pgvector.Vector(...)`, `postgis.Geometry(...)`), PostgreSQL contrib modules (`@prisma/orm-postgres-contrib`: citext, pg_trgm trigram search and indexes, unaccent accent-insensitive search, fuzzystrmatch Levenshtein / Soundex / Metaphone, ltree tree paths / `Unsupported("ltree")`, pgcrypto password hashing and encryption, hstore key-value columns / `Unsupported("hstore")`, cube points and boxes / `Unsupported("cube")`, btree_gin and btree_gist multi-column indexes), `prisma.config.ts` / `definePrismaConfig` / `ormConfig`, `prisma contract emit`, PSL, `contract.prisma`, `contract.ts`, `contract.json`, `contract.d.ts`, `@prisma/orm-postgres/config`, `@prisma/orm-postgres/contract-builder`, `@prisma/orm-mongo/config`, `prisma6Schema`, `PSL.PRISMA6_MONGO_*`, `extensions:`, pgvector, postgis, Temporal / `temporal-polyfill` / `RUNTIME.TEMPORAL_UNAVAILABLE`, `@@control`, control policy (managed / tolerated / external / observed), soft delete, validations, callbacks |
| Author migrations | [`references/migrations.md`](references/migrations.md) | "no migration path", "migration path not found", "no authored path", `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, `MIGRATION.CHANGE_POLICY_FORBIDS`, `MIGRATION.DATA_PROTECTION_FORBIDS`, `MIGRATION.POLICY_MISMATCH`, change policy, data protection policy, `migration ref policy show` / `set` / `delete`, declaring a ref's policies, `--permit-policy-change`, "reset the database", "drop the database", `db update` vs `migration plan`, `db migrate`, `migration new`, `migration show`, `db update --dry-run`, `db verify`, `db sign`, data migration, `dataTransform`, placeholder sentinels in framework-rendered `migration.ts`, a date, ObjectId or regular expression in a MongoDB migration, `MIGRATION.INVALID_OPERATION_ENTRY`, `MIGRATION.HASH_MISMATCH`, `MIGRATION.UNFILLED_PLACEHOLDER`, data-loss questions (`--delete`, `--rename`, `--allow`, `CLI.CONSENT_REQUIRED`), schema drift |
| Deployed migrations | [`references/deployed-migrations.md`](references/deployed-migrations.md) | change something a migration on `main` already did, fix or edit a deployed migration, a deploy that fails because the database already has part of a migration, a change made by hand on production, `MIGRATION.PRECHECK_FAILED` or `MIGRATION.SCHEMA_VERIFY_FAILED` on a deploy, which databases ran a migration, staging ran it and production refused it |
| Migration graph, refs, plan origin | [`references/migration-model.md`](references/migration-model.md) | migration graph, refs, `migration ref set` / `list` / `delete`, a ref's invariants, `migration ref invariant add` / `delete`, promoting one ref to another, the `db` ref, `--advance-ref`, `--no-advance-ref`, `migration plan --from`, `from: (baseline)` in plan output, greenfield / from-scratch plan, baseline, first migration before deploy (Composer / CD-managed databases), chaining migrations, retrofitting migrations onto an existing database, `MIGRATION.HASH_NOT_IN_GRAPH`, `MIGRATION.PATH_UNREACHABLE` at plan/chain time |
| Review migrations on deploy | [`references/migration-review.md`](references/migration-review.md) | "what migrations are going to run", "what runs on deploy / merge", `main` moved, pull request out of date or has conflicts, `main` has new commits since your branch began, merge `main` into a branch, rebase onto `main`, merge conflict in `contract.json` or a ref, diamond convergence, concurrent migrations, migration status, ref management for CI, staging / production environment refs, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, `MIGRATION.MISSING_INVARIANTS`, `db migrate --dry-run` |
| Write queries | [`references/queries.md`](references/queries.md) | `relationMode`, query, where, select, project, orderBy, limit, offset, take, skip, include, lookup, first, all, count, aggregate, groupBy, create, update, delete, upsert, returning, transaction, `db.orm`, `db.sql`, `runtime.query(plan)` vs `runtime.execute(plan)`, `db.prepare` / prepared statements, streaming / `for await`, many-to-many `include` and nested `connect`, `and` / `or` / `not` from `@prisma/orm-postgres/orm-client`, `db.query.from(...)` (Mongo pipeline), namespace-aware accessors, `.all()` Thenable, single-use iterators (`RUNTIME.ITERATOR_CONSUMED`), target-declared aggregate types (`count`, integer `sum`, and integer `avg` are `number`; `count` and integer `sum` throw outside ±(2^53 − 1) rather than round, while `avg` is a fraction already and carries no guard; `countBigInt` / `sumBigInt` / `avgDecimal` are the lossless forms, `avgDecimal` on PostgreSQL only), custom collection class (`extends Collection`), optional filter, a filter value that may be `undefined`, Prisma 7 `Prisma.skip` and `strictUndefinedChecks`, `where(all())` and "delete every row", `with` and query fragments (`QueryFragment`, `Filtered`, `Ordered`), shared query fragments and scopes (`db.fragment(fields, body)` for a filter on every model with given fields, `CodecField`, `db.orm.public.Post.fragment(...)` for a shared `select` / `include`, `orderByField` for an order or sort parameter from a request), drizzle-style, kysely-style. Naming types (§ *Naming model and result types*): "type of my model", "return type of a query", `ResultType`, `Scalars`, `Shape`, `models` / `Models` namespace in `contract.d.ts`, `Models.public_User`, Prisma 7 `Prisma.User` / `GetPayload` / `UserGetPayload` equivalents. Postgres/SQLite specifics: [`references/queries-postgres.md`](references/queries-postgres.md); Mongo specifics: [`references/queries-mongo.md`](references/queries-mongo.md) |
| Wire the runtime | [`references/runtime.md`](references/runtime.md) | `db.ts`, `contractFromJson<Contract>(...)`, `postgres({ contract })` / `sqlite({ contract })` / `mongo({ contract })` clients, middleware composition (cache via `@prisma/orm-extension-middleware-cache`, custom `activityEnded` middleware, `@prisma/orm-postgres/family-runtime`), `DATABASE_URL`, `.env`, connection pool / `poolOptions`, dev vs prod config, transactions, read replicas, multi-database, script won't exit / hangs, `db.close` / `pool.end`, `await using` / `[Symbol.asyncDispose]` |
| Build-tool integration | [`references/build.md`](references/build.md) | Vite plugin (`@prisma/orm-<target>/vite-plugin-contract-emit`, Vite 7/8), `vite.config.ts`, contract emit on save, HMR / dev server, Next.js / Webpack / esbuild / Rollup / Turbopack (named gaps, not fabricated) |
| Supabase | [`references/supabase.md`](references/supabase.md) | `@prisma/orm-extension-supabase`, RLS, row level security, policies (`policy_select` / `policy_update` / `@@rls`, `auth.uid()`), role binding (`asUser(jwt)` / `asAnon()` / `asServiceRole()`), `auth.users`, cross-space FKs to `supabase:auth.AuthUser`, JWT / JWKS (`SUPABASE_JWKS_URL`, `SUPABASE_JWT_SECRET`), `SUPABASE.JWT_INVALID`, `SUPABASE.CONFIG_INVALID`, `RoleBoundDb`, session pooler, `permission denied for table` / `database` / `schema auth`, the `prisma` role of Supabase's Prisma guide (also without the extension) |
| Debug an error | [`references/debug.md`](references/debug.md) | any structured error envelope (code, severity, why, fix, nextActions, meta), emit failed, query won't typecheck, query crashed, migration won't apply, `MIGRATION.HASH_MISMATCH`, `MIGRATION.SCHEMA_VERIFY_FAILED`, `MIGRATION.PRECHECK_FAILED`, `RUNTIME.ABORTED`, `RUNTIME.TEMPORAL_UNAVAILABLE`, `PLAN.HASH_MISMATCH`, `CONTRACT.SIGNATURE_MISSING`, `CONFIG.*` / `CLI.*` / `CONTRACT.*` / `MIGRATION.*` / `ORM.*` / `RUNTIME.*` codes, legacy `PN-*` codes, exit code 4 findings, drift, capability missing, planner conflict, EXPLAIN, query log, script won't exit / close connection |
| Upgrade Prisma in an app | [`references/upgrade-app.md`](references/upgrade-app.md) | "upgrade Prisma", "upgrade Prisma 8", "bump Prisma 8", "move to Prisma 8 X.Y", `@prisma/orm-*` version bump in an application, per-transition upgrade instructions in [`upgrading/app/upgrades/`](upgrading/app/upgrades/), extension-pin pre-flight, `PN-UPGRADE-*` |
| Upgrade Prisma in an extension | [`references/upgrade-extension.md`](references/upgrade-extension.md) | the same request in a package that *is* a Prisma extension (`@prisma/orm-framework` / SPI dependency, `^@.*/extension-` name), exact-pin rule, which `prisma` CLI version an extension's tests use, per-transition instructions in [`upgrading/extension/upgrades/`](upgrading/extension/upgrades/) |
| Build the package for a new database | [`references/build-a-target-package.md`](references/build-a-target-package.md) | a new database target outside Prisma's repository, `prisma-orm-<name>`, `defineConfig` with `contract.typesModule` and `migrations.module`, `/contract-types`, `restateTypeDeclarations`, the `/init` entrypoint, `InitContribution`, `prisma orm init --target <package>`, `CONFIG.CONTRACT_TYPES_MODULE_MISSING`, `CONFIG.MIGRATION_MODULE_MISSING` |
| File feedback / ask the team | [`references/feedback.md`](references/feedback.md) | bug report, file an issue, feature request, missing feature, capability gap, "this is broken", surprising behaviour, Q&A / design discussion, ask the Prisma team, Prisma Discord (pris.ly/discord), extension-author questions |

## Routing rules

If the task clearly matches a row, open that reference directly without asking.

For a vague prompt, ask **one** disambiguating question. Pick from:

- *"Are you new to Prisma 8 and asking what you can do with it, or where to start?"* → [`references/quickstart.md`](references/quickstart.md) (first-touch orientation path).
- *"Do you want to set up a new Prisma 8 project, or wire it into an existing database?"* → [`references/quickstart.md`](references/quickstart.md).
- *"Do you want to edit your data contract (add a model / field / relation), or work with the database (migrations, queries)?"* → [`references/contract.md`](references/contract.md) vs the others.
- *"Is this about authoring a migration, or about reviewing what's going to run on deploy?"* → [`references/migrations.md`](references/migrations.md) vs [`references/migration-review.md`](references/migration-review.md). If it's about where a plan starts, refs, or an unexpected from-scratch plan → [`references/migration-model.md`](references/migration-model.md).
- *"Is this about wiring Prisma 8 into your build tool (Vite / Next.js / …), or about wiring `db.ts` and middleware at runtime?"* → [`references/build.md`](references/build.md) vs [`references/runtime.md`](references/runtime.md).
- *"What error or symptom are you seeing?"* → [`references/debug.md`](references/debug.md).
- *"Do you want to report this as a bug to the Prisma 8 team, or is this a feature request?"* → [`references/feedback.md`](references/feedback.md).
- *"Is the project you want to upgrade an application, or a Prisma extension package?"* → [`references/upgrade-app.md`](references/upgrade-app.md) vs [`references/upgrade-extension.md`](references/upgrade-extension.md).

If you still can't tell which reference applies, ask the user what they want to do. Do not guess.

## Checklist

- [ ] If the task matches a routing-table row, open that reference before writing code.
- [ ] If the prompt is vague, ask one disambiguating question.
- [ ] Do not attempt to answer from this file alone — the references carry the verified tool surface.
- [ ] If the user describes a missing feature or a misbehaviour they want fixed, open [`references/feedback.md`](references/feedback.md).
