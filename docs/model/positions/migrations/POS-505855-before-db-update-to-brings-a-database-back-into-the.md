---
type: Position
description: "Before `db update --to` brings a database back into the migration graph, the team has to find out for each change of data that it passes over whether the database has had it, and make by hand what is missing and needed."
x-follows-from: [POS-270445]
---

# Scope

Every target. The team first runs `db update --to` with `--dry-run` and reads every operation, above all what is dropped. This has to happen before `db update` drops the old columns. A conversion that is made twice spoils the data

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
