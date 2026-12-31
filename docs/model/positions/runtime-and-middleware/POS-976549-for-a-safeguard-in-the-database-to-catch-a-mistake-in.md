---
type: Position
description: "For a safeguard in the database to catch a mistake in middleware, the application has to tell the database for which tenant each query runs."
x-follows-from: [POS-35400]
---

# Scope

Applications on a SQL database whose policies depend on the tenant, such as row-level security. It protects only what the database answers, because nothing is checked there if a middleware answers the query

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
