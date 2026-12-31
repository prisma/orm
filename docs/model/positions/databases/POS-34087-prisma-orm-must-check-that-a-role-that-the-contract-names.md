---
type: Position
description: "Prisma ORM must check that a role that the contract names exists, and never create or change a role."
x-follows-from: [POS-34378]
---

# Scope

PostgreSQL. If the role is missing, `db verify` fails, also if the contract leaves the role to somebody else to manage. Other roles in the database are ignored

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Row-level security on PostgreSQL](../../../design/subjects/databases/row-level-security.md)
