# @internal/target-postgres

Postgres target pack for Prisma 8.

## Package Classification

- **Domain**: targets
- **Layer**: targets
- **Plane**: multi-plane (migration, runtime)

## Purpose

Provides the Postgres target descriptor (`SqlControlTargetDescriptor`) for CLI config. The target descriptor includes type information directly as properties, as well as factories for creating migration planners and runners. The target also holds the table of which PostgreSQL version provides which capability (`postgresCapabilitiesByVersion` in `src/core/server-version.ts`), each row a list of keys such as `db.returning`. The supported versions, the oldest and the newest (`POSTGRES_MIN_SERVER_VERSION`, `POSTGRES_NEWEST_VERSION`) are in `src/core/server-version-range.ts`, exported as `./server-version-range`; that module imports nothing, so the facade's `init` entrypoint can use it without loading framework code. The table must have a row for exactly those versions. The facade builds its lists of capability keys for each version (`postgres15` to `postgres18`) from this table, and the refusal of a database names, for each missing capability, the first version that provides it. Today every row is the same, so only a server older than the first row, one whose version cannot be read, or a contract that requires a `db.` key no row lists, such as a mistyped key or one a newer release added, is refused; that key is reported as unrecognized. The descriptors' own `capabilities` are empty. The control descriptor's `databaseCapabilitiesNotProvided` compares the contract's `db.` keys with the server's `server_version_num`, for `db verify`, `db sign` and the runner, and returns what the database does not provide as data (`DatabaseCapabilitiesNotProvided`), which verification and the runner render with the framework's text function.

## Responsibilities

- **Target Descriptor Export**: Exports the Postgres `SqlControlTargetDescriptor` for use in CLI configuration files
- **Descriptor-First Design**: All declarative fields (version, types, operations) are properties directly on the descriptor, eliminating the need for separate manifest files
- **Multi-Plane Support**: Provides both migration-plane (control) and runtime-plane entry points for the Postgres target
- **Planner Factory**: Implements `migrations.createPlanner()` to create Postgres-specific migration planners
- **Runner Factory**: Implements `migrations.createRunner()` to create Postgres-specific migration runners
- **Contract-to-Schema**: Implements `migrations.contractToSchema()` which converts a contract's `SqlStorage` to `SqlSchemaIR` via the SQL family's `contractToSchemaIR`. Used by `migration plan` for offline planning without a database connection
- **Schema Verification Normalization**: Normalizes Postgres default expressions (for example, `nextval(...)`, `now()`) when verifying the post-apply schema
- **Date and time values**: `pgDateStoredText`, `pgTimeStoredText`, `pgTimetzStoredText`, `pgTimestampStoredText` and `pgTimestamptzStoredText` in `src/core/data-types.ts` and `pgIntervalStoredText` in `src/core/data-type-values.ts` give the text a date and time value is stored as ([ADR 254](../../../../docs/architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#date-and-time-types)); the codecs build their values with them. A default is written to DDL through the column's codec, `fromDataTypeValue` then `toWire`, and introspection reads a reported default the same way back (`readPostgresDefault` in `src/core/default-normalizer.ts` takes the literal's body out of the reported text).
- **Generated id column aliases**: Names the SQL family's generated id column aliases at the top level too, beside `Char` and `Uuid`: `UuidString`, `Ulid`, `Nanoid`, `Cuid2` and `Ksuid`, so a schema writes `id Ulid @id @onCreate(ulid())` (ADR 310). A UUID is better stored in the native column, `Uuid`.
- **Postgres-Only Contract Extensions**: Defines Postgres-specific column defaults (e.g., sequences) used by the migration planner
- **Generated Defaults Policy**: Treats client-generated defaults as non-DB defaults when emitting DDL
- **Database Dependency Consumption**: The planner extracts database dependencies from the configured framework components (passed as `frameworkComponents`), verifies each dependency against the live schema, and only emits install operations when required. The runner reuses the same metadata for post-apply verification, so there are no hardcoded extension mappings—database dependencies stay component-owned.
- **Storage Type Planning**: The planner dispatches storage type hooks for `storage.types` and emits type operations before table creation when supported by the policy
- **Contract-to-PSL Printing**: Implements the `buildPslContract` descriptor hook, which `prisma contract print` uses. It takes a Postgres contract the contract serializer accepted, from any source, and returns the Prisma 8 PSL document that reads back as the same contract. It does not check the contract's structure again; a broken structure is an internal error. It writes models, value objects, named types, domain and native enums, keys with their names, indexes, checks, relations, polymorphism, control policies, row-level security (`@@rls`, policies, and roles in `namespace unbound`), extensions (`extension <name> {}` in the namespace that declares them) and defaults. A column is written as a type constructor the configured stack contributes that reads back with its codec, native type and type parameters: the constructor marked `inferred` for the column's data type, which is the one `contract infer` writes, when it does, or else the first constructor in the stack that does, such as `TimestampTemporal(3)` or an extension's `pgvector.Vector(3)`. Where a convenience type call becomes that constructor call exactly, the convenience call is written instead, by name with only the arguments that differ from its defaults: `DateTime` for `TimestamptzJsDate(3)`, `DateTime(as: temporal, precision: 3)` for `TimestamptzTemporal(3)`, `Int(storage: int2)` for `Int2`, `String(storage: varchar, length: 12)` for `Varchar(12)`, `Json` for `PlainJson` and `Json(storage: jsonb)` for `Jsonb` (ADR 279, ADR 316). A value-object member has no column, so its type goes through the stack the same way: the stack's codec names the native type for the member's type parameters, and the member is written as the type constructor for that native type, called with those parameters, or the convenience call that becomes it (`Decimal(precision: 10, scale: 2)`); a member typed by a domain enum is written by the enum's name. The contract does not record which named type a member used, so a member written `code Short`, with `types { Short = Varchar(10) }`, is printed as the type it stands for, `code String(storage: varchar, length: 10)`; a model field keeps `Short`, because its column names the named type. A literal default is written by the data type of the column's codec. The family passes the stack's type constructors, codecs and data types to the hook for this. Anything it cannot write so that it reads back the same is refused by name with `CONTRACT.PRINT_UNSUPPORTED` (the full list is in `docs/reference/error-reference.md`, one function per case in `src/core/psl-print/refusals.ts`); nothing is dropped. It lives in `src/core/psl-print/`, the counterpart of the `inferPslContract` hook in `src/core/psl-infer/`, which writes PSL from a live database. Both build with the shared builders in `src/core/psl-build/`: literals, index and check attributes, the native enum block and the extension block. Both find the constructor marked `inferred` for a data type through the SQL family's `@internal/family-sql/psl-build`. Model and field names come from the contract; `@@map` and `@map` appear only where the name the PSL source would derive differs. A unique constraint prints as `@@unique` and a unique index as `@@index(..., unique: true)`; an index column with a direction or a nulls placement prints as `sort(field, Asc|Desc, nulls: First|Last)`, writing `Asc` and `nulls:` only where the column has them, so `contract infer` writes the order of a descending live index; every index prints explicitly, and a relation writes `index: false` when nothing backs its foreign key, no `index` argument when a relation that says nothing would be backed by the same object (`defaultForeignKeyIndex`), and otherwise `index: "<name>"` naming the index, or the key whose first columns are the foreign key's. Execution generators join back onto their columns, through whatever the configured stack contributes, extensions included. A column's client-generated values print after its type as `@onCreate(<fn>(...))` and `@onUpdate(<fn>(...))`, each the call of the generator function bound to the column's codec that produces the stored generator; a generator that no function in the stack produces is refused, naming the component that registers it.
- **Database-to-PSL inference**: Implements the `inferPslContract` descriptor hook, which `prisma contract infer` uses. The inferred document's `capabilities` block includes the supplied list for the server's version, by the row of `postgresCapabilitiesByVersion` its `server_version_num` reads with (`+postgres17` for PostgreSQL 17), and the supplied driver list (`src/core/psl-infer/capabilities-block.ts`). With no supplied lists it has no block. Introspection records each column's element type as the database reports it (`format_type`, its kind, schema and name). Infer resolves that reported type through the data types of the configured stack, the target's and the extension packs', and writes the constructor marked `inferred` for the data type, with the fewest arguments that give the same parameters. For a column with a convenience type, the marked constructor is the one the convenience type's default gives, and infer writes the convenience call that becomes it, with the arguments that differ from the defaults and the column's parameters compared in normal form: `timestamptz(3)` is `DateTime`, a `timestamptz` with no declared precision `DateTime(precision: 6)`, `time(0)` `Time(precision: 0)`, `interval` `Duration`, `int2` `Int(storage: int2)`, `numeric(10,0)` `Decimal(precision: 10)`, `varchar(12)` `String(storage: varchar, length: 12)`. When the codec of that call cannot read the column's reported default as a row (its `fromWire` refuses the literal), infer writes the first row of the same convenience type whose codec can, so a `timestamp(3)` column with `DEFAULT 'infinity'` is `DateTime(as: string, storage: timestamp, precision: 3)`. A default that codec reads but whose value it cannot hold exactly, such as a timestamp with microseconds on a `Date` column, is written as its raw `sql` expression; a list column adds `[]`, and a native enum column is written `pg.enum(<Name>)`. When a column's type is claimed by no data type, or by one with no marked constructor (such as `tsquery`), infer writes nothing and fails with `CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED`, listing every such column as `<schema>.<table>.<column>: <reported type>`. No configured pack has a type for such a column. When the type comes from a database extension that has a Prisma 8 pack, such as `pgvector` or `postgis`, adding the pack to `extensions` in `prisma.config.ts` lets infer write it, for the forms of the type the pack supports. Otherwise, as for domains, `"char"`, `hstore` and `tsquery`, the column's type must change, or the column must go. The rule itself (resolving a reported type through the data types, the fewest-arguments call, the unclaimed error) lives in the SQL family's `@internal/family-sql/psl-build`; the target adds the walk over its schema tree and the native enum handling in `src/core/psl-infer/`.
- **`Temporal` for the target's own code**: The `Temporal`-backed codecs (`pg/date-temporal@1`, `pg/time-temporal@1`, `pg/timestamp-temporal@1`, `pg/timestamp-instant@1` and `pg/timestamptz-temporal@1`), when they decode, and the `instantNow`, `plainDateTimeNow`, `plainDateNow` and `plainTimeNow` generators get `Temporal` from `requireTemporal()` (`src/core/require-temporal.ts`): the runtime's global `Temporal` when it has one, else the fallback `Temporal`, else it throws `RUNTIME.TEMPORAL_UNAVAILABLE`. The text codecs (`pg/date-string@1`, `pg/time-string@1`, `pg/timestamp-string@1`, `pg/timestamptz-string@1` and `pg/timetz@1`), `pg/timestamptz-date@1`, `pg/timestamp-date@1`, `pg/interval@1`, `pg/interval-string@1`, the `timestampNow` generator and the string generators (`timestampStringNow`, `timestamptzStringNow`, `dateStringNow`, `timeStringNow` and `timetzNow`) do not use `Temporal`, so an application that uses only them reads and writes its date and time columns without one. The target's control entry (`@internal/target-postgres/control`) sets the fallback `Temporal`, from `temporal-polyfill`, when it is loaded. Nothing sets `globalThis.Temporal`. No other entry of this package imports `temporal-polyfill`. `temporal-polyfill` is a required peer dependency of this package and of the published `@prisma/orm-target-postgres` and `@prisma/orm-postgres`, so a project that already installs it for its own code has one copy. npm, pnpm and bun install it automatically; a project that uses Yarn adds `temporal-polyfill` to its own dependencies. In the published package, `@prisma/orm-target-postgres/target/control` is the entry that loads the fallback; an application imports the entry it needs, for example `@prisma/orm-target-postgres/target/runtime`. The fallback is held once per process, by `@internal/type-implementations/temporal`, and every `Temporal`-backed codec in the process uses it. An application process that loads no control-plane code and has no global `Temporal` gets `RUNTIME.TEMPORAL_UNAVAILABLE` when one of those codecs decodes or one of those generators runs. An application that loads control-plane code in its own process, such as server code under `vite dev` with the Prisma Vite plugin or a script that calls the control client, decodes dates without its own `Temporal`, and then fails in production. An application that uses the Temporal codecs must load its own `Temporal`. Every signature that names a `Temporal` type takes it from `temporal-spec`, a package of type declarations with no runtime code (`import type { Temporal } from 'temporal-spec'`), never from a global declaration, so a Temporal field is typed precisely in a project that has no global `Temporal` declarations. `tsconfig.no-temporal-global.json` type-checks `src` without them.
- **Runtime List Framing**: Parses inbound Postgres array text for contract-declared list columns before applying the scalar element codec. Builtin arrays and enum arrays therefore share one target-owned decode path; fixed-scale `numeric(30,10)[]` reads database-normalized text such as `"1.5000000000"`, matching scalar numeric decoding rather than the previous driver numeric-array float spelling `"1.5"`.

This package spans multiple planes:

- **Migration plane** (`src/exports/control.ts`): Control plane entry point that exports `SqlControlTargetDescriptor` for config files
- **Runtime plane** (`src/exports/runtime.ts`): Runtime entry point for target-specific runtime code, including list decoding
- **Authoring pack ref** (`src/exports/pack.ts`): Pure data surface for contract builder workflows

## `db init`

This package provides the Postgres implementation of the SQL migration planner/runner used by `prisma db init`:

- **Planner** (`src/core/migrations/planner.ts`): produces an additive-only `MigrationPlan` to bring the database schema in line with a destination contract. Extra unrelated schema is tolerated; non-additive mismatches (type/nullability/constraint incompatibilities) surface as structured conflicts. Storage type operations (from codec-owned hooks) are emitted before table operations when `storage.types` are present. A foreign key's backing index is an ordinary entry of the table's `indexes`, created like any other; a foreign key the source declares with `constraint: false` has no `foreignKeys` entry, so no constraint is created. See [ADR 161](../../../../docs/architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md). The planner also emits `ON DELETE` and `ON UPDATE` referential action clauses when specified on foreign keys (see [ADR 166](../../../../docs/architecture%20docs/adrs/ADR%20166%20-%20Referential%20actions%20for%20foreign%20keys.md)).
- **Runner** (`src/core/migrations/runner.ts`): executes a plan under an advisory lock, verifies the post-state schema, then writes the contract signature and appends a ledger entry in the `prisma` schema. It creates no tables: the `_prisma` contract space below does.

For the CLI orchestration, see `packages/1-framework/3-tooling/cli/src/commands/db-init.ts`.

## Prisma's own tables: the `_prisma` contract space

The tables Prisma keeps in a user's database (`prisma.signatures`, `prisma.config`, `prisma.ledger`, `prisma.contract`) are a contract space that the control descriptor carries in `contractSpace`, in the contract-space package layout of [ADR 212](../../../../docs/architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md). The control client's `bringPrismaContractSpaceUpToDate` brings a database up to date from it, through the lower-level `applyInstalledContractSpace` from `@internal/migration-tools/spaces` (published as `@prisma/orm-toolchain/migration-tools/spaces`).

- The contract source is `src/contract.prisma`. After editing it, run `pnpm emit:prisma-tables` in `packages/3-targets/postgres/2-adapter`, which writes `src/contract.json` and `src/contract.d.ts` here. The authoring config, `prisma-tables.config.ts`, lives in the adapter package because a config names an adapter, and the adapter depends on this package.
- Migrations are under `migrations/`, with the head ref in `migrations/refs/head.json`. Write a new one as a `migration.ts` (the first is written by hand), emit its `ops.json` and `migration.json` from the adapter package with `pnpm exec tsx ../1-target/migrations/<dir>/migration.ts --config prisma-tables.config.ts`, set the head ref to the new contract's hash, and add the migration to the descriptor's `contractSpace` in `src/exports/control.ts`.
- Within a major version, a migration after the first has only `additive` operations and provides no invariant (a named fact a migration establishes, such as a backfill having run, which is recorded on the space's contract signature row; see [ADR 208](../../../../docs/architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)); `test/prisma-tables-space.test.ts` checks this. An earlier release of the same major version keeps using a database a later one brought further, and accepts it only when every invariant on the space's row is one its own migrations provide. So the first migration of a later major version that changes these tables in a way an earlier one cannot read provides an invariant, and an earlier release then stops with `MIGRATION.INSTALLED_SPACE_UNREACHABLE`.
- Altering a table needs the privileges of its owner. The first migration checks, before it renames a release candidate's schema, that the role owns that schema and each of its tables, and a database it creates has them owned by the role that ran it. A later migration that alters a table checks that ownership in a precheck of its own, whose text gives the `ALTER TABLE … OWNER TO` statement, since a database first set up by another role can still have them owned by that role.
- The schema and table names are defined once, in `src/core/prisma-tables.ts` (exported from `@internal/target-postgres/contract-free`), for the runner and the adapter.
- A migration writes its own names as literals, such as `const SCHEMA = 'prisma'` in the first migration's `migration.ts`, because a change to those shared names must not change a migration that is already released.
- A check's text is part of its migration's hash, so a migration's text must never contain an address or anything else that may change.
- The CLI error that reports a failed check gives the upgrade instructions' address and shows the check's description as the explanation, so each description states what the database must meet.
- Each migration's end contract (the contract the database matches once the migration has run; see [ADR 232](../../../../docs/architecture%20docs/adrs/ADR%20232%20-%20A%20migration%20is%20authored%20against%20its%20start%20and%20end%20contract%20snapshots.md)) is kept under `migrations/snapshots/<hash>/`. `pnpm fixtures:emit` refreshes neither `src/contract.*` nor these snapshots. After a change to what the [contract emitter](../../../../docs/architecture%20docs/subsystems/2.%20Contract%20Emitter%20%26%20Types.md) writes:
  1. Run `pnpm emit:prisma-tables` in the adapter package.
  2. From the repository root, run `node scripts/refresh-prisma-tables-snapshot.mjs packages/3-targets/postgres/1-target/migrations packages/3-targets/postgres/1-target/src`. The same script takes another target's `migrations` and `src` folders.
  3. Check the result. A snapshot folder is named after the contract's storage hash, the hash of its storage section ([ADR 010](../../../../docs/architecture%20docs/adrs/ADR%20010%20-%20Canonicalization%20Rules.md)). The script either leaves the existing folder as it is (`written: false`) or rewrites it under the same name; both are fine. If it writes a folder under a new name, for example `snapshots/<new hash>/` beside the first migration's `snapshots/a09d7307…/`, the storage hash has changed, which a released migration must never allow ([ADR 339](../../../../docs/architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md#its-released-hashes-never-change)). Then undo the part of the emitter change that alters this contract's storage section, run steps 1 and 2 again, delete the new folder and keep the old one.
- `test/prisma-tables-first-migration.test.ts` checks that the first migration's `migration.ts` produces its `ops.json` and that its column checks agree with its own end contract.
- The adapter's `test/prisma-tables-descriptions.test.ts` checks that the adapter's table handles agree with `src/contract.json` in name, codec, nullability and whether each column holds a list.

## Usage

### Control Plane (CLI)

```typescript
import postgres from '@internal/target-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';

// postgres is a SqlControlTargetDescriptor with:
// - kind: 'target'
// - familyId: 'sql'
// - targetId: 'postgres'
// - id: 'postgres'
// - version: '0.0.1'
// - capabilities: []; types and operations (directly on descriptor)
// - migrations.createPlanner(): creates a Postgres migration planner
// - migrations.createRunner(): creates a Postgres migration runner

// Create family instance with target, adapter, and driver
const family = sqlFamilyDescriptor.create({
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
});

// Include the active framework components so planner/runner can resolve
// component-owned database dependencies (e.g., extension installs).
const frameworkComponents = [postgres, postgresAdapter];

// Create planner and runner from target descriptor
const planner = postgres.migrations.createPlanner(family);
const runner = postgres.migrations.createRunner(family);

// Plan and execute migrations
const planResult = planner.plan({ contract, schema, policy, frameworkComponents });
if (planResult.kind === 'success') {
  const executeResult = await runner.execute({
    plan: planResult.plan,
    driver,
    destinationContract: contract,
    policy,
    frameworkComponents,
  });
  if (!executeResult.ok) {
    // Handle structured failure (e.g., EXECUTION_FAILED, PRECHECK_FAILED)
    console.error(executeResult.failure.code, executeResult.failure.summary);
  }
} else {
  // Handle planner failure (e.g., unsupportedOperation)
  console.error(planResult.conflicts);
}
```

### Pack refs for TypeScript contract authoring

```typescript
import postgresPack from '@internal/target-postgres/pack';
import pgvector from '@internal/extension-pgvector/pack';
import sqlFamily from '@internal/family-sql/pack';
import { defineContract } from '@internal/sql-contract-ts/contract-builder';

export const contract = defineContract({
  family: sqlFamily,
  target: postgresPack,
  extensions: { pgvector },
});
```

Pack refs are pure JSON-friendly objects that make TypeScript contract authoring work in both emit and no-emit workflows without requiring separate manifest files.

### Query operations

This package contributes the built-in Postgres query operations — `add`, `subtract`, `multiply`, `divide`, `ilike`, and the three full-text search operations below — through `queryOperations` on its runtime descriptor, with their types on `./operation-types`. Emitted `contract.d.ts` files import them from there. `add`, `subtract`, `multiply` and `divide` return the first argument's codec, except `divide` on an unbounded integer column (`pg/unboundedint@1`), which returns `pg/numeric@1`: Postgres divides that column as a `numeric`, and the quotient can have a fraction the unbounded integer codec cannot read.

### Full-text search

`fullTextMatches` is a predicate, `fullTextRank` scores a row for ordering, and `fullTextHeadline` returns the matched text with `<b>` around the matching words. All three take a `tsquery` as their first argument. A bare string is a type error: Postgres would read it as `tsquery` syntax without lowercasing or stemming it, so a search-box string would match nothing or fail. Build the query with a helper from `./full-text`:

- `websearchToTsquery(text)` for a search box: quotes, `or` and `-` work, and it never errors. `plaintoTsquery` requires every word, and `phrasetoTsquery` requires the words in order.
- `` tsquery`${term}:*` `` for `tsquery` operator syntax around user input, such as a typeahead prefix match. The literal parts are trusted syntax the application writes. Backslashes in the literal parts are sent as written; an escape JavaScript reads as another character, such as `\'`, throws `RUNTIME.TEMPLATE_ESCAPE_AMBIGUOUS`. Each interpolated value becomes exactly one quoted term, so user input cannot add operators or break the syntax. An empty value adds no words, like a stop word. A value with several words becomes a phrase: `` tsquery`${'new y'}:*` `` gives `'new':* <-> 'y':*`, so the words must be adjacent and in order, and `:*` applies to each word. Do not put quotes around the interpolation yourself: `` tsquery`'${term}':*` `` is a syntax error for every input. Postgres `to_tsquery` then lowercases and stems every word. `` tsquery({ language: 'german' })`...` `` picks the configuration.
- `toTsquery(text)` for operator syntax the application writes in full, such as `'zebra' & !'graze'`. Malformed text fails at execution, so never pass user input; use the `tsquery` tag instead.

The four parsers take text (a string, or a column of any `textual` type such as `text` or `varchar`) and `{ language? }`, bind the text as a parameter, and lower to the Postgres function of the same name. They are also registered as query operations that attach to no column, so the SQL builder's `fns` has them by name; the ORM reaches them, and the `tsquery` tag, through the import. A `tsquery` value read back from a query can be passed straight back as the query; it binds as a `tsquery` parameter.

Each operation takes an options object as its second argument. `language` is common to all three, defaults to `english`, and is the configuration of the column-side `to_tsvector` the index covers (the parser's or tag's own `language` governs the query side); `fullTextRank` adds `normalization` (the `ts_rank` bitmask, 0 to 63) and `coverDensity` (which selects `ts_rank_cd`); `fullTextHeadline` adds `startSel`, `stopSel`, `maxWords`, `minWords` and `highlightAll`, which become `ts_headline`'s fourth argument:

```typescript
row.text.fullTextRank(websearchToTsquery(query, { language: 'german' }), {
  language: 'german',
  normalization: 32,
  coverDensity: true,
});
row.text.fullTextHeadline(websearchToTsquery(query), {
  startSel: '<mark>',
  stopSel: '</mark>',
  maxWords: 20,
});
```

Postgres takes no parameter in any of those positions, so every option is written into the SQL as a literal and is therefore checked first: an unknown configuration, a normalization outside 0 to 63, a word count that is not a positive integer, a `minWords` above `maxWords`, or a marker carrying `ts_headline`'s own `"` `,` `=` delimiters all raise `RUNTIME.ARGUMENT_INVALID` before a statement is built.

Through the ORM:

```typescript
import { tsquery, websearchToTsquery } from '@internal/target-postgres/full-text';

const q = websearchToTsquery(query);
const hits = await db.orm.public.Message.select('id', 'text')
  .where((row) => row.text.fullTextMatches(q))
  .orderBy((row) => row.text.fullTextRank(q).desc())
  .limit(20)
  .all();

const suggestions = await db.orm.public.Message.select('id', 'text')
  .where((row) => row.text.fullTextMatches(tsquery`${term}:*`))
  .all();
```

Through the SQL builder, with one query for the filter, the order and the snippet, so the snippet highlights what selected the row:

```typescript
const q = websearchToTsquery(query);
const snippets = db.sql.public.message
  .select('id')
  .select('snippet', (f, fns) => fns.fullTextHeadline(f.text, q))
  .where((f, fns) => fns.fullTextMatches(f.text, q))
  .orderBy((f, fns) => fns.fullTextRank(f.text, q), { direction: 'desc' })
  .build();
```

Postgres computes `to_tsvector` per row unless an index covers the predicate's expression — the same search document over the same columns, configuration and weights, which it compares as parsed expressions rather than as text. `@@fullTextIndex`, contributed by this package, declares that index from the fields and the language, so you never write the expression by hand:

```prisma
@@fullTextIndex([text], name: "message_text_search")
@@fullTextIndex([text], where: sql`archived_at IS NULL`, name: "message_text_search_live")
@@fullTextIndex([[title, subtitle], body], name: "post_search")
```

The fields are one field, or a list whose items are fields or lists of fields. Each top-level item is a weight group, strongest first: `title` and `subtitle` weigh `A`, `body` weighs `B`. There are at most four groups, `A` to `D`. A single field has no weight. The contract stores the index as data: an index of type `fullText` over the covered columns, whose `options` hold the weight groups (as storage column names) and the language. `fullText` is registered in this package's index type registry beside the access methods, with `gin` as its access method; in the database it is a `gin` index over the search document. Its `columns` are always the fields of its groups, in order, and a contract where they differ is refused:

```json
{ "columns": ["title", "subtitle", "body"], "type": "fullText", "options": { "weightGroups": [["title", "subtitle"], ["body"]], "language": "english" } }
```

One renderer turns those options into the search document, for the index DDL, for the schema that migrations and verification compare, and for the queries. With more than one group each field is weighted with `setweight`; with more than one field every column is wrapped in `coalesce(column, '')`, so the document does not depend on whether a column is nullable; one field alone is `to_tsvector('english', "text")`, the expression the column operations use.

The TypeScript contract builder has the same helper, exported from the facade's contract-builder entry:

```typescript
model('Post', { fields: { id, title, subtitle, body } }).sql(({ cols }) => ({
  indexes: [fullTextIndex([[cols.title, cols.subtitle], cols.body], { name: 'post_search' })],
}));
```

Both take an optional `language` (default `english`, from the same allowlist the operations accept), an optional `where:` for a partial index (a `sql` value in TypeScript), and `name:` xor `map:`; both are repeatable. The column names come from the resolved storage columns, so `@map` is honoured. With `map:` the index keeps the exact database name you give it, and `db verify` compares the rendered search document with the text Postgres prints back for the index exactly, character for character. Postgres prints it in its own form (`to_tsvector('english'::regconfig, title)`), so a `map:` full-text index reports drift; `@@fullTextIndex` and `fullTextIndex` warn about this with `PN_EXACT_NAME_BODY_COMPARISON`. Use `name:` unless the database already has the index under that name.

To search a full-text index from the SQL builder, pass the index itself, read from the table's `indexes` by the name the contract gave it. `fullTextMatches` and `fullTextRank` then search the document the index was built over, with its weight groups and its language, so the query always matches the index:

```typescript
const q = websearchToTsquery(query);
const post = db.sql.public.post;
post
  .select('id')
  .where((_f, fns) => fns.fullTextMatches(post.indexes.post_search, q))
  .orderBy((_f, fns) => fns.fullTextRank(post.indexes.post_search, q), { direction: 'desc' })
  .build();
```

The index states its language, so passing `language` with one is a type error and raises `RUNTIME.ARGUMENT_INVALID`; so is an index of another type. An index read from an aliased table, `post.as('p').indexes.post_search`, searches that alias's columns.

The document is one of three things: a full-text index, one column, or a document built by `fullTextDocument` from `./full-text`, which takes weight groups of columns, checks them by the same rules as an index, and searches several columns no index covers: `fns.fullTextMatches(fullTextDocument([[f.title, f.subtitle], [f.body]]), q, { language: 'english' })`. With a column or a `fullTextDocument`, Postgres uses an index only when the groups, their order and the `language` are the index's; a mismatch is not an error, the query just falls back to a sequential scan. ``@@index(expression: sql`to_tsvector('english', "text")`, type: "gin", name: …)`` still works for anything the attribute does not cover — but then the expression is yours to keep in step.

Every argument that holds raw SQL (`where:`, `expression:`, and a policy's `using` and `withCheck`) takes a `sql` literal in PSL and a `sql` value in the TypeScript builder; a plain string is refused. See [ADR 268](../../../../docs/architecture%20docs/adrs/ADR%20268%20-%20Raw%20SQL%20is%20a%20value%20of%20the%20data%20type%20sql-expression.md).

## Codec descriptor authoring

PostgreSQL-bound codecs use the public `PostgresCodecDescriptor` protocol, `postgresCodec(...)` adapter, and `definePostgresCodecs(...)` tuple helper exported from `@internal/target-postgres/codec-descriptor`. See the [codec authoring guide](../../../../docs/reference/codec-authoring-guide.md#target-owned-sql-codec-descriptors) for subclassing, generic adaptation, stack contribution, validation, array projection, and the current renderer transition.

## List framing

Inbound Postgres list framing is target-owned; see [ADR 251](../../../../docs/architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md). The Postgres runtime contributes the selected list-decoder strategy, which receives raw array text, parses the frame, and invokes the same scalar element codec for each non-null element. The contribution is optional at the SQL-family boundary, but row decoding always runs with an explicit selected strategy; non-Postgres paths use the SQL native-array default. Element codecs that can be used in list columns must accept the raw text spellings Postgres emits for their scalar values; the built-in numeric, boolean, integer, and float codecs also retain their scalar native-wire compatibility. Outbound array parameters are intentionally asymmetric: `pg` still serializes JavaScript arrays under the SQL type context emitted by the adapter.

## Architecture

This package provides both control and runtime entry points for the Postgres target. All declarative fields (version, types, operations) are defined directly on the descriptor, so the published entry points never touch the filesystem. The `./pack` entry point provides a pure pack ref for contract authoring. The runtime entry point provides target-specific runtime behavior such as Postgres list decoding.

## Error Handling

Both the planner and runner return structured results instead of throwing:

**Planner** returns `PlannerResult` with either:

- `kind: 'success'` with a `MigrationPlan`
- `kind: 'failure'` with a list of `PlannerConflict` objects (e.g., `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, `MIGRATION.POLICY_VIOLATION`)

**Runner** returns `MigrationRunnerResult` (`Result<MigrationRunnerSuccessValue, MigrationRunnerFailure>`) with either:

- `ok: true` with operation counts
- `ok: false` with a `MigrationRunnerFailure` containing error code, summary, and metadata

Runner error codes include: `EXECUTION_FAILED`, `PRECHECK_FAILED`, `POSTCHECK_FAILED`, `SCHEMA_VERIFY_FAILED`, `POLICY_VIOLATION`, `SIGNATURE_ORIGIN_MISMATCH`, `DESTINATION_CONTRACT_MISMATCH`.

See `@internal/family-sql/control` README for full error code documentation.

## Prisma 7 binding

`./prisma7-binding` exports `prisma7PostgresBinding`, everything the Postgres target supplies to the Prisma 7 interpreter in `@internal/sql-contract-prisma7`: the accepted `provider` names, the index types, the 63-byte identifier limit, the `@updatedAt` generator for each codec, how `Json`, `Bytes` and `DateTime` literal defaults are read (the SQL text Postgres stores for `Bytes` and `DateTime`, with `ARRAY[...]::type[]` for lists), the SQL of a default whose value the column's codec cannot hold exactly (a quoted literal cast to the column type, or `ARRAY[...]::type[]`), and the type map. The type map is the table of what Prisma 7.10.0 creates in Postgres for each Prisma 7 scalar and `@db.*` native type, expressed as the Prisma 8 type constructor that produces the same column (`DateTime` is `TimestampJsDate(3)`, a `timestamp(3)` column read as a JavaScript `Date`, `Decimal` is `NumericBigNumber(65, 30)`, written `Decimal(precision: 65, scale: 30)`, `Json` is `Jsonb`, `@db.VarChar(n)` is `Varchar(n)`, its argument passed through); the recorded SQL Prisma 7 generated for the reference schema is what the rows were read from. A `@db.*` spelling missing from the table is a hard error for the source, never a guess. The Postgres facade and the interpreter's tests import this one instance.

## Introspection session settings

Postgres prints a `timestamptz` value in the session's time zone, dates, intervals and `bytea` values in the session's styles, and `money` in the session's monetary locale, so the same stored default can read back as different text on two servers. The adapter therefore runs the whole introspection read with `TimeZone = UTC`, `DateStyle = ISO, MDY`, `IntervalStyle = postgres`, `bytea_output = hex` and `lc_monetary = C`. The settings are always local to a transaction, so they never reach a server connection that a connection pooler shares with other clients. Inside a caller's transaction they are set locally and the caller's values are restored locally afterwards; outside one, the read runs in a transaction of its own, which is rolled back. Column defaults, check constraint text, index predicates, and policy expressions are all read under those settings, so their text does not depend on the server, the role, or what the caller had set.

The migration runner sets `lc_monetary = C` locally in its transaction for the same reason: PostgreSQL reads a `money` literal in DDL, such as `DEFAULT '12.34'::money`, by the monetary locale, and `C` stores it exactly.

## Exports

- `./control`: Control plane entry point for `SqlControlTargetDescriptor`
- `./runtime`: Runtime entry point for target-specific runtime code
- `./pack`: Pure pack ref for `defineContract({ family, target: postgresPack, ... })`
- `./operation-types`: `QueryOperationTypes` for the built-in Postgres query operations, and the types their signatures name (`TsqueryArgument`, the `FullText*Options` types, `FullTextSearchLanguage`)
- `./full-text`: what an application calls to build a full-text query: the four parsers, the `tsquery` tag, and their types
- `./prisma7-binding`: `prisma7PostgresBinding`, this target's view for the Prisma 7 contract source (see above)

## Tests

This package ships a mix of fast planner unit tests and slower runner integration tests that require a dev Postgres instance (via `@prisma/dev`).

- **Default (`pnpm --filter @internal/target-postgres test`)**: runs all tests including integration tests
- **Test files**:
  - `test/migrations/planner.behavior.test.ts`: Planner unit tests (classification, conflicts, dependency ops)
  - `test/migrations/planner.fk-config.test.ts`: Planner unit tests for FK constraint/index configuration combinations
  - `test/migrations/planner.referential-actions.test.ts`: Planner unit tests for ON DELETE/ON UPDATE DDL emission
  - `test/migrations/planner.integration.test.ts`: Planner integration tests
  - `test/migrations/runner.*.integration.test.ts`: Runner integration tests (basic, errors, idempotency, policy)

```bash
pnpm --filter @internal/target-postgres test
```
