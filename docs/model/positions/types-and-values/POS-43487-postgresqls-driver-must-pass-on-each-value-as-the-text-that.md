---
type: Position
description: "PostgreSQL's driver must pass on each value as the text that the server prints, or as bytes."
x-follows-from: [POS-87037]
---

# Scope

Every value in the result of an application's query on PostgreSQL. Bytes come only from columns of the type `bytea`. The driver with which the commands read the database's catalog is an exception

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
