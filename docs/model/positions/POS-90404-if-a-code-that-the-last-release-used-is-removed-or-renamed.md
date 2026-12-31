---
type: Position
description: "If a code that the last release used is removed or renamed, there must be a record with the reason and the code that replaces it, and CI must fail without it."
x-follows-from: [POS-36023]
---

# Scope

Every published code of Prisma ORM. The record is in `packages/9-public/removed-error-codes.json`. If no code replaces it, the record says so. The record doesn't make the change allowed: what is Generally Available may lose or rename a code only in a new major version

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
