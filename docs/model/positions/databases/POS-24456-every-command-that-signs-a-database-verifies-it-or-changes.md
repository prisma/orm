---
type: Position
description: "Every command that signs a database, verifies it or changes its schema for a contract must read the version of the database and check the capabilities that begin with `db.`."
x-serves: [PRI-272052]
---

# Scope

`db verify`, `db sign`, `db init`, `db update` and `db migrate`, on SQL databases. `db verify` fails if one is missing. `db migrate --dry-run` and `db verify --signature-only` don't check them. No setting turns the check off

# Presented in

* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
