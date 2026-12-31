---
type: Position
description: "Prisma ORM must pass on the number of changed rows as the database reports it, and not turn the definitions of the databases into one."
---

# Scope

Every `execute`, and every method of the ORM client that returns a number of changed rows. PostgreSQL counts every row that an `UPDATE` has matched, and so do MySQL and MariaDB, because the driver sets their library to do so. MongoDB counts only those that it has really changed

# Presented in

* [Queries](../../../design/subjects/queries.md)
