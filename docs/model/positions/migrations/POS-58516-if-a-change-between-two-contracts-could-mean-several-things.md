---
type: Position
description: "If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract."
x-follows-from: [ASM-901778, POS-58799]
x-serves: [PRI-318604]
---

# Scope

Every contract source, on every target. In a terminal, the command asks, and the answer counts like the flag. `db update` doesn't ask about a loss of data that the database permits (POS-53894), and then plans a drop and a create if no statement says otherwise. On MongoDB, a model that neither its name nor a statement pairs is taken for the one that had the same collection

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
