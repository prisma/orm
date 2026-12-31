---
type: Position
description: "An object in the database that a contract lists must have one of four control policies: `managed`, `tolerated`, `external` or `observed`, and `managed` if neither the object nor the contract states one."
---

# Scope

Every table, collection and other stored object. A role of PostgreSQL always has `external`. If the default of the contract is `external`, no object can have another one. A later release may add a value, but no target or extension can.

# Presented in

* [Glossary](../../design/glossary.md)
