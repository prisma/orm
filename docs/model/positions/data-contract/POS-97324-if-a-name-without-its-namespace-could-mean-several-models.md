---
type: Position
description: "If a name without its namespace could mean several models, Prisma ORM must not choose one, but report an error."
---

# Scope

Every use of a model's name without its namespace outside a Prisma schema, for example in `--rename`. In a Prisma schema, the nearest declaration is meant. On PostgreSQL, a query always names the namespace

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
