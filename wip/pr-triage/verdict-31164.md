# #31164 perf(drivers): reuse one SQLite connection across transactions and keep compiled statements

Author: Inf1mum. Base: `main`. Opened 2026-11-21, last push 2026-11-22. No reply from the team yet.

## What it changes

Two things in the SQLite driver: (1) `release()` parks a clean connection in one idle slot and the next `acquireConnection()` reuses it, instead of opening a new `DatabaseSync` per transaction; (2) every connection keeps an LRU cache of 256 compiled statements keyed by SQL text, used by `query`, `execute` and `explain`.

## Evidence

- **Issue real, open, matching.** #30933 by bratsos, open, with profiles: `prepare` is 23 to 33% of main-thread time; a new connection per transaction. It proposes reuse with an idle timeout, and honouring `preparedStatementHandle` for statement reuse.
- **Bug in current source.** `packages/3-targets/sqlite/3-driver/src/sqlite-driver.ts:254-257` opens a new connection per `acquireConnection()`; `query`/`execute` prepare on every call and ignore `preparedStatementHandle`.
- **Right layer.** The driver, yes.
- **Tests.** `connection-reuse.test.ts` (8 tests; the author says 4 fail on `main`). Not executed; needs CI.
- **Design concerns.**
  - The statement cache is implicit and keyed by SQL text. ADR 210 (prepared statements) says reuse is "opt-in and explicit" and that nothing "infer[s] reuse from call patterns"; the driver is meant to keep a statement per `preparedStatementHandle`, as the Postgres driver does (`postgres-driver.ts:213-230`). Whether that rule also forbids a driver-internal compile cache is a judgment call, and the issue itself proposed the explicit route.
  - For a `:memory:` database, whether two transactions see the same data now depends on timing: sequential ones share the parked connection, concurrent ones each open a fresh empty database. Before, each transaction always had its own. The author notes the change; it is still a behaviour that depends on concurrency.
  - No idle timeout, unlike the issue's proposal: one connection stays open until `close()`. Harmless for SQLite.
- **Overlap.** #30120 serializes SQLite transactions in the facade (a different problem, a deadlock under concurrency), but both change how transactions get connections; review them together.
- **Direction.** SQLite is Early Access and on the vision's "Databases, in order" path to GA, so driver performance is in scope. The open point is ADR 210.
- **Safety.** Driver code and a test; nothing else CI runs.

## Verdict: Blocked on us

Connection reuse is fine to review. The statement cache needs a call on ADR 210.

## Recommendation for Will

Ask the contributor to replace the text-keyed cache with a statement kept per `preparedStatementHandle`, as the issue proposed and as Postgres does, and keep the connection reuse. Alternatively, decide that a driver-internal compile cache is outside ADR 210's rule and record that.

## Draft reply (after the call)

Thanks for this, and for the benchmark. The connection reuse looks good. For statements, ADR 210 makes reuse explicit: the driver keeps a compiled statement for each `preparedStatementHandle` it is given, as the Postgres driver does, rather than caching by SQL text. Could you switch the cache to that? `db.prepare` then skips SQLite's compile, which is where the issue's profile spent its time. One more question: with reuse, two transactions on `:memory:` see the same database only when they run one after the other. Could you add a test that pins what we promise there, or say in the README that `:memory:` transactions each start empty?
