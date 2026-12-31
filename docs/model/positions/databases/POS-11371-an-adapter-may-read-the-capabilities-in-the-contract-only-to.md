---
type: Position
description: "An adapter may read the capabilities in the contract only to refuse a plan that the contract doesn't allow, and must not choose by them."
x-follows-from: [POS-16049]
---

# Scope

Every adapter. What a query needs was chosen when the plan was built. PostgreSQL's adapter refuses row locks in this way

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
