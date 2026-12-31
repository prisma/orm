---
type: Position
description: "If the code that reads a stored file works with classes, the JSON and the classes must have the same form."
x-follows-from: [POS-44222]
---

# Scope

The contract, and the commands for MongoDB in `ops.json`. In a contract, a target may add fields that it needs only while it works with the contract, and the code that writes the file leaves them out. In a command for MongoDB, values such as a date or an `ObjectId` stand in the file as Extended JSON

# Presented in

* [Glossary](../../../design/glossary.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
