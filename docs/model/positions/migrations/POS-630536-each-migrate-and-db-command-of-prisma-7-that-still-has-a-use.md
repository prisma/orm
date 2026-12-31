---
type: Position
description: "Each `migrate` and `db` command of Prisma 7 that still has a use is replaced by other commands of Prisma ORM, and none of these empties a database."
x-follows-from: [POS-37063, POS-92159]
---

# Scope

`migrate dev`: `contract emit`, `migration plan`, `node …/migration.ts` and, after the review, `db migrate`. `migrate deploy`: `db migrate`. `migrate status`: `migration status`. `migrate diff`: `db update --dry-run`, or `migration plan` for a migration. `migrate resolve`: `db sign <migration>`, which signs only if the database satisfies the contract at its end, runs none of its data changes (POS-89728), and is refused where only migrations are allowed (POS-86008). `migrate reset`: `db update`, or `db migrate` where only migrations are allowed. `db push`: `db update`, or `db init` for a new database. `db pull`: `contract infer`, on PostgreSQL. Nothing takes the place of `db seed` and `db execute` (POS-41067)

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
