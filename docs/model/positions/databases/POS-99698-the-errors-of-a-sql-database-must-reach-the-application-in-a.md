---
type: Position
description: "The errors of a SQL database must reach the application in a form that is common to all SQL databases."
---

# Scope

Every SQL database: a query that fails there throws a `SqlQueryError` or a `SqlConnectionError`. An application on MongoDB doesn't get these two. Some failures have an error with a code instead, such as a commit that fails (POS-62641), a query that takes longer than the limit set for `pg` (POS-25978), and a serverless client that can't open its connection (POS-43274). POS-88397 names them all

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Errors](../../../design/subjects/errors.md)
* [Writing an error or a warning](../../../design/subjects/errors/writing-errors.md)
