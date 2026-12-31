---
type: Position
description: "The rules by which the hashes of a contract are computed must not change within a major version."
x-follows-from: [POS-23355, POS-89381]
---

# Scope

Every contract, also in families and targets that others build. Otherwise a contract that nobody has changed would match no signature and no migration after an upgrade

# Presented in

* [Glossary](../../design/glossary.md)
* [Data contract](../../design/subjects/data-contract.md)
* [Adding a database](../../design/subjects/databases/adding-a-database.md)
