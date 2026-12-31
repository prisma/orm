---
type: Position
description: "The ORM client must write an order by a relation as a subquery in `ORDER BY`, and never as a join."
x-follows-from: [POS-68864]
---

# Scope

Every order by a relation on SQL databases, such as the number of a user's posts. A join could return a record several times, and a limit would then count wrongly

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
