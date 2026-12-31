---
type: Position
description: "A connection must be understood as the whole way to the database, a pooler in between included."
---

# Scope

Capabilities that begin with `conn.`. Where a pooler allows only single statements, there are no interactive transactions, whatever the driver can do. Where it keeps one connection for a client as long as its transaction lasts, the driver's list is right

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
