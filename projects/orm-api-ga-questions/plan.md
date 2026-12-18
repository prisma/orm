# Plan

One slice per change, one pull request each, built in this order. Slices 2 and 4 both change `upsert()`, so 4 starts after 2 merges.

| # | Slice | Status |
| --- | --- | --- |
| 1 | `db.fullJoin` and `db.rightJoin` capabilities gate `outerFullJoin()` and `outerRightJoin()` | Merged (#31496) |
| 2 | `conflictOn` names a unique key | Merged (#31498) |
| 3 | `db.runtime()` returns a queryable | Not started |
| 4 | A write honors the collection's `where()` | Built, in review (checked in the same transaction; see specs/writes-honor-where.md) |

## Slice notes

**1, `db.fullJoin`.** Grew to cover `db.rightJoin` and a SQLite 3.39 row (see the spec). Follow `db.lateral`: the capability key in the SQL family, the `GatedMethod` type and the runtime gate in the SQL builder, `db.fullJoin` in every row of `postgresCapabilitiesByVersion`, none in MySQL, MariaDB or SQLite 3.38. Adding a key changes every emitted PostgreSQL contract that spreads a version list, so emitted fixtures and examples are regenerated, and the profile hash changes, which the upgrade note says. The capability-list tests pin the new lists.

**2, `conflictOn`.** A type for "one complete unique key or the primary key" as a list of field names, used by `upsert()`, `createAll()` and `createAndCount()`. The runtime reads names directly; the cast in `upsert()` goes.

**3, `db.runtime()`.** Return type on the Postgres, MySQL, SQLite and Supabase clients becomes the existing queryable type (`RuntimeQueryable` or what the subsystem doc names), keeping `connection()`. Check first whether anything uses `runtime().telemetry()` or `runtime().prepare()`.

**4, `where()` honored.** The largest. Plan the statement shapes per target before building (PostgreSQL, SQLite, MySQL and MariaDB each need `INSERT … SELECT … WHERE`, and for `upsert` a conditional update). Extend `write-guards.ts` for the refused pagination parts.
