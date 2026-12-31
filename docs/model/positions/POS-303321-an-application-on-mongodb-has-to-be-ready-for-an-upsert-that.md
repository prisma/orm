---
type: Position
description: "An application on MongoDB has to be ready for an `upsert` that fails because the key is already taken, and to decide itself whether to repeat it."
x-follows-from: [POS-79672]
---

# Scope

`upsert` in the ORM client on MongoDB, if several calls insert the same new document at once

# Presented in

* [Queries on MongoDB](../../design/subjects/queries/mongodb.md)
