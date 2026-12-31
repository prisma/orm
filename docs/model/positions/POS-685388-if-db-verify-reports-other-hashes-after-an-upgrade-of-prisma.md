---
type: Position
description: "If `db verify` reports other hashes after an upgrade of Prisma ORM, the team has to follow the instructions for this upgrade."
x-follows-from: [POS-72825]
---

# Scope

Every target. The new release then computes the hashes in another way, so neither the database nor the contract has changed. Within a major version, the rules stay the same (POS-72825)

# Presented in

* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
