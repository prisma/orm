---
type: Position
description: "A postcheck must compare the structure that the database reports, and never the text of an expression that the database prints in a form of its own."
---

# Scope

Every postcheck, with two exceptions. The type of a PostgreSQL column is compared as the database prints it, because the plan predicts this text. On SQLite, a default and the stored `CREATE TABLE` are compared as text, because SQLite keeps them as they were written

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
