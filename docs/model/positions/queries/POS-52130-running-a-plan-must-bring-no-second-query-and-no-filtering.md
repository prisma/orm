---
type: Position
description: "Running a plan must bring no second query and no filtering, sorting or paging in the application."
---

# Scope

Every plan. The exception is a middleware that replaces the plan with another one. A call of the ORM client can run several plans and put their results together

# Presented in

* [Queries](../../../design/subjects/queries.md)
