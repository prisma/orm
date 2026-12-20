# Plan: undefined filter values and bulk writes without a condition

The design is in [spec.md](spec.md). Owner: rhea-77. Will approves each pull request.

| Slice | Outcome | Depends on | Status |
| --- | --- | --- | --- |
| 1. SQL: refuse `undefined`, optional filters through `with` | An `undefined` filter value is a compile error and a run-time error, `with` accepts a skipped filter, and `everyRow()` says every row | — | Types built and measured; run-time checks in progress |
| 2. SQL: writes need a condition | A bulk or first-row write whose filter came out empty is refused at run time, nested writes included | 1 | Not started |
| 3. MongoDB | The same rules in the MongoDB client | 1, 2 | Not started |

Slices 1 and 2 must land before 8.0. Slice 3 is for an Early Access package, so it may follow, but must land before MongoDB is generally available. Every slice updates the documents, decision records, skill pages and upgrade notes for the behaviour it changes, so `main` never teaches something that is not true.

## Slice 1. SQL: refuse `undefined`, optional filters through `with`

Started with an experiment in the real client, because the type inference was the riskiest assumption. It held; the spec records the results and the cost in section 3. The experiment also built `everyRow()` (section 5), because the compile error for a write with no filter names it, so it ships here instead of in slice 2.

- **Covers:** spec sections 1, 2, 3 and 5 for SQL, pgvector's `_nearest`, SQL prepared parameters. ADR 175, 259, 265, 272 and 299 with its index entries, the README, the error reference, `queries-postgres.md`.
- **Acceptance criteria:** 1 (the SQL refusals of section 2), 2, 3, 4, 5, 8, and 9 for the SQL skill page.
- **Validation:** the touched test files of `sql-orm-client`, the SQL runtime and pgvector; type-check of those packages, the PostgreSQL facade and the demo; lint; `lint:ratchets` and `check:upgrade-coverage`.
- **Pull request:** prisma/orm#31494, which holds the design.

## Slice 2. SQL: writes need a condition

- **Covers:** spec section 4 for SQL, nested writes, Better Auth. ADR 265, the README, the error reference, `queries-postgres.md`, `debug.md`, the rc.17 to rc.18 instruction.
- **Acceptance criteria:** 1 (section 4), 6 and 7 for SQL.
- **Validation:** as slice 1, plus the Better Auth tests and `methods-updateManyAndReturn.test.ts`.

## Slice 3. MongoDB

- **Covers:** every section for MongoDB, including `with`, prepared parameters and the shared match-all filter; `queries-mongo.md`.
- **Acceptance criteria:** 1, 4, 5, 6 and 9 for MongoDB.

## After the slices

- Manual QA against a real PostgreSQL and MongoDB database, then close-out.
- The public documentation in prisma/web: the side-by-side table. Goes to the session that owns the Prisma 8 documentation there.
- A ticket for comparisons with `undefined` in the MongoDB query builder, due before MongoDB is generally available.
- The GA plan's coordinator (ophelia-17) is told when each slice merges.
