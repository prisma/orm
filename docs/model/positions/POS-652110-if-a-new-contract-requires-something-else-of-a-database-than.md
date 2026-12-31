---
type: Position
description: "If a new contract requires something else of a database than the one before, the database has to be signed again."
x-follows-from: [POS-23355]
---

# Scope

Every change of the section `storage` or of the list of required capabilities. A change that alters neither needs no new signature.

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Capabilities](../../design/subjects/databases/capabilities.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
