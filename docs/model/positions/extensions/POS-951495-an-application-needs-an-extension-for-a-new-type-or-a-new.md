---
type: Position
description: "An application needs an extension for a new type or a new kind of index or database object in the contract, for a function that every field of a type has, or for tables that come with a package."
---

# Scope

Applications on SQL databases. An extension can also bring methods worked out from a model (POS-51602), operations for a migration (POS-28812) and functions that generate values (POS-44014). For a piece of SQL that is needed in many places, a function in the application's own code is enough, for a query with a name a method of its own on the model, and for something that happens with every query, middleware

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
