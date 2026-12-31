---
type: Position
description: "A foreign key must name the index, the primary key or the unique constraint that serves it, and an index must stand in the contract as an entry with a name of its own."
x-follows-from: [POS-58799]
---

# Scope

Every foreign key on a SQL database. There is no entry such as `index: true` at the foreign key. An index or key serves the foreign key only if its first columns are those of the foreign key. The reference is missing if the author has declined the index, or if the schema of an earlier Prisma version has nothing that serves the foreign key

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
