---
type: Position
description: "`db sign` must never record a data invariant."
x-follows-from: [ASM-897461, POS-342409]
---

# Scope

Every contract space, on every target. An invariant records that a migration ran, and `db sign` runs none. It keeps those that the signature has already, and refuses the space of an extension whose `head` ref requires others

# Presented in

* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
