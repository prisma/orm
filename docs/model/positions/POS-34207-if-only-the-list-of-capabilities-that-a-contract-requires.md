---
type: Position
description: "If only the list of capabilities that a contract requires has changed, `db sign` must record the hash of the new list in the signature, without a migration and without any DDL."
---

# Scope

Every SQL database whose change policy permits `reconcile`, after a check that it provides the capabilities. If the policy permits only migrations, the next migration records the hash (POS-226788)

# Presented in

* [Glossary](../../design/glossary.md)
* [Data contract](../../design/subjects/data-contract.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
