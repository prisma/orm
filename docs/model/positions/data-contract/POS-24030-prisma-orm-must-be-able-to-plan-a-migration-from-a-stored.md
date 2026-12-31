---
type: Position
description: "Prisma ORM must be able to plan a migration from a stored contract that breaks a rule which was added later."
---

# Scope

Contracts that an earlier release from 8.0.0 on has written. Only their format version, their storage hash and their structure are checked. A client for a SQL database refuses such a contract, while one for MongoDB still runs a contract that 8.0.1 wrote

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
