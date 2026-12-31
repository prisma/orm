---
type: Position
description: "A team must not take a success of `db verify` as a statement about something that a contract can't list, such as a function in the database."
x-follows-from: [ASM-123227, POS-60521]
---

# Scope

Every target. Other examples are triggers. A migration can record that it has created such a thing with a data invariant (POS-54113)

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
