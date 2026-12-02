# Review spec: prisma/orm#31160 (inferred)

> **Inferred spec.** Written by the reviewing orchestrator, not the author. Sources: PR #31160 title and body; issue #31122; the diff `origin/v7...refs/review/pr-31160` (head 00b040841f, a clean merge of `v7`); the query compiler source in prisma/prisma-engines (`quaint/src/visitor.rs`, `quaint/src/visitor/{postgres,mysql,sqlite,mssql}.rs`, `query-compiler/query-builders/sql-query-builder/src/{filter/visitor.rs,write.rs,convert.rs}`), read on its default branch.

## Intent

In Prisma 7 (query compiler + client-engine runtime), an `IN` list rendered from a parameter tuple binds every value it is given, including repeats. A to-one `include` over 50 posts by one author binds the same id 50 times; Prisma 6 bound it once. Remove repeated values when the runtime renders an `IN`/`NOT IN` list.

## Functional requirements

1. A scalar-typed `parameterTuple` renders each distinct value once, in first-seen order.
2. Values are compared by JavaScript strict equality (`Set`), so values that are not identical (`1` vs `'1'` vs `1n`, two `Date` objects) are kept.
3. A tuple-typed `parameterTuple` (flattened compound values) is not changed.
4. `parameterTupleList` (`INSERT ... VALUES`, MSSQL `UNION ALL SELECT`) is not changed.
5. Chunking counts and splits the deduplicated values.

## Non-goals

- Changing the query compiler (prisma-engines).
- Deduplicating whole compound tuples.
- Fixing chunk splitting of tuple-typed lists.

## Constraints

- Query results must not change for any provider (PostgreSQL, CockroachDB, MySQL, MariaDB, SQLite, SQL Server).
- The cached query plan must not be mutated (v7 `AGENTS.md`).

## Acceptance criteria

- AC1: Repeated scalar values in an `IN` list are bound once.
- AC2: Non-identical values are kept.
- AC3: Chunking uses the deduplicated count.
- AC4: Tuple-typed lists keep whole tuples, chunkable or not.
- AC5: `INSERT ... VALUES` keeps repeated rows.
- AC6: The issue's scenario (to-one include with a repeated foreign key) sends each key once.

## Risks

- Correctness depends on the compiler emitting `parameterTuple` only for `IN`/`NOT IN` lists.
- Interaction with chunking and with tuple-typed lists.
