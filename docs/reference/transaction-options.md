# SQL transaction options

PostgreSQL (pooled and serverless), SQLite, MySQL and Supabase role-bound clients support `transaction(callback, options?)`. Factory `transactionOptions` supplies defaults for explicit callbacks only; ORM work inside the callback participates in that transaction. Consume lazy query results inside the callback.

```typescript
import postgres, { IsolationLevel } from '@prisma/orm-postgres/runtime';

const db = postgres({ contract, url, transactionOptions: { isolationLevel: IsolationLevel.RepeatableRead, timeout: 5000 } });
const rows = await db.transaction(
  (tx) => tx.orm.public.User.select('id').all(),
  { isolationLevel: IsolationLevel.Serializable },
);
```

## Isolation level

Import `IsolationLevel` from your facade's `/runtime` entry (also available from PostgreSQL's `/serverless` entry), or use the string literals below. A per-call level overrides the factory level; omission or `undefined` inherits it. Without either, the database/session default applies. Null or unsupported levels and unknown options are rejected before acquiring a connection or invoking the callback.

| Facade | Option type | Supported levels | Notes |
| --- | --- | --- | --- |
| PostgreSQL pooled/serverless | `PostgresTransactionOptions` | ReadUncommitted, ReadCommitted, RepeatableRead, Serializable | ReadUncommitted behaves as ReadCommitted. |
| SQLite | `SqliteTransactionOptions` | Serializable | Transaction mode is unchanged. |
| MySQL | `MysqlTransactionOptions` | ReadUncommitted, ReadCommitted, RepeatableRead, Serializable | Unconfigured explicit transactions use the session default; implicit ORM transactions use ReadCommitted. |
| Supabase role-bound clients | `PostgresTransactionOptions` | Same as PostgreSQL | Use `transaction` on the role-bound application client, not its `.supabase` secondary root. |

## Timeout

`timeout` accepts integer milliseconds in `1..2147483647`. There is no finite default: global omission, `undefined` or `null` disables it. Local omission/`undefined` inherits the factory timeout; local `null` disables it independently of isolation. These defaults do not apply to manual or implicit ORM transactions.

The clock starts after successful BEGIN, includes post-BEGIN setup, and stops at commit admission. On expiry, transaction access is invalidated and the connection is destroyed, not rolled back and released for reuse. The callback rejects with `RUNTIME.TRANSACTION_TIMEOUT` after disposal, without waiting for callback JavaScript; disposal failures do not replace that error. Pooled clients can acquire a fresh connection; a direct PostgreSQL client must reconnect with a fresh binding or be recreated.

Acquisition/BEGIN and admitted COMMIT duration are excluded. A blocked event loop (including synchronous SQLite work) and connection disposal can delay rejection. Timeout does not terminate JavaScript or external side effects and is not a hard rejection-time bound. Ordinary callback errors still use normal rollback cleanup.

## PostgreSQL startup timeout

PostgreSQL pooled and serverless clients also accept `startTimeout`. It bounds the complete admission phase: contract marker verification, connection acquisition, transaction start middleware and BEGIN. The callback is never invoked when that deadline expires. The execution `timeout` starts separately after BEGIN; a short startup budget does not shorten the admitted callback's execution budget.

Like `timeout`, `startTimeout` accepts integer milliseconds in `1..2147483647` and has no finite default. A local omission or `undefined` inherits the factory value; `null` disables that limit for the call. The two defaults are independent. For example, `transactionOptions: { startTimeout: 2000, timeout: 5000 }` admits a callback within two seconds and then gives it five seconds before commit admission.

Startup expiry rejects with `RUNTIME.TRANSACTION_START_TIMEOUT`. A connection acquired late is released without starting a transaction. Expiry in middleware before BEGIN leaves the connection clean; expiry after BEGIN was sent destroys the connection because its server state is uncertain. Late middleware or driver completion cannot admit the callback or issue a deferred BEGIN. A shared marker check can finish for other callers; an expired caller does not acquire a connection afterward.

As with execution timeout, a blocked event loop and connection disposal can delay rejection. JavaScript middleware and a driver's pending acquisition cannot always be cancelled; their late failures are contained and a late acquired connection is disposed. Runtime close still drains the accepted database work. Neither timeout bounds an already admitted COMMIT; use database-side limits when the server must enforce that boundary too.

## Nested transactions and root ownership

`tx.transaction(callback)` opens a savepoint and inherits the surrounding
transaction's isolation and deadline. Options are refused with
`RUNTIME.SAVEPOINT_OPTIONS_UNSUPPORTED` before opening the savepoint or invoking
its callback. An explicitly passed `undefined` is omission. The same refusal
applies to SQL-family callback contexts and low-level transaction savepoints.

TypeScript allows a method with fewer parameters to satisfy a structural type
with optional parameters. Consequently, `Pick<typeof db, 'transaction'>` can
also accept a nested transaction context even though the original nested API
has no options argument. Runtime validation still refuses options in that case.
A helper that must open a root transaction should require a root capability,
such as `Pick<typeof db, 'transaction' | 'runtime'>`; transaction contexts have
no `runtime()` member. This prevents isolation or deadline requirements from
silently becoming savepoint operations.

## A caught SQL error and commit

PostgreSQL can accept a COMMIT request but roll back an already aborted transaction. The driver checks the server's command tag: the callback rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`, caused by `DRIVER.TRANSACTION_ROLLED_BACK`, instead of returning a successful result. A raw statement error caught by the callback therefore cannot hide that its earlier writes were rolled back. Put recoverable work in `tx.transaction(callback)` to use a savepoint and keep the outer transaction usable after an inner failure.
