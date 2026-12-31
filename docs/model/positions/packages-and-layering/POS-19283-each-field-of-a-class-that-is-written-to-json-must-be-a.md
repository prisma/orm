---
type: Position
description: "Each field of a class that is written to JSON must be a plain value that JSON can express, and must not change."
x-follows-from: [POS-73219]
---

# Scope

The contract, and the commands for MongoDB in `ops.json`. A command for MongoDB can also contain values such as a date or an `ObjectId`, which stand in the file as Extended JSON. A `Map`, a `Set` or a `Date` in such a field gives no error, but is read back as something else

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
