---
type: Position
description: "If a middleware throws in `activityEnded` of an activity that has succeeded, the caller must get the error, and what the database has done stays as it is."
---

# Scope

Every activity, except a transaction or savepoint that was started with a function and rolled back: there, the hook's error is only logged, and the caller gets the original error. If somebody calls `rollback()` by hand, this call fails with the hook's error. Outside of a transaction, a write is stored all the same and is finalized as committed. Within one, the error makes the function throw, unless somebody catches it, and the transaction is then rolled back

# Presented in

* [Glossary](../../../design/glossary.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
