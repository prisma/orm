---
type: Position
description: "Prisma ORM must derive a validator from the contract for each collection that it manages, and migrations must keep it up to date."
---

# Scope

Collections on MongoDB whose control policy is `managed`, so that programs without Prisma ORM are checked, too. A contract that is read from a Prisma 6 schema gets none. If a field of a collection that gets one has a stored name by which Extended JSON marks a BSON value, such as `$date`, `migration plan`, `db init` and `db update` stop with an error when they would have to write the validator (POS-11782)

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
