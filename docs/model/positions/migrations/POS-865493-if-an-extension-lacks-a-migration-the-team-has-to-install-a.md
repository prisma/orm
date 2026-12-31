---
type: Position
description: "If an extension lacks a migration, the team has to install a version of the extension that has it, and can not plan it itself."
x-follows-from: [POS-73054]
---

# Scope

Every extension with a contract of its own. Either no migration leads from the contract in its signature to its newest one, or none provides a data invariant that this requires, or none creates a table that Prisma ORM has to create

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
