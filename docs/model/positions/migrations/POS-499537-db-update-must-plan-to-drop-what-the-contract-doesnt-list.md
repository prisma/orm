---
type: Position
description: "`db update` must plan to drop what the contract doesn't list, also a table that somebody has created by hand."
x-follows-from: [POS-40320]
---

# Scope

The application's contract space, on every target, although such a table is no difference for `db verify` (POS-60521). Exceptions are the tables of the extensions that the project uses and of Prisma ORM itself, objects that the control policy says somebody else manages, and on PostgreSQL whatever is in a schema that neither the present contract nor the one in the signature lists, and tables that an extension of the database has created. The data protection policy decides whether the command asks before a loss, doesn't ask, or refuses

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
