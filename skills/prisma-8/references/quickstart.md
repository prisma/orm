
# Prisma 8 — Quickstart (Adoption)

> **Edit your data contract. Prisma handles the rest.**

This skill takes the user from zero (or near-zero) to a first working query against Prisma 8. Three paths — and they all converge on the same first arc: **connect → write → read**. Schema editing comes *after* the first arc, not before.

- **First-touch orientation** — the user has arrived at a Prisma 8 project for the first time (a scaffold tool like `npx createprisma` dropped them in, they cloned a teammate's repo, or they ran `prisma orm init` themselves and now want to make their first move) and they're asking *"what can I do with Prisma 8?"*, *"where do I start?"*, or *"what's next?"*. The goal is to anchor them on the contract, get them connected to a database, round-trip one row, and let further commands surface organically.
- **Greenfield** — new project, fresh database. User runs `prisma orm init` themselves. `init` seeds a starter contract with a sample model, so the path joins the first-touch orientation arc as soon as the database is initialised.
- **Brownfield-DB** — existing database, no contract yet. Infer the contract from the database with `contract infer`, sign the database with `db sign`, then write queries against one of the existing tables.

This skill does **not** cover migrating from another ORM (Drizzle, Sequelize, TypeORM, Kysely, Knex, raw drivers). To move a Prisma 6 or 7 PostgreSQL project to Prisma 8, follow the [upgrade guide](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql); a Prisma 6 MongoDB project has [its own](https://www.prisma.io/docs/guides/upgrade-prisma-orm/mongodb). If the Prisma 7 schema has an `Unsupported("vector(...)")` or `Unsupported("geometry(...)")` column, also read the Prisma 7 section of that extension package's README.

## When to Use

- User asks *"what can I do with Prisma 8?"*, *"what can I do next with Prisma?"*, *"where do I start?"*, *"what should I do first?"* — and a Prisma 8 project already exists on disk. **First-touch orientation** path below.
- User just ran `createprisma` (or equivalent scaffold tool) and is asking what to do next. **First-touch orientation** path.
- User is starting a new project and wants to use Prisma 8. **Greenfield** path.
- User has an existing database (no Prisma 8 contract) and wants to introduce Prisma 8. **Brownfield-DB** path.
- User typed *"prisma orm init"*, *"get started with Prisma 8"*, *"set up Prisma 8"*, *"how do I scaffold a project"*. **Greenfield** path.
- User says *"I have an existing Postgres/Mongo, how do I start using Prisma 8?"*. **Brownfield-DB** path.
- User runs Prisma 7 and 8 side by side (`prisma7Schema(...)`), wants to drop Prisma 7, and has an index with `ops:`. **Leaving Prisma 7** workflow.

## When Not to Use

- User already has a Prisma 8 project and wants to add a model → `references/contract.md`.
- User wants to migrate FROM another ORM → Prisma 8 has no tool for that; see *What Prisma 8 doesn't do yet* below.
- User wants to wire `db.ts` in a project that already has a contract → `references/runtime.md`.
- User wants to integrate Prisma 8 with a build tool (Vite plugin, Next.js, …) → `references/build.md`.

## Key Concepts

- **Contract**: the data model. Authored as `contract.prisma` (PSL, the canonical surface) or `contract.ts` (TypeScript builder). The framework reads it and emits two artefacts: `contract.json` (runtime IR) and `contract.d.ts` (types).
- **Target**: the backing store. Today: `postgres` or `mongodb`. Picked at `init` time; baked into the `@prisma/orm-<target>` package the scaffold imports from.
- **Authoring mode**: how you write the contract. `psl` (Prisma Schema Language, default) or `typescript` (programmatic builder, optionally paired with the Vite plugin for auto-emit during `vite dev` — see `references/build.md`).
- **Database packages.** The scaffold installs one database package for your target: `@prisma/orm-postgres` or `@prisma/orm-mongo`. User code imports from its subpaths: `@prisma/orm-postgres/config`, `@prisma/orm-postgres/runtime`, `@prisma/orm-postgres/static` and `@prisma/orm-postgres/contract-builder`. The database package already contains the wiring of family, target, adapter and driver, so never import from the platform packages directly. See `references/contract.md` for the full list.
  - **The packages beside it.** The scaffold also installs the platform packages that the database package requires as peer dependencies: `@prisma/orm-framework`, the family, the target and `@prisma/orm-toolchain`. They are from the same release as the database package, each at its own version in that release, such as `8.0.1` beside `8.0.1-ea.0`. `init` writes these lines for you, together with the other packages the database package requires, such as `temporal-polyfill`. If you install by hand, list every one of them.
  - **Why the application lists them.** The application must have exactly one copy of each. Prisma does not accept a value that another copy of its own code created, and a package manager takes a peer dependency only from the application's own list. A monorepo whose applications are on different Prisma releases can still get two copies under npm workspaces and under Bun's hoisted linker; keep such applications on one release, or use pnpm, Yarn or Bun's isolated linker.
  - **Yarn Plug'n'Play.** `prisma orm init` does not support it. With Yarn, set `nodeLinker: node-modules` in `.yarnrc.yml` first.
- **`db.ts`**: the runtime entry point. Lives next to the contract source at `src/prisma/db.ts`. Imports the contract artefacts and exports a `db` value the rest of the app uses.
- **Contract signature**: a row in the `prisma.signatures` table (Postgres) or a document in the `prisma_signatures` collection (Mongo) that records the contract hash per contract space. Lets Prisma 8 detect drift between contract and live DB. Created by `db init` (greenfield / first-touch orientation) or `db sign` (brownfield).

### Canonical on-disk layout

Every application that consumes Prisma 8 uses the same shape:

```text
<app-root>/
├── prisma.config.ts             ← project config at repo root
├── src/
│   └── prisma/
│       ├── contract.prisma           ← (or contract.ts) — schema source you author
│       ├── contract.json             ← emitted by `contract emit` — do not edit
│       ├── contract.d.ts             ← emitted by `contract emit` — do not edit
│       └── db.ts                     ← runtime entry; the rest of `src/` imports from here
└── migrations/
    ├── snapshots/                    ← content-addressed snapshot store, shared across spaces
    │   └── <hex>/
    │       ├── contract.json
    │       └── contract.d.ts
    └── app/                          ← created on first `migration plan` / `db init`
        ├── refs/db.json
        └── <timestamp>_<slug>/
            ├── migration.json
            ├── ops.json
            └── migration.ts
```

Three things to internalise:

- **`src/prisma/` is the home for the contract** — source + emitted artefacts + `db.ts` all colocated. The rest of `src/` imports from `./prisma/db` (or `../prisma/db`, depending on file depth).
- **`migrations/app/`** — the `app/` segment is the consuming application's space-id. Extensions you depend on get sibling directories under `migrations/` (one per extension contract-space), but you don't write into those — only the `app/` subtree is your migrations.
- **`prisma.config.ts` lives at the repo root**, not under `src/`. Every command resolves paths relative to the config's directory.

**Contributors building extension packages or aggregate-root monorepo packages use a different layout** — `src/contract.{prisma,ts}` (no `prisma/` subdir) + `migrations/<timestamp>_<slug>/` (no `app/` segment). That distinction is intentional; see `references/contract.md` for which path applies to you.

`prisma orm init` scaffolds this layout by default: the contract at `src/prisma/contract.prisma` (or `.ts`) and `db.ts` beside it. A project scaffolded by an older init may have a top-level `prisma/` directory instead — read the `contract` path in `prisma.config.ts` rather than assuming either.

## Your first arc — connect, write, read

All three paths in this skill converge here. Once the project is scaffolded and the database is reachable, the first move is **always** the same: connect, write a row, read it back, against whatever model the contract already declares. Don't touch the contract source on this first move — extend it later, after the round-trip works.

Write the snippet in a fresh file directly under `src/` (e.g. `src/first-arc.ts`) so the relative import resolves to one level deep:

```typescript
// src/first-arc.ts
import 'dotenv/config';
import { db } from './prisma/db';

// Write a row against the starter model. Adapt the field names to whatever
// model your contract source actually declares — read it first.
await db.orm.public.User.create({ email: 'alice@example.com' });

// Read it back.
const users = await db.orm.public.User.select('id', 'email').all();
console.log(users);
```

If that prints `[{ id: 1, email: 'alice@example.com' }]`, the project is wired end-to-end and the user has crossed from *"I have a project"* to *"I'm building."*

`db.orm.<ns>.<Model>` is the default ORM lane — model-shaped, fully typed against the contract, lazily connects to the database on first use (it picks up `DATABASE_URL` from `.env` via the runtime's `dotenv/config`-loaded environment). The deeper `references/queries.md` reference covers the rest of the supported surface (filters, joins, transactions, the SQL builder, raw SQL via `db.raw.sql`, prepared statements) when the user is ready — and names the gaps (TypedSQL is not available).

> **SQLite target:** `prisma orm init` scaffolds only `postgres` and `mongodb`; a SQLite project is wired by hand with the `@prisma/orm-sqlite` package (`references/runtime.md` § *Switch between Postgres, SQLite, and Mongo*; `examples/prisma-8-demo-sqlite`). SQLite has no schemas, so that database package exposes the unbound namespace directly — write `db.orm.User` rather than `db.orm.public.User`.
>
> **Mongo target:** the snippet above is SQL-target shape. On `@prisma/orm-mongo`, `db.orm` is keyed by the collection's storage name (`@@map(...)`, or the lowercased model name if no `@@map`), so the same arc reads `await db.orm.users.create(...)` / `await db.orm.users.select('id', 'email').all()` — not `db.orm.public.User`. Full rule and rewrite recipe in `references/queries.md` § *MongoDB ORM addressing*.

**Prerequisites for the arc to work.** All three paths leave these in place by the time you reach the arc:

- `prisma.config.ts` exists at the repo root and declares the target + contract source (typically `src/prisma/contract.prisma` or `src/prisma/contract.ts`).
- The contract source exists at `src/prisma/contract.{prisma,ts}` (a starter model from `init`, or the inferred contract from `contract infer`, or whatever the bootstrap tool generated).
- `src/prisma/db.ts` exists and instantiates the runtime with the emitted contract.
- `DATABASE_URL` is set in `.env` (or wherever the runtime's config tells it to look).
- The database has been initialised (`db init`) or signed (`db sign`), so its contract signature exists and the schema matches the contract.

The three workflows below each describe how their path gets the user to that state. After that, the arc above is the same.

## Workflow — First-touch orientation

Triggers: *"what can I do with Prisma 8?"*, *"what can I do next with Prisma?"*, *"where do I start?"*, *"I just ran createprisma"*, *"what's next?"*, or any close variant — paired with a Prisma 8 project already on disk (scaffolded by `createprisma`, by `prisma orm init`, by a teammate, however).

The user's high-level intent is *"I want to be running an application against my database, against this thing called Prisma 8."* The job of this workflow is to anchor them on the contract, get one round-trip working, and let further commands surface organically as their next move requires them. **It is orientation, not a tour, not a feature inventory, not a syllabus.**

### Concept — what to communicate first

Prisma 8 is contract-first. Everything the framework does — query types, migrations, runtime types, drift detection — flows from a single source of truth: the **contract**. The contract describes the user's application's data model. The framework reads it; the framework derives the rest. Lead with this.

The first response to *"what can I do with Prisma 8?"* names the contract path, frames its role in one sentence, and then steers toward getting the user's application running. Don't open with a feature inventory. Don't open with a list of commands. Open with: *"Your contract is at `<path>`. It describes your application — your query types, migrations, and runtime types all flow from it. Let's get you connected to a database so your app can actually run against it."*

The first **arc** — once oriented — is **connect → write → read**. Not edit-the-contract-first, not plan-a-migration-first. The user's win is *I have application code running against my database*.

### Step 1 — Read the project, name the contract

Before saying anything specific to the user, read:

- `prisma.config.ts` at the repo root — what target (`postgres` / `mongodb`) is wired, what `contract:` path it declares, what extensions are installed.
- The contract source the config declares (canonically `src/prisma/contract.prisma` or `src/prisma/contract.ts`; a project scaffolded by an older init may have it at `prisma/contract.{prisma,ts}` instead — check the `contract` field of the config) — what starter models, if any, exist.
- `src/prisma/db.ts` (next to the contract) — the runtime entry point.
- `.env` / `.env.example` — is `DATABASE_URL` set, or only the example?
- Optionally `pnpm prisma db verify` — does the live DB match the contract? (Exit `4` with findings means drift or no contract signature; `2` means it could not run.)

Then **say the contract path back to the user, with its role attached**. Something like: *"Your contract is at `src/prisma/contract.prisma`, and it currently declares a `User` model. The contract describes your app — every query type, migration, and runtime type the framework gives you flows from this file. Let's get your app connected to a database next."* The exact wording is up to the agent; what matters is that the user leaves the first response knowing *where the contract is* and *that it is the source of truth*.

### Step 2 — Get the user's app connected and round-tripping

The motivation is *"so your app can actually run against your database"*, not *"so the prerequisite checklist passes"*. The mechanics depend on what's already in place from Step 1:

- **Everything already wired.** Go straight to writing and reading a row (see *Your first arc — connect, write, read* above). Adapt the snippet to whatever model the contract declares.
- **`DATABASE_URL` not set.** If there is no database yet, follow [`database-connection.md`](database-connection.md) first; it sets `DATABASE_URL`. Otherwise have the user set it in `.env` (not in `prisma.config.ts` — see Pitfall 5). If the user declines a new database and has not set one up yet, stop here: `db init` needs a connection. Once `DATABASE_URL` points at a database, run `pnpm prisma db init` to apply the current contract to that database and write the contract signature row. Now the app can connect.
- **Database is connectable but not yet aware of the contract** (signature row missing; `db verify` reports drift). Run `pnpm prisma db init`. (`db update` is the alternative for quick dev cycles — it's looser, doesn't write a migration history, and is what users reach for when they want to iterate on the schema fast. Mention it if the user asks how to make schema changes flow to the DB; don't pre-explain it.)
- **Contract is empty** (bootstrap left the source blank). Add **one** model with **two** fields (e.g. `User { id, email }`), `pnpm prisma contract emit`, then `pnpm prisma db init`. Minimal — get the round-trip working, *then* extend.

The user encounters `db init` (and optionally `db update`, `contract emit`) here because they're the commands their current move *requires*. They learn what those commands are by using them.

### Step 3 — Round-trip a row

Run the snippet from *Your first arc — connect, write, read* above against whatever model the contract declares. When it prints the row back, the user has crossed from *"I have a project"* to *"my app runs against my database"*. That's the win.

### Step 4 — Hand off to the next move

Now ask the user what they want to build. Route to the skill that owns that move:

- More queries (filters, joins, transactions) → `references/queries.md`.
- Add a model, change a field, add a relation → `references/contract.md`. They'll touch `contract emit` and `db update` (or `migration plan` + `db migrate`) as part of that workflow.
- Middleware, environment config, multiple targets → `references/runtime.md`.
- Vite / Next.js / dev-server integration → `references/build.md`.
- They want a fuller toolbelt overview at this point — *Commands you'll use day-to-day* below is the one-glance summary.

### Anti-patterns on this path

- **Leading with a feature tour or capability inventory.** The user asked what they can *do*. Get them doing it.
- **Listing commands before any have been used.** Commands belong to specific moves; surface them when the move requires them.
- **Diving into migration concepts before one query has run.** Migrations exist; their value lands later.
- **Adding several models in one go.** Add one, get one query green, then iterate.
- **Walking the user through `prisma.config.ts` keys.** The scaffold's defaults are correct; revisit when the user needs to change something.
- **Skipping the contract framing.** Even one line — *"your contract is at `<path>`, it's the source of truth"* — anchors the user; without it, the rest of the workflow lands as disconnected ceremony.

## Workflow — Greenfield

The concept: `prisma orm init` is one CLI command that scaffolds config, schema, runtime, dependencies, and the contract emit step. It operates on the current working directory — there is no positional project-name argument. Make the directory, `cd` in, then run init.

```bash
mkdir my-app && cd my-app
pnpm init                                          # if no package.json yet
pnpm dlx prisma@latest orm init                          # interactive
# or non-interactive (CI / agent runs):
pnpm dlx prisma@latest orm init --yes --target postgres --authoring psl
```

> **Telemetry is opt-out.** The CLI collects anonymous usage data by default. Every command — including `init` — prints a one-time notice to **stderr** on first use, then sends; there is no interactive consent prompt. Opt out anytime by running `prisma telemetry disable`, or with `DO_NOT_TRACK=1` or `PRISMA_DISABLE_TELEMETRY=1`. The command stores `"enableTelemetry": false` in your user config for you (the CLI's per-user config dir, **not** `prisma.config.ts`). Run `prisma telemetry status` to see what's currently in effect. This is relevant for agent-driven runs — the CLI records that an agent invoked it. What's collected, the per-user config path, and how to fully reset are documented in `docs/Telemetry.md`.

The flags `init` accepts (run `prisma orm init --help` for the source of truth):

- `--target <package>` — `postgres`, `mongodb`, or the name of another database package, such as `@prisma/orm-sqlite`.
- `--authoring <style>` — `psl` or `typescript`.
- `--schema-path <path>` — where to write the starter schema. Defaults to `src/prisma/contract.prisma` (or `src/prisma/contract.ts` with `--authoring typescript`), the canonical layout above. The extension must agree with `--authoring` (`CLI.INIT_AUTHORING_SCHEMA_PATH_MISMATCH` otherwise).
- `--confirm <directory name>` — grant the reinit consent non-interactively. Re-running init in a scaffolded directory asks you to type the directory name back before it overwrites; non-interactive runs pass the name with this flag instead (`--yes` does not grant it).
- `--write-env` — also write `.env` (default writes only `.env.example`; `.env` stays under your control).
- `--probe-db` — connect to `DATABASE_URL` once and check the server version against the target's minimum.
- `--strict-probe` — fail init if the probe fails (errors without `--probe-db`).
- `--skip-install` — skip dependency install + initial contract emit.
- `--keep-previous-facade` — when re-running init to switch targets, keep the previous database package in `package.json`.

`init` does not install agent skills and has no `--skip-skills` flag: the `prisma-8` skill ships inside the `@prisma/orm-*` package the project installs, and the family-level `prisma init` / `prisma skills sync` commands copy it into the agent harness directories.

`init` writes (when it runs cleanly):

- `prisma.config.ts` at the project root (envelope form — see `references/contract.md`).
- The contract source at `--schema-path` (`src/prisma/contract.prisma` by default).
- `db.ts` in the same directory as the contract source.
- `prisma-8.md` — a human quick-reference.
- `.env.example` (and `.env` if `--write-env`).
- Updates `package.json` (deps + a `contract:emit` script) and `tsconfig.json` (required compiler options).
- Under pnpm 11 and later, sets `allowBuilds.esbuild` to `false` in `pnpm-workspace.yaml` (the workspace root's, or the project's own, created if missing), because pnpm otherwise fails the install on esbuild's build script, a script a package runs when it is installed. Keep that line; commit the file.
- Installs deps and runs `prisma contract emit` once. If the install or the emit fails, init fails at exit `2` with `CLI.INIT_INSTALL_FAILED` or `CLI.INIT_EMIT_FAILED`; the error's `meta.filesWritten` lists the files on disk, and its next actions are the steps to run. When the first install fails, the scaffold is not written yet, and the last step is to run `init` again.

After init succeeds, the path converges on *Your first arc — connect, write, read* above. `init` has already seeded a starter contract with `User` and `Post` models (with a relation between them) and run `contract emit` once; the only remaining prerequisites are setting `DATABASE_URL` and initialising the database. Two commands:

1. Set `DATABASE_URL` in `.env` (copy from `.env.example`). The example holds a placeholder; if there is no database yet, follow [`database-connection.md`](database-connection.md).
2. Once `DATABASE_URL` points at a database, initialise it: `pnpm prisma db init`. Creates tables, indexes, constraints, and writes the contract signature row — using the starter contract `init` generated.

Then run the snippet from *Your first arc* above against the `User` model. When the user is ready to extend the contract — add more models, change fields, add relations — chain to `references/contract.md`. For more queries, chain to `references/queries.md`.

**Why this is queries-first, not schema-editing-first.** `init` ships with `User` and `Post` on purpose: the user shouldn't have to design a schema to prove their setup works. Extending the contract is the next move *after* the first arc lands, not part of getting there. If the user asks you to skip straight to *"add a Comment model"* — sure, do that — but get one query green against `User` or `Post` first if there's any doubt the project is wired correctly.

## Workflow — Brownfield-DB (existing database, no contract)

The concept: against an existing database with no Prisma 8 contract, `contract infer` walks the live schema (tables, columns, indexes — including expression and partial ones — constraints, and RLS enablement + policies) and writes a PSL contract that describes it. Where authoring would generate a CHECK constraint the database does not carry (the element-non-null check on a list column), infer writes the list with nullable elements (`String?[]`), which derives no such check, so the contract declares exactly what the database enforces. The reverse gap is closed too: a hand-written CHECK constraint the database enforces that authoring would never have generated comes back as `@@check(expression: <reprint>, map: "<name>")`, so it is a declared object from the first pull instead of an invisible extra a later destructive plan could drop. That inferred check warns (`PN_EXACT_NAME_BODY_COMPARISON`) the next time you run `contract emit` — expected, not a defect: the warning fires on any `map:` body regardless of who wrote it, and the comparison stays sound because both sides are Postgres's own reprint. Columns come back as the convenience types with their defaults, and only the arguments that differ: `int2` as `Int(storage: int2)`, `numeric(10,2)` as `Decimal(precision: 10, scale: 2)`, `varchar(12)` as `String(storage: varchar, length: 12)`, `json` as `Json`, `jsonb` as `Json(storage: jsonb)`, `timestamptz(3)` as `DateTime` (a JavaScript `Date`), a `timestamptz` with no declared precision as `DateTime(precision: 6)`, `timestamp(3)` as `DateTime(storage: timestamp)`, `date` as `Date`, `time` as `Time` and `interval` as `Duration` (ISO strings). A `Date` holds milliseconds, so a timestamp column whose values use microseconds reads with them dropped: change such a field to `DateTime(as: temporal)` or `DateTime(as: string)` to keep them. The result is a *starting point*, not the final contract — review and clean it up, then `db sign` to record the current contract hash as the contract signature (instead of letting `db init` try to recreate the schema from scratch). By default `db sign` also sets the `db` ref and stores the contract snapshot, so the next `migration plan` chains from the adopted schema — even when the database is named with `--db`. `--advance-ref <name>` writes another ref instead and `--no-advance-ref` writes none; in either case the next plan needs `--from` or a `db` ref you set yourself.

```bash
mkdir my-app && cd my-app
pnpm init
pnpm dlx prisma@latest orm init --yes --target postgres --authoring psl
# scaffold lands at src/prisma/; you'll overwrite the starter schema below
```

Then add the pack of each extension whose types the database uses, before you infer. `SELECT extname FROM pg_extension` lists the installed extensions. For `vector` or `postgis`, install `@prisma/orm-extension-pgvector` or `@prisma/orm-extension-postgis`; for a contrib module such as `ltree` or `hstore`, install `@prisma/orm-postgres-contrib`. Add the pack's `/control` entry to `extensions` in `prisma.config.ts` ([`contract.md`](contract.md)). Without it, `contract infer` fails with `CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED`, names the columns, and writes no schema. It also fails, with the PostGIS pack in place, on a column of one geometry type such as `geometry(Point,4326)`: follow "A column of one geometry type" in `node_modules/@prisma/orm-extension-postgis/README.md` first. If you took its route through a scratch copy, you already have the schema: skip the `contract infer` command below, which would fail again on the real database, and go on with the review.

Then, with `DATABASE_URL` set in `.env`:

```bash
pnpm prisma contract infer --db "$DATABASE_URL" --output src/prisma/contract.prisma
```

(Note: the flag is `--output`, not `--out`. `contract infer` replaces the starter contract `init` wrote there without asking; once you have edited that file, it asks first, and a run that cannot ask needs `--confirm src/prisma/contract.prisma`. Run `prisma contract infer --help` for the full surface.)

The agent should pause here and read the inferred PSL. Symptoms a re-author pass is needed:

- Tables Prisma 8 couldn't categorise (e.g. legacy linking tables you could express as relations).
- Missing `@unique` / `@index` hints Prisma 8 couldn't see.
- Field names you'd prefer to alias.
- An index whose definition in the database names an operator class (`SELECT indexdef FROM pg_indexes WHERE schemaname = '<schema>' AND indexname = '<name>'`), such as pgvector's `vector_cosine_ops` or pg_trgm's `gin_trgm_ops`. `contract infer` leaves the operator class out. Fix the line before you sign, or the baseline that the first `migration plan` writes fails on a new database, or builds the index with the default operator class. First write it as an expression index, ``@@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "item_embedding")``, and run `contract emit`.

  On **each** database, compare the operator class in your expression with that database's `indexdef`, whatever a dry run says: Prisma does not compare the class inside an expression, so no command reports a wrong one, and queries then stop using the index. Then take one of two routes.

  **No migrations yet**, and `prisma migration status --db <url>` does not show the change policy `migrate` alone. Do these steps for each existing database, naming it with `--db <url>`, because each can have another index name:
  1. Run `prisma db update --dry-run`. If it plans nothing, sign this database as below. Otherwise it lists the drop of the old index and the creation of one with a new name, and `db sign` refuses until that name exists.
  2. Compare the `CREATE INDEX` statement the dry run prints with `indexdef`. These differences are expected: the name, the quotes, `USING btree` where the statement has no `USING`, a default class that `indexdef` leaves out, and a class printed with its schema. Everything else must be the same. Then, with the user's agreement, rename the index: `ALTER INDEX "<schema>"."<old name>" RENAME TO "<name from the dry run>"`. Nothing is rebuilt. Always name the schema: another schema can have an index of the same name, and without a schema PostgreSQL renames the first one on the search path.
  3. Run the dry run again, check that it plans nothing, and sign this database as below. Do not let `db update` make the change on production or a large table: it builds the index again and blocks writes to the table meanwhile.

  **With migrations, or with that policy.** Do not sign: a database with the change policy `migrate` alone refuses it with `MIGRATION.CHANGE_POLICY_FORBIDS`, and any other would be left at a contract outside its migrations, which the next `db migrate` refuses. Plan a migration. On each database, compare the `CREATE INDEX` statement the plan prints with `indexdef`, rename the index, with its schema as above, to the name the plan shows before the deploy that applies the migration, run `prisma db migrate`, then `prisma db verify`.

  Details: "Adopting an existing index" in `node_modules/@prisma/orm-extension-pgvector/README.md`, and "Adopting an existing trigram index" in `node_modules/@prisma/orm-postgres-contrib/README.md`.

Then re-emit and sign:

```bash
pnpm prisma contract emit
pnpm prisma db sign     # the development database: writes the contract signature and sets the db ref
pnpm prisma db sign --db <url> --no-advance-ref   # each other existing database, production included
pnpm prisma db verify   # exit 0 immediately after a pull; exit 4 with findings if the DB drifts later
```

Then run the snippet from *Your first arc — connect, write, read* above, using one of your existing tables in place of the starter model. The arc is the same; only the path that got you there differs.

## Workflow — Leaving Prisma 7 with an operator class on an index

Use this when `contract:` is `prisma7Schema(...)` and an index in that schema has an operator class (`ops:`). Prisma 8's own schema has no syntax for one in a field list yet, so `contract print` fails with `CONTRACT.PRINT_UNSUPPORTED`. If the user has no reason to leave the Prisma 7 schema now, keep it as the source. The steps below rebuild no index. They assume `prisma/schema.prisma`.

1. **Stop Prisma 7 migrations, and match `ops:` to the database.** Run `SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, 3`. `indexdef` shows a class only when it is not the default. Delete each `ops:` whose class `indexdef` does not show, keep the others, and add one where `indexdef` shows a class that the schema lacks. If the project already has Prisma 8 migrations, run `prisma contract emit`, `prisma migration plan --name default-classes`, which has no operations, and `prisma db migrate` on each database. If you added an `ops:`, that plan fails: follow [`contract.md`](contract.md) § *Key Concepts*, "Operator classes of a Prisma 7 index".
2. **Without migrations yet, take ownership.** Run `prisma contract emit`, `prisma db sign` for the development database, `prisma db sign --db <url> --no-advance-ref` for each other existing one, and `prisma migration plan --name baseline`.
3. **Print.** Delete the `@@index` lines that still have `ops:` from the Prisma 7 schema, and keep a copy of them. Run `prisma contract print --output prisma/contract.prisma`. Do not run `prisma contract emit` before step 4, because the contract would lose those indexes.
4. **Add each index to its model in the printed file, as an expression index.** `@@index([title(ops: raw("text_pattern_ops"), sort: Desc), slug])` becomes:

   ```prisma
   @@index(expression: sql`"title" text_pattern_ops DESC, "slug"`, name: "doc_title_slug")
   ```

   Write the whole field list in order: the quoted database column names, each followed by its class, with any parameters `indexdef` shows, and then its sort order. Keep `type:`, in lower case. Use `name:`, not `map:`. Point `contract:` at `./prisma/contract.prisma` without `requiredCapabilities`. Run `prisma contract emit` and `prisma migration plan --name operator-class-indexes`. The plan drops each old index and creates a new one, whose name has a hash added.
5. **On each database, compare the planned `CREATE INDEX` with `indexdef`.** The differences to expect are those listed under *Workflow — Brownfield-DB*. No command reports a wrong class inside an expression, and queries then stop using the index. For any other difference, correct the line, emit, delete the planned migration and plan it again. If only one database differs, do not rename the index there: the migration then builds the right one, and blocks writes to the table meanwhile.
6. **On each database, rename, then migrate.** With the user's agreement, run `ALTER INDEX "<schema>"."<old name>" RENAME TO "<name from the plan>"` just before `prisma db migrate` (`--db <url> --no-advance-ref` for a database other than the development one), then `prisma db verify`. The migration then leaves the index as it is. Without the rename it builds the index again and blocks writes to the table meanwhile, which can take long on production or a large table.

## Commands you'll use day-to-day

A reference table — not a script to recite at the user. Commands surface in the workflow above as the user's next move requires them; this table is here for the moment the user asks for a wider view (typically after the first round-trip), and as a one-glance summary anyone newly oriented to Prisma 8 can scan. For flag-level detail, run `<command> --help`; the help output is the source of truth.

| What you want to do | Command | Deeper skill |
|---|---|---|
| Apply the current contract to the DB the first time | `prisma db init` | this skill |
| Re-emit `contract.json` + `contract.d.ts` after editing the contract source | `prisma contract emit` | `references/contract.md` |
| Move a database whose history does not need to be kept to the contract (no migration written) | `prisma db update` | `references/migrations.md` |
| Plan a migration from a contract diff | `prisma migration plan --name <slug>` | `references/migrations.md` |
| Apply pending migrations | `prisma db migrate` | `references/migrations.md` |
| Inspect the live database | `prisma db schema` | `references/debug.md` |
| Confirm the DB matches the contract (drift check) | `prisma db verify` | `references/debug.md` |
| Bring an existing DB into a Prisma 8 contract | `prisma contract infer --db "$DATABASE_URL"` | this skill (brownfield) |
| Decode a structured error envelope | (read the `code` / `why` / `fix` fields) | `references/debug.md` |
| Report a bug or request a feature | (file via the feedback skill) | `references/feedback.md` |

## Decision — PSL vs TypeScript authoring

- **PSL** (`contract.prisma`) — the default. Concise, declarative, familiar to anyone who has used Prisma. Recommended for most projects.
- **TypeScript** (`contract.ts`) — a programmatic builder. Use when the contract is genuinely computed (multi-tenant per-tenant variants), or when you reuse contract fragments across files. Extension types such as `pgvector.Vector(1536)` work in both. Pairs with the Vite plugin from `references/build.md` for auto-emit on save.

Switch authoring later by re-running `prisma orm init` in the same directory. The init flow detects the existing scaffold and prompts to reinit (non-interactive runs grant the consent with `--confirm <directory name>`). Existing contract content is *not* automatically translated — you'll re-author by hand in the target language.

## Common Pitfalls

1. **Running `prisma orm init <project-name>` with a positional argument.** `init` operates on the current working directory; there is no positional project-name argument. `mkdir foo && cd foo && pnpm dlx prisma@latest orm init`.
2. **`init` doesn't connect to your database.** It only scaffolds files and installs dependencies (and runs the initial `contract emit`). You connect with `db init` / `db update` / `db migrate`. If `init` succeeds and queries fail, the issue is `DATABASE_URL`, not `init`.
3. **Treating inferred PSL as the final contract.** `contract infer` produces a starting point. Don't `db sign` against a contract you haven't read.
4. **Forgetting to emit after editing the contract.** The contract artefacts (`contract.json`, `contract.d.ts`) are stale until you run `contract emit`. If the type-checker says a model "doesn't exist", you skipped emit.
5. **Setting `DATABASE_URL` in `prisma.config.ts` instead of `.env`.** Nothing reads `.env` on its own: the scaffolded `prisma.config.ts` starts with `import 'dotenv/config'`, and that import is what loads `.env` into `process.env` before the config (and the CLI running it) reads `process.env['DATABASE_URL']`. Keep the import; a config without it sees no `.env` values. Hardcoding the URL leaks credentials and bypasses per-environment overrides. See `references/runtime.md`.
6. **Hand-editing `contract.json` or `contract.d.ts`.** They're emitted artefacts; the next `contract emit` overwrites your changes. Edit the source instead.
7. **Using `--out` for `contract infer`.** The flag is `--output`.

## Look at the data

**Browse and edit data with Prisma Studio.** Run `prisma studio`.

- It opens Prisma Studio in your browser, served from a local web server, and runs until you stop it with Ctrl-C.
- It listens on port 5555, or on the next free port. `--port <n>` picks the port, and `--no-browser` only prints the address.
- It connects to the database `db.connection` names in `prisma.config.ts`, or to `--db <url>`.
- It works with PostgreSQL (Prisma Postgres included), MySQL and SQLite, not MongoDB.
- Its Migrations view lists the migrations Prisma recorded in the database. For a migration whose contract the database did not store (`db.ledgerContracts: false`), Studio 0.39.0 and later show the migration and its SQL, with the line "This migration's contract is not available, so its schema change cannot be shown." in place of its schema change: without the contract, no version can show it. Earlier versions draw such a migration as every model removed or every model added, which is not a real change. Until the `prisma` CLI serves Studio 0.39.0 (it served 0.38.0 when this was written), read that diff as unreliable.

## What Prisma 8 doesn't do yet

- **Migration from another ORM.** Prisma 8 doesn't migrate your schema *from* Drizzle / Sequelize / TypeORM / Kysely / Knex / a raw driver. A Prisma 6 MongoDB schema and a Prisma 7 Postgres schema are the exception: they can be the contract source as they are (`prisma6Schema` / `prisma7Schema`, see `references/contract.md`). For the others, treat the source as a brownfield database. On Postgres, `contract infer` writes a contract from it. Only the Postgres target implements inference: on SQLite, MySQL and MongoDB, `contract infer` fails with `CONTRACT.INFER_UNSUPPORTED`, so write the contract by hand. If you need a guided migration flow built-in, file a feature request via the `references/feedback.md` skill.
- **`prisma db push`-style production sync.** `db update` is for databases whose migration history does not need to be kept (local, development, staging, preview); for production, use migrations (`migration plan` + `db migrate`). Prisma 8 deliberately does not offer a "push-to-prod-without-a-migration" surface — see `references/migrations.md`.

## Reference Files

This skill is intentionally body-only; `prisma orm init --help`, `contract infer --help`, and `db sign --help` are the authoritative surfaces for flag-level detail. When in doubt, run `--help` and read the actual command's description rather than guessing from this skill.

## Checklist

- [ ] Confirmed which path applies (first-touch orientation / greenfield / brownfield) before proposing commands.
- [ ] **First-touch orientation:** named the contract path back to the user and framed its role (*source of truth from which query types, migrations, and runtime types flow*) before proposing any commands.
- [ ] **All paths:** brought the project to the *Your first arc* prerequisites (config, contract source, `db.ts`, `DATABASE_URL`, contract signature row) *before* writing application code.
- [ ] **All paths:** ran the first arc — one `create` + one `select` against the starter (or inferred) model — and got the round-trip working green.
- [ ] **All paths:** did *not* edit the contract source as part of the first arc. Schema extension is the *next* move, not the first.
- [ ] **All paths:** did *not* lead with a feature tour, capability inventory, or recital of CLI commands. Commands surfaced as the user's current move required them.
- [ ] Confirmed the user's target (`postgres` / `mongodb`) and authoring mode (`psl` / `typescript`).
- [ ] **First-touch orientation:** read `prisma.config.ts`, the contract source, `db.ts`, and `.env` before proposing anything — didn't assume what the scaffold tool / teammate left in place.
- [ ] **Greenfield path:** ran `prisma orm init` from the project directory — no positional project-name argument.
- [ ] **All paths (application projects):** the project ended up in the canonical `src/prisma/contract.{prisma,ts}` + `src/prisma/db.ts` + `migrations/app/` layout (what `init` scaffolds by default). An extension or aggregate-root package keeps its own `src/contract.{prisma,ts}` + `migrations/<timestamp>_<slug>/` layout — do not relocate it.
- [ ] **Brownfield path:** ran `contract infer --db "$DATABASE_URL" --output src/prisma/contract.prisma`, reviewed the result, fixed every index that has an operator class, then ran `contract emit`. With no migrations, ran `db sign` on the development database and `db sign --db <url> --no-advance-ref` on each other one; with migrations, planned one and ran `db migrate` instead. (By default `db sign` also sets the `db` ref, so the next `migration plan` chains from the adopted schema; not with `--no-advance-ref` or `--advance-ref <name>`).
- [ ] Set `DATABASE_URL` in `.env` and confirmed the value is reachable.
- [ ] Initialised the DB (`db init` greenfield / first-touch orientation) or signed the database (`db sign` brownfield with no migrations, `db migrate` with them — `db sign` by default sets the `db` ref too, with or without `--db`).
- [ ] Did NOT hand-edit `contract.json` or `contract.d.ts`.
- [ ] Did NOT set `DATABASE_URL` in `prisma.config.ts`.
- [ ] Confirmed the user understands what the *next* skill is for their workflow (typically `references/queries.md` for more queries, then `references/contract.md` when they're ready to extend the schema).
