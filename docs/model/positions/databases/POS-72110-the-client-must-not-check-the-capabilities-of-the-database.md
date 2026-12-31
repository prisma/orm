---
type: Position
description: "The client must not check the capabilities of the database."
x-follows-from: [ASM-862423, POS-24456]
---

# Scope

Every client on a SQL database. The contract signature says that a command has checked them

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
