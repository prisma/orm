---
type: Position
description: "A contract for a SQL database must have a list of capabilities, and Prisma ORM must refuse one without it."
x-follows-from: [POS-60726]
---

# Scope

The packages for SQL databases, and a source that the config builds itself with `prismaContract` or `prisma7Contract`. There is no default. The exception is whoever calls the contract builders of the SQL family directly: the contract then requires nothing

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
