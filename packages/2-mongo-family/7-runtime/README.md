# @internal/mongo-runtime

MongoDB runtime executor for Prisma 8.

## Package Classification

- **Domain**: mongo
- **Layer**: runtime
- **Plane**: runtime

## Overview

The Mongo runtime package implements the Mongo family runtime by extending the abstract `RuntimeCore` base class from `@internal/framework-components/runtime` with Mongo-specific lowering and driver dispatch. It provides the public runtime API for MongoDB, layering Mongo concerns (adapter lowering and wire-command dispatch) on top of the shared middleware lifecycle.

## Usage

The runtime takes a **`MongoExecutionContext`** built from a **`MongoExecutionStack`** (target + adapter + optional driver + extension packs). The context aggregates codec contributions from each stack component into a single registry — users do not construct or thread a `MongoCodecRegistry` themselves. This mirrors the SQL pattern (see `packages/2-sql-family/5-runtime/src/sql-context.ts`).

Typed reads that attach a **`resultShape`** on the query plan are decoded after the driver yields each row: scalars and scalar arrays run through their `codecId` entries; `kind: 'unknown'` subtrees are passed through unchanged; plans without `resultShape` (for example raw commands) leave rows as the driver returned them.

Example:

```ts
import mongoRuntimeAdapter from '@internal/adapter-mongo/runtime';
import mongoRuntimeDriver from '@internal/driver-mongo/runtime';
import {
  createMongoExecutionContext,
  createMongoExecutionStack,
  createMongoRuntime,
} from '@internal/mongo-runtime';
import mongoRuntimeTarget from '@internal/target-mongo/runtime';

const stack = createMongoExecutionStack({
  target: mongoRuntimeTarget,
  adapter: mongoRuntimeAdapter,
  driver: mongoRuntimeDriver,
});
const context = createMongoExecutionContext({ contract, stack });

const driver = stack.driver.create();
await driver.connect({ kind: 'url', url, dbName });

const runtime = createMongoRuntime({
  context,
  adapter: stack.adapter.create(stack),
  driver,
});
```

Custom or third-party codecs (encryption, vendor scalars) are contributed by an extension descriptor, which declares each codec once as a codec descriptor in `types.codecTypes.codecDescriptors`, built with `mongoCodecDescriptor` from `@internal/mongo-codec`, beside the data types in `dataTypes`. The target declares its codecs the same way. `createMongoExecutionContext` takes the codec from every descriptor of the target, the adapter and the extensions into one `MongoCodecRegistry` with `assembleMongoCodecRegistry`, and the adapter encodes writes with the same registry. Duplicate codec ids across contributors throw `RUNTIME.DUPLICATE_CODEC` at composition time, naming both contributors.

Before it composes anything, `createMongoExecutionContext` checks the contract against the stack, as SQL's `createExecutionContext` does. A contract of another family throws `RUNTIME.CONTRACT_FAMILY_MISMATCH`, a contract of another target throws `RUNTIME.CONTRACT_TARGET_MISMATCH`, and a contract that requires an extension pack the stack does not hold throws `RUNTIME.MISSING_EXTENSION_PACK`.

## Responsibilities

- **Stack/context composition**: `createMongoExecutionStack` and `createMongoExecutionContext` mirror SQL's `createSqlExecutionStack` / `createExecutionContext`. Given a driver descriptor, `createMongoExecutionStack` returns a `MongoExecutionStackWithDriver`, whose `driver.create()` passes the target's session settings to the descriptor, as `SqlExecutionStackWithDriver` does. Without one it returns a `MongoExecutionStack`, which `mongoStatic` uses so that it never loads `mongodb`. The context aggregates codec contributions from `[stack.target, stack.adapter, ...stack.extensions]` into a single `MongoCodecRegistry`. The `MongoExecutionContext` type is declared in `@internal/mongo-query-ast`, as SQL's `ExecutionContext` is declared in relational-core, and holds no stack: the query lanes build against it, and the runtime receives the adapter as its own option.
- **Runtime executor**: `createMongoRuntime({ context, adapter, driver, ... })` composes context, adapter and driver into a `MongoRuntime`, as the SQL runtime does. The caller creates the adapter with `stack.adapter.create(stack)`, and the runtime checks middleware against the target named by `context.contract.target`. The runtime has separate `query(plan)` and `execute(plan)` operations accepting `MongoQueryPlan<Row>` from `@internal/mongo-query-ast`. `query()` yields decoded rows, while `execute()` returns statement statistics. Both operations lower the plan with the adapter, and run the wire command on the driver; `query()` **optionally decodes** each row when `plan.resultShape` is present.
- **Operation flow**: Row-producing work uses `query(plan)` and the query middleware lifecycle; statistics-producing work uses `execute(plan)` and the execute middleware lifecycle. Each operation allocates its own `CodecCallContext` and threads it through its codec dispatches.
- **Lowering**: Happens in the adapter (`lower(plan)`), wrapped by the runtime's `lower` override into a `MongoExecutionPlan`.
- **Transactions**: `MongoRuntime.transaction(fn)` runs `fn` once in a transaction and commits when it returns, unless a statement or an inner transaction had failed. The call then rejects, also when the callback caught the error. An error raised before a statement is sent, or while its result is decoded, leaves the transaction open when it is caught. `tx.transaction(fn)` runs an inner transaction as a part of the outer one. Statements and prepared handles belong to it when they are sent on the `MongoRuntimeTransactionContext` that `fn` receives. See [ADR 357](../../../docs/architecture%20docs/adrs/ADR%20357%20-%20A%20MongoDB%20transaction%20ends%20at%20its%20first%20failure%2C%20and%20its%20callback%20runs%20once.md).
- **Middleware lifecycle inheritance**: `MongoRuntime` extends `RuntimeCore<MongoQueryPlan, MongoExecutionPlan, MongoMiddleware>` and runs every `query()` and `execute()` as a statement activity: `activityStarted`, `beforeEncode` (before `resolveParams`), `intercept.onQuery` / `intercept.onExecute`, `onRow`, `activityEnded`, then `activityFinalized`: right away outside a transaction, and when the transaction ends for a statement sent on one. Mongo does **not** override `runBeforeCompile` (Mongo middleware has no `beforeCompile` hook today).
- **Lifecycle management**: `close()` refuses new work, waits for open transactions to end, and then closes the driver. A transaction's callback, or a middleware hook of the transaction, that awaits `close()` never ends. After `close()`, `query()` and `execute()` reject with `DRIVER.NOT_CONNECTED` "Runtime is closed", the error the SQL runtime gives.

## Architecture

`MongoRuntimeImpl` extends `RuntimeCore<MongoQueryPlan, MongoExecutionPlan, MongoMiddleware>` and overrides:

- `lower(plan)` — calls the adapter's `lower(plan)` and wraps the resulting wire command into a `MongoExecutionPlan`.
- `runDriver(exec)` — dispatches the wire command to the Mongo driver via `driver.execute(exec.command)`.
- `close()` — waits for open transactions, then closes the underlying driver.

`MongoRuntimeImpl` **overrides `query` and `execute`**. `query` reads its rows through the framework's `StatementRows`, and `execute` runs through `executeStatement`. Both lower the plan and run the `beforeEncode` hooks and the encoding of the parameters first.

A row takes these steps: the driver → the middleware's `onRow` hook, which sees the raw driver row → **`decodeMongoRow`, when the plan has a `resultShape`** → the caller. A row that a middleware supplies in place of the driver goes to the decoding directly. Lowering copies `resultShape` from the query plan onto the `MongoExecutionPlan`.

```mermaid
flowchart LR
  Plan[MongoQueryPlan] --> Runtime[MongoRuntime]
  Runtime -.extends.-> Core[RuntimeCore]
  Runtime --> Adapter[MongoAdapter.lower]
  Adapter --> Exec[MongoExecutionPlan]
  Runtime --> Driver[MongoDriver.execute]
```

## Related Subsystems

- **[Runtime & Middleware Framework](../../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md)** — Runtime execution pipeline
- **[Adapters & Targets](../../../docs/architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md)** — Adapter and driver responsibilities
