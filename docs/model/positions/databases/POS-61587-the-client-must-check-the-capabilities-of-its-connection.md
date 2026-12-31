---
type: Position
description: "The client must check the capabilities of its connection against the contract: if one is missing, creating the client is a type error, and at run time it logs a warning."
x-serves: [PRI-272052]
---

# Scope

Keys that begin with `conn.`, on SQL databases, when the client is first used. The type error needs TypeScript to know the type of the contract. The application can turn the warning off with `verifyContractSignature: false`, which also turns off the comparison of the contract signature (POS-35519)

# Presented in

* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Databases](../../../design/subjects/databases.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
