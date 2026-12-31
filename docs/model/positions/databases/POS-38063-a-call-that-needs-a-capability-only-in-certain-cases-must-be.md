---
type: Position
description: "A call that needs a capability only in certain cases must be refused only in these cases."
x-follows-from: [POS-35885]
---

# Scope

Calls of the ORM client and the query builder on SQL databases, such as `upsert` without `db.insertOnConflictTarget`

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
