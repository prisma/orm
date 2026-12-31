---
type: Position
description: "The function that makes methods under `using` must go only by what the extension itself has brought into the contract, or by what every contract for this database has."
x-follows-from: [POS-74716]
---

# Scope

Every extension with such methods, because TypeScript would otherwise show them on clients that don't have the extension. If the methods make sense on only one database, their types must check for which database the contract is, because the types are known in the whole program. This isn't needed if they come only from fields with a codec of the extension itself, as for pgvector

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
