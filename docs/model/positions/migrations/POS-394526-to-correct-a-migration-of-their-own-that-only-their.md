---
type: Position
description: "To correct a migration of their own that only their development database has run, authors have to change `migration.ts` and run it if the contract stays the same, and to delete the migration and plan it again if the contract changes."
x-follows-from: [POS-109259, POS-313866]
---

# Scope

Every target. Before deleting it, the author copies the SQL that was written by hand, and puts the ref back if the migration was planned with `--advance-ref`. Afterwards, `db update` brings the development database along. Rows that a wrong query has changed there stay as they are

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
