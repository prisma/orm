---
type: Position
description: "If a query fails in MongoDB, the application may get the error of MongoDB's own library, such as a `MongoServerError`."
---

# Scope

Applications on MongoDB, for which `SqlQueryError` and `SqlConnectionError` don't exist. A command reports such a failure as an error with a code (POS-88397)

# Presented in

* [Errors](../../design/subjects/errors.md)
