---
type: Position
description: "The outcome of an activity must follow what the database has reported, and not an error that a hook throws in `activityEnded`."
---

# Scope

Every activity on every database. A statement that a hook stops before it is sent has failed: outside of a transaction, its outcome is unknown, and so is that of a transaction that commits after it

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
