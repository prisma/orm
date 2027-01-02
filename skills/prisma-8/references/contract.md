
# Prisma 8 — Contract Authoring

> **Edit your data contract. Prisma handles the rest.**

The data contract is the single source of truth for your data layer. You edit a contract source — `contract.prisma` (PSL, the canonical surface) or `contract.ts` (TypeScript builder) — and the framework derives types, migrations, and runtime configuration from it. The three-step user model:

1. **You edit your data contract.**
2. **The system plans the migrations for you.** (`references/migrations.md`)
3. **If you need a data migration, you write a `dataTransform` in `migration.ts` and execute it.** Inserts, updates and deletes go there, not in a `rawSql` step; the reference has the exception for SQLite and MySQL. (`references/migrations.md`)

Behind step 1 the agent runs `prisma contract emit` after every contract edit (or installs the Vite plugin so the bundler runs it on save — see `references/build.md`). Emit reads the contract source through the provider the database package picks from `contract:` in `prisma.config.ts`: a `.prisma` path, alone or in an entry with a `path`, goes to the Prisma schema provider, and a `.ts` path to the TypeScript one, then writes two artefacts colocated with the source:

- `contract.json` — the canonical, content-hashed Contract IR. Read by the planner, the runtime, and `db verify`.
- `contract.d.ts` — the precise TypeScript types the runtime + lanes propagate when you import `Contract` from it.

Both files are **emitted artefacts**. Edit the source; never the JSON or `.d.ts`.

## When to Use

- User wants to add, change, or remove a model / field / relation.
- User wants to add an index (including a descending column or a nulls placement), unique constraint, check constraint, enum, or value object (composite type).
- User wants to add a namespace block (Postgres schema) or a cross-contract foreign key.
- User wants to set `@@control` on a model or configure `defaultControlPolicy`.
- User wants to use a custom type from an extension (`pgvector.Vector(1536)`, `postgis.Geometry(...)`).
- User needs a column of a database type no Prisma column type covers (`tsvector`, `circle`, a domain): a raw column, ``Raw(sql`...`)``.
- User wants to install or configure an extension via `extensions: [...]` in `prisma.config.ts`, including `@prisma/orm-extension-supabase`.
- User is migrating between authoring sources (PSL ↔ TypeScript builder).
- User received `CONFIG.CONTRACT_MISSING`, `CONTRACT.VALIDATION_FAILED`, or `CONFIG.MISSING_EXTENSION_PACKS` from `contract emit`.
- User received `PSL_INVALID_INDEX`, or `CONTRACT.NAME_DUPLICATE` with `meta.reason: 'relation-index-name-taken'`, for a MongoDB relation.
- User needs to write or change a schema's `capabilities` block or `requiredCapabilities`, or received `CONTRACT.ARGUMENT_INVALID`, `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` or `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`, including a refusal of a database older than the oldest supported version ("This release of Prisma requires MySQL 8.4 or later").
- User mentions: *schema, fields, models, attributes, prisma schema, PSL, contract.prisma, contract.ts, contract.json, contract.d.ts, contract emit, database package imports, `@prisma/orm-postgres/config`, `@prisma/orm-postgres/contract-builder`, extensions, pgvector, postgis, supabase, requiredCapabilities, capabilities, `mysql8_4`, `postgres18`, `sqlite3_38`, oldest supported database version, namespaces, cross-space FK, `@@control`, enums, check constraints, `@@check`, value objects, validations, callbacks, soft delete, paranoid, scopes*. (The last cluster routes to *What Prisma 8 doesn't do yet* below.)

## When Not to Use

- User wants to apply a contract change to the DB → `references/migrations.md`.
- User wants to write a query against the contract → `references/queries.md`.
- User wants to wire `db.ts` (runtime entry point, middleware, env config) → `references/runtime.md`.
- User wants the Vite / bundler integration → `references/build.md`.
- User wants to set up Prisma 8 for the first time → `references/quickstart.md`.
- User wants a deeper read of a single structured error envelope → `references/debug.md`.
- User wants to file a missing-feature request → `references/feedback.md`.

## Key Concepts

- **The `@prisma/orm-<target>` package is the only surface user-authored code imports from.** For a Postgres app: `@prisma/orm-postgres/config`, `@prisma/orm-postgres/contract-builder`, `@prisma/orm-postgres/control`, `@prisma/orm-postgres/runtime`, `@prisma/orm-postgres/static`. Mongo has the same layout (`@prisma/orm-mongo/config`, `@prisma/orm-mongo/contract-builder`, `@prisma/orm-mongo/runtime`, `@prisma/orm-mongo/static`). Each extension publishes its own entry points — `@prisma/orm-extension-pgvector/control`, `@prisma/orm-extension-postgis/control`. **Never import the platform packages (`@prisma/orm-framework`, `@prisma/orm-family-*`, `@prisma/orm-target-*`, `@prisma/orm-toolchain`) from user code,** except a config built by hand, which imports its contract source provider. The database package bakes the family / target / adapter / driver wiring in. See *Common Pitfalls* #4.
- **Contract source.** A file the framework reads and lowers to the canonical Contract IR. Two flavours, both first-class:
  - **`contract.prisma` (PSL)** — schema-flavoured DSL. Canonical for typical apps and brownfield Prisma users. Wired by its path, `contract: './<path>/contract.prisma'`; the target config (`ormConfig`, below) sees the `.prisma` path and routes through the PSL provider. The schema lists the capabilities it requires in its `capabilities` block (see *Required capabilities* below).
    - **Until 9.0 the list may instead be in the config's entry,** `contract: { path: './<path>/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`, which projects written before the block use. Never both: a schema with a block whose entry also lists `requiredCapabilities` is refused. With neither, a SQL schema is refused, with the block to add. MongoDB has no capabilities, and its schema has no block.
    - **The first line of every `.prisma` file is `// use prisma-8`;** `orm init` and `contract infer` write it, and the language server only serves diagnostics, completion, and formatting on files that carry it (it still recognises the header earlier releases wrote and rewrites it on Format).
  - **`contract.ts` (TypeScript builder)** — programmatic authoring with `defineContract({...}, ({ field, model, rel, type }) => ({...}))` from `@prisma/orm-postgres/contract-builder` (or `@prisma/orm-mongo/contract-builder`, `@prisma/orm-sqlite/contract-builder`, `@prisma/orm-mysql/contract-builder`, `@prisma/orm-mariadb/contract-builder`). Wired by `contract: './<path>/contract.ts'` — the database package detects the `.ts` extension and routes through the TS provider. `defineContract` takes `requiredCapabilities` as its first argument's field, with the lists whose names a Prisma schema's `capabilities` block includes (see *Required capabilities* below), such as `[...postgres18, ...postgresDriver]` imported from `@prisma/orm-postgres/contract-builder`, or `[...mysql8_4, ...mysqlDriver]` from `@prisma/orm-mysql/contract-builder`; MongoDB's takes none. Use when you need programmatic composition (per-tenant variants, generated fields).
  - **An existing Prisma schema, during adoption.** A project that still runs an earlier Prisma can point `contract:` at its current `schema.prisma` instead of writing a Prisma 8 contract: `contract: prisma6Schema('prisma/schema.prisma')` from `@prisma/orm-mongo/config` reads a Prisma 6 MongoDB schema and takes no capability list, since MongoDB has none. `contract: prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres18, ...postgresDriver] })` from `@prisma/orm-postgres/config` reads a Prisma 7 Postgres schema, with the list in its options. Only these two databases have such a form; MySQL, MariaDB and SQLite have none. The earlier Prisma keeps owning the database; after each change there, run `contract emit` and `db sign`. A construct Prisma 8 cannot express fails `contract emit` with a `PSL.PRISMA6_MONGO_*` or `PSL.PRISMA7_*` diagnostic. The public guides for [PostgreSQL](https://www.prisma.io/docs/guides/upgrade-prisma-orm/postgresql) and [MongoDB](https://www.prisma.io/docs/guides/upgrade-prisma-orm/mongodb) have the steps.
    - **With `prisma6Schema`, Prisma 6 owns the database.** Change it with that one, then run only `contract emit` and `db sign`, never `db init` or `db update`, also when an error suggests it. `db update` plans to drop every collection the contract doesn't name, that of a model marked `@@ignore` included.
    - **A `PSL.PRISMA6_MONGO_*` message names the edit, and what it does to the app that still runs Prisma 6, or that Prisma 6 refuses the construct too.** Tell the user about that effect before you edit the schema. `PSL.PRISMA6_MONGO_CONTRACT_INVALID` gives no edit: it is a bug in Prisma ORM, so report it, and don't change the schema for it.
    - **Ids in a Prisma 6 MongoDB schema** may have any type MongoDB allows as `_id`: `String`, `Int`, `BigInt`, `DateTime`, `Bytes`, `Float`, `Boolean`, an enum or an ObjectId. An id marked `@ignore` must be an ObjectId, because Prisma 8 creates a document without it. A `Bytes` id in which another program stored UUIDs fails on read, and a filter for an equal id finds nothing, without an error: keep that model on Prisma 6 or use `db.raw`.
    - **An `Unsupported("...")` field,** which the Prisma 6 client hides, is read as `Bson`. Before you write to a model that has one, read [`queries-mongo.md` § *`Bson` fields*](queries-mongo.md#workflow--orm-writes).
- **Required capabilities.** Both kinds of SQL contract source list the capabilities they require in their own source: a Prisma schema in its `capabilities` block, a TypeScript contract in `defineContract`.
  - **The list holds every capability the contract requires.** A Prisma schema includes the lists the database package supplies by name, as `prisma orm init` writes it:

    ```prisma
    // use prisma-8

    capabilities {
      +postgres18
      +postgresDriver
    }
    ```

    The names to include: `+postgres18` and `+postgresDriver`, or `+postgres15` to `+postgres17` for an older PostgreSQL; `+mysql8_4` and `+mysqlDriver`; `+mariadb10_11` and `+mariadbDriver`; `+sqlite3_39` and `+sqliteDriver`, or `+sqlite3_38` for a SQLite library older than 3.39, which has no `FULL JOIN` or `RIGHT JOIN`. A TypeScript contract spreads the same lists from the database package's `/contract-builder`, such as `[...postgres18, ...postgresDriver]` or `[...mysql8_4, ...mysqlDriver]`. The version list is what that database version provides; the driver list is what the driver's connection provides, such as interactive transactions. Both forms give the same `contract.json` and profile hash.
  - **The block is written once, at the top level of one schema file.** Each member is a key, such as `db.returning`, alone on its line, or an inclusion such as `+postgres18`. A key the block gets twice is an error, so include one version list only. The [capabilities reference](https://github.com/prisma/orm/blob/main/docs/reference/capabilities.md) has the full rules.
  - **To leave one key out of a version's list,** write the keys out and delete it. `prisma contract print` prints the schema with the block written out key by key; copy that block over yours and delete the key. Or declare a `capabilities mixin` of your own with the keys you want and include it. In TypeScript, filter the list: `[...mysql8_4.filter((c) => c !== 'db.defaultInInsert'), ...mysqlDriver]`.
  - **Moving a project from the config's list to the block:** delete the `requiredCapabilities` line beside the contract path in `prisma.config.ts` (the entry becomes `contract: './src/prisma/contract.prisma'`), and add a block that includes the same lists, such as `+postgres18` and `+postgresDriver` for `[...postgres18, ...postgresDriver]`. Emit: the list, and so the profile hash, is unchanged, and no database needs signing again.
  - **The list must not be empty, and nothing is added to it.** An empty block, or an empty list in `defineContract` or a config entry, is refused on every SQL database, PostgreSQL included, and so is a missing list. Only a source the config builds itself may be given an explicit empty list (next point).
  - **A source the config builds itself,** with `prismaContract(path, { … })` and the core `defineConfig`, reads its schema's block. To include `+postgres18` and the other supplied lists it needs them passed in: `prismaContract(path, { capabilityMixins, … })`, with `capabilityMixins` from `@prisma/orm-<database>/config`. Without them, `+postgres18` is a mixin it cannot find, and a block that writes out its keys still works. With no block and no `requiredCapabilities` option, it is refused with `CONTRACT.ARGUMENT_INVALID`. An app does not pass `requiredCapabilities: []` to get past that: the contract then requires nothing, so features that need a capability, such as `transaction()`, are unavailable.
  - **After changing the list:**
    1. Run `prisma contract emit` with the CLI, and commit what it writes, including the migration snapshot of the current contract if it rewrote one.
    2. The new code is deployed to each environment, usually by the user.
    3. Each database that existed before the deploy is signed once, after the new code is live against it, with `prisma db sign --no-advance-ref`, since its signature records the old list. You usually cannot reach production: tell the user the command, the database and when.
    4. If the database's change policy refuses it, the same command with `--force`; ask the user before running `--force` against production.

    `db migrate` signs for the new list only when it applies a migration; with nothing to apply, it leaves the old list in the signature, so a deploy that runs `db migrate` still needs that one `db sign`. Do not put `db sign` in a start script.
- **`prisma.config.ts`.** Wires the contract source, the database connection, the migrations directory, and any installed extensions. The file is an *envelope*: the unified CLI's `definePrismaConfig({...})` from `prisma/config` wraps an `orm:` section built by the target's `defineConfig` — conventionally imported as `ormConfig` from `@prisma/orm-postgres/config` (or `@prisma/orm-mongo/config`). There is no flat form; a bare `defineConfig({ contract, ... })` default export fails with `CONFIG.VERSION_MARKER_MISSING`. Pass `formatter: { indent, newline }` to `ormConfig` to set how `prisma contract format` and the language server lay out PSL files: `indent` is a whole number of spaces, 1 or more (default 2), or `'tab'`. `newline` is `'LF'` or `'CRLF'` (default `'LF'`, on every operating system).

  ```typescript
  // prisma.config.ts — what `prisma orm init` scaffolds
  import 'dotenv/config';
  import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';
  import { definePrismaConfig } from 'prisma/config';

  export default definePrismaConfig({
    orm: ormConfig({
      contract: './src/prisma/contract.prisma',
      db: { connection: process.env['DATABASE_URL']! },
    }),
  });
  ```

  The fields `ormConfig` accepts: `contract` (the path of a `.ts` or `.prisma` source; for a Prisma schema that keeps its list in the config, the entry `{ path, requiredCapabilities }`; or, during adoption, `prisma7Schema(...)` on PostgreSQL or `prisma6Schema(...)` on MongoDB), `output` (optional override for where `contract.json` lands), `db` (`{ connection?: string }`), `extensions` (array of control descriptors), `migrations` (`{ dir?: string }`), `formatter` (`{ indent?: number | 'tab'; newline?: 'LF' | 'CRLF' }`). Without `output`, the path for `contract.json` is derived from `contract` (e.g. `./src/prisma/contract.prisma` → `./src/prisma/contract.json`). Keep `import 'dotenv/config'` when the config reads `process.env`.
- **Emit pipeline.** `prisma contract emit --config <path>?` reads `prisma.config.ts`, calls the provider the database package picked, validates the resulting Contract, then atomically writes `contract.json` + `contract.d.ts` colocated with the source.
- **Extension namespaces.** Extensions contribute namespaced constructors (`pgvector.Vector(1536)`, `postgis.Geometry(...)`) and type aliases. Install them by adding the descriptor to **two** places — both fields are named `extensions`, but the two surfaces consume two different descriptor types and shapes:
  - **In the config (database package and core):** `extensions: [pgvector]` — array of *control* descriptors imported from `@prisma/orm-extension-<name>/control`.
  - **In the TS builder's `defineContract` (only when authoring `contract.ts`):** `extensions: { pgvector }` — record of *pack* descriptors imported from `@prisma/orm-extension-<name>/pack`.
- **Contract space.** Every package that emits a contract owns its own *contract space* — a `prisma.config.ts` at package root, a contract source, the colocated emitted artefacts, and a `migrations/` directory. **There are two intentional on-disk layouts**, picked by whether the contract space is the consuming application or a contract-space package (an extension, an internal aggregate-root package, etc.):
  - **Application layout** (what you use when building an *app*). `prisma.config.ts` at repo root; `src/prisma/contract.{prisma,ts}`; `src/prisma/contract.{json,d.ts}` colocated; `src/prisma/db.ts` colocated; migrations under `migrations/app/<timestamp>_<slug>/`. The `app/` segment is the consuming application's space-id; extension space-ids land in sibling `migrations/<extension-space-id>/` directories that the extension packages manage. This is what `examples/prisma-8-demo` uses and what `prisma orm init` scaffolds by default (`src/prisma/contract.prisma` with `db.ts` beside it).
  - **Contract-space-package layout** (what you use when *publishing* a contract-space package — extensions, internal monorepo packages). `prisma.config.ts` at package root; `src/contract.{prisma,ts}` directly (no `prisma/` subdir); `src/contract.{json,d.ts}` colocated; `migrations/<timestamp>_<slug>/` directly under `migrations/` (no `<space-id>` segment — the package *is* a single space). Documented in `.cursor/rules/contract-space-package-layout.mdc` and ADR 212.

  Both layouts let `ormConfig`'s `contract:` path point at the source; the framework derives everything else (emit output, migration root) from there. Pick the layout that matches what you're building and stick with it — don't mix.

## Diagnostic codes you route on

`prisma contract emit`, `db sign`, `db verify` and the migration commands (`db migrate`, `db update`, `db init`) surface structured errors with stable codes; branch on `code` rather than message text.

| Code | Meaning | Next move |
|---|---|---|
| `CONFIG.CONTRACT_MISSING` | `contract` not set in `prisma.config.ts`. | Add `contract: './src/prisma/contract.prisma'` (app layout; `'./src/contract.prisma'` in the contract-space-package layout), or `contract: './src/prisma/contract.ts'`, to the `ormConfig({...})` section. The source lists its required capabilities: a schema in its `capabilities` block, a TypeScript contract in `defineContract`. |
| `CONTRACT.ARGUMENT_INVALID` | The contract's `requiredCapabilities` is empty in `defineContract` or the config's entry, or missing from `defineContract`, `prisma7Schema` or `prisma7Contract`. Also when a Prisma schema has no `capabilities` block and the config lists none, or when a schema has a `capabilities` block and the config's entry also has `requiredCapabilities`. | For a missing or empty list, the message shows what to write: the line and its import, such as `requiredCapabilities: [...mysql8_4, ...mysqlDriver]` from `@prisma/orm-mysql/config`, or for a Prisma schema the `capabilities` block. For a source the config builds itself, it names the places to write the list: import the lists from the `@prisma/orm-<database>/config` it names. For a list in both places, delete the `requiredCapabilities` line beside the contract path. Then emit. |
| `PSL_DUPLICATE_DECLARATION` in a `capabilities` block | A key the block gets twice: written twice (`Duplicate capability "db.returning"`), written after an inclusion that provides it (`Duplicate capability "db.returning": mixin "postgres18" already provides it`), or included twice, such as `+postgres17` with `+postgres18` (`Mixin "postgres18" provides "db.checkConstraint", … which mixin "postgres17" already provides. Include only one of these lists`). | Delete the repeated key, or include only one version's list. |
| `PSL_UNRESOLVED_REFERENCE` on an inclusion | `Cannot find mixin "postgres71"; the mixins this schema's source supplies are postgres15, postgres16, postgres17, postgres18 and postgresDriver`. A misspelt name, or a source that was given no supplied mixins (a config built with the core `defineConfig` and `prismaContract` without `capabilityMixins`). | Fix the name to one the message lists. With no list in the message, as `PSL_CAPABILITIES_UNKNOWN` beside it says, pass `capabilityMixins` from `@prisma/orm-<database>/config` to `prismaContract`, or write the keys out. |
| `PSL_CAPABILITIES_UNKNOWN` | `The capabilities block has errors, so the capabilities this contract requires are not known.` Reported beside the block's own errors (a mixin that cannot be found, a key that is not two names joined by one dot, an empty block); the checks that need the list, such as whether `@@check` may be used, are skipped until they are fixed. | Fix the other errors reported in the block; this one then goes too. |
| `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` / `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`: the database is too old | `db sign`, `db verify` or a migration command read a version older than the oldest supported one: "This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36." A MySQL-compatible server that reports an 8.0 version (Aurora MySQL 3, TiDB, a server behind ProxySQL answering itself) is refused the same way. | Upgrade the database, or make the server report its real, supported version. A server made to report 8.4 must have the feature of every key in `mysql8_4`, or the contract must filter out the keys it lacks. Otherwise stay on the release the project is on. No setting relaxes the check. |
| The same codes: the database lacks keys | The database's version is supported, but older than the version that first provides a key the contract requires. | Upgrade the database to the version the message names, or, if the space is the application's, leave those keys out of the list with a filter, then emit and sign. An extension's space cannot be filtered: upgrade the database, or the extension to a release that does not require the key. |
| The same codes: no version provides a key | "requires unrecognized database capabilities": a space's list holds a `db.` key no version of the database provides, such as a mistyped one, one from another database, or one an earlier release used (`db.limit`, `db.orderBy`, `db.foreignKeys`, `db.enums`). The message names the space. | If it is the application's space, remove the key from the list, then emit and sign. If it is an extension's, the application cannot edit its list: upgrade the extension to a release whose peer dependency on `@prisma/orm-*` packages includes this release. |
| The same codes: the version could not be read | "Prisma could not read this database's MySQL version…" | Check that the connection reaches the database Prisma expects, and that `SELECT VERSION()` returns its version over that connection (for SQLite, run `node -p process.versions.sqlite` with the Node that runs Prisma). |
| `CONFIG.VERSION_MARKER_MISSING` | The default export was not produced by `definePrismaConfig` / `ormConfig` (a flat `defineConfig({...})`, a plain object, or a Prisma 7 config). | Rewrite to the envelope form in *Key Concepts* above. |
| `CONTRACT.VALIDATION_FAILED` | Source loaded but the Contract IR failed structural validation. | Read `meta.errors` for the offending model/field, fix the source, re-emit. |
| `PSL_INVALID_INDEX` at a relation field / `CONTRACT.NAME_DUPLICATE` with `meta.reason: 'relation-index-name-taken'` | On MongoDB, a relation needs an index whose name an index of yours has, and yours does not serve the relation. | See *MongoDB — the index of a relation* below. |
| `CONFIG.MISSING_EXTENSION_PACKS` | The contract uses a namespaced constructor (e.g. `pgvector.Vector(...)`) but `extensions` in the config does not list a matching descriptor. `meta.missingExtensionPacks` names them. | Install the package, import its control descriptor (`import pgvector from '@prisma/orm-extension-pgvector/control'`), add it to `extensions: [...]` in `ormConfig({...})`. |

## Workflow — Read the contract source of truth

The concept: every contract change starts by locating the source file. The config is authoritative — read `prisma.config.ts`, find the `contract:` field (a `.ts` path string, or an entry whose `path` names the Prisma schema), and open the file it points at. The same field tells you the installed `extensions: [...]`.

```bash
cat prisma.config.ts
```

If `contract:` is an entry, or a string ending in `.prisma`, the source is PSL: read its `path`. If it is a string ending in `.ts`, the source is the TS builder. If it is `prisma7Schema(path, …)` or `prisma6Schema(path)`, the source is the earlier Prisma's `schema.prisma` at that path; see *An existing Prisma schema, during adoption*. If `prisma.config.ts` is missing, route to `references/quickstart.md`.

## Workflow — Edit a model / field / relation (PSL)

The concept: PSL models lower to tables (or collections, on Mongo); fields lower to columns; `@relation(...)` declares the FK side. The other model gets a relation to `include` only when it declares a back-reference, which has no `fields`/`references`: a list field (`posts Post[]`), or an optional singular field for a one-to-one (`profile Profile?`). A singular back-reference expects the FK to be unique:

- **On a SQL database**, the FK fields need `@unique`, or `@@unique([...])` on the FK side; otherwise emit fails with `PSL_NON_UNIQUE_BACKRELATION`.
- **On MongoDB**, emit does not check it. Without a unique key several documents can match, and `include` returns any one of them. Put `@unique` on the FK field if it is required. Not if it is optional: MongoDB counts a missing or null key as a value, so a second document without one could not be stored. For an optional field, use an index that leaves such documents out, which names the field as it is stored: `@@unique([userId], filter: "{\"userId\": {\"$type\": \"objectId\"}}", map: "userId_unique")` for an `ObjectId?` field. A new one needs the `map`, because the relation gets an index of its own named `userId_1` (*MongoDB — the index of a relation* below). If the schema already has this index without `map`, don't add one: that would drop the unique index and build it again. Leave it, and add the line the error gives, such as `@@index([userId], map: "userId_lookup")`.

```prisma
model User {
  id    Int    @id @default(autoincrement())
  email String @unique
  posts Post[]
}

model Post {
  id       Int    @id @default(autoincrement())
  title    String
  authorId Int
  author   User   @relation(fields: [authorId], references: [id], onDelete: Cascade)

  @@unique([title, authorId])
  @@index([authorId])
}
```

Then run `pnpm prisma contract emit` (or rely on the Vite plugin — see `references/build.md`). Specify cascade behaviour explicitly with `onDelete` / `onUpdate`; the default is `Restrict`.

**On MongoDB, leave out the `@@index([authorId])` of this example.** The relation gets that index itself; see *MongoDB — the index of a relation* below.

**Integer, decimal, float, text, boolean, binary and JSON types.** On PostgreSQL, `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are convenience types: bare, each is the usual type (`Int` an `int4`, `BigInt` an `int8` read as a `bigint`, `Decimal` a `numeric` read as a `BigNumber` from `bignumber.js`, `String` a `text`, `Json` a `json`). An optional `storage` chooses another database type, and `BigInt` and `Decimal` also take `as`: `Int(storage: int2)`, `BigInt(as: number)` (an `int8` read as a `number` in the safe-integer range), `BigInt(storage: numeric)` (an integer of any size, read as a `bigint`), `Float(storage: float4)`, `Decimal(precision: 10, scale: 2)`, `Decimal(as: string)` (a `numeric` read as decimal text such as `"12.50"`), `String(storage: varchar, length: 12)`, `String(storage: char, length: 3)`, `Json(storage: jsonb)`. Import `BigNumber` from the target's package, `@prisma/orm-postgres/runtime` (on MySQL `@prisma/orm-mysql/runtime`, on MariaDB `@prisma/orm-mariadb/runtime`, on MongoDB `@prisma/orm-mongo/bson`); a write refuses any other value. Compare with `eq`, `lt`, `gt`, `lte`, `gte` or `comparedTo`, not `<`; round with `dp(n)` or `toFixed(n)`; `div` rounds to 20 digits after the point unless `BigNumber.config({ DECIMAL_PLACES })` on the class the target's package exports sets another number, for every value of that class; the class keeps no trailing zeros (`1.50` prints `1.5`); and `toString()` and `JSON.stringify` use exponent notation for long values (`1e+21`), where `toFixed()` prints every digit. `String(length: 12)` is refused: `length` applies only to `varchar` and `char`. The contract stores the explicit type each call chooses, named after the database type (`Int2`, `Int4`, `Int8BigInt`, `Int8Number`, `NumericBigNumber`, `NumericString`, `NumericBigInt`, `Float4`, `Float8`, `Text`, `Varchar`, `Char`, `Bool`, `Bytea`, `Jsonb`; a `json` column is `PlainJson`), and writing that type directly is the same. A `json` column cannot be filtered by equality, and PostgreSQL refuses an index or a unique constraint on it; write `Json(storage: jsonb)` for a JSON field that needs any of these. In a TypeScript contract: `type.BigInt({ as: 'number' })`, `type.String({ storage: 'varchar', length: 64 })`, `type.Json({ storage: 'jsonb' })`. On SQLite, `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are convenience types too, each with one `storage`, the SQLite column type: the contract stores `IntegerNumber` (`Int`, and `BigInt(as: number)`), `IntegerBigInt` (`BigInt`), `Real`, `DecimalString` (`Decimal`), `Text`, `IntegerBoolean` (`Boolean`), `Blob` or `PlainJson`, and writing that type directly is the same. Its column helpers are named after these types: `integerNumberColumn`, `integerBigIntColumn`, `realColumn`, `decimalStringColumn`, `textColumn`, `integerBooleanColumn`, `blobColumn`, `plainJsonColumn`. A SQLite `Boolean` is an `integer` column holding 0 or 1; `@default(true)` is written `DEFAULT 1`, and reading any other stored value raises `RUNTIME.DECODE_FAILED` naming the column. An `Int` (`IntegerNumber`) write refuses a number that is not an integer in the safe-integer range, such as `1.5`. A SQLite `Decimal` is decimal text such as `"12.50"` in a `text` column: a write refuses other text, and since text compares by its characters it takes equality filters only, with no ordering and no aggregates. On MySQL and MariaDB, the eight names are convenience types too: the contract stores `Int4` (`Int`, an `int`), `Int8BigInt` (`BigInt`) or `Int8Number` (`BigInt(as: number)`), both a `bigint`, `Float8` (`Float`, a `double`), `NumericBigNumber` (`Decimal`, a `decimal(65,30)`) or `NumericString` (`Decimal(as: string)`, the same column; an unwritten `precision` is 65 and an unwritten `scale` 30, so `Decimal(precision: 40)` is `decimal(40,30)`, unlike PostgreSQL: write both), `Varchar` (`String`, a `varchar(191)` unless `length` is written) or `Text` (`String(storage: text)`), `Bool` (`Boolean`, a `tinyint(1)` holding 0 or 1), `Longblob` (`Bytes`) or `PlainJson` (`Json`, a `json` column, which MariaDB stores as `longtext` with a `json_valid` check). A MySQL `Decimal(as: string)` reads as the server prints it, padded to the column's scale (`"1.50"` in a `decimal(10,2)`); a bare `Decimal` reads that value as a `BigNumber`, which prints `1.5`, and refuses `NaN` and the infinities. Neither has an `avg`. A `Json` field has no equality filter or ordering. A `Bytes`, `Json` or `String(storage: text)` field cannot be an `@id`, and on MySQL not `@unique` either: `db migrate` fails, because MySQL needs a prefix length Prisma does not write. Defaults: `@default(true)`, ``@default(longblob`00ff`)``, ``@default(json`{"a": 1}`)``.

**Date and time types.** On PostgreSQL, write a field with a convenience type named for what it means: `DateTime` (a moment in time, a `timestamptz(3)` read as a JavaScript `Date`), `Date` (a calendar date, read as a string such as `"2024-02-29"`), `Time` (a time of day, read as a string) or `Duration` (an ISO 8601 duration string such as `"P1M"`). None needs `Temporal`. Optional arguments choose another explicit type: `as`, the value the application reads (`jsDate`, `temporal` or `string` for `DateTime`; `string` or `temporal` for `Date` and `Time`; `string` or `parts` for `Duration`), `storage`, the database type that stores it (`timestamptz` or `timestamp` for `DateTime`; `time` or, with `as: string`, `timetz` for `Time`), and `precision`: `DateTime(as: temporal)`, `DateTime(storage: timestamp)`, `Time(precision: 0)`. The contract stores only the explicit type, and `contract print` writes it; the full table is [Scalar types](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md). SQLite has the same four types with the same defaults, all stored as text: `DateTime` reads a `Date`, `DateTime(as: temporal)` a `Temporal.Instant` and `DateTime(as: string)` the stored text `"2024-01-01T00:00:00.000Z"`; `Date` and `Time` read `"2024-02-29"` and `"09:30:00.000"`, or `Temporal.PlainDate` and `Temporal.PlainTime` with `as: temporal`; `Duration` reads an ISO 8601 duration. SQLite has no `storage` choices and no `precision`: an instant and a time hold milliseconds. MySQL and MariaDB have the same four types with the same defaults: `DateTime` is a `datetime(3)` read as a `Date`, `storage: timestamp` picks a `timestamp` column (1970 to 2038), and `as: temporal` and `as: string` default to `precision: 6`; `Date` and `Time` read `"2024-02-29"` and `"09:30:00"`; `Duration` is ISO 8601 text in a `varchar(191)`. Every MySQL and MariaDB instant is UTC, and a value written with more fraction digits than its column holds is cut to the column's precision, not rounded, but a value with digits below a microsecond (a `Temporal` value ending in `.123456789`) is refused, so round it to microseconds first; a column with no written precision holds whole seconds. `Time(3)` is refused, because the first argument is `as`; write `Time(precision: 3)`. In a TypeScript contract the helpers take one object: `type.DateTime({ as: 'string', precision: 6 })`, `type.Time({ storage: 'timetz' })`.

**Temporal columns.** On PostgreSQL, `DateTemporal`, `TimestampTemporal(p)`, `TimestampInstant(p)`, `TimestamptzTemporal(p)` and `TimeTemporal(p)`, on SQLite `DatetimeTemporal`, `DateTemporal` and `TimeTemporal`, on MySQL and MariaDB `DatetimeTemporal(p)`, `TimestampTemporal(p)`, `DateTemporal` and `TimeTemporal(p)`, on MongoDB `DateInstant`, `DateTemporal` and `TimeTemporal` (and a convenience type with `as: temporal` on any of them) read and write `Temporal` values (`Temporal.PlainDate`, `PlainDateTime`, `Instant` for both instant types, `PlainTime`), never JavaScript `Date`. They need a global `Temporal` at query time: Node.js 26.8.2 and later ship `globalThis.Temporal`; 26.8.1 and earlier — including every 22 and 24 release — do not, and the first read or write of such a column throws `RUNTIME.TEMPORAL_UNAVAILABLE`. On those runtimes either `import 'temporal-polyfill/full/global'` before the first query (add `temporal-polyfill` as a dependency) or author the column as `DateString` / `TimestampString(p)` / `TimestamptzString(p)` / `TimeString(p)`, which carry ISO 8601 text, the same on every server (`2024-01-01T00:00:00Z` for a `timestamptz`, the instant in UTC), and need no `Temporal`, or as `TimestamptzJsDate(p)` / `TimestampJsDate(p)`, which read a JavaScript `Date`. `IntervalParts(p)` reads `{ months, days, micros }` and `IntervalString(p)` an ISO 8601 duration such as `P1Y2M`. `prisma contract emit`, `prisma db init` and the other commands need no global `Temporal`: the Postgres, SQLite, MySQL, MariaDB and MongoDB targets load `temporal-polyfill` as a fallback `Temporal` for the control plane, and set no global. `temporal-polyfill` is a required peer dependency of `@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`. npm, pnpm and bun install it automatically. With Yarn, add `temporal-polyfill` (`^1.0.4`) to the project's dependencies, or the commands fail because Node.js cannot find the package. That fallback is held once per process. An application that loads control-plane code in its own process, such as server code under `vite dev` with the Prisma Vite plugin or a script that calls the control client, decodes dates without its own `Temporal`, and then fails in production. An application that uses the Temporal codecs must load its own `Temporal`. A TypeScript contract file that constructs a `Temporal` value must load an implementation too.

`@@index` also accepts `expression:` (instead of a fields list), `where:` (partial-index predicate), `unique:`, `type:`/`options:` (target-registered access method), and `name:` xor `map:`. Raw SQL in `expression:` and `where:` is a `sql` literal; a quoted string is refused with `PSL_VALUE_TYPE_INCOMPATIBLE`, whose message gives the rewrite:

```prisma
@@index(expression: sql`lower(email)`, name: "users_email_lower")
@@index([authorId], where: sql`(archived_at IS NULL)`, name: "posts_author_active")
```

- **`name:`** declares a wire-named index: its physical name is `<name>_<8-hex hash>`, a hash of the index's definition, and on PostgreSQL a rename is planned as `ALTER INDEX … RENAME`.
- **Neither `name:` nor `map:`:** on SQL the index is wire-named too, under the prefix `<table>_<columns>_idx`. On MongoDB it is named after its keys, such as `authorId_1`.
- **`map:`** adopts an exact physical name verbatim, for infer-captured objects. Combining it with a SQL body warns, because drift detection byte-compares the authored text against Postgres's reprint; with an expression that is a plain column and its operator class (a pgvector or trigram index such as `"embedding" vector_cosine_ops`), Postgres reads it back as a column without the operator class, so the schema check fails and the migration rolls back; use `name:` there.
- **`expression:`** requires `name:` or `map:`.
- **Spatial indexes (PostGIS):** `@@index([location], type: "gist", name: "cafe_location")` on a `postgis.Geometry` field serves `<field>_nearest`, ordering by `stDistance`, `stDwithin` and the predicates other than `stDisjoint`. For `stDwithinMeters`, index the column cast to `geography`: ``@@index(expression: sql`("location"::geography)`, type: "gist", name: "cafe_location_geography")``. See `node_modules/@prisma/orm-extension-postgis/README.md`.
- **TypeScript:** the builder mirrors this via `constraints.index([cols.x], {...})` / `constraints.index({ expression, ... })`, where `expression` and `where` are `sql` values such as ``sql`lower(email)` `` (a string does not compile) — see `packages/2-sql-family/2-authoring/contract-ts/README.md`.

**Ordered index columns.** A field in an `@@index` list may be written with `sort`. On MongoDB it gives the direction only, as in `sort(createdAt, Desc)`. On the SQL targets it gives the direction (`Asc` or `Desc`), its nulls placement (`nulls: First` or `nulls: Last`), or both: `sort(field, Desc)`, `sort(field, Desc, nulls: Last)`, `sort(field, nulls: First)`. A field written plainly is ascending, so write `sort(...)` only for what differs. On PostgreSQL:

```prisma
model Post {
  id          Int       @id
  authorId    Int
  author      User      @relation(fields: [authorId], references: [id])
  createdAt   DateTime
  publishedAt DateTime?

  @@index([sort(authorId, Desc)])
  @@index([authorId, sort(createdAt, Desc)])
  @@index([sort(publishedAt, Desc, nulls: Last)])
}
```

PostgreSQL places nulls last in an ascending column and first in a descending one, so `nulls:` is worth writing only for the other placement, as on `publishedAt` above.

| Database | Direction | Nulls placement |
| --- | --- | --- |
| PostgreSQL | created as written, compared by `db verify` | created as written, compared by `db verify` |
| MySQL, MariaDB, SQLite | created as written, compared by `db verify` | refused, see below |

- **A nulls placement needs `db.indexNullsOrder`.** `+postgres15` to `+postgres18` include this capability; no MySQL, MariaDB or SQLite list does, because those databases cannot store a nulls placement in an index. Without it, `prisma contract emit` refuses, with `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET`, each `sort(...)` that places nulls; the message names the model and field and the capability `db.indexNullsOrder`, and says to remove `nulls` and keep the direction, or, if your database provides it, to add the capability instead.
  - On MySQL, MariaDB and SQLite, remove `nulls:`: keep the direction, or write the plain field if no direction is left.
  - On MySQL, MariaDB and SQLite, do not add the capability to the `capabilities` block by hand: signing refuses a capability the database does not provide, and planning a migration refuses the index with `CONTRACT.INDEX_INVALID`.
- **A field written with `sort(...)`, `Asc` included, needs an index type that keeps values sorted.** An index without `type:` does. With `type:`, on PostgreSQL only `btree` does: `@@index([sort(title, Desc)], type: "gin")` is refused at `prisma contract emit` with `CONTRACT.INDEX_INVALID`, while `@@index([tags], type: "gin")` on a `String[]` field is accepted. A GIN index on a plain text column needs an operator class, unless the contract declares `extension btree_gin {}`, which gives text, numbers and timestamps a default one for equality and range filters; for a fast `ilike`, use the pg_trgm trigram index in "PostgreSQL contrib modules" below. MySQL, MariaDB and SQLite register no index types, so `type:` is refused there whatever the fields.
- **A primary key or unique constraint has no direction.** `sort(...)` in `@@unique([...])` or `@@id([...])`, and `sort:` on `@unique` or `@id`, are refused with `PSL_CONSTRAINT_SORT_UNSUPPORTED`. For a unique index with a direction, write `@@index([sort(email, Desc)], unique: true)`; the message gives this with the attribute's own fields. For a primary key, keep `@@id` or `@id` without `sort`, and add that unique `@@index` if the direction matters.
- **The contract keeps what you wrote.** A wire-named index's name ends in a hash of its definition, so a change the database does not see still renames the index: replacing `x` with `sort(x, Asc)`, or `sort(x, Desc)` with `sort(x, Desc, nulls: First)` on PostgreSQL. On PostgreSQL the migration renames the index; on MySQL, MariaDB and SQLite it creates an index under the new name and drops the old one. Write the plain field for an ascending column with the default nulls placement.
- **On SQL, an index can stand in for a foreign key's own index.** Unless its relation says otherwise with `index:`, Prisma creates an index for each foreign key on its columns. An `@@index` without `unique:`, `where:` or `type:` that lists exactly those columns in the same sequence takes its place, whatever the direction or nulls placement of its columns; so does a primary key, a unique constraint, or a unique index without `where:` on those columns. Above, `@@index([sort(authorId, Desc)])` backs the `author` relation, and the contract adds no second index on `authorId`. Do not add one.
- **MySQL and MariaDB with a descending foreign key index.** On MySQL, InnoDB still adds its own ascending index on `authorId` for the foreign key, named after the foreign key, and `db verify` does not report it. MariaDB uses the descending index for the foreign key and adds none. Leave the InnoDB index as it is: migrations do not create it, and a migration that drops the foreign key drops it too.

**Ordered index columns in a TypeScript contract.** Write an ordered column with `sort(col, { direction, nulls })`, imported from the database package's `contract-builder` entry, with `direction` `'asc'` or `'desc'` and `nulls` `'first'` or `'last'`, at least one of the two. Use it in `constraints.index`, which the callback form of a model's `.sql(...)` provides together with `cols`: `.sql(({ cols, constraints }) => ({ ... }))`. A unique index with a direction is `constraints.index([sort(cols.email, { direction: 'desc' })], { unique: true })`.

```typescript
import { defineContract, postgres18, postgresDriver, sort } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type }) => ({
    models: {
      Post: model('Post', {
        fields: {
          id: field.column(type.Int()).id(),
          authorId: field.column(type.Int()),
          createdAt: field.column(type.DateTime()),
          publishedAt: field.column(type.DateTime()).optional(),
        },
      }).sql(({ cols, constraints }) => ({
        indexes: [
          constraints.index([cols.authorId, sort(cols.createdAt, { direction: 'desc' })]),
          constraints.index([sort(cols.publishedAt, { direction: 'desc', nulls: 'last' })]),
        ],
      })),
    },
  }),
);
```

It builds the same contract as the same indexes written in PSL, and the same rules apply, as errors thrown when `defineContract` runs, which `prisma contract emit` reports: `CONTRACT.INDEX_INVALID` for `nulls` when `requiredCapabilities` lacks `db.indexNullsOrder`, and for a sorted column on an index type that does not keep values sorted. `constraints.id`, `constraints.unique` and `constraints.foreignKey` take plain columns only: a sorted column is a type error there.

**Full-text search indexes (PostgreSQL).** Do not hand-write the `to_tsvector` expression — Postgres only uses the index when the query carries the same search document: the same columns, configuration and weights. Declare `@@fullTextIndex`, and the index and the queries `fullTextMatches` / `fullTextRank` / `fullTextHeadline` build are rendered from the same definition (see `references/queries-postgres.md`):

```prisma
@@fullTextIndex([text], name: "message_text_search")
@@fullTextIndex([summary], language: "german", name: "message_summary_search_de")
@@fullTextIndex([text], where: sql`archived_at IS NULL`, name: "message_text_search_live")
@@fullTextIndex([[title, subtitle], body], name: "post_search")
```

The fields are one field, or a list whose items are fields or lists of fields. Each top-level item is a weight group, strongest first (`A` to `D`, so at most four groups); fields in a nested list share a weight. `[title, body]` is two groups, `[[title, body]]` one. A single field has no weight. Diagnostics refuse more than four groups, an empty group, a field named twice, an unknown field and a field that is not text.

The TS builder has the same helper: `fullTextIndex(cols.text, { name: 'message_text_search' })` or `fullTextIndex([[cols.title, cols.subtitle], cols.body], { name: 'post_search' })`, from `@prisma/orm-postgres/contract-builder`, inside the model's `sql({ indexes: [...] })`. Both take an optional `language` (default `english`, from the same allowlist the operations accept), an optional `where:` for a partial index (a `sql` value, ``where: sql`archived_at IS NULL` ``), and `name:` xor `map:`. Both are repeatable. In the SQL builder, pass the index itself, `table.indexes.<name>`, to `fullTextMatches` and `fullTextRank`, which then search its document with its groups and language. A column or a `fullTextDocument` given other groups or another `language` than the index is silent, costing the index and falling back to a sequential scan. The parser that builds the query (`websearchToTsquery` and the others) takes its own `language` for the query side; it does not affect index use. With `map:` the index keeps the exact database name you give it, and `db verify` compares the rendered search document with the text Postgres prints back for the index exactly, character for character. Postgres prints it in its own form (`to_tsvector('english'::regconfig, title)`), so a `map:` full-text index reports drift; `@@fullTextIndex` and `fullTextIndex` warn about this with `PN_EXACT_NAME_BODY_COMPARISON`. Use `name:` unless the database already has the index under that name.

The contract stores the index as data, not SQL: an index of type `fullText` whose `columns` are the covered storage columns and whose `options` are `{ weightGroups, language }`, the weight groups as storage column names. The DDL is a GIN index over the rendered document, `to_tsvector('<language>', "<column>")` for one field, and `setweight(...) || ...` with every column wrapped in `coalesce` for several. `@@index(expression: …)` remains only for expressions this attribute does not cover.

PSL aliases for repeated types are declared in top-level `types {}` blocks. A schema may have several `types` blocks, in one file or several; each name may be declared only once across all of them, and a repeated name fails with `PSL_DUPLICATE_DECLARATION`:

```prisma
types {
  Email = String
}

model User {
  id    Int    @id @default(autoincrement())
  email Email  @unique
}
```

An alias is expanded into each field that uses it: the column stores the alias's codec and type params, and the contract stores no alias. An alias may carry `@default`, `@onCreate` and `@onUpdate`, which every field typed by it takes: `UpdatedAt = TimestampString(3) @onCreate(now()) @onUpdate(now())`. It may not carry `@id` or `@unique`; write those on the field. A field may add attributes its alias does not set (`updatedAt UpdatedAt @default(now())`), but repeating one the alias sets is `PSL_DUPLICATE_ATTRIBUTE`. An alias may not name another alias. The targets contribute `temporal.CreatedAt` (generated on create) and `temporal.UpdatedAt` (on create and on update), written bare: `createdAt temporal.CreatedAt`. On Postgres they are `DateTime` with its defaults, a `timestamptz(3)` column read as a JavaScript `Date`; on SQLite and MongoDB `DateTime`. They take no arguments; for another kind of value or a precision, write the type and attributes, as in `DateTime(as: string) @onCreate(now())`. The SQL targets also contribute an alias for the column of each identifier format the client generates: `sql.UuidString`, `sql.Ulid`, `sql.Nanoid`, `sql.Cuid2` and `sql.Ksuid`, which Postgres also names at the top level, as `Ulid`. Each stores `Char(n)` of its format's length and carries no generator, so the key writes `id Ulid @id @onCreate(ulid())` and a foreign key writes `authorId Ulid`. On Postgres, a UUID is better stored in the native column: `id Uuid @id @onCreate(uuid(7))`.

Values the client generates are written `@onCreate(fn())` and `@onUpdate(fn())`: `id String @id @onCreate(uuid(7))`, `slug String @onCreate(nanoid(12))`, `updatedAt DateTime @onCreate(now()) @onUpdate(now())`. `@default(...)` is a database default only (`now()`, `autoincrement()`, a literal, or `` sql`...` ``); `@default(uuid())` is refused with `PSL_GENERATOR_IN_DEFAULT`. In the TS builder, write `.onCreate(gen.uuid(7))` and `.onUpdate(gen.now())`. Column defaults and generators can sit on one field: `@default(now()) @onCreate(now())`.

In the TS builder, an alias is a constant passed as the field, because field builders are immutable: `const Slug = field.column(type.String({ storage: 'varchar', length: 64 }))`, `const UpdatedAt = field.column(type.TimestampString(3)).onCreate(gen.now()).onUpdate(gen.now())`, then `slug: Slug, updatedAt: UpdatedAt.default(now())`. `type.*` has a helper for every PSL type constructor, and the contributed aliases are `type.temporal.CreatedAt()`, `type.temporal.UpdatedAt()` and the identifier aliases such as `type.Ulid()` (`type.sql.Ulid()` on every SQL target), used as `field.column(type.temporal.UpdatedAt())` and `field.column(type.Ulid()).id().onCreate(gen.ulid())`. A definition has no `types` key (`CONTRACT.TYPES_KEY_REMOVED`), and `field.namedType(...)` takes only an enum handle.

Note: scalar lists (e.g. `String[]`) are gated on the contract requiring `db.scalarList`, which `postgres15` to `postgres18` include, so `tags String[]` lowers to an array column (with a generated no-NULL-elements check; write `tags String?[]` for a list whose elements may be null, which gets no such check); SQLite's list does not, and SQLite rejects the field with `PSL_SCALAR_LIST_UNSUPPORTED_TARGET`. Implicit Prisma-ORM many-to-many (list navigation on both sides without a join model) is rejected by the SQL interpreter — declare the join model explicitly and the ORM traverses it for you (`references/queries.md`). Composite/embeddable types (`type Address { ... }` with `address Address` on a model) are supported: the interpreter lowers them to storage value objects, at `storage.namespaces.<ns>.entries.valueObject`, and stores them as `jsonb` columns. See *Workflow — Value objects* below.

## Workflow — Edit a model / field / relation (TS builder)

The concept: same model, different authoring surface. The database package re-exports `defineContract`, `field`, `model`, `rel`, plus the `family`/`target` packs as default exports of `@prisma/orm-postgres/family` and `@prisma/orm-postgres/target`. Use the callback overload (`defineContract({...}, ({ field, model, rel, type, gen }) => ({...}))`) to get the type constructors, type aliases and generator calls (`field.column(type.String())`, `field.column(type.Uuid()).id().onCreate(gen.uuid(7))`, `field.column(type.temporal.CreatedAt())`, `type.sql.Varchar(35)`).

```typescript
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, gen, type }) => ({
    models: {
      User: model('User', {
        fields: {
          id: field.column(type.Uuid()).id().onCreate(gen.uuid(7)),
          email: field.column(type.String()).unique(),
          createdAt: field.column(type.temporal.CreatedAt()),
        },
      }).sql({ table: 'app_user' }),
    },
  }),
);
```

Then `pnpm prisma contract emit`. Every database package's `contract-builder` entry exports `field` and `gen`. The Postgres, SQLite and MongoDB entries also export `type`. These are the helpers the callback receives, without the ones an extension adds (such as pgvector's `type.pgvector.Vector`); for those, use the callback's helpers. On MySQL and MariaDB, `type` is only available inside the callback overload.

For Mongo, swap every `@prisma/orm-postgres/*` import for `@prisma/orm-mongo/*`. The Mongo builder also exposes `index` and `valueObject`. `rel.belongsTo` gives its fields an index; see *MongoDB — the index of a relation* below.

Mongo scalar types, as PSL name / TS builder / application type: `String` / `field.scalar(type.String())` / `string`; `Int` / `field.scalar(type.Int())` / `number` (a BSON int); `BigInt` / `field.scalar(type.BigInt())` / `bigint` (a BSON long); `BigInt(as: number)` / `field.scalar(type.BigInt({ as: 'number' }))` / `number` in the safe-integer range (a BSON long); `Float` / `field.scalar(type.Float())` / `number`; `Decimal` / `field.scalar(type.Decimal())` / `BigNumber` from `bignumber.js` (a BSON decimal); `Decimal(as: string)` / `field.scalar(type.Decimal({ as: 'string' }))` / decimal text as a `string`; `Boolean` / `field.scalar(type.Boolean())` / `boolean`; `DateTime` / `field.scalar(type.DateTime())` / `Date` (an instant, a BSON date); `Date` / `field.scalar(type.Date())` / `string` such as `"2024-02-29"` (a calendar date, a BSON date at midnight UTC); `Time` / `field.scalar(type.Time())` / `string` such as `"09:30:00.000"`; `Duration` / `field.scalar(type.Duration())` / an ISO 8601 duration `string`; `ObjectId` / `field.scalar(type.ObjectId())` / `string`; `Uuid` / `field.scalar(type.Uuid())` / lower-case `string` with hyphens (binData of subtype 4, as MongoDB drivers store a UUID); `Bytes` / `field.scalar(type.Bytes())` / `Uint8Array` (binData of subtype 0); `Json` / `field.scalar(type.Json())` / `JsonValue`; `Bson` / `field.scalar(type.Bson())` / `BsonValue`. `Int`, `BigInt`, `Float`, `Decimal`, `Boolean`, `Bytes`, `String` and `Json` are convenience types: the contract stores the explicit type each chooses, named after the BSON type (`Int32`, `Int64BigInt`, `Int64Number`, `Double`, `Decimal128BigNumber`, `Decimal128`, `Bool`, `Binary`, `BsonString`, `PlainJson`), and writing that type directly is the same. `Json` holds a JSON value only, validated as the JSON-representable BSON types (`storage: bson`, its one storage, is not the `Bson` type); `Bson` holds any BSON value, unconstrained by the validator. `DateTime`, `Date` and `Time` take `as: temporal` for `Temporal.Instant`, `Temporal.PlainDate` and `Temporal.PlainTime`, and `DateTime` takes `as: string` for the instant's ISO text. Before Prisma 8's convenience types, MongoDB's `Date` was the instant; write `DateTime` for an instant. The full table, with codec ids and storage types, is [Scalar types](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md).

**UUIDs and bytes on MongoDB.** A `Bytes` or `Uuid` field refuses to read binary data of another subtype.

- For a UUID in a `Bytes` field, declare `Uuid`. A Prisma 6 schema has no such type: leave the field out with `select` there.
- A `Uuid` field that holds plain bytes, or the old UUID form of subtype 3, fails until the stored values are rewritten: [UUIDs and binary subtypes](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#uuids-and-binary-subtypes) has a script.
- A filter for an equal value gives no error there, it finds nothing. The collection validator cannot check a subtype either.
- A `Uuid` can be the `_id`, but nothing fills it, so a create must give it.

Mongo timestamps the ORM fills: in PSL, write `createdAt DateTime @onCreate(now())` (set on create) or `updatedAt DateTime @onCreate(now()) @onUpdate(now())` (set on create and on every update with a non-empty payload), or type the field `temporal.CreatedAt` or `temporal.UpdatedAt`; in TS, use `field.scalar(type.DateTime()).onCreate(gen.now())` or `field.scalar(type.DateTime()).onCreate(gen.now()).onUpdate(gen.now())`. They store a BSON date read back as `Date`, one value per ORM operation, and an explicit value in the write wins. The fields are optional on create. A field with a generated value may be optional (`?`). It cannot be a list, a field of a composite type, or a variant's own field; put it on the base model instead. An `@id` can take `@onCreate(now())` but not `@onUpdate(...)` or `temporal.UpdatedAt`: MongoDB refuses to change an `_id`.

## Workflow — Add an extension-typed scalar (pgvector)

The concept: an extension package contributes a namespace (`pgvector.*`) plus two descriptor flavours — a *control* descriptor for the config and a *pack* descriptor for the TS builder. Register the control descriptor in `ormConfig`'s `extensions` (array form). If you're authoring with the TS builder, also register the pack descriptor in `defineContract.extensions` (record form). Then declare the PostgreSQL extension the type needs, and reference the namespaced constructor from the contract. The package declares no PostgreSQL extension: the application's contract does, in the schema it chooses.

`prisma.config.ts`:

```typescript
import 'dotenv/config';
import { definePrismaConfig } from 'prisma/config';
import pgvector from '@prisma/orm-extension-pgvector/control';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/prisma/contract.prisma',
    extensions: [pgvector],
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

`src/prisma/contract.prisma`:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

extension vector {}

model Document {
  id        Int                          @id @default(autoincrement())
  content   String
  embedding pgvector.Vector(1536)
}
```

Emit. The named-type lowering puts `vector(1536)` on the column and the type map in `contract.d.ts` carries the right TS type. The planner creates the extension (`CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "public"`) before the table, and `db sign` / `db verify` check it is there. Without `extension vector {}`, the first migration fails inside its transaction with PostgreSQL's `type "vector" does not exist`, and nothing is committed. In `contract.ts`, return `entities: [extension('vector')]` from the `defineContract` callback, with `extension` from `@prisma/orm-postgres/contract-builder`.

Where the extension goes is the declaration's namespace:

| Declaration | Where the extension is created and checked |
| --- | --- |
| `extension vector {}` | schema `public` |
| `namespace extensions { extension vector {} }` | schema `extensions`, created first |
| `namespace unbound { extension vector {} }` | no schema named: the first schema on the connection's search path; verification accepts any schema on the search path except Prisma's own `prisma` |

Columns name the type with no schema (`vector(1536)`). A named schema such as `extensions` works when it is already on the search path of the connections that run migrations and queries, as Supabase's `extensions` is for its `postgres` role. Otherwise a migration that creates a column of its type fails with `type "vector" does not exist`; declare the extension at the top level (`public`) instead. Do not change the user's search path or roles to make it fit, with two exceptions, each only with the user's approval. On Supabase, a custom login role needs `public, extensions` and access to `extensions` (see `references/supabase.md` § *Workflow — A custom `prisma` role*). Elsewhere, a role named `prisma` can take Prisma's own schema off its path with `ALTER ROLE prisma SET search_path = public`. That replaces the whole path, so list every other schema it needs too (`SHOW search_path`, run as that role, gives the current one).

With `namespace unbound`, if the database role is named `prisma`, the first schema on the search path is Prisma's own schema `prisma`: PostgreSQL creates the extension there, Prisma refuses it, and the command rolls back. Such a project names a schema.

Register the runtime extension in the client too, `postgres({ contract, url, extensions: [pgvector] })` with `pgvector` from `@prisma/orm-extension-pgvector/runtime`; without it the client has no vector operations and no `using.<field>_nearest`.

A vector index (`hnsw` or `ivfflat`) names an operator class, which an index column cannot carry, so it is an expression index of the quoted database column and the operator class:

```prisma
@@index(expression: sql`"embedding" vector_cosine_ops`, type: "hnsw", name: "document_embedding_cosine")
```

Never write `@@index([embedding], type: "hnsw")`: it passes the build and the migration fails. The operator class picks the distance the index serves: `vector_cosine_ops`, `vector_l2_ops`, `vector_ip_ops`, `vector_l1_ops` (`hnsw` only). Use `name:`, not `map:`. Read the `Indexes` section of `node_modules/@prisma/orm-extension-pgvector/README.md` for options, half precision and adopting an existing index, and its `Prisma 7 projects` section for an `Unsupported("vector(...)")` column.

If you reference `pgvector.*` without registering the descriptor in the config, emit fails with `CONFIG.MISSING_EXTENSION_PACKS` and `meta.missingExtensionPacks: ['pgvector']`. The envelope's `fix` text says *"Add the missing extension descriptors to `extensions` in prisma.config.ts"* — that field name matches `ormConfig`.

For canonical worked examples covering single and multi-extension setups, read `examples/prisma-8-demo/prisma.config.ts`, `examples/multi-extension-monorepo/app/prisma.config.ts` and `examples/prisma-8-postgis-demo/prisma.config.ts`.

## Workflow — PostgreSQL contrib modules (`@prisma/orm-postgres-contrib`)

The trusted contrib modules that ship with PostgreSQL share one package, `@prisma/orm-postgres-contrib`, with one group of entrypoints per module that adds types or functions: `/<module>/control` for the config, `/<module>/runtime` for the client's `extensions`, `/<module>/pack` for the TS builder. As with pgvector, the application declares the PostgreSQL extension (`extension citext {}`, `extension pg_trgm {}`, `extension unaccent {}`, `extension fuzzystrmatch {}`, `extension ltree {}`, `extension pgcrypto {}`, `extension hstore {}`, `extension cube {}`); on Azure, the extension must be allow-listed in `azure.extensions` first. Each module with a pack has a `Using <module>` section in `node_modules/@prisma/orm-postgres-contrib/README.md`.

| Module | What it adds |
| --- | --- |
| `citext` | the `citext.Citext` type: text compared without regard to case. See `Using citext` |
| `pg_trgm` | no type; on every text field, `trgmSimilarity`, `trgmWordSimilarity`, `trgmStrictWordSimilarity`, the predicates `trgmSimilar`, `trgmWordSimilar`, `trgmStrictWordSimilar`, and the distances `trgmDistance`, `trgmWordDistance`, `trgmStrictWordDistance`; GIN and GiST trigram indexes, which also serve `ilike`. See `Using pg_trgm` |
| `unaccent` | no type; `unaccent` on every text field, used as `fns.ilike(fns.unaccent(p.name), fns.unaccent(pattern))`. PostgreSQL cannot index `unaccent(...)`. `Using unaccent` shows an immutable wrapper `immutable_unaccent`, created by a `rawSql` step in a migration, and a trigram index on it; a query uses that index only when it calls the wrapper (``fns.raw`immutable_unaccent(${p.name})` ``), never with `fns.unaccent` |
| `fuzzystrmatch` | no type; on every text field, `fuzzyLevenshtein`, `fuzzyLevenshteinLessEqual`, `fuzzyDifference`, and the codes `fuzzySoundex`, `fuzzyMetaphone`, `fuzzyDmetaphone`, `fuzzyDmetaphoneAlt`. See `Using fuzzystrmatch` |
| `ltree` | the `ltree.Ltree` type (`ltree()` from `/ltree/column-types` in TS), a tree path such as `Top.Science` read as a `string`; make the field `@unique`; on ltree fields, `isAncestorOf`, `isDescendantOf`, `matchesLquery`, `matchesLtxtquery`, `nlevel`, `subpath`, `subltree`, `lca`; a GiST index, `@@index([path], type: "gist")`. A Prisma 7 `Unsupported("ltree")` field is absent from the model while `contract:` is `prisma7Schema(...)`; to query it, the user moves the contract to Prisma 8's own schema, where the field is `ltree.Ltree`. See `Using ltree`, which has the steps, and recipes for children, breadcrumbs and moving a branch |
| `pgcrypto` | no type; `pgcryptoCrypt` with `pgcryptoGenSalt` for password hashes, `pgcryptoDigest`, `pgcryptoHmac`, `pgcryptoPgpSymEncrypt`, `pgcryptoPgpSymDecrypt`, `pgcryptoGenRandomBytes`. Only `update` takes them as written values; `create`, `insert` and `upsert` do not, and forcing it past the types stores garbage. See `Using pgcrypto`, which shows how to create a row with a hash and how to check a password |
| `hstore` | the `hstore.Hstore` type (`hstore()` from `/hstore/column-types` in TS), a flat set of keys and text values read as a `Record<string, string \| null>`; on hstore fields, `hstoreGet` (always `string \| null`, because the key may be missing), `hstoreHasKey`, `hstoreHasAllKeys`, `hstoreHasAnyKeys`, `hstoreContains`, `hstoreContainedIn`, `hstoreKeys`, `hstoreValues`, `hstoreToJsonb`; GIN and GiST indexes. For new nested or typed data use `Jsonb`. See `Using hstore` |
| `cube` | the `cube.Cube` type (`cube()` from `/cube/column-types` in TS), a point or box in a few dimensions: a point reads as `number[]`, a box as `{ from, to }`; on cube fields, `cubeDistance`, `cubeContains`, `cubeContainedIn`, `cubeOverlaps`, `cubeDim`, `cubeLlCoord`, `cubeUrCoord`; a GiST index, `@@index([position], type: "gist", name: "place_position")`. For places on a map use PostGIS; for embeddings use pgvector. A Prisma 7 `Unsupported("cube")` field is absent from the model while `contract:` is `prisma7Schema(...)`; to query it, the user moves the contract to Prisma 8's own schema, where the field is `cube.Cube`. See `Using cube`, which has the steps |
| `btree_gin`, `btree_gist` | no pack and nothing to import; declare the extension (`extension btree_gin {}`) and list an ordinary column and one that needs GIN or GiST in one index, `@@index([tenantId, tags], type: "gin")`. See `btree_gin and btree_gist` |

A trigram index names an operator class, which an index column cannot carry, so it is an expression index whose expression is the quoted database column and the operator class:

```prisma
extension pg_trgm {}

model Post {
  id    Int    @id
  title String

  @@index(expression: sql`"title" gin_trgm_ops`, type: "gin", name: "post_title_trgm")
}
```

Use `name:`, not `map:`; the name gains a hash suffix. `gin_trgm_ops` serves the predicates and `ilike`; only a GiST index with `gist_trgm_ops` serves ordering by a distance. Without `extension pg_trgm {}`, the migration fails at the index with `operator class "gin_trgm_ops" does not exist`, and a query fails with `operator does not exist: text % unknown`. `contract infer` writes an existing trigram index without its operator class (`@@index([title], map: "post_title_idx", type: "gin")`); replace it with the expression form. If the inferred name ends in an 8-character hash, Prisma created the index: give `name:` the name without the hash and nothing is rebuilt. Otherwise `db update` drops the old index and creates the new one once, while `db init` leaves the old one in place. Read the `Using pg_trgm` section of `node_modules/@prisma/orm-postgres-contrib/README.md` for the details, including the similarity thresholds.

## Workflow — Raw columns (a type no column type covers)

The concept: ``Raw(sql`<type>`)`` declares a column whose type Prisma does not model, such as `tsvector`, `circle` or a domain of the user's own (for `ltree` and `cube`, use `ltree.Ltree` and `cube.Cube` from the contrib modules above). Migrations write the text as given, and `db verify` compares it with the type the database reports, exactly. Values are typed `unknown`, read the same flat and through includes, and write back as read. On Postgres the ORM reads each value as the text the database prints for it. On SQLite a value keeps the shape of its storage class: a number, a string, a `Uint8Array` for a BLOB, or null. The ORM offers no filters or ordering on raw values. Raw columns exist on Postgres and SQLite.

```prisma
model Category {
  id     Int                @id
  search Raw(sql`tsvector`)
  area   Raw(sql`circle`)   @default(sql`'<(0,0),1>'::circle`)
  net    Raw(sql`cidr`)?
  tags   Raw(sql`"MyTag"[]`)
}
```

In the TypeScript builder, use ``field.column(type.Raw(sql`tsvector`))`` in the callback overload, or ``field.column(rawColumn(sql`tsvector`))`` with `rawColumn` from the adapter's column types and `sql` from the contract builder. A quoted string, `Raw("tsvector")`, is refused with ``Expected sql`...`; write sql`tsvector` ``.

- Write the type as the database catalog prints it: `integer`, not `int4`; `character varying(10)`, not `varchar(10)`. Another form reports a type mismatch in `db verify`, and the finding names the text to write.
- Two extensions can each have a type of one name. Name the schema to say which: ``Raw(sql`pdb.vector(8)`)`` is ParadeDB's `vector`, not pgvector's, whatever the `search_path`. Without a schema, migrations use the type found first on the `search_path`.
- A raw column's default is a `sql` expression. A literal default is refused at emit (`` Expected sql`...` ``).
- The text is one type name: words and double-quoted names separated by single spaces, the first optionally after one schema name and a dot, each optionally followed by parentheses of letters, digits, underscores, commas, spaces and a minus sign before a digit, and at most one trailing `[]`. `geometry(Point,4326)`, `double precision` and `app.email` (a domain in schema `app`) are fine; quotes of other kinds, `$` and operators are refused.
- A type or schema whose name needs double quotes is written with them inside the literal: ``Raw(sql`"MyType"`)``, ``Raw(sql`"My App".email`)``. Quote only the names that need it: `"pdb".vector(8)` fails `db verify`.
- Changing the text changes the column's type: `migration plan` writes `ALTER COLUMN ... TYPE`. If the database has no cast between the two types, name the field with `--convert` and write the conversion. The generated call is `alterColumnType({ ..., type: "text", raw: true })`; keep `raw: true` when editing it, since a raw type is checked as written.

## Workflow — Polymorphism (`@@discriminator` / `@@base`)

The concept (SQL targets): one base model declares the discriminator field; each variant model declares its base + discriminator value. The variant chooses STI vs MTI by **whether it sets `@@map(...)`**: no `@@map` means the variant inherits the base's table (single-table inheritance); `@@map("variant_table")` means the variant gets its own table joined 1:1 by primary key (multi-table inheritance).

```prisma
model Task {
  id    Int    @id @default(autoincrement())
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

// STI variant — shares the `tasks` table.
model Bug {
  severity String

  @@base(Task, "bug")
}

// MTI variant — joins to `tasks` via PK; carries its own `features` table.
model Feature {
  priority Int

  @@base(Task, "feature")
  @@map("features")
}
```

On SQL, only a Prisma schema can declare polymorphism. The SQL TypeScript builder's `model()` refuses `discriminator`, `variants` and `base` with `CONTRACT.VALIDATION_FAILED`.

A variant lists only its own fields. It inherits the base's fields and relations, so don't repeat them. A field restated exactly as the base declares it is accepted and adds nothing.

**A required field of an STI variant is enforced in that variant's rows.** `Bug.severity String` is stored in a nullable column, because rows of other variants leave it empty. On PostgreSQL, the contract adds a check to the base table, when Prisma manages that table (see *Workflow — `@@control`*; it does by default):

```sql
"type" NOT IN ('bug') OR "severity" IS NOT NULL
```

- The check is derived: don't write it as an `@@check`. An authored check may not take its name, `<table>_<column>_required` (`CONTRACT.CHECK_NAME_RESERVED`).
- Adding the check to a database where bug rows hold NULL stops the migration, which names `Bug.severity`. See *A required field of a variant that shares its base model's table* in `references/migrations.md`.
- SQLite, MySQL and MariaDB get no check. There only the ORM client requires the value.

A relation of a variant is declared as on any model. With `assigneeId Int?` and `assignee Person? @relation(fields: [assigneeId], references: [id])` on `Feature`, `Person` can declare `features Feature[]`.

**`contract emit` refuses these shapes:**

| Shape | Code | Do instead |
| --- | --- | --- |
| A variant field or relation with the name of a base field or relation, declared differently | `PSL_VARIANT_FIELD_DIFFERS_FROM_BASE` | Remove it, or give it another name. |
| An STI variant field `@map`ped to the column of a base field; an MTI variant field of another name stored in the column of the base's key, such as `key Int @map("id")` | `PSL_DUPLICATE_STORED_NAME` | Give the field its own column, or use the base's field. |
| Two STI variants that give one column different types | `PSL_VARIANT_COLUMN_TYPE_CONFLICT` | Give one field its own column with `@map`. Two variants may share a column of one type, required or optional. |
| `@default(autoincrement())` on a field of an STI variant | `PSL_VARIANT_SHARED_AUTOINCREMENT` | Declare the field on the base, or give the variant a table with `@@map`. |
| `@@map` on a variant whose base has no `@id` or `@@id` | `PSL_VARIANT_TABLE_NEEDS_BASE_KEY` | Give the base a primary key. |
| A field an MTI variant restates exactly, used in the variant's `@id`, `@unique`, `@@unique`, `@@index` or relation, such as a repeated `title String` with `@@index([title])`. A constraint or index may use the base's key; a relation may not. An STI variant is refused only for a relation the base declares too | `PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD` | Declare the constraint, index or relation on the base. |
| Another model's relation that references a field the variant restates, such as `bug Bug @relation(fields: [bugId], references: [id])` when `Bug` repeats `id` | `PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD` | Point the relation at the base, here `Task`. |
| `@unique`, `@@unique`, or `@@index` without `where:`, on an STI variant, except the index of one of its own relations | `PSL_UNSCOPED_INDEX_ON_STI_VARIANT` | Write an `@@index` with a condition, as below. |
| A relation of an STI variant on a column that the base or another variant maps without the same relation, or that has a `@default` | `PSL_FOREIGN_KEY_CONFLICT_ON_STI_VARIANT` | Give the field its own column with `@map`, or remove the default. |
| `@@check` on an STI variant | `PSL_CHECK_ON_STI_VARIANT` | Declare it on the base. |
| `@@base(ns.Model, "value")` without `@@map`, when the base is in another namespace | `PSL_BASE_IN_OTHER_NAMESPACE_WITHOUT_MAP` | Add `@@map`: a variant can only share a table in its own namespace. |

**Index an STI variant with a condition you write.** The index is on the shared table, so limit it to the variant's rows:

```prisma
model Bug {
  severity    String
  externalRef String?

  @@base(Task, "bug")
  @@index([externalRef], unique: true, where: sql`type = 'bug'`)
}
```

- Prisma does not read the condition. When you change the variant's value in `@@base`, change the condition too, or it keeps naming the old value. Planning the change with `--convert Bug`, which rewrites the stored values, does not rewrite the condition.
- Without `where:`, only a plain `@@index` that backs one of the variant's own relations is accepted: the index its foreign key creates anyway, or the one its `index:` argument names. A one-to-one relation from an STI variant needs a unique constraint on its key, and a unique index with a condition does not replace one, so it is not supported yet.
- Prisma does not support indexes with a condition on MySQL and MariaDB. Declare the field and its index on the base if it can hold for every variant. Giving the variant its own table also works, but on these databases the ORM client cannot create rows of such a variant (`ORM.CAPABILITY_MISSING`), so the application has to insert both rows with the SQL query builder.

**Not supported yet on an STI variant:** a required relation (`contact Contact` with `contactId String`) is refused with `CONTRACT.VALIDATION_FAILED`, which says that a local FK column is nullable. Make the relation and its key optional, or give the variant its own table. A relation of another model whose foreign key references an STI variant is not supported either: reference the base model.

**Changing where a variant is stored.** Adding or removing `@@map` on a variant that has rows needs a hand-written migration. See *A variant that gains or loses a table of its own* in `references/migrations.md`.

Verify the polymorphism syntax against the interpreter tests if in doubt: `packages/2-sql-family/2-authoring/contract-psl/test/interpreter.polymorphism.test.ts`.

Mongo PSL takes the same `@@discriminator(field)` / `@@base(Base, "value")` attributes (the Mongo interpreter implements both; `examples/mongo-demo/src/contract.prisma` declares `Post` with `@@discriminator(kind)` and `Article` / `Tutorial` variants via `@@base(Post, "article")`). Variants share the base's collection — there is no `@@map` on a Mongo variant, since there is no second table to join. Declare the `@id` on the base and leave it out of the variants. The Mongo TS builder's `discriminator` option on the model is the programmatic equivalent. Prisma limits an index you write on a Mongo variant to that variant's documents; you write no condition. The index of a relation is in the next section.

To read and write variants, see *Workflow — Polymorphic models* in `references/queries-postgres.md`, or *Polymorphic roots* in `references/queries-mongo.md`.

## MongoDB — the index of a relation

On MongoDB, a relation written with `fields:` (`rel.belongsTo` in TypeScript) gets an index on those fields, named like `authorId_1`, so that `include` from the other side does not read the whole collection. The contract and the migration show it. Don't write `@@index([authorId])` for the relation yourself, except in the cases below. One that is already in the schema can stay.

- **An index of yours serves the relation** when it begins with the relation's fields in the same order and all its keys are ascending or descending, for example `@@index([authorId, sort(createdAt, Desc)])` or `@@unique([authorId])`. So does `@@index([authorId], type: "hashed")`. The relation then gets no index of its own. An index does not serve it when it has `sparse: true`, a `filter:`, a wildcard key, or a collation other than the collection's own.
- **When the two collections have different default collations and the relation joins on text**, the relation's index does not speed up `include`, which compares by the collation of the collection it starts from. Add a second index with that collation, or `simple` when that collection has none: `index({ authorId: 1 }, { name: 'authorId_include', collation: { locale: 'simple' } })`.
- **To leave the index out**, write `index: false`: `@relation(fields: [authorId], references: [id], index: false)`, or `rel.belongsTo(User, { from: 'authorId', to: User.ref('id'), index: false })`. Do this only when nothing reads the relation from the other side, or when the user says that the collection must not get another index. Unlike on SQL, `index:` takes no index name (`PSL_INVALID_RELATION_ATTRIBUTE`).
- **When an index of yours has the name `authorId_1` and does not serve the relation**, emit refuses the relation with `PSL_INVALID_INDEX`, or `CONTRACT.NAME_DUPLICATE` with `meta.reason: 'relation-index-name-taken'` in TypeScript. The message says what to write:
  - An index that is not unique, such as `@@index([authorId], sparse: true)`: give it a name with `map:` (the index option `name` in TypeScript). Prisma then adds `authorId_1` beside it. The migration drops your index and creates it under the new name.
  - A unique index, such as `@@unique([authorId], sparse: true)`: don't rename it, because nothing refuses a repeated value until the migration has built it again. Keep it, and add the line the message gives, such as `@@index([authorId], map: "authorId_lookup")`.
  - To leave the database as it is, write `index: false` on the relation.
- **When the database already has the index under another name**, because somebody built it by hand, write it in the schema with that name: `@@index([authorId], map: "posts_author")`. Otherwise the migration tries to create `authorId_1` and stops, because MongoDB does not hold two indexes with the same keys and options. `db.posts.getIndexes()` in `mongosh` lists what a database has. If a hand-built index has the name `authorId_1` and does not serve the relation, such as a sparse one, write it as it is and add `@@index([authorId], map: "authorId_lookup")`; don't rename it, because the migration would not drop it.
- **On a variant** (a model with `@@base`):
  - The index a relation gets covers the whole collection, and variants with a relation on the same field share it.
  - An `@@index` you write holds only that variant's documents, so it serves only that variant's relation. When another variant has a relation on the same field, emit refuses that one with the same codes. If your index is not unique, remove it rather than rename it, and they share one. If it is unique, keep it, and write the line the message gives on the other variant.
  - When the database has an index that serves the relation, under another name, write `index: false` on each relation that uses the field, and that index keeps serving them. It cannot be written on a variant.
  - Or drop it just before the migration, which creates the default one. Ask the user first: until that is built, an include reads the whole collection.
- **A collection with another control policy** (`controlPolicy` on a model or `defaultControlPolicy` in `defineContract`, in a TypeScript contract; *`@@control` and DDL scope* in `references/migrations.md` says what each means; MongoDB PSL has no `@@control`):
  - `external`, `observed`: a relation gets no index unless it says `index: true`.
  - `tolerated`: it gets one, and `contract emit` warns, because Prisma creates it only together with the collection, and `db verify` fails in a database where the collection exists without it. If that is so in any database the contract is used with, write `index: false`; otherwise `index: true`.
- **A Prisma 6 schema** read with `prisma6Schema` gets no index. `contract emit` lists the `@@index` lines its relations need in a warning (`PSL.PRISMA6_MONGO_RELATION_WITHOUT_INDEX`). Tell the user, and offer to add them to the Prisma 6 schema, run Prisma 6's `db push`, then `prisma contract emit` and `prisma db sign`.

## Workflow — Value objects (composite types)

The concept: `type Foo { ... }` blocks declare value-object shapes. The interpreter lowers them to storage value objects, at `storage.namespaces.<ns>.entries.valueObject`, and stores them as `jsonb` columns; a domain field refers to one by coordinate. Nested value-object references are supported.

```prisma
type Address {
  street  String
  city    String
  zip     String?
  country String
}

model User {
  id      String   @id @onCreate(uuid())
  email   String
  address Address?
}
```

Emitted `contract.json` carries the value object in storage, at `storage.namespaces.<ns>.entries.valueObject.Address` with its field descriptors, and the domain field `address` refers to it by coordinate: `{ "kind": "valueObject", "plane": "storage", "namespaceId": "public", "entityKind": "valueObject", "entityName": "Address" }`. The `address` column lands as `codecId: "pg/jsonb@1"` / `dataType: "pg/jsonb"`. Because the value object is in storage, renaming, adding or removing one of its fields changes the storage hash, and `prisma migration plan` writes a migration for it.

On Postgres, a managed table gets a derived check on each value object column, `<table>_<column>_shape_<hash>`: the value must be an object (an array of them for a list) with every required member, each of its JSON type, and no other key. A nullable column also accepts `NULL`. On SQL, a polymorphic base's discriminator column refers to a value set `<Base>.<field>` holding the variants' values, and Postgres derives a check from it, as for an enum.

Canonical worked example: `examples/prisma-8-demo/src/prisma/contract.prisma`.

## Workflow — Enums

The concept: PSL `enum` blocks declare a domain enum: a named value-set stored through a declared codec (`@@type("pg/text@1")` → a `text` column) and enforced by a planner-generated CHECK constraint. Each member maps to its database value with `Name = "value"`. Use the enum name as a field type on any model in the same contract.

```prisma
enum user_type {
  @@type("pg/text@1")
  admin = "admin"
  user  = "user"
}

model User {
  id   String    @id @onCreate(uuid())
  kind user_type
}
```

**Reading members at runtime (`db.enums`).** `db.enums.<namespace>.<Enum>` on Postgres, and `db.enums.<Enum>` on SQLite and Mongo, holds each member as a query returns it: a `pg/int8@1` member written `Low = "1"` is `1n`, a date or timestamp member is the `Date` or Temporal value its codec reads, and a float member written `"NaN"` is `NaN`. So `db.enums.public.Level.members.Low === row.level` holds wherever `===` applies. `has(value)`, `nameOf(value)` and `ordinalOf(value)` find a value equal to a member: a string, number or bigint must be the member itself, and an object such as a `Date` must be of the member's kind and stored as the member is, so a date equal to a member matches although it is a different object. Text a codec would normalize, such as an upper-case uuid, is no member. Each read of a mutable member, such as a `Date` or a `Uint8Array`, returns a fresh copy, so changing it does not change the enum; a Temporal member is immutable and is the same value on every read. An enum's members are decoded when the enum is first read, so a client builds without `Temporal` even when its contract has a Temporal enum. `contract.d.ts` types each member as that same value. The rule behind this: the value a codec reads from the contract's stored form equals the value a query returns for it. The stored form itself can differ from the text the database prints, such as ISO 8601 for a timestamp.

**Codecs an enum cannot use.** An enum compares values with its members, so a codec whose values cannot be compared for equality, or whose values read back never equal a member as the contract stores it, is refused, in TypeScript with `CONTRACT.ENUM_INVALID` and in PSL with `PSL_EXTENSION_INVALID_VALUE` at the `@@type`. The message says why and what to use instead. On Postgres: `pg/json@1`, `pg/jsonb@1`, `pg/bytea@1` and `pg/tsquery@1` (use a text enum). The text date and time codecs read their values in ISO 8601, so an enum can use them.

**Mongo enums.** A Mongo contract's collection validator lists each enum's members in their stored JSON forms, so an enum needs a codec whose BSON type JSON holds: string, int, double, bool, object or array, with finite numbers for doubles. PSL and TypeScript contracts derive the same validator. An enum over `mongo/int64@1`, `mongo/date@1` or `mongo/objectId@1` is refused: with `PSL_EXTENSION_INVALID_VALUE` in PSL, and with `CONTRACT.ENUM_INVALID` by `defineContract`.

**Generated checks cannot be waived.** On a managed table every enum column gets a membership check, and every list column with non-null elements gets a no-NULL-elements check. A list whose elements may be null is written `String?[]` (TS: `.many({ elementsNullable: true })`) and gets no element check. `contract infer` writes `String?[]` for a list column whose database has no element check, and a Prisma 7 schema's lists are read as `String?[]`.

Canonical worked example: `examples/prisma-8-demo/src/prisma/contract.prisma`.

## Workflow — CHECK constraints (`@@check`)

The concept: `@@check` declares a hand-written CHECK constraint on a model — a rule you want the database to enforce, on top of whatever generated checks the model's enums and list columns already get (see *Workflow — Enums* above). Without it, a constraint you added by hand had no way into the contract, so it looked like an undeclared extra a destructive migration could drop.

```prisma
model Order {
  id    Int     @id
  total Decimal

  // name: is a prefix — the physical constraint becomes order_total_positive_<8-hex hash>.
  @@check(expression: sql`total > 0`, name: "order_total_positive")
}
```

`expression` is the raw predicate — the text that goes inside `CHECK (...)`, written as a `sql` literal (a quoted string is refused) — and it is never parsed, so get it right; Prisma 8 does not validate SQL syntax. Exactly one of `name:` or `map:` is required, and they're mutually exclusive:

- **`name:`** — declaring a new rule. Prisma 8 picks the physical constraint name and future plans compare by that name, so Postgres's own reprint of your predicate (which rarely matches what you typed byte-for-byte) never causes false drift.
- **`map:`** — adopting a rule that already exists. Give the constraint's exact physical name and Prisma 8 compares the predicate byte-for-byte against what's live. This is the form `contract infer` writes for you (see *Workflow — Brownfield introspection* below) when it finds a hand-written check in the database. Every `map:` body warns at emit time (`PN_EXACT_NAME_BODY_COMPARISON`) — the warning fires on the text, not on who wrote it, so the check `contract infer` just wrote warns again on your next `contract emit` too. That is expected, not a defect: the comparison is still sound because both sides are Postgres's own reprint. Prefer `name:` for anything you're authoring fresh: your text and Postgres's reprint of it rarely match character-for-character, and a byte comparison reports that as drift even when both mean exactly the same thing. Reserve `map:` for adopting what's already there, where both sides are the database's own reprint and so do match.

A model can carry any number of `@@check` attributes. The TS builder mirrors this with `check({ expression, name })` / `check({ expression, map })` on a model's `.sql({ checks: [...] })`, next to `index()`; `expression` is a `sql` value, as in ``check({ expression: sql`total > 0`, name: 'order_total_positive' })``. The `sql` tag, from the same contract-builder module, may interpolate other `sql` values: ``sql`${owner} AND deleted_at IS NULL` ``.

`@@check` needs the contract to require `db.checkConstraint`. The PostgreSQL version lists have it; the MySQL, MariaDB and SQLite lists do not. Without it, `@@check` is refused when the schema is read (`PSL_CHECK_UNSUPPORTED_TARGET`). The TS builder's `check()` is not checked there; on SQLite it is refused when the migration DDL is rendered. Either way you get a refusal, never a silently-dropped constraint.

## Workflow — Namespaces (Postgres schemas)

The concept: wrap models in a `namespace <name> { ... }` block to place them in a non-default Postgres schema. Models outside any block go into the implicit default namespace.

```prisma
namespace public {
  model Profile {
    id       String @id @onCreate(uuid())
    username String
    userId   String @unique
    @@map("profile")
  }
}
```

Canonical worked example: `examples/supabase/src/contract.prisma`.

## Workflow — Mixins (shared members)

The concept: a mixin is a named set of members for one kind of block. Declare it with the block's keyword followed by `mixin`, and include it in a block with `+<Name>`. The emitted contract is the same as if the mixin's members were written at the position of the inclusion.

```prisma
model mixin Timestamps {
  createdAt DateTime @default(now())
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
  @@index([createdAt])
}

enum mixin BaseRoles {
  ADMIN = "admin"
  USER  = "user"
}

model User {
  id    Int    @id
  +Timestamps
  email String
}

enum Role {
  @@type("pg/text@1")
  +BaseRoles
  GUEST = "guest"
}
```

`User` has the fields `id`, `createdAt`, `updatedAt`, `email`, in that order, and the index on `createdAt`. `Role` has the members `ADMIN`, `USER`, `GUEST`.

Rules:

- **One keyword per mixin.** A `model mixin` can be included only in models, a `type mixin` only in composite types, an `enum mixin` only in enums, and a mixin for a block an extension defines (for example `policy_select mixin`) only in blocks of that keyword.
- **A member provided twice is an error.** A field name or an enum member that the block already has, from its own body or from another mixin, is reported and the earlier one is kept. Including the same mixin twice in one block is also an error.
- **A mixin's attributes can name only its own fields.** `@@index([createdAt])` inside `Timestamps` works because `createdAt` is a field of the mixin. An attribute that needs a field of the including model belongs in that model; a model's own attributes can name the fields a mixin provides, as in `@@id([tenantId, id])`.
- **A mixin cannot include a mixin.**
- **Names follow namespaces.** A mixin declared in `namespace auth { ... }` is included from another namespace as `+auth.Timestamps`. The types of its fields are looked up from the mixin's namespace, not from the including block's.
- **A mixin is not a type.** It cannot be used as a field type, and it produces nothing in the contract unless a block includes it.

## Workflow — Cross-contract foreign keys

The concept: a relation field can reference a model in another contract space using the `<space>:<namespace>.<Model>` form. The contract also supports top-level named-type aliases in a `types {}` block, backed by the same bare type-position constructors used by fields. The `@db.X(args)` channel is removed: rewrite `@db.X` as `X` and `@db.X(args)` as `X(args)`; remaining uses fail with an actionable diagnostic naming the replacement.

```prisma
types {
  AuthUserId = Uuid
}

namespace public {
  model Profile {
    id       String     @id @onCreate(uuid())
    username String
    userId   AuthUserId @unique
    user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
    @@map("profile")
  }
}
```

`supabase:auth.AuthUser` means: model `AuthUser` in namespace `auth` of contract space `supabase`. The target space is provided by a registered extension pack (here `@prisma/orm-extension-supabase/pack`).

Canonical worked example: `examples/supabase/src/contract.prisma`.

## Workflow — `@@control` (control policy)

The concept: `@@control(<policy>)` on a model sets whether Prisma manages that table's DDL in migrations. The argument is a positional lowercase literal — one of `managed`, `tolerated`, `external`, or `observed`.

```prisma
model AuditLog {
  id        Int    @id
  message   String

  @@control(observed)
}
```

A contract-level default can be set via `defaultControlPolicy` on `prismaContract(path, { defaultControlPolicy })`. See `references/migrations.md` for how control policies affect DDL planning.

## Workflow — `@prisma/orm-extension-supabase`

The concept: the Supabase extension provides the `supabase` contract space (the `auth` / `storage` tables, whose schema Prisma never changes, plus the platform roles) and its own role-first runtime factory. Its descriptor is the `pack` export, and it goes into the same `extensions` array as any other extension. See `examples/supabase` for the full working pattern.

`prisma.config.ts` (mirrors `examples/supabase/prisma.config.ts`):

```typescript
import { definePrismaConfig } from 'prisma/config';
import supabasePack from '@prisma/orm-extension-supabase/pack';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/contract.prisma',
    extensions: [supabasePack],
    migrations: { dir: 'migrations' },
  }),
});
```

`db.ts` does **not** use the stock `postgres()` factory — a Supabase app builds its client with the `supabase()` factory from `@prisma/orm-extension-supabase/runtime` (role-first: `asUser(jwt)` / `asAnon()` / `asServiceRole()`, JWT validation, RLS). That runtime — and RLS policy authoring (`policy_select` / `@@rls`) — is covered by **`references/supabase.md`**; load it for anything past the config wiring.

Export subpaths: `@prisma/orm-extension-supabase/pack`, `@prisma/orm-extension-supabase/runtime`, `@prisma/orm-extension-supabase/contract`. Canonical worked example: `examples/supabase`.

## Workflow — Brownfield introspection

The concept: pull a contract source out of an existing database and continue from there. `prisma contract infer --db <url>` reads the live schema and writes a `contract.prisma` file. It stops there — follow it with `contract emit` and (when the schema matches a pinned hash) `db sign` as separate steps.

```bash
pnpm prisma contract infer --db $DATABASE_URL --output ./src/prisma/contract.prisma
pnpm prisma contract emit
```

Infer replaces the starter contract `orm init` wrote without asking. Any other file at the output path, such as a contract you edited, it replaces only after you type its path; a run that cannot ask passes it as `--confirm src/prisma/contract.prisma`. `--yes` does not consent.

Infer captures indexes at full fidelity — expression, partial (`where:`), unique non-constraint, `type:`/`options:` — adopting each under `map:` with the live name, except that a name shaped like a wire name whose hash recomputes from the content re-detects as wire-named and emits `name:` with the prefix. RLS surfaces too: `@@rls` on RLS-enabled models, and every policy as a `policy_<operation>` block with `@@map("<live name>")`, verbatim predicate reprints, and `permissive = false` for RESTRICTIVE rows (a policy whose role name can't be spelled as a PSL identifier is skipped with a comment note). Replacing an adopted `map:` with the plain wire spelling later converges via a single rename migration.

## Common Pitfalls

1. **Forgetting to re-emit after an edit.** `contract.json` and `contract.d.ts` go stale; downstream typecheck and `migration plan` see the old shape. Re-emit, or install the Vite plugin (`references/build.md`).
2. **Editing the emitted artefacts.** `contract.json` and `contract.d.ts` are emitted; edits there round-trip away on the next emit. Edit the source.
3. **Wrong factory/import path for the TS builder.** `defineContract`, `field`, `model`, `rel` come from `@prisma/orm-postgres/contract-builder` (or the `contract-builder` entry of the SQLite, MySQL, MariaDB or Mongo package). Every database package's `contract-builder` exports `gen` (`.onCreate(gen.uuid())`). The Postgres, SQLite and Mongo package also export `type` (`field.column(type.TimestamptzTemporal())` on Postgres); on MySQL and MariaDB, outside the callback overload, the available field constructors are `field.column(...)` and `field.namedType(...)`.
4. **Reaching into internal packages from user code.** User-authored files (`prisma.config.ts`, `contract.ts`, `db.ts`, control clients) import only from `@prisma/orm-<target>/<subpath>` and `@prisma/orm-extension-<name>/<subpath>`. Imports from the platform packages (`@prisma/orm-framework`, `@prisma/orm-family-*`, `@prisma/orm-target-*`, `@prisma/orm-toolchain`) are framework wiring — the database package composes them for you. The application lists them in `package.json` beside its database package, so it holds one copy of each (a monorepo whose applications are on different Prisma versions can still get two; see [ADR 329](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md#consequences)), but user code never imports them. One exception: a config built by hand, without the database package's `defineConfig`, imports the contract source provider it uses, such as `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, as the database package's own README shows. If a database package subpath you need is missing for your target, see *What Prisma 8 doesn't do yet* and route to `references/feedback.md`. The canonical worked examples are `examples/multi-extension-monorepo/app/prisma.config.ts` and `examples/prisma-8-postgis-demo/prisma.config.ts`.
5. **Confusing the config `extensions` with the TS builder's `extensions`.** Same packs, two surfaces, one field name but two shapes: `ormConfig({ extensions: [pgvector] })` (array of *control* descriptors from `@prisma/orm-extension-<name>/control`) versus `defineContract({ extensions: { pgvector } })` (record of *pack* descriptors from `@prisma/orm-extension-<name>/pack`).
6. **Writing a flat `prisma.config.ts`.** `export default defineConfig({ contract, extensions })` from the target config alone is the pre-rc.4 shape and fails with `CONFIG.VERSION_MARKER_MISSING`. Wrap it: `definePrismaConfig({ orm: ormConfig({...}) })`.
7. **Renaming a model or field and expecting the planner to detect it.** The contract does not record renames, so the planner sees a destructive drop+add. State the rename on the command line with `--rename old:new` on `migration plan` or `db update` (see `references/migrations.md`); the planner then renames instead of dropping. (Not with `prisma6Schema`: Prisma 6 changes that database.) Do not invent a rename attribute in the contract source.
8. **Quoting a type-constructor argument.** A type constructor's argument is a value, read as an attribute argument is. Write a length, precision or scale as a plain whole number: `Varchar(255)`, `NumericString(10, 2)`, `String(storage: varchar, length: 255)`. `Varchar("255")` is refused with `Expected a number; write 255`, and on Postgres `Varchar(255.0)` is refused too, because a number with a fraction is not a 32-bit integer.

## What Prisma 8 doesn't do yet

- **In-contract rename hint.** No `@@rename(old: ..., new: ...)` or similar; renames are stated with `--rename` on the command line, as in *Common Pitfalls* #7.
- **Model validations.** No declarative `@validates(...)` surface. Validate in application code (arktype). The maintainers decided it stays out of the core; an extension may provide it (prisma/orm ADR 293).
- **Lifecycle callbacks** (`beforeSave`, `afterCreate`, etc.). Not supported. Use middleware (`references/runtime.md`) or app code. The maintainers decided it stays out of the core; an extension may provide it (prisma/orm ADR 293).
- **Soft delete / `paranoid: true`.** No built-in soft-delete column. Add a nullable `deletedAt DateTime?` and filter explicitly in queries (or in middleware). The maintainers decided it stays out of the core; an extension may provide it (prisma/orm ADR 293).
- **Scopes / default filters.** No ActiveRecord-style scopes. Compose query helpers yourself. To request scopes, file via `references/feedback.md`.
- **Derived back-references.** A model has a relation back only when it declares the field itself (`posts Post[]`); nothing adds it for you, and it is optional. The maintainers decided this (prisma/orm ADR 319). `prisma contract infer` writes both sides when it reads an existing database.
- **Implicit Prisma-ORM many-to-many.** List navigation on both sides without an explicit join model is rejected. Author the join model explicitly. To request implicit M2M, file via `references/feedback.md`.

## Reference

- Run `pnpm prisma contract --help` for the live command surface.
- PSL feature surface and what the interpreter accepts: `packages/2-sql-family/2-authoring/contract-psl/README.md`.
- TS builder surface and the callback-helper vocabulary: `packages/2-sql-family/2-authoring/contract-ts/README.md`.
- Layouts (where `contract.prisma`, `contract.json`, `contract.d.ts`, and `migrations/` live):
  - **App layout** (`src/prisma/...` + `migrations/app/...`) — what `examples/prisma-8-demo` demonstrates; the canonical shape consuming applications use.
  - **Contract-space-package layout** (`src/contract.{prisma,ts}` directly, `migrations/<timestamp>_<slug>/` without a space-id segment) — for extensions and aggregate-root packages, documented in `.cursor/rules/contract-space-package-layout.mdc` and ADR 212.

## Checklist

- [ ] Read `prisma.config.ts` and identified the contract source (a `.ts` path, or an entry whose `path` ends in `.prisma`) and the installed `extensions: [...]`.
- [ ] Every Prisma ORM import in a user-authored file resolves to `@prisma/orm-<target>/<subpath>` (e.g. `@prisma/orm-postgres/config`) or to `@prisma/orm-extension-<name>` or one of its subpaths, apart from `definePrismaConfig` in `prisma.config.ts`, which comes from `prisma/config`. No imports from `@prisma/orm-framework`, `@prisma/orm-family-*`, `@prisma/orm-target-*` or `@prisma/orm-toolchain` in user files.
- [ ] Edited the contract source (`contract.prisma` or `contract.ts`), not an emitted artefact.
- [ ] For new extension namespaces: added the package, imported its control descriptor (`@prisma/orm-extension-<name>/control`, or `/pack` for a package with no `/control` entry, such as Supabase), added it to `extensions: [...]` in `ormConfig({...})` (and the matching pack descriptor to `defineContract({extensions: {...}})` if using the TS builder).
- [ ] `prisma.config.ts` is the envelope form — `definePrismaConfig({ orm: ormConfig({...}) })` — not a flat `defineConfig({...})`.
- [ ] For renames: passed `--rename old:new` to `migration plan` or `db update` (or hand-edited `migration.ts` where statements do not cover the rename).
- [ ] Ran `pnpm prisma contract emit` after the edit (or let the Vite plugin re-emit on save).
- [ ] Confirmed `contract.json` and `contract.d.ts` updated next to the source.
- [ ] Did **not** hand-edit `contract.json` / `contract.d.ts`.
- [ ] Did **not** confabulate a missing feature (validations, callbacks, soft delete, scopes, a rename attribute in the contract source) — referred the user to *What Prisma 8 doesn't do yet* + `references/feedback.md`.
