---
type: Position
description: "If a middleware throws in `activityEnded` of a statement whose reading the application has stopped, the caller must get the error."
x-follows-from: [POS-39195]
---

# Scope

Every query on every database. If an error of the application has ended the loop, the caller gets this error instead. If closing the rows has failed, too, the statement has failed, and the error of the middleware is only logged

# Presented in

* [Glossary](../../../design/glossary.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
