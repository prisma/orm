# @internal/sql-runtime

SQL runtime implementation for Prisma 8.

## Package Classification

- **Domain**: sql
- **Layer**: runtime
- **Plane**: runtime

## Overview

The SQL runtime package implements the SQL family runtime by extending the abstract `RuntimeCore` base class from `@internal/framework-components/runtime` with SQL-specific adapters, drivers, codecs, contract signature verification, telemetry fingerprinting, and a `beforeCompile` middleware chain. It provides the public runtime API for SQL-based databases, including descriptor-based static context derivation via `SqlStaticContributions` and execution-plane composition via `ExecutionStack`.

## Purpose

Execute SQL query Plans with deterministic verification, guardrails, and feedback. Provide a unified execution surface that works across all SQL query lanes (DSL, ORM, Raw SQL).

## Responsibilities

- **Execution Stack Composition**: Compose runtime descriptors into a reusable `ExecutionStack`
- **Descriptor-Based Static Context Derivation**: Build `ExecutionContext` from `SqlStaticContributions` on descriptors without instantiation
- **Mutation Default Generator Composition**: Assemble execution default generators from composed target/adapter/extension contributors
- **No Implicit Generator Baseline**: Runtime resolves generator ids only from composed contributors (no built-in runtime fallback table)
- **SQL Context Creation**: Create runtime contexts with SQL contracts, adapters, and codecs
- **Contract Signature Table Bootstrap**: Provide test-utility helpers for bootstrapping the contract signature table; signature reads and writes both go through the control adapter SPI
- **Codec Encoding/Decoding**: Encode parameters and decode rows using SQL codec registries
- **Codec Validation**: Validate that codec registries contain all required codecs
- **SQL Family Adapter**: `SqlRuntime` builds its own `RuntimeFamilyAdapter` (`sql-family-adapter.ts`, interface in `runtime-spi.ts`); users and extensions do not implement it
- **Signature Verification**: Read the contract signature through the driver with the adapter's `readSignature` and compare storage/profile hashes against the contract. The read runs through the driver before the runtime's first use of the database: its first statement, or a connection taken to hold (by `connection()`, a transaction, or a subclass's raw connection), whichever comes first. So a caller never holds a connection while the read asks for another. Any drift — hash mismatch, absent row, or missing signature table — is reported via a single `warn`-level structured log line through the runtime's `Log` interface (payload includes `code`, `scope`, `expected`, `actual`, `message`) and the query proceeds normally. A signature that cannot be read (`CONTRACT.SIGNATURE_READ_FAILED`, including a driver error about the read statement) or decoded (`CONTRACT.SIGNATURE_ROW_CORRUPT`) is reported the same way, with `actual: null` and an `error` field holding the underlying error's `message`, and its `code` and `why` where it has them, and the query proceeds. A read that cannot reach the database (a `SqlConnectionError`, `DRIVER.NOT_CONNECTED` or `DRIVER.CONNECTION_FAILED`) logs nothing: the query fails with that driver error, unchanged, and the next query reads the signature again. Otherwise the check runs once per runtime lifetime, whatever its outcome; subsequent queries skip the signature read. A `log.warn` that throws during the check is ignored. Pass `verifyContractSignature: false` to skip the signature read entirely.
- **Telemetry Fingerprinting**: Compute SQL fingerprints for telemetry events (`fingerprint.ts`)
- **Raw-SQL Guardrails**: Heuristic safety checks for raw SQL plans (`guardrails/raw.ts`)
- **`beforeCompile` Chain**: AST-rewrite middleware chain run pre-lowering (`middleware/before-compile-chain.ts`)
- **SQL Runtime**: `SqlRuntime` extends `RuntimeCore<SqlQueryPlan, SqlExecutionPlan, SqlMiddleware>` and overrides `lower`, `runDriver`, `runBeforeCompile`, and `close` with SQL-specific behaviour

## Usage

`SqlRuntime` is an abstract base class. Construct a runtime via the target factory — `postgres()` from `@internal/postgres` or `sqlite()` from `@internal/sqlite`. You do not call `new SqlRuntime()` directly.

```typescript
import postgres from '@internal/postgres';
import { contractFromJson } from '@internal/postgres/static';
import { budgets } from '@internal/sql-runtime';
import type { Contract } from './src/contract';
import contractJson from './src/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const db = postgres({
  contract,
  url: process.env.DATABASE_URL,
  middleware: [budgets()],
});

for await (const row of db.query(plan)) {
  console.log(row);
}
```

Pass `verifyContractSignature: false` to skip the contract signature read entirely — e.g. during a known-skewed deploy window where contract drift is expected and tolerated. The same setting turns off the warning every SQL runtime gives when it is created and the adapter and driver it is given do not provide a connection capability the contract requires (`CONTRACT.CAPABILITIES_NOT_PROVIDED`): once per runtime, so once per connection for a client that creates a runtime for each connection. A driver's descriptor and its instance must declare the same capabilities: the compile-time check of a client reads the descriptor, and this check reads the instance.

```typescript
const db = postgres({
  contract,
  url: process.env.DATABASE_URL,
  verifyContractSignature: false,
  middleware: [budgets()],
});
```

## Resolved transaction options

`withTransaction(runtime, callback, resolvedOptions?)` forwards `RuntimeTransactionOptions` to connection/activity `transaction(options?)`. The runtime consumes timeout and passes only isolation to driver `SqlTransactionOptions`. Facades own validated callback defaults; ORM factories separately configure `implicitTransactionOptions` for ORM-owned transactions. Targets own allowed levels and drivers own SQL setup, with no implicit/explicit discriminator. Wrappers must preserve start/refusal/settlement metadata. Release only known-clean connections; destroy uncertain starts or rollbacks, including a failed MySQL BEGIN after SET. See the [transaction options reference](../../../docs/reference/transaction-options.md).

## Internal callback deadlines

`RuntimeConnection.transaction({ isolationLevel, timeout })` returns a transaction with a readonly `signal: AbortSignal`. The runtime owns the deadline from successful driver BEGIN to synchronous monotonic commit admission, including post-BEGIN wrapper setup. Expiry invalidates transaction access, clears its timer, then aborts the signal with `RUNTIME.TRANSACTION_TIMEOUT`. Normal commit or rollback stops the timer without reporting timeout. Wrappers forward the runtime options and preserve the returned signal; there is no second lifetime argument.

`withTransaction` validates timeout before acquisition and observes that signal to stop awaiting a hung callback. On timeout it destroys the connection without first calling rollback or release, and preserves the timeout if disposal fails. Ordinary callback errors retain rollback/release behavior. Late callback rejection remains observed. An explicitly configured manual runtime transaction uses the same deadline but its caller owns cleanup; unconfigured manual and implicit ORM transactions remain untimed. The signal is invalidation notification, not wire cancellation or automatic codec SDK signal propagation.

This is not a bound on cleanup time or JavaScript execution. Running transport work may delay disposal, and a blocked event loop, including synchronous SQLite work, delays deadline observation. See [callback timeouts](../../../docs/reference/transaction-options.md#timeout) for facade defaults and overrides.

## Exports

### Runtime

- `SqlRuntime` - Abstract family-layer base class; subclass to build a target runtime (construction happens via target factories — `postgres()` from `@internal/postgres`, `sqlite()` from `@internal/sqlite`)
- `Runtime` - Runtime instance interface
- `withTransaction` - Helper to run a callback inside a transaction against any `Runtime`
- `RuntimeQueryable` - What `Runtime`, `RuntimeConnection` and `RuntimeTransaction` share: `query` and `execute`. `TransactionContext`, the `tx` of `withTransaction`, has the same two plus `invalidated` and `transaction(fn)`, which runs `fn` in a savepoint
- `ActivityHandle`, `StartActivity`, `ActivitySource` - Client activities. Every queryable carries an `ActivitySource` through the `activitySource` symbol member: `startActivity` starts an activity whose statements, prepared statements, nested activities and `transaction()` run beneath it, and `planContentHash(plan)` returns the content hash of the statement a plan sends (after `beforeCompile`, without `beforeEncode`). Neither shows on the public queryable types. `startActivityOn(queryable, activity)` and `planContentHashOn(queryable, plan)` reach them, `findActivitySource` returns `undefined` for a queryable without them, `delegatingActivitySource(() => queryable)` builds one for an object that forwards to a queryable it looks up each call, and `ActivitySourceTarget` declares the member. `ActivityRoute` and `ActivityExecuteOptions` serve a subclass whose statements run on its own sessions, with the protected `ea_startActivityOnRoute` and `ea_connectionActivitySource` on `SqlRuntimeBase`. See the [runtime subsystem doc](../../../docs/architecture%20docs/subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md#client-activities)
- `VerifyContractSignatureOption` - Contract signature-verification option (`'onFirstUse'` default; `false` to skip)
- `RuntimeTelemetryEvent`, `TelemetryOutcome` - Telemetry event types

### Context

- `createExecutionContext` - Create an execution context from contract + descriptors-only stack
- `createSqlExecutionStack` - SQL-specific stack factory that preserves descriptor types. Given a driver it returns `SqlExecutionStackWithDriver`; without one it returns `SqlExecutionStack`
- `ExecutionContext` - Context type for SQL operations

### Descriptors & Stack

- `SqlStaticContributions` - Interface for descriptor-level static contributions (codecs, operations, parameterized codecs, mutation default generators typed by the framework's `RuntimeMutationDefaultGenerator` from `@internal/framework-components/runtime`)
- `SqlRuntimeTargetDescriptor`, `SqlRuntimeAdapterDescriptor`, `SqlRuntimeExtensionDescriptor` - Structural descriptor types requiring `SqlStaticContributions`
- `SqlRuntimeAdapterInstance`, `SqlRuntimeDriverInstance`, `SqlRuntimeExtensionInstance` - Instance types
- `SqlExecutionStack` - Stack with no driver, for the query surface, static entries and `toSql`
- `SqlExecutionStackWithDriver` - Stack whose driver is required, for clients that connect
- `RuntimeParameterizedCodecDescriptor` - Parameterized codec descriptor type

### Codecs

- `validateCodecRegistryCompleteness` - Codec validation
- `extractCodecIds` - Extract codec IDs from a contract
- `validateContractCodecMappings` - Validate contract codec mappings against registry
- `createAstCodecRegistry` - Contract-free codec registry that resolves codecs from AST-supplied `CodecRef`s
- `deriveParamMetadata` - Walk a control DML AST and collect per-value codec metadata for encoding
- `encodeParamsWithMetadata` - Encode lowered control DML parameters through their codecs

### SQL Contract signature

- Test helpers in `./test/utils` bootstrap signature tables via contract-free DDL lowering

Signature reads and writes go through the control adapter SPI (`adapter.readSignature`, `adapter.initSignature`, `adapter.updateSignature`, `adapter.writeLedgerEntry`).

### Plan Lowering

- `lowerSqlPlan` - SQL plan lowering via adapter

### Middleware

- `budgets` - **AST-first budget middleware** (canonical in SQL domain), inspects `plan.ast` when present for row estimation
- `lints` - **AST-first lint middleware** (canonical in SQL domain), inspects `plan.ast` when present
- `SqlMiddleware`, `SqlMiddlewareContext` - SQL-family middleware interface and per-activity context
- `BudgetsOptions`, `LintsOptions` - Middleware option types
- `ActivityEndedResult`, `ActivityFinalizedResult`, `Activity`, `StatementActivity`, `TransactionActivity`, `StatementEnded`, `TransactionEnded`, `QueryInterceptResult`, `ExecuteInterceptResult`, `ActivityInterceptResult`, `ActivityParent`, `ClientActivity`, `ClientActivityKind`, `ClientActivityEnd`, `ClientActivityEnded`, `ClientActivityResult` - Activity and lifecycle result types (re-exported from `@internal/framework-components/runtime`). Register client kinds by augmenting `ClientActivityRegistry` in `@internal/framework-components/runtime`
- `Log` - Log entry type (re-exported from `@internal/framework-components/runtime`)

#### Lints middleware (SQL domain)

The `lints` middleware operates on `plan.ast` when it is a SQL `QueryAst`:

- **DELETE without WHERE** — blocks execution (configurable severity)
- **UPDATE without WHERE** — blocks execution (configurable severity)
- **Unbounded SELECT** — warns/errors when `limit` is missing
- **SELECT \* intent** — warns/errors when `selectAllIntent` is present

When `plan.ast` is missing, the middleware falls back to raw heuristic guardrails (`fallbackWhenAstMissing: 'raw'`) or skips linting (`fallbackWhenAstMissing: 'skip'`). Default is `'raw'`.

```typescript
import postgres from '@internal/postgres';
import { lints } from '@internal/sql-runtime';

const db = postgres({
  contract,
  url: process.env.DATABASE_URL,
  middleware: [lints({ severities: { noLimit: 'error' } })],
});
```

## Architecture

The SQL runtime extends the abstract `RuntimeCore` base class from `@internal/framework-components/runtime` with SQL-specific implementations. Descriptors implement `SqlStaticContributions` so `ExecutionContext` can be derived from the descriptors-only stack without instantiation.

1. **ExecutionStack**: Descriptors-only stack (from `@internal/framework-components/execution`)
2. **SqlStaticContributions**: Codecs, operation signatures, parameterized codecs, and mutation default generators contributed by each descriptor
3. **ExecutionContext**: Built from contract + stack descriptors (no instantiation)
4. **ExecutionStackInstance**: Instantiated components used at runtime for execution
5. **SqlRuntime**: `class SqlRuntime extends RuntimeCore<SqlQueryPlan, SqlExecutionPlan, SqlMiddleware>` — overrides `lower` (with codec param-encoding), `runDriver`, `runBeforeCompile` (delegates to the SQL `beforeCompile` chain), and `close`. The execution path also wraps the operation-specific middleware runner helpers from `framework-components/runtime` with codec row-decoding, contract signature verification (via the `RuntimeFamilyAdapter` defined in `runtime-spi.ts`), and telemetry fingerprinting (via `computeSqlFingerprint` from `fingerprint.ts`).
6. **SqlSignature**: Provides SQL statements for contract signature management

```mermaid
flowchart LR
  Stack[ExecutionStack] --> Context[ExecutionContext]
  Stack --> StackI[ExecutionStackInstance]
  Stack --> DriverDesc[Driver Descriptor]
  Stack --> AdapterDesc[Adapter Descriptor]
  Stack --> Packs[Extension Packs]
  Context --> Runtime[SqlRuntime]
  Runtime -.extends.-> Core[RuntimeCore]
  DriverDesc --> DriverInst[Driver Instance]
  AdapterDesc --> AdapterInst[Adapter Instance]
  Runtime --> DriverInst
```

## Related Subsystems

- **[Query Lanes](../../../docs/architecture%20docs/subsystems/3.%20Query%20Lanes.md)** — Lane authoring and plan building
- **[Runtime & Middleware Framework](../../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md)** — Runtime execution pipeline
- **[Adapters & Targets](../../../docs/architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md)** — Adapter and driver responsibilities

## Related ADRs

- [ADR 152 - Execution Plane Descriptors and Instances](../../../docs/architecture%20docs/adrs/ADR%20152%20-%20Execution%20Plane%20Descriptors%20and%20Instances.md)

## Error Codes

The SQL runtime uses stable error codes for programmatic error handling:

- `RUNTIME.CONTRACT_FAMILY_MISMATCH` — Contract target family differs from runtime family
- `RUNTIME.CONTRACT_TARGET_MISMATCH` — Contract target differs from stack target descriptor
- `RUNTIME.MISSING_EXTENSION_PACK` — Contract requires an extension pack not provided in stack
- `RUNTIME.DUPLICATE_PARAMETERIZED_CODEC` — Multiple extensions registered same parameterized codec
- `RUNTIME.DUPLICATE_MUTATION_DEFAULT_GENERATOR`, `RUNTIME.MUTATION_DEFAULT_GENERATOR_MISSING` — raised by the framework mutation-default runtime (`packages/1-framework/1-core/framework-components/src/execution/mutation-defaults.ts`), which `createExecutionContext` calls after codec collection; see the [error reference](../../../docs/reference/error-reference.md)
- `RUNTIME.TYPE_PARAMS_INVALID` — Type parameters fail codec schema validation
- `RUNTIME.CODEC_MISSING` — Required codec not found in registry
- `RUNTIME.DECODE_FAILED` — Row decoding failed

All errors follow the repo's error envelope convention with `code`, `category`, `severity`, and optional `details`.

## Testing

Unit tests verify:
- Context creation with extensions
- Codec encoding/decoding
- Codec validation
- Contract signature statement generation
- Runtime execution with SQL adapters
