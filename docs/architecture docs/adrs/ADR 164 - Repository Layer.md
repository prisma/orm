# ADR 164 — Repository Layer

## Context

ADR 003 enforces a strict **one query → one statement** rule at the lane level: every `SqlQueryPlan` compiles to exactly one SQL statement. This constraint is fundamental to verification and agent ergonomics.

However, a high-level user-facing API needs to support operations that inherently require multiple database round-trips:

- **CREATE without RETURNING**: targets that do not support `RETURNING` need a follow-up read to return the created row
- **Nested mutations**: creating a parent and its children requires multiple INSERT statements for most databases (even though can often be lowered to CTEs for Postgres)
Rather than weaken the lane-level guarantee, we introduce a **Repository Layer** (layer 6) above lanes and runtime that is explicitly permitted to orchestrate multiple Plans per user-facing operation. Each individual Plan still obeys ADR 003. The repository layer orchestrates *sequences* of single-statement Plans.

## Decision

### 1) Package location and plane

The repository layer is implemented by `@internal/sql-orm-client` at `packages/3-extensions/sql-orm-client/` in the runtime plane (`extensions` domain, `integrations` layer).

### 2) Dependency rules

- **May import from**: lanes/runtime/core packages needed for query composition and orchestration, plus execution-boundary integrations
- **Must not own**: adapter/driver internals or target-specific transport logic
- **Must not be imported by**: lower-level lane/runtime core packages

This preserves the downward-only dependency flow for core SQL layers while allowing extension-domain integration packages to compose the boundary cleanly.

### 3) Multi-query permission

The repository layer is **not subject to ADR 003**, which scopes to lanes and Plans. Instead:

- Each individual Plan produced by a lane still compiles to exactly one SQL statement (ADR 003 holds)
- The repository layer orchestrates *sequences* of single-statement Plans to implement higher-level operations
- The boundary is explicit: lane code never issues multiple statements; repository code explicitly dispatches multiple Plans

### 4) Execution model

The repository layer composes and compiles queries, then dispatches plans directly through runtime primitives and SQL family lane helpers:

- Compiled-query dispatch executes through runtime `execute(plan)`
- `connection()` / `transaction()` runtime primitives are used for scoped multi-query workflows

Repository operations compose these primitives to implement multi-query workflows. The runtime remains unaware of repository-level semantics; it sees individual Plans.

### 5) Concrete scenarios

| Scenario | Why multi-query | Strategy |
|----------|----------------|----------|
| CREATE without RETURNING | Target lacks RETURNING | INSERT followed by SELECT using known key: the key values the client supplies, or the insert id the driver reports for a one-row insert |
| UPDATE / DELETE without RETURNING | Target lacks RETURNING | SELECT the matching keys; write with the caller's filter (many rows) or by the selected key (one row); then SELECT by those keys, with any new key value the update set, or return the rows read first (DELETE) |
| UPSERT without RETURNING | Target lacks RETURNING | INSERT with an update on conflict, then SELECT by the create's values for the conflict columns |
| Nested creates | Parent + children across tables | Ordered INSERTs within a transaction, propagating generated keys |
| Includes where the contract lacks `db.jsonAgg`, `db.outerReferencesInDerivedTables` or `db.jsonAggWithoutTruncation` | The database cannot run the one-query include correctly: it rejects the outer reference inside the include's derived table, or it can shorten an oversized JSON array without an error | One query per relation: SELECT the parent rows, then for each include one SELECT of the related rows of all those parents, and attach each related row to its parent in memory ([how rows are matched](#10-matching-related-rows-to-their-parents)). Paging, `distinct` and aggregates still run in SQL, per parent. A very large set of parents is split across several statements per include |

### 6) Transaction policy

- **Mutations** spanning multiple statements default to transactional (wrap in `transaction`), including the statements that load the includes of the rows they return
- **Reads** spanning multiple statements, such as a read whose includes load with one query per relation, open no transaction: each statement runs on its own, and inside a caller's transaction they run on it
- Detailed transaction policy, isolation level selection, and retry semantics are deferred to a follow-up ADR

### 7) Relationship to ORM lane

An ORM lane that compiled each call to one Plan was designed and never built, so there is nothing to deprecate: the repository layer is the ORM. It builds each Plan's relational AST with `@internal/sql-relational-core`, the same AST the SQL query builder builds. That the ORM is a separate, optional layer over the SQL family is [ADR 015](ADR%20015%20-%20ORM%20as%20Optional%20Extension.md).

### 8) Observability

- Each Plan retains its own telemetry (timing, EXPLAIN output, row counts) per existing runtime hooks (ADR 014)
- The repository layer aggregates Plan-level telemetry into an **operation-level summary** (total time, Plan count, statement list)
- Plans produced for repository operations use `meta.lane = 'orm-client'` to distinguish them from direct lane usage
- Operation-level tracing connects individual Plan spans under a parent repository-operation span

### 9) Capability-driven strategy selection

The repository layer reads the capabilities the contract requires ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)) to choose between single-query and multi-query strategies:

- When `RETURNING` is available, a CREATE can be lowered to a single statement; when absent, the repository issues INSERT + SELECT. A database without `RETURNING` reports at most one generated value per statement, so an operation that would need several generated keys back (a multi-row create returning rows) is refused before it runs
- When CTE-based nested mutations are feasible (e.g., writable CTEs on Postgres), prefer single-statement lowering via the lane; otherwise, fall back to multi-statement orchestration
- Includes load with the one-query include, a correlated subquery per include that aggregates the related rows into JSON, when the contract requires `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. When it lacks any of them, includes load with one query per relation, and a prepared read with includes is refused, because a prepared read is one statement. There is no user switch between the two (ADR 296)
- Strategy selection is deterministic given the same contract and capabilities — no runtime feature detection

### 10) Matching related rows to their parents

With one query per relation, the statement that reads the related rows also returns which parent each belongs to. How depends on what the database guarantees:

- **The parent is a table with a primary key, or a unique key with no nullable column.** The statement joins the parent table, is filtered by the keys of the parent rows that were read, and returns the key.
- **The parent is a view, or a table without such a key.** The statement joins a list of the values that the parent rows hold in the relation's columns, one numbered entry for each different value, and returns the number:

  ```sql
  SELECT "__prisma_keys"."__prisma_key" AS "__prisma_parent_key_0", "customer"."name" AS "name"
  FROM "customer" INNER JOIN (
    SELECT 0 AS "__prisma_key", (SELECT "totals"."customerId" AS "customerId" FROM "totals" WHERE 1 = 0) AS "__prisma_key_0" WHERE 1 = 0
    UNION ALL SELECT 0, $1
    UNION ALL SELECT 1, $2
  ) AS "__prisma_keys" ON "customer"."id" = "__prisma_keys"."__prisma_key_0"
  ORDER BY "__prisma_keys"."__prisma_key" ASC, "customer"."id" ASC
  ```

In both, the database compares the relation's columns, so its own rules for equality apply, such as a case-insensitive collation. Paging, `distinct` and aggregates are partitioned by the key or the number. Parent rows for which the driver returned the same values share an entry, and each gets all its rows, up to the full limit, with values of its own. A parent with a null in the relation's columns gets none, and nothing is sent for it.

**The list sends back what the driver returned, not what the codec made of it.** A codec can lose something: a JavaScript `Date` drops microseconds, and SQLite compares the stored form, so a date Prisma 7 stored as milliseconds isn't equal to the text Prisma 8 writes. So the parent statement reads each of the relation's columns a second time, without a codec, as `__prisma_raw_<n>`, and the value is marked as encoded (`encodedValue`, which only packages of the SQL family use), so that no codec encodes it. The mark is on the value, so a rewriter's copy of the parameter keeps it. Only parents matched by the list are read this way.

- **An integer goes through its codec all the same,** when its text is the one the driver returned. MySQL compares a `bigint` with text as doubles, so `9007199254740993` would also match `9007199254740992`.
- **A relation on a type without the `equality` trait, or on a list, is refused** with `ORM.ROW_IDENTITY_MISSING`. MySQL compares no JSON document with a parameter, so its rows would be missing without an error.
- **A codec that changes what is stored,** such as one that encrypts, works when equal values are stored equally, as it does when the database joins the two columns.
- **PostgreSQL prints some values by a setting of the session.** The driver sets `DateStyle` on every connection, and the other settings give text that reads back as the same value under another setting, with three exceptions. They need two connections of one pool that differ: `money` under another `lc_monetary`, a negative interval printed under `IntervalStyle` `sql_standard` and read under another style, and a float printed with `extra_float_digits` below 1, which PostgreSQL rounds.

The list is raw SQL text with bound parameters, written by one class, `KeyList` (`packages/3-extensions/sql-orm-client/src/key-list.ts`). The syntax tree has no node for a `UNION` or a list of rows, and its node kinds are closed until 9.0 ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)). The first `SELECT` returns no row. It gives each column the type of the parent's column, and on PostgreSQL, MySQL and MariaDB its collation; on SQLite the comparison takes the collation of the related column, which stands first, as it does when the parent table is joined. The type comes from a subquery, so that middleware that adds a condition to every `SELECT` from a table changes the subquery and not the list. SQLite accepts 500 terms in a `UNION ALL`, so a list holds at most 400 entries.

## Consequences

### Benefits

- **Target portability**: high-level APIs work across targets with varying SQL capabilities by adapting strategy at the repository level
- **Lane purity**: lanes remain strictly one-statement-per-Plan, preserving verification
- **Clear boundary**: the line between "one statement" and "multiple statements" is an explicit architectural boundary, not a hidden behavior
- **Incremental adoption**: repository operations can be introduced alongside existing lane usage without breaking changes

### Costs

- **Observability complexity**: operation-level telemetry aggregation adds instrumentation surface
- **Larger test matrix**: each multi-query strategy needs testing per target, multiplying the conformance surface
- **Transaction overhead**: mutation operations pay for transaction coordination even when a single statement would suffice on capable targets
- **Reduced predictability**: users of the repository layer see operations that may issue varying numbers of statements depending on target capabilities
- **A read whose includes load with one query per relation can see more than one snapshot.** Its statements run one after another without a transaction, so each sees the data committed when it runs. A child committed between two statements can appear, a child whose parent was deleted in between is missing, and a to-one child can disagree with its parent's foreign key column. Prisma 7, ActiveRecord and Django load relations the same way and have the same cost.
- **Loading one query per relation has limits the one-query include does not:**
  - A read with includes does not stream. It holds every row in memory until its last statement completes, then yields them.
  - Middleware that inspects statements sees each per-relation statement as a plain `SELECT` with no `LIMIT`, since paging runs per parent inside it.
  - For a table with an enforced key, the child statement gets the parents' keys as decoded values, written back through the key's codec. A key whose codec cannot reproduce the stored value, such as a `datetime(6)` read as a JavaScript `Date`, which has only milliseconds, matches no stored row, so its parent gets no children. A parent matched by the list doesn't have this limit.
  - A child row that fails to decode raises the runtime's ordinary decode error. Child rows that tie on the caller's order come back in the order of the child's identity, which each per-relation statement adds to its `ORDER BY`.

## Alternatives considered

For writes on a database without `RETURNING`:

- **Refuse every write that returns rows,** leaving only the methods that return counts. Rejected: it keeps one statement per call, but leaves the ORM close to unusable on such a database.
- **Report generated keys as rows, or as a `generatedKeys` member of a family write result.** Rejected: a database without `RETURNING` reports at most one generated value per statement, so neither shape can be filled for a multi-row insert, and rows a write returns are what `RETURNING` already means. The driver instead reports the one value as an optional `insertId` on the statement's statistics (`SqlStatementStats` in `packages/2-sql-family/4-lanes/relational-core/src/ast/driver-types.ts`).
- **A framework result type that each family binds.** Rejected: the value must be optional, because a middleware can answer a statement in place of the database and leave it out, and a generic result type cannot be named by middleware written once for every client ([ADR 271 — The runtime middleware observes a tree of activities, each started, ended and finalized](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md)).
- **A follow-up `SELECT LAST_INSERT_ID()`.** Rejected: it costs another round trip, and it puts a MySQL function in code shared by every target.

For includes on a database that cannot run the one-query include:

- **Rewrite the one-query include so the correlation sits in the subquery's own `WHERE`, and check each array's length against `COUNT(*)`.** Rejected: it builds every aggregate twice per level of nesting, recognises a shortened array only by matching error text, and cannot express `distinct`, paged scalar includes or `combine`.
- **One query that joins parents and children, with duplicates removed in memory.** Rejected: paging per parent cannot be written, and several to-many includes multiply the rows returned.
- **A loader that reads every child row and pages, removes duplicates and aggregates in memory.** Rejected: it reads rows the caller did not ask for, and it matches rows on the foreign key column's text, which is wrong under a case-insensitive collation. The per-relation statements page, remove duplicates and aggregate in SQL, and leave the comparison of the relation's columns to the database.
- **Match a view's rows by the unique key its author states.** Rejected: no database enforces it, so a wrong statement would attach rows to the wrong parent without an error, and a view without a key could not be included from.
- **One way of matching for every parent, the list of values.** Rejected: a table's key is enforced, so it is right, and joining the table compares column with column. The list would hold 400 keys in a statement instead of 10 000, and refuse a relation on a JSON column that works on a table with a key.
- **Keep refusing a table without a key.** Rejected: the refusal came from the old way of matching. One rule, about what the database enforces, is simpler than one about views, and such a table loses nothing by it.
- **Send the decoded value back through its codec.** Rejected: where the codec doesn't keep the value exactly, rows are missing, or the row of a rounded value is attached, without an error. Refusing or documenting such types needs a list of them for each database.
- **Join the view again with its duplicate values removed, in place of the list.** Rejected: it computes the view a second time for each include, and a database with a case-insensitive collation merges `Ada` and `ada`, so one of the two would lose its rows.
- **Run a read with includes in a transaction at REPEATABLE READ, so that all its statements see one snapshot.** Rejected: it costs two more round trips and holds a connection for the whole read, on every read with includes, to remove an inconsistency the ORMs that load relations the same way also accept. A transaction at READ COMMITTED, the level of the transactions the ORM opens itself, would not help: each statement there still sees the latest committed data.

## Related ADRs

- **ADR 003** — One Query → One Statement (lane-level guarantee this layer builds above)
- **ADR 011** — Unified Plan Model (Plan structure used by dispatched queries)
- **ADR 015** — ORM as Optional Extension (the ORM is a separate, optional layer; this record says how it runs a call)
- **ADR 014** — Runtime Hook API (telemetry and lifecycle hooks for individual Plans)
- **ADR 335** — A contract lists the capabilities it requires (the capabilities strategy selection reads)
- **ADR 140** — Package Layering & Target-Family Namespacing (layer ordering and dependency rules)
- **ADR 155** — Driver/Codec boundary and lowering responsibilities (codec and driver boundary for Plan execution)
- **ADR 158** — Execution mutation defaults (execution-plane semantics consumed by repository operations)

## Open questions

- **Parallel vs sequential dispatch**: can independent queries within a repository operation be dispatched in parallel within a pinned connection, or must they be sequential? What are the connection-protocol constraints per target?
- **Operation-level limits**: should there be a limit on the number of Plans a single repository operation can dispatch?
