---
type: Position
description: "The methods of an application's own class for a model must stay available after `where`, `orderBy`, `limit` and `include`."
---

# Scope

Collections in the ORM client on SQL databases, as long as the rows are still those of the model. After `select`, the methods are gone, and so they are on a variant of the model. Inside an `include`, TypeScript doesn't know them. There, a function given to `with` does the same

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
