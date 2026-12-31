---
type: Position
description: "The work of `migrate` and `db` commands of Prisma 7 is done by other commands in Prisma ORM, which the Scope lists, and none of them empties a database."
x-follows-from: [POS-37063, POS-92159]
---

# Scope

`migrate dev`: `contract emit`, `migration plan`, `node …/migration.ts` and, after the review, `db migrate`. `migrate deploy`: `db migrate`. `migrate status`: `migration status`. `migrate diff`: `db update --dry-run`, or `migration plan` for a migration. `migrate resolve`: `db sign <migration>`, which signs only if the database satisfies the contract at its end. `migrate reset`: `db update`, or `db migrate` where only migrations are allowed. `db push`: `db update`, or `db init` for a new database. `db pull`: `contract infer`, on PostgreSQL. Nothing takes the place of `db seed` and `db execute` (POS-41067)

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
