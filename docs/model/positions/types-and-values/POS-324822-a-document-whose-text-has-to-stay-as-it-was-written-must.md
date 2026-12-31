---
type: Position
description: "A document whose text has to stay as it was written must have the type `Json` on PostgreSQL, and not `Json(storage: jsonb)`."
x-follows-from: [POS-20206]
---

# Scope

PostgreSQL, because a `jsonb` column loses the spaces and the order of the keys, and of two equal keys keeps only the last. A `json` column can't be compared, indexed or made unique

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
