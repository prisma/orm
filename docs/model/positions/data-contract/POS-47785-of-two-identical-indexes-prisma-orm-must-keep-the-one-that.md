---
type: Position
description: "Of two identical indexes, Prisma ORM must keep the one that the author has named, or the first if neither has a name."
x-follows-from: [POS-73440]
---

# Scope

SQL databases. If both are named, both are kept with a warning if the names are exact (`map:`), and refused if they are prefixes (`name:`). Nothing is left out if the source is the schema of an earlier Prisma version

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
