---
type: Position
description: "After `contract infer`, the team has to look through the contract source, emit the contract, and sign the database with `db sign`, or plan and run a migration if the project has migrations already."
x-follows-from: [POS-355166, POS-672426]
---

# Scope

PostgreSQL. The command only writes the contract source. From then on, this source is changed like any other

# Presented in

* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
