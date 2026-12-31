---
type: Position
description: "`db.close()` must wait for the queries, transactions and calls of the ORM client that have started."
---

# Scope

Every client on a SQL database. The client also waits until every activity that a package has started is ended, and until every connection that somebody holds is given back, so it can wait forever. It doesn't wait for a held connection from a pool that the application has passed

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
