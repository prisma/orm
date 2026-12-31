---
type: Position
description: "The runtime must only bring queries, transactions and prepared statements to the database and their results back, and leave everything else that an application wants to middleware."
x-serves: [PRI-852760]
---

# Scope

Every runtime. A log of slow queries and a cache are examples of what is left to middleware. On SQL databases, the runtime also compares the contract signature and checks the capabilities of the connection, and warns

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
