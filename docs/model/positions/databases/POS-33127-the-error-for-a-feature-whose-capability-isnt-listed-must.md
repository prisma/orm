---
type: Position
description: "The error for a feature whose capability isn't listed must name the key, which the author adds if the database and the connection provide it."
x-follows-from: [POS-35885]
---

# Scope

Every such error. The one exception is an index that is to place `NULL` values first or last on a database that can't store this: its error first advises to leave this out of the index

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Queries](../../../design/subjects/queries.md)
