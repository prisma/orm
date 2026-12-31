---
type: Position
description: "The ORM client must send nothing to the database until a terminal method is called."
x-follows-from: [POS-89530]
x-serves: [PRI-318604]
---

# Scope

Every query in the ORM client, on every database. Terminal methods are those that run the query, such as `all()` and `first()`

# Presented in

* [Glossary](../../../design/glossary.md)
* [Queries](../../../design/subjects/queries.md)
