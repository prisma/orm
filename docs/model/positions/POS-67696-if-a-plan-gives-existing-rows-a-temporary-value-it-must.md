---
type: Position
description: "If a plan gives existing rows a temporary value, it must report the value."
x-serves: [PRI-318604]
---

# Scope

A new required field of a model without a default in the contract, on PostgreSQL, SQLite and MongoDB. On PostgreSQL and SQLite, there is no temporary value if the type has no safe one, or if the field is unique, part of a primary or foreign key, an enum, or the discriminator of a model with variants, and the migration then runs only while the table is empty. A field of a variant that shares the table of its base gets none either: on PostgreSQL, the run stops if this variant has rows, and on SQLite, nothing checks it. On MongoDB, there is none if the type has none, as for a single enum value, or if a unique index covers the field. The command then warns with `MIGRATION.REQUIRED_FIELD_NOT_FILLED`, and the run stops only if documents that lack the field don't fit the new validator or a unique index. The discriminator of a model with variants gets neither a value nor this warning there, because no temporary value names a variant. If the plan removes an old discriminator that holds the variants, it is refused, and names the `--rename` that keeps them. An optional field of a model that becomes required gets none either. In `migration plan`, `--backfill` lets the user choose the value. For a field of a value object, POS-94698 says when it gets one

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
