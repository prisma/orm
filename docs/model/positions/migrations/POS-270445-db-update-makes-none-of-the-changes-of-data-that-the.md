---
type: Position
description: "`db update` makes none of the changes of data that the migrations of a project contain, so whoever uses it has to make those that the database needs in another way."
x-follows-from: [POS-40320]
---

# Scope

The application's contract space, on every target, also if the schema is right afterwards. If a wrong conversion has already changed the rows of a shared database, a new migration has to correct them

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
