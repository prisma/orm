---
type: Position
description: "An error for something that was to be expected must have a code, so that nobody takes it for a bug."
---

# Scope

Every error that Prisma ORM writes for a mistake or a failure that it has found itself. The errors of a SQL database, `SqlQueryError` and `SqlConnectionError`, are recognized by their kind and not by a code, and on MongoDB, a query can fail with an error of MongoDB's own library (POS-897967). `TypeError` and `RangeError` are allowed for what they mean in JavaScript

# Presented in

* [Errors](../../design/subjects/errors.md)
* [The fields of an error](../../design/subjects/errors/fields.md)
