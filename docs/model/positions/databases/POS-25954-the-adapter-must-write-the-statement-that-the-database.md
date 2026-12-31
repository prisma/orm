---
type: Position
description: "The adapter must write the statement that the database receives, and what builds the plan must leave this to the adapter."
x-serves: [PRI-831913]
x-follows-from: [POS-90169]
---

# Scope

Every plan, from the ORM client, the query builder or a way to write queries that a package adds. The statement is SQL text on SQL databases, and a command on MongoDB. In raw SQL, and in a raw command on MongoDB, the user writes it

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Databases](../../../design/subjects/databases.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
* [Queries](../../../design/subjects/queries.md)
* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
