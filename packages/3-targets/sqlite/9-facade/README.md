# @internal/sqlite

SQLite setup for Prisma 8, published as `@prisma/orm-sqlite`. An application installs it beside the platform packages it names as peer dependencies (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-sqlite` and `@prisma/orm-toolchain`, at the same version), and gets config, runtime, contract authoring, control-plane access, and migration helpers from it — no reach-ins to internal packages required.

## Package Classification

- **Domain**: extensions
- **Layer**: adapters
- **Planes**: shared (config, contract-builder), migration (control, migration), runtime (runtime)

## Quick Start

```typescript
// prisma.config.ts
import { defineConfig } from '@prisma/orm-sqlite/config';

export default defineConfig({
  contract: './prisma/contract.prisma',
  db: { connection: 'path/to/app.db' },
});
```

```prisma
// prisma/contract.prisma
// use prisma-8

capabilities {
  +sqlite3_39
  +sqliteDriver
}

model User {
  id    Int    @id @default(autoincrement())
  email String @unique
}
```

A TypeScript contract lists the same capabilities in `defineContract`:

```typescript
// prisma/contract.ts
import { defineContract, sqlite3_39, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export default defineContract(
  { requiredCapabilities: [...sqlite3_39, ...sqliteDriver] },
  ({ field, model, gen, type }) => ({
    models: {
      User: model('User', {
        fields: { id: field.column(type.sql.UuidString()).id().onCreate(gen.uuid()) },
      }),
    },
  }),
);
```

## Exports

### `@internal/sqlite/config`

Simplified `defineConfig` that pre-wires all SQLite internals (family, target, adapter, driver, contract providers). Accepts `contract`, `db.connection`, `extensions`, `migrations.dir`, and `formatter` (the indent and line endings `contract format` and the language server use for PSL files). `contract` takes one of two forms:

- For a TypeScript contract, the path of its `.ts` file. The contract lists its [capabilities](../../../../docs/reference/capabilities.md) in `defineContract`.
- For a Prisma schema, its path. The schema lists the capabilities the contract requires in a `capabilities` block, usually `+sqlite3_39` and `+sqliteDriver`, as `prisma orm init` writes it. Until Prisma 9.0 the schema may instead list them in the entry `{ path, requiredCapabilities }`, usually `[...sqlite3_39, ...sqliteDriver]`, but not in both places. A schema that lists them in neither is refused when the contract is loaded, with the block to add.

```typescript
import { defineConfig } from '@prisma/orm-sqlite/config';

export default defineConfig({
  contract: './prisma/contract.prisma',
  db: { connection: 'path/to/app.db' },
  migrations: { dir: 'migrations/app' },
});
```

### `@internal/sqlite/contract-builder`

TypeScript contract authoring DSL (`defineContract`, `field`, `model`, `rel`, …). The `defineContract` facade pre-binds `family` and `target` — callers do not pass those fields. It takes `requiredCapabilities`, the capabilities the contract requires, usually `[...sqlite3_39, ...sqliteDriver]`: what SQLite 3.39 provides and what the SQLite driver's connection provides. A list without `conn.interactiveTransactions`, which `sqliteDriver` includes, makes `transaction()` unavailable: calling it is a type error when the contract's type is known, and is refused otherwise. A missing list is a type error; a missing or empty list is refused at run time with `CONTRACT.ARGUMENT_INVALID`.

```typescript
import { defineContract, sqlite3_39, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export default defineContract(
  { requiredCapabilities: [...sqlite3_39, ...sqliteDriver] },
  ({ field, model, gen, type }) => ({
    models: {
      User: model('User', {
        fields: { id: field.column(type.sql.UuidString()).id().onCreate(gen.uuid()) },
      }),
    },
  }),
);
```

The entry also exports `field`, `type` and `gen`, the same helpers the callback receives, for code outside a contract, such as the fields of a query fragment: `field.column(type.sql.UuidString()).id().onCreate(gen.uuid())`.

### `@internal/sqlite/control`

Control-plane client factory. Collapses the family + target + adapter + driver wiring into a single call.

```typescript
import { createSqliteControlClient } from '@internal/sqlite/control';
import contract from './src/prisma/contract.json' with { type: 'json' };

const control = createSqliteControlClient({
  connection: 'path/to/app.db',
});
await control.dbUpdate({
  contract,
  mode: 'apply',
  migrationsDir: 'migrations',
  // Where the commands an error's advice prints are run from, and the --config and --db they repeat.
  invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
  answerQuestions: async (questions) => {
    if (questions.length > 0) throw new Error('db update would lose data or widen access');
    return [];
  },
});
```

### `@internal/sqlite/init`

The init contribution `prisma orm init` loads after installing the package, which it takes by its package name, `--target @prisma/orm-sqlite`. Its default export is an `InitContribution` (from `@internal/cli/init-contribution`). Published as `@prisma/orm-sqlite/init`.

- **Files it writes:** the PSL and TypeScript starter contracts, `db.ts`, the `.env.example` body, and the quick reference (`src/init/init-quick-reference.md`, copied into `dist/`).
- **Required capabilities:** the PSL starter contract lists them in a `capabilities` block after `// use prisma-8` (`+sqlite3_39` and `+sqliteDriver`), and the TypeScript one in `defineContract`, so the config's contract entry is the path alone.
- **The database file:** `DATABASE_URL` holds its path, `./dev.db` in `.env.example`, relative to the folder commands and the app run from. `prisma.config.ts` passes it as `db.connection` and `db.ts` as `path`.
- **Driver and server:** it installs no driver, since the driver is Node's `node:sqlite`, states no server requirement and has no `--probe-db` probe.
- **Imports:** it imports no framework code that runs.

### `@internal/sqlite/migration`

Re-exports all migration operation helpers from `@internal/target-sqlite/migration` (`Migration`, `MigrationCLI`, `col`, `lit`, `fn`, `primaryKey`, `foreignKey`, `unique`, `addColumn`, `dropTable`, `createIndex`, `dropIndex`, `dropColumn`, `recreateTable`, `dataTransform`, `placeholder`, `rawSql`). `createTable` is no longer a free export — it is a protected method on `Migration`; call it as `this.createTable({...})` inside `get operations()`.

`defineConfig` names this module in `migrations.module`, the module rendered migration files import from.

### `@internal/sqlite/contract-types`

Re-exports, as types only, the framework contract types, the SQL family contract types, and the SQLite codec and operation types: everything a generated `contract.d.ts` imports. `JsonValue` is the SQLite codec types one. `defineConfig` names this module in `contract.typesModule`. Published as `@prisma/orm-sqlite/contract-types`.

### `@internal/sqlite/runtime`

Composes the SQLite execution stack and returns typed query roots (`db.sql`, `db.raw`, `db.orm`, `db.query(plan)`, `db.execute(plan)`, `db.toSql(plan)`, `db.context`, `db.stack`). Creating a client has no side effects; the database opens on the first query, `db.runtime()` or `db.connect(...)`.

Reads stream row by row: the driver steps through each result with `StatementSync.iterate()`, so a `for await` over a read gets each row as SQLite produces it, without loading the whole result first. The rows of a write, such as those of `updateAll()`, are read at once: SQLite holds them in memory anyway, and refuses a nested transaction or a commit while some are unread. Row-by-row reads are what the `cursor` option of `postgres()` gives, so `sqlite()` has no `cursor` option. It has no `poolOptions` or `url`, `pg` and `binding` either: the database is an embedded file, and `path` names it.

Pass `collections` to give models custom collection classes: `sqlite({ contract, path, collections: { Post: PostCollection } })`, where `PostCollection` extends `Collection<Contract, 'Post'>` from `@prisma/orm-sqlite/orm-client`. `db.orm.Post`, and the ORM inside `db.transaction(...)`, then return a `PostCollection`. The client's type carries the classes as its second type parameter, which defaults to no classes.

Pass `log` to receive what the runtime logs. It is an object with `info`, `warn`, `error` and an optional `debug` method, each taking one event object; `console` works, and the type is `RuntimeLog` from `@prisma/orm-sqlite/components/runtime`. It receives:

- the contract signature warnings `CONTRACT.SIGNATURE_MISSING`, `CONTRACT.SIGNATURE_MISMATCH`, `CONTRACT.SIGNATURE_READ_FAILED` and `CONTRACT.SIGNATURE_ROW_CORRUPT`, from the client's first use of the database (its first query, connection or transaction);
- the errors a middleware hook throws that the runtime logs and swallows instead of failing the call: an `activityEnded` error after the activity has already failed, and any `activityFinalized` error (an `activityEnded` error on an activity that succeeded fails the call instead);
- the warning `runtime.statement.waiting-for-transaction`, with the `statementKind`, such as `insert`, its `tables` and its `activityId`, but not its SQL, when a statement has waited five seconds for the end of a transaction that began before the statement could be sent; if the callback of that transaction awaits the statement, or something that waits for it, both wait for ever, or until the transaction's `timeout`;
- the warning `runtime.close.waiting-for-activities` when `close()` is waiting only for activities whose handles were never ended or for transactions still open, with the counts `openActivities` and `openTransactions`; `close()` waits for each such transaction until it commits or rolls back;
- debug events, such as a middleware intercepting a statement, if `log` has a `debug` method.

Without `log`, the runtime logs to the console: errors to `console.error` and warnings to `console.warn`, which in Node write to standard error, info events to `console.info`, and debug events nowhere. To silence it, pass a logger that does nothing: `log: { info() {}, warn() {}, error() {} }`.

`verifyContractSignature: false` turns off the contract signature check and its warnings.

`db.fragment` makes a fragment, a reusable query step. It needs no database connection. `db.orm` holds only the models, so a model may be named `fragment`:

```ts
const titled = db.fragment({ title: { codecId: 'sqlite/text@1', nullable: false } }, (rows) =>
  rows.where((r) => r.title.eq('Hello')),
);
await db.orm.Post.with(titled).all();
```

### Running plans and rendering SQL

`db.query(plan)` runs a plan from `db.sql`, `db.raw` or the ORM and returns its rows as an `AsyncIterableResult`; `await` it for an array. `db.execute(plan)` runs a plan and resolves its statistics, `{ affectedRows }`, with no rows; a statement that changed one row also reports `insertId`, which names the row only after a one-row insert (see the [driver README](../3-driver/README.md)). Both have the types `tx.query` and `tx.execute` have inside `db.transaction(...)`. For an ORM plan such as `db.orm.Post.where({ title: 'Hello' }).prepared.all().plan`, `db.query` yields the database rows, not the result the ORM builds from them.

`db.toSql(plan)` returns the SQL and parameters the plan would run, `{ sql, params }`, with no database. `params` are the values the plan holds, before codecs encode them for the driver. Middleware rewrites (`beforeCompile`) are not applied, because they belong to running a query. A plan with `prepare` bind sites throws `RUNTIME.PREPARE_BIND_ON_ADHOC`, and a plan built for another contract throws `PLAN.HASH_MISMATCH`, as running it would. `sqliteStatic()` has `toSql` too.

```ts
const plan = db.sql.posts.select('id', 'title').limit(10).build();
console.log(db.toSql(plan));
for await (const row of db.query(plan)) console.log(row);
await db.execute(db.raw.sql`UPDATE posts SET views = 0`.affectedCount().build());
```

`mode` is `'strict'` by default; the other value is `'permissive'`. A middleware reads it as `ctx.mode` and decides what each value means; no middleware Prisma 8 ships reads it.

### Transactions

Import `{ IsolationLevel }` from `@prisma/orm-sqlite/runtime`. `SqliteTransactionOptions` accepts only `isolationLevel: IsolationLevel.Serializable` (or the literal `'Serializable'`), through factory `transactionOptions` or `transaction(fn, options?)`. The driver keeps plain BEGIN and does not alter PRAGMAs. See [transaction isolation](../../../../docs/reference/transaction-options.md) for null rejection, undefined inheritance and explicit-only defaults.

Callback options also accept `timeout` defaults and overrides independently of isolation. Local `undefined` inherits; `null` disables an inherited deadline. Synchronous SQLite calls can delay deadline observation. See [callback timeouts](../../../../docs/reference/transaction-options.md#timeout).

`db.transaction(async (tx) => ...)` commits when the callback returns and rolls back when it throws. `tx` offers the client's query members, with the same types: `sql`, `orm` (with the client's custom collection classes), `raw`, `prepare`, `fragment`, `query`, `execute`, `toSql` and `enums`. Every statement they send runs inside the transaction. `tx` has no `close`, `[Symbol.asyncDispose]` or `runtime()`. `tx.transaction(async (inner) => ...)` runs the callback in a savepoint, and `inner` has the same type and members as `tx`, to any depth. When the callback throws, the work since the savepoint is rolled back, the call rejects with the same error and `tx` can be used again. The type is `SqliteTransactionContext<Contract>`.

```ts
await db.transaction(async (tx) => {
  await tx.execute(tx.raw.sql`UPDATE posts SET views = 0`.affectedCount().build());
  const byId = await tx.prepare({ id: 'sqlite/integer@1' }, (params) =>
    tx.sql.posts.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
  );
  await byId.query(tx, { id: 1 });
});
```

### Prepared SQL and ORM rows

Use `db.prepare(declaration, params => ...)` to prepare SQL queries, ORM row reads or ORM aggregates once and execute them with different parameter values.

```ts
const byId = await db.prepare({ id: 'sqlite/integer@1' }, (params) =>
  db.sql.users.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
);
const all = await db.prepare({}, () => db.orm.User.select('id').prepared.all());
const first = await db.prepare({}, () => db.orm.User.select('id').prepared.first());

for await (const row of all.query(db.runtime(), {})) console.log(row.id);
const rowOrNull = await first.query(db.runtime(), {});
const sqlRows = await byId.query(db.runtime(), { id: 1 });
```

Pass a compatible runtime, connection or transaction explicitly to `query(target, params, options?)`. A prepared statement runs on what it is given, wherever it was prepared: `ps.query(tx, params)` inside `db.transaction(async (tx) => ...)` runs inside the transaction. Preparing sends nothing to the database. ORM `all` returns a thenable async row stream; `first` returns a row-or-null promise; `firstOrThrow` returns a row promise that rejects with `RUNTIME.NO_ROWS` when no row matches. For descriptions built with `.prepared.aggregate(selector, configure?)`, `query` returns an aggregate object promise on ungrouped collections (`Promise<AggregateResult<Spec>>`), or an array promise after `groupBy(...)` (`Promise<Array<GroupKeys & AggregateResult<Spec>>>`). See the [ORM composition reference](../../../3-extensions/sql-orm-client/README.md#prepared-row-descriptions) for aggregate examples, HAVING, supported predicates, includes and pagination. Native SQLite database `prepare(sql)` is a separate API.

## Related Docs

- Architecture: `docs/Architecture Overview.md`
- Subsystem: `docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md`
- Subsystem: `docs/architecture docs/subsystems/5. Adapters & Targets.md`
