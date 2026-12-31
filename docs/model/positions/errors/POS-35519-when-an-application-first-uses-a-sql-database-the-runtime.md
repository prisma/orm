---
type: Position
description: "When an application first uses a SQL database, the runtime must compare the contract signature with its own contract, and only warn if they differ."
x-follows-from: [POS-20659]
---

# Scope

Every client on a SQL database, unless the application turns it off with `verifyContractSignature: false`

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
