---
type: Position
description: "The runtime must have at most one statement sent for a plan, and none if a middleware has answered it."
---

# Scope

Every plan on every database. What is sent for other purposes doesn't count: a check whether a connection is alive, a `COMMIT`, or the reading of the contract signature. There are two exceptions. A driver for a SQL database can send a prepared statement a second time if the database no longer has it or its plan is out of date. MongoDB's driver can send a retryable read or write again
