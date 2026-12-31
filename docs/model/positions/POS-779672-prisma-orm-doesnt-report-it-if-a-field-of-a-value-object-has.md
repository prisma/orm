---
type: Position
description: "Prisma ORM doesn't report it if a field of a value object has another name in the contract than in the JSON of a record: the query succeeds, and the application gets the value object without this field."
x-follows-from: [POS-14904]
---

# Scope

SQL databases, where a value object is JSON in one column. This happens if a new version is deployed without its migration. Writing a value object can fail, on PostgreSQL at the check constraint (POS-43202). A team finds the difference with `db verify` in the deploy (POS-42937)

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
