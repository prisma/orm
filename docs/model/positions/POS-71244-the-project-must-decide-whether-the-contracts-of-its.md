---
type: Position
description: "The project must decide whether the contracts of its migrations are stored in the database."
---

# Scope

Every target that can store them, such as PostgreSQL. They are stored unless the config says `db.ledgerContracts: false`. With `true`, the project insists on it (POS-26110)

# Presented in

* [Glossary](../../design/glossary.md)
* [Running a migration](../../design/subjects/migrations/running.md)
