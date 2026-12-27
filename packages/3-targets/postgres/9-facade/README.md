# @internal/postgres

Postgres setup for Prisma 8, published as `@prisma/orm-postgres`. An application installs it beside the platform packages it names as peer dependencies (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres` and `@prisma/orm-toolchain`, at the same version) and the `pg` driver, and gets config, runtime and the types it names from it. A few settings the facade's `defineConfig` has no option for, such as a PSL contract's default control policy, are built from the platform packages directly (see below). `pg` and `@types/pg` are peer dependencies too, so the application declares them itself.

Callback isolation is configured with factory `transactionOptions` and `transaction(fn, options?)`, using `PostgresTransactionOptions`. Import `{ IsolationLevel }` from `@prisma/orm-postgres/runtime` or `@prisma/orm-postgres/serverless` and use `IsolationLevel.Serializable` in either option position. Both entries share the same const object; string literals remain accepted. Pooled and serverless clients share all four isolation literals; PostgreSQL treats ReadUncommitted as ReadCommitted. See [transaction isolation](../../../../docs/reference/transaction-options.md) for precedence, validation and explicit-only defaults.

Native callback timeout integration cases run with `POSTGRES_TIMEOUT_TEST_URL` through this package's normal test script; without it they skip.

Both entries also accept callback `timeout` defaults and overrides. Local `undefined` inherits; `null` disables an inherited deadline independently of isolation. See [callback timeouts](../../../../docs/reference/transaction-options.md#timeout) for bounds, cleanup and timing limitations.

Two runtime entry points create three kinds of object:

- `@internal/postgres/runtime` — `postgres()` returns a **client** for a long-lived Node process, with closure-cached `runtime()`, `orm`, `query()`, `execute()`, `toSql()` and `transaction()`.
- `@internal/postgres/serverless` — for serverless / edge runtimes (Cloudflare Workers + Hyperdrive, AWS Lambda, Vercel, Bun edge). `postgresServerless()` returns a **serverless client**, which holds no database connection. Each `connect({ url, password? })` on it opens a fresh database connection and returns a **connection** with the members of a `postgres()` client except `connect`.

Pick the entry point that matches your deployment lifecycle. A database connection kept at module scope fails across `fetch` invocations in the four ways ADR 263 lists, so on the serverless side everything bound to a database connection lives on the connection. Inside a request, `db` does everything the `db` from `postgres()` does. See [ADR 263](../../../../docs/architecture%20docs/adrs/ADR%20263%20-%20A%20serverless%20Postgres%20connection%20has%20the%20same%20query%20interface%20as%20a%20postgres%20client.md) and the [Serverless Deployment Guide](../../../../docs/Serverless%20Deployment%20Guide.md) for the rationale.

## Package Classification

- **Domain**: extensions
- **Layer**: adapters
- **Planes**: shared (config), runtime (runtime, serverless)

## Quick Start

```typescript
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './prisma/contract.prisma',
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

`db.connection` is a url, or `{ url, password }` with a url that has no password, where `password` is a string or a function that returns one or a promise of one, such as a short-lived IAM token. `pg` calls the function when a command connects and the server asks for a password. `--db <url>` takes the place of `db.connection`. With the object form, the CLI shows no database url in its output.

```prisma
// prisma/contract.prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

model User {
  id    Int    @id @default(autoincrement())
  email String @unique
}
```

A contract lists every capability it requires, each as its key, such as `db.returning`. A key names who provides it: `db.` for the database, `conn.` for the connection. The list must not be empty, and is all the emitted contract requires: nothing is added to it. `postgres15`, `postgres16`, `postgres17` and `postgres18` list what each supported PostgreSQL version provides, built from the target's table, and `postgresDriver` what the connection of this package's driver provides (`conn.interactiveTransactions`). Include the oldest version the database runs and the driver's, and write the keys yourself to leave out what the application does not use. The facade gives the list to the contract source; the target, adapter and driver in the config add nothing at emit.

Where the list is written depends on the contract source:

- A Prisma schema lists it in its `capabilities` block, as above, which is what `prisma orm init` writes. `+postgres18` includes the mixin of that name, which this facade supplies: its keys are the list `postgres18`. The [capabilities reference](../../../../docs/reference/capabilities.md#how-a-contract-gets-its-list) has the block's rules.
- A Prisma schema may instead list it in the config's entry, `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`, until Prisma 9.0. A schema with a block whose entry also has a list is refused with `CONTRACT.ARGUMENT_INVALID`.
- A TypeScript contract (`contract: './prisma/contract.ts'`) lists it in `defineContract`, and the config refuses a list in its entry. `@prisma/orm-postgres/config` and `@prisma/orm-postgres/contract-builder` export the lists.
- A contract source the config builds itself, such as `prismaContract(...)`, takes `requiredCapabilities: [...postgres18, ...postgresDriver]` from `@prisma/orm-postgres/config`, or reads its schema's block. For `+postgres18` to be found, it is given `capabilityMixins` from the same module; a block that writes the keys works without them. Given neither a list nor a block, it is refused with `CONTRACT.ARGUMENT_INVALID` when the contract is loaded.

A Prisma schema contract with no block and no list in its entry is refused when the contract is loaded, by `prisma contract emit` and the other commands that load the contract source, with `CONTRACT.ARGUMENT_INVALID` and the block to add. `defineContract` and `prisma7Schema` without the list are a type error, and are refused when they run, with the line to add. A list without `conn.interactiveTransactions`, which `postgresDriver` includes, makes `transaction()` unavailable: calling it is a type error when the contract's type is known, and is refused otherwise. A `db.` key that no PostgreSQL version in the target's table provides, such as a mistyped one, is emitted as written, and `prisma db sign`, `prisma db verify` and the migration commands refuse every database for it as an unrecognized capability (`CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` from the migration commands).

The default export must be the value `definePrismaConfig` returns, with the ORM settings nested under `orm`; the CLI rejects a bare `defineConfig` result with `CONFIG.VERSION_MARKER_MISSING`. (Inside this repository the facade import is `@internal/postgres/config`, and most examples import `definePrismaConfig` from `@prisma/cli-engine`; see the contributor note under `prisma7Schema` below.)

### Node (long-lived process)

```typescript
// db.ts
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);
export const db = postgres({ contract });
```

### Serverless / per-request runtimes

```typescript
// db.ts — module scope: the serverless client holds no database connection.
import postgresServerless from '@internal/postgres/serverless';
import { contractFromJson } from '@internal/postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
export const postgres = postgresServerless({ contract });

// worker.ts — per request: open a connection, close it with `await using`.
export default {
  async fetch(_req: Request, env: Env): Promise<Response> {
    await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
    const users = await db.orm.public.User.all();
    return Response.json(users);
  },
};
```

Inside a request, `db` does everything the `db` from `postgres()` does: `db.orm`, `db.sql`, `db.raw`, `db.transaction(...)`, `db.prepare(...)` and `db.query(...)` work unchanged. Await every query before the `await using` scope ends. The connection's `close()` waits until the runtime has been idle for one turn of the event loop (a `setTimeout(0)`), then refuses new work. A lazy ORM read such as `db.orm.public.User.all()`, or `db.query(plan)`, returned from the scope without `await` starts only when the caller awaits it, after the scope has closed, so it rejects with `DRIVER.NOT_CONNECTED` ("Runtime is closed"), whose `fix` names the missing `await`. Work that keeps the runtime busy from the close onward completes: a `first()`, `execute()` or `transaction()`, an ORM write and its reload, including `include(...).create()` and a nested `create()`, and an async helper whose steps go through `db.orm`, `db.transaction()` or `db.prepare()`; a transaction commits. Such work is never refused because of the close; if it fails for its own reason, it rejects like any unawaited promise. A helper that calls `db.runtime()` after the scope has ended throws "Postgres connection is closed" at that call. Work that starts after the runtime was idle for a turn is refused. Whether a query sent after waiting on something other than the database counts as idle depends on when that callback runs relative to the timer, so do not rely on it. An unawaited promise that fails then, or fails for its own reason, rejects like any unawaited promise, and Node reports it as unhandled. Write `return await db.orm...`, not `return db.orm...`. `connect` connects to the database before it returns and rejects with `DRIVER.CONNECTION_FAILED` when the database refuses the connection, rejects the credentials, does not answer within 20 seconds, or a `password` function throws or rejects. `db` is not a `Runtime`; anything that takes a runtime gets `db.runtime()`. Never call `connect` at module scope.

## Exports

### `@internal/postgres/config`

Simplified `defineConfig` that pre-wires all Postgres internals (family, target, adapter, driver, contract providers). Pass a contract path (`.prisma` or `.ts`) or a ready `ContractConfig`, and optional `db`, `extensions`, `migrations.dir`, and `formatter` (the indent and line endings `contract format` and the language server use for PSL files). A contract built for another target is refused with `CONTRACT.TARGET_MISMATCH` when it loads, whether it comes from a path or a ready `ContractConfig`.

#### A PSL source with a default control policy

`defineConfig` has no option for the contract's `defaultControlPolicy`, and a PSL file cannot carry it. To set one on a PSL contract, such as the file `prisma contract print --output` writes for a contract that has one, build the source with `prismaContract` from `@prisma/orm-family-sql` and `postgresCreateNamespace` from `@prisma/orm-target-postgres` (the project already lists both packages, peer dependencies of `@prisma/orm-postgres`) and pass it the Postgres settings `defineConfig` passes for a `.prisma` path, with `capabilityMixins` so that the schema's `capabilities` block can include `+postgres18` and `+postgresDriver`:

```typescript
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { capabilityMixins, defineConfig as ormConfig } from '@prisma/orm-postgres/config';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@prisma/orm-postgres/target/codec-ids';
import postgresPack from '@prisma/orm-postgres/target';
import { postgresCreateNamespace } from '@prisma/orm-target-postgres/target/types';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
      capabilityMixins,
      defaultControlPolicy: 'external',
    }),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

`contract emit` then writes `prisma/contract.json` and `prisma/contract.d.ts`.

#### `prisma7Schema(path, { requiredCapabilities })`: adopt a Prisma 7 schema during the transition

`prisma7Schema` reads a Prisma 7 `schema.prisma` as the contract source, so a project that still runs Prisma 7 can adopt Prisma 8 without a second schema file. It accepts one file or a directory of `.prisma` files (every file under it, nested directories included, as Prisma 7 reads a schema directory) and produces the same `ContractConfig` as a `.prisma` path does. `contract emit` writes `contract.json` and `contract.d.ts` into the directory that holds the schema file or the schema directory, whatever the file is named: `prisma7Schema('prisma/schema.prisma', { requiredCapabilities })` and `prisma7Schema('prisma/schema', { requiredCapabilities })` both write `prisma/contract.json` and `prisma/contract.d.ts`, never inside the schema directory. The second argument lists the capabilities the contract requires, `requiredCapabilities`, since a Prisma 7 schema has no `capabilities` block; a call without it is a type error, and is refused when it runs, with the line to add. This differs from a Prisma 8 PSL source, which defaults to `<schema name>.json` beside the schema (`prisma/schema.prisma` writes `prisma/schema.json`). The `output` directory on `defineConfig` sets either explicitly, as for every other source: with `output: 'generated/prisma8'`, `contract emit` writes `generated/prisma8/contract.json` and `generated/prisma8/contract.d.ts`.

`prisma contract format` treats this source as PSL: when `prisma7Schema` names one file, the command rewrites that file in place with the Prisma 8 formatter. To keep Prisma 7's own formatting, do not run `prisma contract format`; format the schema with Prisma 7's `prisma format` instead.

```typescript
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import {
  defineConfig as ormConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

`prisma/config` is the published `prisma` package re-exporting `definePrismaConfig` from `@prisma/cli-engine`. Inside this repository, the workspace stand-in for the published package, `@repo/prisma-bin`, exports the same `prisma/config`. Most example apps have not been moved to list the stand-in as `prisma` yet, so they still import `definePrismaConfig` from `@prisma/cli-engine`; an example that lists the stand-in as `prisma` imports `prisma/config`. Contributors import the facade from `@internal/postgres/config`; the forms are the same functions. A worked example that runs Prisma 7 and Prisma 8 side by side is `examples/prisma7-adoption`.

What the project needs around that file:

- A `package.json` that depends on `@prisma/orm-postgres`, the platform packages it names as peer dependencies, `pg` and `prisma` (the Prisma 8 CLI, which also provides `prisma/config`). `@prisma/cli-engine` is not a direct dependency of the project: `prisma/config` re-exports `definePrismaConfig` from it, and the generated `contract.d.ts` imports only `@prisma/orm-postgres/...`. `contract emit` reads the nearest manifest to decide which package names `contract.d.ts` imports; without one it imports workspace-internal names that are not published.
- `db.connection` is the same database URL Prisma 7 has in its own `prisma.config.ts` (`datasource.url`). Prisma 8 does not read Prisma 7's config, so pass it here too, usually from the same `DATABASE_URL` variable.
- The Prisma 7 schema stays as Prisma 7 wants it: the `datasource` block carries `provider` only. Prisma 7 rejects `url` in the schema (it moved to `prisma.config.ts`), and this source ignores it.
- The commands print prose to the terminal. When stdout is a pipe or a file, it receives only the command's plain data lines, such as one line per migration. Pass `--json` to get JSON.

During the transition Prisma 7 keeps owning the database and its migrations. Prisma 8 reads the schema and verifies it against what Prisma 7 built; it does not migrate. After every Prisma 7 migration, run `prisma contract emit` and then `prisma db sign` so the recorded contract matches the database again; `prisma db verify` reports nothing when they match. When `db verify` or `db sign` finds the database behind the contract, apply the change with a Prisma 7 migration rather than the `prisma db update` the CLI suggests, then sign again. A database last migrated on Prisma 5 or earlier must migrate on Prisma 7 first: since Prisma 6.0.0 the implicit many-to-many junction tables carry a primary key on `(A, B)` instead of a unique index, and the source describes that shape.

When the project is ready to stop reading the Prisma 7 file, `prisma contract print --output <path>` writes the Prisma 8 PSL that produces the same contract, with a header naming the schema it came from; without `--output` it prints the PSL instead. Point `contract` at the written file (`contract: './prisma/contract.prisma'`), whose `capabilities` block writes out, key by key, the capabilities the contract requires, run `prisma contract emit`, then take migration ownership: `prisma db sign`, which also sets the `db` ref, and `prisma migration plan --name baseline`. Without an explicit `output`, `defineConfig` names the emitted files after the contract path it is given, so a written file with another name than the emitted files (for example `contract: './prisma/app.prisma'` where `contract emit` wrote `prisma/contract.json`) moves them to `prisma/app.json` and `prisma/app.d.ts` and leaves the old files on disk; `contract print` names both pairs in its next step when that happens. The command needs no database connection, and refuses rather than approximating, so the contract before and after the switch is the same one. Not every Prisma 7 schema prints yet: a schema that declares one model name in two `@@schema` namespaces, an [index with an operator class](#leave-prisma-7-with-an-operator-class-on-an-index), an `Unsupported` field, or an ignored field or model that no Prisma 8 model can hold, exits `2` with `CONTRACT.PRINT_UNSUPPORTED` and prints and writes nothing.

A construct is either described exactly or refused. There is no approximate lowering and no silent change. The source reads scalars and `@db.*` native types, `@map` and `@@map`, `@@schema`, enums as native enum types (with member `@map`), `@ignore` and `@@ignore`, `Unsupported("...")` fields, defaults and ORM-side generators, `@updatedAt`, `@id`, `@@id`, `@unique`, `@@unique`, `@@index`, explicit and implicit relations, and the datasource `extensions` list. Everything else is a hard error naming the file, the line, and what to change: views, `@db.Citext` without the citext pack, `relationMode = "prisma"`, and the handful of shapes in the table below that Prisma 8 cannot yet express. Prisma 7 still owns the database, so every edit below is a Prisma 7 schema change that Prisma 7's next migration applies; the table says what that migration does where it does anything.

The datasource `extensions` list (with the `postgresqlExtensions` preview feature, as Prisma 7 requires) declares the extensions the database must have. Each listed extension, `vector`, `postgis` and `citext` included, becomes an `extension` entry in the application's contract: in the schema its `schema:` argument names, or in the unbound namespace when it names none, since Prisma 7 created it wherever the connection's search path put it. The unbound form accepts the extension in any schema on the search path except Prisma's own schema `prisma`; on a new database whose connecting role is named `prisma`, give it a `schema:`.

Every `@db.*` type Prisma 7 accepts on Postgres is read. `@db.Citext` is a column type of the citext extension, which the citext pack provides, so the source reads it as `citext.Citext` only when `extensions` in `prisma.config.ts` holds `citext` from `@prisma/orm-postgres-contrib/citext/control`. List `citext` in the datasource's `extensions` too, as Prisma 7 requires, and the application's contract declares the extension, so `db sign` adopts a database Prisma 7 built.

An `Unsupported("X")` field becomes a raw column (ADR 273): its type is the text `X` as written, and the model has no field for it, as the Prisma 7 client had none. When the schema loads, the reader checks that `X` is one type name; it compares `X` with the database's catalog text only at `db verify`. Postgres stores the type under its catalog name, so `Unsupported("int4")` loads, and `db verify` then reports the column with the text the database prints, here `integer`. Write that text in the Prisma 7 schema; Prisma 7 plans nothing for the edit. A required `Unsupported` field with no default warns `PN_COLUMN_REQUIRED_UNMAPPED`, because no ORM insert into its table can succeed: make it optional, or give it `@default(dbgenerated("..."))`. `contract print` cannot write a column with no field yet, so a schema with `Unsupported` fields stays on `prisma7Schema(...)` for now.



| Code | What it means | What to change |
|---|---|---|
| `PSL.PRISMA7_PROVIDER_MISMATCH` | No `datasource` block, or its `provider` is not `postgresql`. | Use this source only with a Postgres schema. |
| `PSL.PRISMA7_RELATION_MODE_UNSUPPORTED` | `relationMode = "prisma"`, or the older `referentialIntegrity = "prisma"`. | Remove it or set `relationMode = "foreignKeys"`. Prisma 7's next migration then adds the foreign keys, and fails if any existing row breaks one. |
| `PSL.PRISMA7_VIEW_UNSUPPORTED` | A `view` block. | Remove the view; Prisma 8 has no views. |
| `PSL.PRISMA7_UNSUPPORTED_TYPE` | An unknown type, a type constructor other than `Unsupported(...)`, or an `Unsupported(...)` that is not one string holding one type name. | Correct the type name. Write `Unsupported("<type>")` with the type as the database prints it, such as `Unsupported("tsvector")`. |
| `PSL.PRISMA7_NATIVE_TYPE_UNSUPPORTED` | A `@db.*` spelling the Postgres target does not know; Prisma 7 refuses it too. | Correct the spelling. |
| `PSL.PRISMA7_EXTENSIONS_PREVIEW_FEATURE_MISSING` | The datasource lists `extensions` without the `postgresqlExtensions` preview feature; Prisma 7 refuses the schema too. | Add `"postgresqlExtensions"` to `previewFeatures` in the generator block. |
| `PSL.PRISMA7_EXTENSION_PACK_MISSING` | A field uses a Prisma 7 native type that an extension provides, and the config does not compose that extension's pack. On PostgreSQL the only such type is `@db.Citext`. Listing an extension in `extensions = [...]` never raises it: the extension is declared whether or not its pack is composed. | Add the pack to `extensions` in `prisma.config.ts`, as the message says: `import citext from '@prisma/orm-postgres-contrib/citext/control'`, then `extensions: [citext]`. Nothing changes in the Prisma 7 schema. For `@db.Citext`, `@ignore` and `@@ignore` do not help, because Prisma 8 keeps the columns of ignored fields and models in the contract. |
| `PSL.PRISMA7_EXTENSION_ARGUMENT_UNSUPPORTED` | A `version:` or `map:` argument on a listed extension, which the contract cannot describe, or an argument Prisma 7 refuses too. | Remove `version:`; Prisma 7's next migration is empty. Replace `name(map: "db_name")` with `db_name`; Prisma 7's next migration is empty. |
| `PSL.PRISMA7_ENUM_NAMESPACE_MISMATCH` | A field uses an enum declared under a different `@@schema`. | Declare the enum in the model's schema, or move the model. |
| `PSL.PRISMA7_RELATION_UNRESOLVED` | A relation field that cannot be paired, is ambiguous, or is required over an optional foreign key field. | Name both sides with `@relation("name")`, add the missing `fields`/`references`, or add `?` to a relation field one of whose fields is optional. |
| `PSL.PRISMA7_REFERENTIAL_ACTION_UNSUPPORTED` | `SetNull` over a required foreign key field, or `SetDefault` over a required field with no column default (a client-side generator such as `uuid()` gives none). | Make the fields optional, which drops `NOT NULL` on Prisma 7's next migration and makes them nullable in the Prisma 7 client. Or give them a column default such as a literal or `dbgenerated("<expression>")` (in Prisma 7; in Prisma 8 the same default is written `` sql`<expression>` ``), which Prisma 7's next migration sets: a field without a `@default` then becomes optional when creating records with the Prisma 7 client, and a field with a client-side generator such as `@default(uuid())` must have that `@default` replaced, because a field takes only one, after which the Prisma 7 client stops generating its value. Or choose another action, which replaces the foreign key on Prisma 7's next migration and leaves the Prisma 7 client unchanged. |
| `PSL.PRISMA7_JUNCTION_ID_UNSUPPORTED` | An implicit many-to-many relation on a model without a single-field `@id`. | Give the model a single-field `@id`, or write the junction model out. |
| `PSL.PRISMA7_JUNCTION_NAME_COLLISION` | A model in the same schema as an implicit many-to-many junction has the junction model's name (`PostToTag`, or the relation name). | Rename the model and keep its table with `@@map("<table>")`; Prisma 7's next migration is empty. |
| `PSL.PRISMA7_RELATION_NAME_SHARED` | Implicit many-to-many relations on different models in the same schema use the same relation name; Prisma 7 creates one `_<name>` table, wired to only one of them. The same name in two schemas is fine: Prisma 7 creates a table in each. | Give each relation its own name. Renaming a relation that table does not reference makes Prisma 7's next migration create its own table; renaming the one it references moves the table's foreign keys to another relation, which fails on rows whose ids that relation's models lack. |
| `PSL.PRISMA7_TABLE_COLLISION` | Two models map to the same table in one schema, or a model maps to the table of an implicit many-to-many relation (`_PostToTag`). | Give each model its own table. For a relation's table, rename the model's table with `@@map`, which makes Prisma 7's next migration create the table it never created; renaming the relation instead rebuilds its table as the model's and loses the relation's rows. |
| `PSL.PRISMA7_UNKNOWN_DEFAULT` | A `@default` value the source cannot read. | Use a literal, an enum member, or one of `autoincrement()`, `now()`, `dbgenerated("<expression>")`, `uuid()`, `ulid()`, `nanoid()`, `cuid()`. On an `Unsupported` field, use only `dbgenerated("<expression>")`, as Prisma 7 requires. |
| `PSL.PRISMA7_JSON_NULL_DEFAULT_UNSUPPORTED` | A `Json` default of `"null"`, which the contract cannot tell apart from SQL `NULL`. | Remove the `@default` or give it another JSON value; either changes the column default on Prisma 7's next migration. |
| `PSL.PRISMA7_IGNORED_FIELD_REFERENCED` | An `@ignore`d field, or an `Unsupported` field of a model that is not `@@ignore`, in `@id` or `@@id`, or one a relation that is not `@ignore` joins on through `fields:` or `references:`. | For a primary key, remove `@ignore` from the field, or replace it with `@@ignore` on the model: either gives an empty Prisma 7 migration, and `@@ignore` keeps the table and removes the model from both clients, while Prisma 7 then requires `@ignore` on every relation field that points to the model. For a relation, remove `@ignore` from the field, or mark the relation field `@ignore` too, which keeps its foreign key and removes the relation field from the Prisma 7 client. For an `Unsupported` field, add `@@ignore` to the model, or mark the relation field `@ignore`. |
| `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED` | `length`, or any argument on an index field other than `sort` and `ops`; `sort` on `@id` or `@@id`; `sort` with a value other than `Asc` or `Desc`; `sort` as an argument of `@@index` or `@@unique` itself, as in `@@index([a], sort: Desc)`; `sort` on a `type` that has no column order (only `BTree`, or no `type`, can be sorted); an index type Prisma 8 does not have. | Remove the argument; a Prisma 8 primary key takes column names only, and an index column has no prefix length. `sort: Asc` and `sort: Desc` on a field of `@@index`, `@@unique` or `@unique` are read as the column's direction. |
| `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED`, a class with its schema | `ops: raw("ext.gin_trgm_ops")`. The contract holds only the class's name. | Write `ops: raw("gin_trgm_ops")`. The edit changes nothing in Prisma 7. On a new database, the schema must be on the search path when the index is created. |
| `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED`, a class with parameters | `ops: raw("gist_trgm_ops(siglen=32)")`. The contract holds only the class's name. | Write `ops: raw("gist_trgm_ops")`. The edit changes nothing in Prisma 7, and an existing index stays as it is. A new database gets the default parameters, and no command reports that difference. |
| `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED`, no class | `ops` with anything else, such as `raw("desc")`, or anywhere other than on a field in the list of `@@index`. | Name [an operator class](#operator-classes-on-indexes), as in `ops: JsonbPathOps` or `ops: raw("gin_trgm_ops")`. Write a sort order as `sort: Desc`. Do not remove an `ops` that names a class: the index would be described with the default one. |
| `PSL.PRISMA7_UNKNOWN_ATTRIBUTE` | An attribute Prisma 7 for Postgres does not have, or `@db.*` on an `Unsupported` field. | Remove it. |
| `PSL.PRISMA7_CONTRACT_INVALID` | The schema gives a contract Prisma 8 rejects, for a cause the source has no specific diagnostic for. | This is a bug in Prisma ORM: report it with the schema. The message names the cause. |
| `PSL.PRISMA7_SCHEMA_READ_FAILED` | The path could not be read, or the schema directory holds no `.prisma` file. | Fix the path. |

##### Operator classes on indexes

An operator class decides which operators an index serves for a column. A Prisma 7 schema names it with `ops`, as in `@@index([tags(ops: JsonbPathOps)], type: Gin)`: with `jsonb_path_ops`, a GIN index on `jsonb` serves `@>` but not `?`. The contract holds the class, a new database gets it, and `db verify` and `db sign` compare it with the database. Releases that do not support operator classes yet refuse such a contract, saying that a newer release wrote it.

Classes are compared by name only. Nothing reports these differences:

- **A class the schema leaves out.** Prisma 7's `db pull` leaves out the class of a B-tree or hash index. A new database then gets the default class. Add the missing `ops` in step 1 of leaving Prisma 7, not earlier: while Prisma 7 still migrates, it would plan to create that index again every time.
- **Parameters,** such as `siglen` in `gist_trgm_ops(siglen=32)`.
- **A class of the same name in another schema.**

Prisma 7 itself cannot see the class of a B-tree or hash index. While such an index has `ops`, Prisma 7 plans to create it again whenever it compares the schema with a database. Prisma 8 does not cause this, and no edit of the class's name changes it.

After you change `ops`, run `prisma contract emit`. An existing database then needs a new signature:

- **Without migrations of Prisma 8,** run `prisma db sign`, and `prisma db sign --db <url> --no-advance-ref` for each other database.
- **With migrations of Prisma 8, after removing `ops`,** run `prisma migration plan --name <name>`, which writes a migration without operations, and `prisma db migrate`. The database keeps the class it has.
- **With migrations of Prisma 8, after adding a whole `@@index` line,** run `prisma migration plan --name <name>` and `prisma db migrate`. A database that already has the index keeps it.
- **With migrations of Prisma 8, after adding only `ops`,** `migration plan` fails with `MIGRATION.PLANNING_FAILED`, because it cannot know which class each database has. First ask the database about the class, with its name in place of `jsonb_path_ops`. Leave it out if its own `opcdefault` is true for the index's type. On a `citext` column, `text_ops` is not the default although the query says so: keep it, and treat the type as one with a default class.

  ```sql
  SELECT am.amname, o.opcintype::regtype, o.opcname, o.opcdefault
  FROM pg_opclass o JOIN pg_am am ON am.oid = o.opcmethod
  WHERE (o.opcmethod, o.opcintype) IN (SELECT opcmethod, opcintype FROM pg_opclass WHERE opcname = 'jsonb_path_ops');
  ```

  Then follow the case that fits; one migration can cover several indexes. The upgrade instructions from 8.0, `prisma7-operator-classes`, have the full steps:
  - **Another class is the default:** write a `prisma migration new` with one `rawSql` step that drops the index and creates it with the class. Its postcheck asks whether the index has the class, so a database that has it is left alone.
  - **There is no default,** as for `gin_trgm_ops`: no database can be built from the migration that creates the index. Give its `createIndex` the class, as in `opclasses: { title: 'gin_trgm_ops' }`, and add a `prisma migration new` without operations.

With migrations of Prisma 8, do not run `prisma db sign` after `contract emit`: it would move the `db` ref to a contract that no migration reaches.

##### Leave Prisma 7 with an operator class on an index

Prisma 8's own schema has no syntax for an operator class in a field list yet, so `contract print` refuses the contract and names each index that has one. Keep the Prisma 7 schema as the contract source until it has, or follow these steps. They rebuild no index. The example is this Prisma 7 index, with one class that is the default and one that is not:

```prisma
@@index([title(ops: raw("text_pattern_ops"), sort: Desc), slug(ops: raw("text_ops"))])
```

1. **Stop Prisma 7 migrations, and match `ops` to the database.** PostgreSQL prints a class only when it is not the default for its column:

   ```sql
   SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes
   WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2, 3;
   ```

   Here it prints `(title text_pattern_ops DESC, slug)`, so `text_ops` is the default. Delete the `ops` of `slug` from the Prisma 7 schema; the index stays the same. Where `indexdef` shows a class that the schema does not have, add it as `ops`. If you already have migrations, bring the databases to the changed contract as described above. An index without any `ops` left needs no further step.
2. **Take migration ownership,** unless you already have a baseline.

   ```bash
   prisma contract emit
   prisma db sign                              # the development database, the one in prisma.config.ts
   prisma db sign --db <url> --no-advance-ref  # each other existing database
   prisma migration plan --name baseline       # creates the indexes, with their classes, on a new database
   ```

3. **Print the schema.** Delete the `@@index` lines that still have `ops` from the Prisma 7 schema, and print it into the directory that holds `contract.json`, so that the emitted files and your imports stay where they are:

   ```bash
   prisma contract print --output prisma/contract.prisma
   ```

   The indexes are now missing from both schemas. Do not run `prisma contract emit` before step 4: the contract would lose them, and a `prisma db update` would then drop them.
4. **Add the indexes to the printed schema,** as expression indexes:

   ```prisma
   @@index(expression: sql`"title" text_pattern_ops DESC, "slug"`, name: "doc_title_slug")
   ```

   The expression is the whole field list in order: the database's column names in double quotes, each followed by its class, as `opclasses` in `contract.json` has it, with any parameters `indexdef` shows, and then its sort order. Keep the `type`, in lower case. Use `name:`, not `map:`; Prisma adds a hash to the name. `@@index([sort(title, Desc), slug])` is not a replacement: it renames the existing index without complaint, but gives a new database the default classes.

   Point `contract` in `prisma.config.ts` at `./prisma/contract.prisma`, without `requiredCapabilities`, which the printed file lists. Then run:

   ```bash
   prisma contract emit
   prisma migration plan --name operator-class-indexes
   ```

   For each index, the plan drops the old one and creates the new one.
5. **Compare the definitions on each database.** Prisma does not compare a class inside an expression. If it is wrong, no command reports it, and queries stop using the index.

   ```sql
   -- printed by the plan
   CREATE INDEX "doc_title_slug_cc7f873c" ON "public"."Doc" ("title" text_pattern_ops DESC, "slug");
   -- indexdef in the database
   CREATE INDEX "Doc_title_slug_idx" ON public."Doc" USING btree (title text_pattern_ops DESC, slug)
   ```

   These differences are expected: the name, the quotes, `USING btree` where the plan has no `USING`, a default class that `indexdef` leaves out, and a class printed with its schema when that schema is not on your search path. Anything else means that the line in step 4 is wrong: correct it, emit, delete the planned migration and plan it again. If only one database differs, do not rename the index there; the migration then builds the right one, and blocks writes to the table meanwhile.
6. **Rename the index on each database, production included, just before you run `prisma db migrate` there.** Take the new name from the plan:

   ```sql
   ALTER INDEX "public"."Doc_title_slug_idx" RENAME TO "doc_title_slug_cc7f873c";
   ```

   ```bash
   prisma db migrate                              # the development database
   prisma db migrate --db <url> --no-advance-ref  # each other database
   ```

   The migration finds the index in place and leaves it as it is. Without the rename, it builds the index again and blocks writes to the table meanwhile. Run `prisma db verify` afterwards.

#### What every Prisma 8 project gets alongside this source

These changes are not specific to a Prisma 7 schema. They apply to any Postgres project.

- `db verify` reads more of the default spellings Postgres prints. It reads a negative or cast numeral (`'-1'::integer`, `(5)::smallint`) as the number, an enum literal cast to a type in another schema as the enum value, and a zoneless `timestamp` literal as that timestamp. It reads `ARRAY[...]` defaults of text, boolean, integer (including negative), bigint, float, decimal, timestamp and enum elements, with the casts Postgres prints, and an empty `VARCHAR(n)[]`. An element that is an expression or a function call stays raw. Columns that were reported as drift on these spellings now verify clean.
- `db verify` compares a schema-qualified mixed-case type name such as `audit."AuditAction"` correctly.
- Introspection reads defaults, check constraints, index predicates, and policy expressions with `TimeZone = UTC`, `DateStyle = ISO, MDY`, `IntervalStyle = postgres`, `bytea_output = hex` and `lc_monetary = C` set locally in a transaction: the caller's, with the caller's values restored afterwards, or one of its own when the caller has none. The text it reads is therefore the same whatever the server, the role, or the caller set. One consequence: a contract inferred earlier from a server outside UTC, holding a `timestamptz` constant inside check or index text, shows that text once as a difference; the new text is stable from then on. On a server set to `bytea_output = escape`, the pin also rewrites a `bytea` constant inside check, index or policy text, from `'\001'::bytea` to `'\x01'::bytea`, so a contract inferred earlier from such a server shows that text once as a difference too.
- Migration planning renders a list literal default with its cast (`ARRAY['1', '-2']::int8[]`), the same rendering the adapter uses for column DDL.

**The ORM's `now` for `timestamp` columns is UTC wall-clock time, whatever the host's time zone.** A database `now()` default uses the session time zone instead, so a column filled by the ORM and a column filled by a database default agree only in a UTC session. Prisma 7 writes UTC into `timestamp(3)`, so a Prisma 7 database stays consistent with what Prisma 8's generator writes. A Prisma 7 schema read with `prisma7Schema` fills a `@default(now())` column with the ORM's `now` on create, as Prisma 7's client did, and keeps the database default for writes from outside Prisma.

### `@internal/postgres/runtime`

`@internal/postgres/runtime` exposes a `postgres(...)` helper that composes the Postgres execution stack and returns query/runtime roots, and `BigNumber` from `bignumber.js`, the value a `Decimal` field without `as` reads and writes ([Decimal values](../../../../docs/reference/scalar-types.md#decimal-values)). `@internal/postgres/serverless` exports `BigNumber` too. `postgres(...)` returns:

- `db.sql`, `db.raw`, `db.orm`
- `db.query(plan)`, `db.execute(plan)`, `db.toSql(plan)`
- `db.context`
- `db.stack`

Creating a client opens no connection and logs nothing. Its runtime and its pool are created by the first query, `db.runtime()` or `db.connect(...)`. When the runtime is created, the client logs `CONTRACT.CAPABILITIES_NOT_PROVIDED` once if its connection does not provide a capability the contract requires. `verifyContractSignature: false` turns it off, and the contract signature check with it (see `log` below).

The database input is one of `url` (a connection string), `pg` (a `pg.Pool` or `pg.Client`) or `binding` (`{ kind: 'url', url }`, `{ kind: 'pgPool', pool }` or `{ kind: 'pgClient', client }`). Give it to `postgres()`, or leave it out and give it later to `db.connect(...)`, which takes the same input and resolves to the runtime. A `url` can come with a `password` (see [Logging in with a password or a token](#logging-in-with-a-password-or-a-token)).

If the input is wrong, `postgres()` throws `RUNTIME.BINDING_INVALID`, and `db.connect(...)` rejects with it on a client that is not yet connecting or connected:

- `null` or a value of the wrong type as `url`, `pg` or `binding`;
- more than one of `url`, `pg` and `binding`;
- a `url` that is empty, cannot be parsed or is not `postgres://` or `postgresql://`, whether given as `url` or inside `binding: { kind: 'url' }`;
- a `binding` whose `kind` is not `'url'`, `'pgPool'` or `'pgClient'`, whose `url` is not a string, or whose `pool` or `client` is not an object;
- a `password` that is neither a string nor a function, as an option or inside `binding: { kind: 'url' }`;
- a `password` option without `url`: next to `pg`, next to any `binding` (put it inside `binding: { kind: 'url', url, password }` instead), or with no database input at all (to give the url later, pass both to `db.connect({ url, password })`);
- a `password` inside a `pgPool` or `pgClient` binding, because a `pg.Pool` or `pg.Client` logs in with the password it was created with;
- a `password` with a url that already has one, in its user info (`postgres://app:secret@host/db`) or as a `password` query parameter. A url with an empty password, such as `postgres://app:@host/db`, has none.

The error never contains the value, so a connection string or password passed by mistake never ends up in an error.

#### Logging in with a password or a token

Pass `password` next to `url` when the url has no password: a string, or a function that returns the password or a promise of it. A function suits a database that takes short-lived tokens in place of a password, such as AWS RDS with IAM authentication, Azure Database for PostgreSQL with Microsoft Entra ID, or Google Cloud SQL with IAM database authentication:

```ts
import { Signer } from '@aws-sdk/rds-signer';
import postgres from '@internal/postgres/runtime';
import { contract } from './contract';

const signer = new Signer({
  hostname: 'app.abc123.eu-west-1.rds.amazonaws.com',
  port: 5432,
  username: 'app',
  region: 'eu-west-1',
});

export const db = postgres({
  contract,
  url: 'postgres://app@app.abc123.eu-west-1.rds.amazonaws.com:5432/app?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem',
  password: () => signer.getAuthToken(),
});
```

In this url, `sslrootcert` names the certificate bundle your provider publishes; use the path where you saved it. On `postgres()`, the option has the same form in the other two places a url goes: `binding: { kind: 'url', url, password }` and `db.connect({ url, password })`.

- **When the function is called.** `pg` calls it each time the pool opens a new connection and the server asks for a password, and sends what it returns as that connection's password. Nothing is cached: every new connection gets a fresh call. If getting a token is slow, cache it inside the function and fetch a new one before the cached one expires.
- **When a token expires.** A connection that is already open stays logged in. The pool closes a connection once it has been idle for `poolOptions.idleTimeoutMillis` (see below); a connection in steady use stays open and is never logged in again with a fresh token.
- **When the function fails.** If it throws or its promise rejects, opening that connection fails, and the query that needed it fails with a `SqlConnectionError` whose `cause` is the function's error.

Without `password`, the url is used as it is.

#### Other options and client behaviour

Pass `collections` to give models custom collection classes: `postgres({ contract, url, collections: { Post: PostCollection } })`, where `PostCollection` extends `Collection<Contract, 'Post'>` from `@prisma/orm-postgres/orm-client`. `db.orm.public.Post` and `tx.orm.public.Post` inside `db.transaction(...)` are then a `PostCollection`. The client's type carries the classes as its second type parameter, `PostgresClient<Contract, { Post: typeof PostCollection }>`, which defaults to no classes; a parameter typed `PostgresClient<Contract>` accepts a client with classes. `postgresServerless()` accepts the same option, and every connection it opens uses the classes.

`db.close()` refuses every new call at once with `DRIVER.NOT_CONNECTED` ("Postgres client is closed"), so callers that keep querying cannot keep it waiting. A member that returns a promise or a result, such as `query`, `execute`, `prepare`, `transaction` or an ORM call, reports the error through what it returns: the promise rejects, and the result rejects when it is awaited or read. `db.runtime()`, which returns a runtime, throws at the call, and so does a mistake in the call itself. `db.runtime()` and `db.connect(...)` return the runtime as a `ClientRuntime`: it runs queries and statements and opens connections, and has no `close()`, `prepare()` or `telemetry()`, because the client owns it. Close the client with `db.close()`, and prepare statements with `db.prepare(...)`. See [Shutdown](../../../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md#shutdown) for the rule. A runtime captured with `db.runtime()` before `close()` is refused at once too, with "Runtime is closed", because the client builds its runtime with the `'at-once'` close policy and closes it. It waits for the queries and transactions already in flight, and a transaction in flight commits. It also waits for every ORM call started before `close()`: a call is one activity, and an activity already open when `close()` is called finishes its work, so an ORM write left pending, including `include(...).create()` and a nested create with its reload, completes. A streaming ORM read such as `all()` starts its call only when the caller reads it; read after `close()`, it is refused with "Postgres client is closed". It always closes the runtime. It ends the pool only for a client built from `{ url }`: a caller's `pg.Pool` or `pg.Client` stays open, and the caller ends it. Every call returns the same promise. See [Shutdown](../../../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md#shutdown).

When URL binding is used, the pool's timeouts and size are configurable via `poolOptions`:

- `poolOptions.connectionTimeoutMillis` (default `20_000`)
- `poolOptions.idleTimeoutMillis` (default `30_000`)
- `poolOptions.max` (default `10`): the most connections the pool opens, a positive integer

Behind a server-side connection pooler, such as the pooled address of Prisma Postgres, the client-side pool sits in front of the server's. `poolOptions: { max: 1 }` keeps one connection to it. Queries then take turns on that connection: a query that arrives while a transaction is open waits until the transaction ends, and fails with a connection error (`timeout exceeded when trying to connect`) after `connectionTimeoutMillis`. Concurrent requests in one process wait for each other the same way, so one connection suits a process that serves one request at a time. A call that waits for itself fails the same way: inside `db.transaction(async (tx) => …)`, send every query through `tx`, because a query through `db` waits for the connection the transaction holds; and with `cursor` set, do not await a `db` statement inside a `for await` loop over a `db.query` stream, which holds the connection until the loop ends.

**A pooled connection that sat idle is checked before it is used.** This holds for the pool created from `url` and for a `pg.Pool` passed as `pg`. A connection can die while idle without the pool noticing, for example when the process is paused or a load balancer drops it.

- **When it runs.** When a connection taken from the pool was last used one second ago or more by either the wall clock or the monotonic clock, or when either clock moved backwards since. Otherwise the connection is used without a check, unless a check on another connection that started after its last use has failed: then it is evicted without a check (see failure handling).
- **What it sends.** One statement, with a 5 second limit on that statement alone: the session-settings statement when it is due, otherwise an empty statement. Your queries get no time limit from this, and there is no option for it.
- **Failure handling.** The connection is alive only if the server answers, with a result or with a database error. A dead connection is evicted, and the driver takes another one. Once a check has failed, idle connections last used before that check started are evicted without a check when they are next taken, however recently they were used. A `release` listener on your pool sees each evicted connection with a `SqlConnectionError`. The driver never sends a statement again after its connection fails, so a connection that dies between the check and a query, or during one, fails that query with `SqlConnectionError` ([ADR 337](../../../../docs/architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)).
- **Exclusions.** A connection that died silently and is used again within the second, which is not checked unless a clock moved backwards or an earlier failed check already evicts it; your own `pool.query()` calls, a connection you hold from `db.runtime().connection()` after it was taken, a `pg.Client` passed as `pg`, and `postgresServerless()`.

The [driver's README](../3-driver/README.md#liveness-check-of-a-pooled-connection) gives the details, and [lists the statements](../3-driver/README.md#statements-the-driver-sends-that-the-user-did-not-write) the driver sends that you did not write.

Reads are buffered by default. Pass `cursor` (typed `PostgresCursorOptions`, `{ batchSize?: number | undefined }`) to read through a server-side cursor (`pg-cursor`): `{ batchSize: 50 }` streams in batches of 50; `{}` or `{ batchSize: undefined }` in batches of 100; a `batchSize` that is not a positive integer fails the factory call. There is no flag that turns cursors off; leaving the option out does that. A `cursor` value with any other key, or a `batchSize` that is not a positive integer, fails the factory call with `RUNTIME.ARGUMENT_INVALID`. `postgresServerless()` accepts the same option.

`supabase()` from `@internal/extension-supabase/runtime` takes the same options, `cursor` and `poolOptions` included, and the `url`, `password`, `pg` and `binding` inputs except a `pg.Client`.

Pass `log` to receive what the runtime logs. It is an object with `info`, `warn`, `error` and an optional `debug` method, each taking one event object; `console` works, and the type is `RuntimeLog` from `@prisma/orm-postgres/components/runtime`. It receives:

- the contract signature warnings `CONTRACT.SIGNATURE_MISSING`, `CONTRACT.SIGNATURE_MISMATCH`, `CONTRACT.SIGNATURE_READ_FAILED` and `CONTRACT.SIGNATURE_ROW_CORRUPT`, from the client's first use of the database (its first query, connection or transaction);
- the warning `CONTRACT.CAPABILITIES_NOT_PROVIDED`, once, when its runtime is created (by the first query, `db.runtime()` or `db.connect(...)`) and its connection does not provide a capability the contract requires;
- the errors a middleware hook throws that the runtime logs and swallows instead of failing the call: an `activityEnded` error after the activity has already failed, and any `activityFinalized` error (an `activityEnded` error on an activity that succeeded fails the call instead);
- the warning `runtime.close.waiting-for-activities` when `close()` is waiting only for activities whose handles were never ended or for transactions still open, with the counts `openActivities` and `openTransactions`; `close()` waits for each such transaction until it commits or rolls back;
- debug events, such as a middleware intercepting a statement, if `log` has a `debug` method.

Without `log`, the runtime logs to the console: errors to `console.error` and warnings to `console.warn`, which in Node write to standard error, info events to `console.info`, and debug events nowhere. To silence it, pass a logger that does nothing: `log: { info() {}, warn() {}, error() {} }`. `postgresServerless()` accepts the same option.

`verifyContractSignature: false` turns off the signature check, its warnings and the capability warning.

### Running plans and rendering SQL

`db.query(plan)` runs a plan from `db.sql`, `db.raw` or the ORM and returns its rows as an `AsyncIterableResult`; `await` it for an array. `db.execute(plan)` runs a plan and resolves its statistics, `{ affectedRows }`, with no rows. Both have the types `tx.query` and `tx.execute` have inside `db.transaction(...)`. For an ORM plan such as `db.orm.public.Post.published().prepared.all().plan`, `db.query` yields the database rows, not the result the ORM builds from them.

`db.toSql(plan)` returns the SQL and parameters the plan would run, `{ sql, params }`, with no database. `params` are the values the plan holds, before codecs encode them for the driver. Middleware rewrites (`beforeCompile`) are not applied, because they belong to running a query. A plan with `prepare` bind sites throws `RUNTIME.PREPARE_BIND_ON_ADHOC`, and a plan built for another contract throws `PLAN.HASH_MISMATCH`, as running it would. `postgresStatic()` has `toSql` too.

```ts
const plan = db.sql.public.posts.select('id', 'title').limit(10).build();
console.log(db.toSql(plan));
for await (const row of db.query(plan)) console.log(row);
await db.execute(db.raw.sql`UPDATE posts SET views = 0`.affectedCount().build());
```

`mode` is `'strict'` by default; the other value is `'permissive'`. A middleware reads it as `ctx.mode` and decides what each value means; no middleware Prisma 8 ships reads it.

### Transactions

`db.transaction(async (tx) => ...)` commits when the callback returns and rolls back when it throws. When PostgreSQL refuses a statement sent directly on `tx`, it aborts the transaction, so a callback that catches the error and returns saves nothing, and the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`; run a statement that may fail in a nested `tx.transaction(...)` and catch its error outside that call. `tx` offers the client's query members, with the same types: `sql`, `orm` (with the client's custom collection classes), `raw`, `prepare`, `query`, `execute`, `toSql`, `enums` and `nativeEnums`. Every statement they send runs inside the transaction. `tx` has no `close`, `[Symbol.asyncDispose]` or `runtime()`. A transaction on a serverless connection (`await postgres.connect({ url })`) offers the same members. The type is `PostgresTransactionContext<Contract>`.

`tx.transaction(async (inner) => ...)` runs its callback in a savepoint, and `inner` has the same type and members as `tx`, so it nests to any depth. It takes no options. When the callback returns, the savepoint is released and the call resolves with the callback's result; when it throws, the work since the savepoint is rolled back, the call rejects with the same error and `tx` can be used again. When a statement inside it failed, Postgres refuses the release, so a callback that catches that error and returns rolls back too and the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. While the callback runs, `tx` refuses work, a second `tx.transaction(...)` included, with `RUNTIME.TRANSACTION_SUSPENDED`; once the call settles, `inner` refuses work with `RUNTIME.TRANSACTION_CLOSED`. Nothing is committed until the outer callback returns.

```ts
await db.transaction(async (tx) => {
  const posts = await tx.orm.public.Post.published().forUpdate().all();
  await tx.execute(tx.raw.sql`UPDATE posts SET pinned = false WHERE id = ${posts[0]!.id}`.affectedCount().build());
  const byId = await tx.prepare({ id: 'pg/int4@1' }, (params) =>
    tx.sql.public.posts.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
  );
  await byId.query(tx, { id: 1 });
});
```

`published()` is a method of a custom `PostCollection`. `tx.prepare` lets code inside a transaction prepare a statement without the outer client. Preparing sends nothing to the database.

### Prepared SQL and ORM rows

Use `db.prepare(declaration, params => ...)` to prepare SQL queries, ORM row reads or ORM aggregates once and execute them with different parameter values.

```ts
const byId = await db.prepare({ id: 'pg/int4@1' }, (params) =>
  db.sql.public.users.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
);
const all = await db.prepare({}, () => db.orm.public.User.select('id').prepared.all());
const first = await db.prepare({}, () => db.orm.public.User.select('id').prepared.first());

const rows = all.query(db.runtime(), {});
for await (const row of rows) console.log(row.id);
const rowOrNull = await first.query(db.runtime(), {});
const sqlRows = await byId.query(db.runtime(), { id: 1 });
```

A parameter declared with `many: { elementNullable }` holds a whole list. It is the right operand of `in` and `notIn` in both lanes, and one statement serves every list length:

```ts
const ids = { codecId: 'pg/int4@1', many: { elementNullable: false } } as const;
const usersById = await db.prepare({ ids }, (params) =>
  db.sql.public.users.select('id').where((f, fns) => fns.in(f.id, params.ids)).build(),
);
const ormUsersExcept = await db.prepare({ ids }, (params) =>
  db.orm.public.User.where((user) => user.id.notIn(params.ids)).select('id').prepared.all(),
);
await usersById.query(db.runtime(), { ids: [1, 2, 3] }); // WHERE "users"."id" = ANY($1::int4[])
```

- `in` renders as `= ANY($1::int4[])` and `notIn` as `<> ALL($1::int4[])`, which match `IN` and `NOT IN` row for row. An empty list matches no row for `in` and every row for `notIn`. A `null` list (declared `nullable: true`) matches no row for either.
- With `elementNullable: true`, a `null` element makes `notIn` match no row, as in `NOT IN`.
- The SQL builder also takes a list column on the right: with a scalar parameter declared as `{ tag: 'pg/text@1' }`, `fns.in(params.tag, f.tags)` renders `$1 = ANY("posts"."tags")` for a `tags String[]` column of `posts`. The left operand of `in` is always an expression, such as a column or a parameter, never a plain value.
- The SQL builder's `fns.eq` and `fns.ne` compare a list column with a list parameter, another list of the same element type, or an array: `fns.eq(f.tags, params.tags)`.
- The ORM takes a list parameter only on a scalar field, and only when neither the list nor its elements may be null; otherwise it refuses with `ORM.FILTER_UNSUPPORTED`.
- A value that is neither an array nor `null` fails when the statement runs, with `RUNTIME.ENCODE_FAILED`. `null` is not checked at run time, as for a single-value parameter: it binds SQL `NULL` and matches no row.
- A list of values of a native enum column (`pg/enum@1`) names the enum's database type in `typeParams`, as the column does: for a native enum type `user_role`, `{ codecId: 'pg/enum@1', typeParams: { typeName: 'user_role' }, many: { elementNullable: false } }` renders `= ANY($1::"user_role"[])`. An enum stored as text uses its text codec, such as `pg/text@1`.
- A list parameter needs `db.scalarList` in the contract's `requiredCapabilities` (every list from `postgres15` to `postgres18` includes it); without it `prepare` throws `ORM.CAPABILITY_MISSING`.
- A list parameter gives one SQL text for every length. When a list's length or values matter to the query plan, for example when one value is far more common than the others, a literal `IN` list may plan better.

Pass a compatible runtime, connection or transaction explicitly to `query(target, params, options?)`. A prepared statement runs on what it is given, wherever it was prepared: `ps.query(tx, params)` inside `db.transaction(async (tx) => ...)` runs inside the transaction. ORM `all` returns a thenable async row stream; `first` returns a row-or-null promise; `firstOrThrow` returns a row promise that rejects with `RUNTIME.NO_ROWS` when no row matches. For descriptions built with `.prepared.aggregate(selector, configure?)`, `query` returns an aggregate object promise on ungrouped collections (`Promise<AggregateResult<Spec>>`), or an array promise after `groupBy(...)` (`Promise<Array<GroupKeys & AggregateResult<Spec>>>`). See the [ORM composition reference](../../../3-extensions/sql-orm-client/README.md#prepared-row-descriptions) for aggregate examples, HAVING, supported predicates, includes and pagination.

### `@internal/postgres/contract-builder`

Re-exports the TypeScript contract authoring DSL (`defineContract`, `field`, `model`, `rel`, ...) so a generated `prisma/contract.ts` can author its contract using only this facade package. The `defineContract` export is a Postgres-specific wrapper that pre-binds `family` and `target` — callers do not pass those fields. It takes `requiredCapabilities`, the list of every capability the contract requires, as a Prisma schema's `capabilities` block does. Leaving it out is a type error, and is refused when the contract is built, with the line to add. A list spread from `postgres18` and `postgresDriver`, filtered by comparison, or written out keeps each key in the contract's type:

```typescript
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: {} },
  ({ field: f, model: m, gen, type }) => ({
    models: {
      User: m('User', { fields: { id: f.column(type.Uuid()).id().onCreate(gen.uuid()) } }),
    },
  }),
);
```

### `@internal/postgres/migration`

Re-exports everything from `@internal/target-postgres/migration` so a user-authored `migration.ts` file can import its base class, CLI runner, and operation helpers from the single Postgres facade:

```typescript
import { Migration, MigrationCLI, addColumn, createTable } from '@internal/postgres/migration';

export default class M extends Migration {
  up() {
    return [createTable('users', ...)];
  }
}
MigrationCLI.run(import.meta.url, M);
```

`defineConfig` names this module in `migrations.module`, the module rendered migration files import from.

### `@internal/postgres/contract-types`

Re-exports, as types only, the framework contract types, the SQL family contract types and the Postgres codec and operation types: everything a generated `contract.d.ts` imports. `defineConfig` names this module in `contract.typesModule`. Published as `@prisma/orm-postgres/contract-types`.

### `@internal/postgres/family`

Re-exports the SQL family pack (the value passed as `family:` to `defineContract`).

### `@internal/postgres/target`

Re-exports the Postgres target pack (the value passed as `target:` to `defineContract`).

### `@internal/postgres/serverless`

`@internal/postgres/serverless` exposes `postgresServerless(...)` for per-request runtimes. It returns the serverless client, which holds no database connection and exposes:

- `postgres.sql`, `postgres.raw`, `postgres.enums`, `postgres.nativeEnums`, `postgres.toSql(plan)`
- `postgres.context`, `postgres.contract`, `postgres.stack`
- `postgres.connect({ url, password? })` — returns `Promise<PostgresServerlessConnection<Contract>>`

`PostgresServerlessConnection<Contract>` is `PostgresClient<Contract>` without `connect`: `sql`, `raw`, `enums`, `nativeEnums`, `toSql`, `context`, `contract` and `stack` (the same objects as on the serverless client), plus `orm`, `query(plan)`, `execute(plan)`, `runtime()`, `transaction(fn)`, `prepare(...)`, `close()` and `[Symbol.asyncDispose]`.

Each `connect()` call creates a fresh `pg.Client`, connects it to the database, and wraps it in a fresh runtime. `password` is optional and works as on `postgres()` (see [Logging in with a password or a token](#logging-in-with-a-password-or-a-token)): pg calls a `password` function on every `connect()` when the server asks for a password. `connect()` rejects with:

- `RUNTIME.BINDING_INVALID`, before any `pg.Client` exists, for a url that is empty, cannot be parsed or is not `postgres://` or `postgresql://`, for a `password` that is neither a string nor a function, and for a `password` with a url that already has one;
- `DRIVER.CONNECTION_FAILED` when the database refuses the connection, rejects the credentials or does not answer within 20 seconds, or the `password` function throws or rejects. `connect()` ends the `pg.Client` before it rejects. For a failing `password` function, the function's error is in the `cause` chain of the `DRIVER.CONNECTION_FAILED` error; on `postgres()` the same failure gives the failing query a `SqlConnectionError` whose `cause` is the function's error.

No `pg.Pool` is allocated. `close()` and `[Symbol.asyncDispose]` close the runtime once, which ends its `pg.Client`. After that, `db.runtime()` throws `DRIVER.NOT_CONNECTED` ("Postgres connection is closed"). ORM queries, `db.transaction(...)` and `db.prepare(...)` go through the runtime: `close()` waits until the runtime has been idle for one turn of the event loop, then ends the `pg.Client`, and work that starts after that rejects with `DRIVER.NOT_CONNECTED` ("Runtime is closed"). A connection has one database connection, a `pg.Client`, so inside `db.transaction(async (tx) => ...)` run every query through `tx`. Reads are buffered by default. To stream on some paths only, create a second serverless client with `cursor: { batchSize }` and open connections from it only on those paths; they read through `pg-cursor` in batches. On such a connection, finish or `break` a `for await` over a read before sending another query through `db`: the cursor holds the only database connection until the loop ends, so a query inside the loop waits forever. For the same reason, an iterator started by hand with `next()` and never finished or returned holds the client query lock, and `close()` waits for it for ever, as it does for a `db.runtime().connection()` that is never released. Behind Cloudflare Hyperdrive, reads with cursors on hang, so those paths hang there and the paths whose connections come from the serverless client without the option do not.

### `@internal/postgres/init`

The init contribution `prisma orm init` loads after installing the package. Its default export is an `InitContribution` (from `@internal/cli/init-contribution`). Published as `@prisma/orm-postgres/init`.

- **Files it writes:** the PSL and TypeScript starter contracts, `db.ts`, the `.env.example` body, and the quick reference and README (the `init-*.md` files in `src/init/`, copied into `dist/`).
- **A project that keeps its Prisma 7 schema:** its own quick reference. Init writes that project's config itself, around `@internal/postgres/config`, whose `prisma7Schema` export is what tells init the package takes a Prisma 7 schema.
- **Server version:** the minimum server version, from `@internal/target-postgres/server-version-range` (which, unlike `./server-version`, imports nothing), and the `--probe-db` probe, which reads `SELECT version()` through `pg` and answers `version-unreadable` when the row holds no PostgreSQL version.
- **The config's `contract:` entry,** as a `TsExpression` node (`src/init/contract-entry.ts`):
  - For a new contract, its path, because the PSL starter contract lists its required capabilities in a `capabilities` block after `// use prisma-8` (`+postgres18` and `+postgresDriver`), and the TypeScript one in `defineContract`.
  - For a Prisma 7 schema, `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`, with the imports it needs.
  - Both name the newest version the target's table knows.
  - The entry's `contractValue(configModule)` builds the value the text computes, from the exports of `@internal/postgres/config` that `init` has loaded, by the names the text imports. `init` runs it to check a Prisma 7 schema. It throws an `InvariantError` naming any export the module lacks.
- **How the list is written:**
  - Where the list is TypeScript, `[...postgres18, ...postgresDriver]` is one node, `RequiredCapabilitiesList` from `@internal/family-sql/contract-entry`. The `prisma7Schema` entry and its quick reference and the TypeScript starter contract share it.
  - For a Prisma 8 schema, the starter contract, its quick reference and the refusal of a schema that lists none show the `capabilities` block, written by `capabilitiesBlockSource` from `@internal/sql-contract/required-capabilities`.
- **Imports:** every module it names, such as `prisma.config.ts`'s `defineConfig` import, is this package's own published name. The only framework code it loads when it is imported is `@internal/ts-render`, for the node, the `@internal/utils/invariant-error`, `@internal/utils/structured-error` and `@internal/contract/hashing-utils` modules it imports, and `InvariantError`; `test/integration/test/cli.init-facade-imports.e2e.test.ts` checks that list. The CLI recognises the node by its methods and an error by its shape, never by class.

### `@internal/postgres/static`

`contractFromJson<Contract>(json)` validates an emitted `contract.json` and returns it as the `Contract` type from `contract.d.ts`. Pass the result to `postgres({ contract })`, `postgresServerless({ contract })` or `postgresStatic({ contract })`. It is validated once, however many clients use it. A contract written in TypeScript with `defineContract` is already a typed value and goes to the client directly. The default export, `postgresStatic({ contract })`, builds the static members (`sql`, `raw`, `enums`, `nativeEnums`, `context`, `contract`, `stack`) without loading the database driver.

## Responsibilities

- Build a static Postgres execution stack from target, adapter, and driver descriptors
- Build the static members (`sql`, `raw`, `enums`, `nativeEnums`, `context`, `contract`, `stack`) from the execution context, once per client or serverless client
- Build the runtime-bound members (`orm`, `query()`, `execute()`, `runtime()`, `transaction()`, `prepare()`) over a runtime, for a client and for each connection
- Normalize runtime binding input (`binding`, `url`, `pg`) for `postgres()`
- Lazily instantiate a client's runtime resources on the first `db.runtime()` or `db.connect(...)` call, and memoize the runtime so repeated `db.runtime()` calls return one instance
- Open one `pg.Client` per `connect({ url })` on a serverless client, and close it with the connection

## Architecture

The diagram shows `postgres()`. A connection from `postgresServerless()` has the same static and runtime-bound members over one `pg.Client` instead of a lazy pool.

```mermaid
flowchart TD
    App[App Code] --> Client[postgres(...)]
    Client --> Static[Static members: sql raw enums nativeEnums context contract stack]
    Client --> Bound[Runtime-bound members: orm runtime() transaction prepare]
    Bound --> Lazy[runtime() on first use]

    Lazy --> Instantiate[stack.adapter.create and stack.driver.create]
    Lazy --> Bind[Resolve binding: url or pg]
    Bind --> Pool[pg.Pool for url binding]
    Bind --> Reuse[Reuse Pool or Client for pg binding]
    Lazy --> Runtime[new PostgresRuntimeImpl, exported as Ea_PostgresRuntimeImpl]

    Runtime --> Target[@internal/target-postgres]
    Runtime --> Adapter[@internal/adapter-postgres]
    Runtime --> Driver[@internal/driver-postgres]
    Runtime --> SqlRuntime[@internal/sql-runtime]
    Runtime --> ExecPlane[@internal/framework-components/execution]
```

## Related Docs

- Architecture: `docs/Architecture Overview.md`
- Subsystem: `docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md`
- Subsystem: `docs/architecture docs/subsystems/5. Adapters & Targets.md`
