---
type: Position
description: "If a middleware throws in `activityEnded` of an activity that has failed, or of a transaction that was rolled back because its function has thrown, its error must only be logged, and the caller must get the original error."
x-follows-from: [POS-39195]
---

# Scope

Every activity on every database, and savepoints as well as transactions. If somebody calls `rollback()` by hand and it succeeds, there is no original error, and the call fails with the hook's error

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
