---
type: Position
description: "Before a statement is sent, Prisma ORM must check the values in it that TypeScript couldn't check, such as a filter value that is `undefined`."
---

# Scope

The ORM client on every database, for a filter value that is `undefined`. A parameter of a prepared statement that is `undefined` is refused everywhere, also in the query builders. The query builder for MongoDB doesn't refuse any other comparison with `undefined` yet, but must do so before MongoDB is Generally Available. For the query builder for SQL databases, this isn't decided. A value that its type can't represent exactly is refused on every database if its codec checks this. What only the database can know, such as whether an email address is taken, shows when the statement runs, and so does a wrong name in raw SQL

# Presented in

* [Errors](../../../design/subjects/errors.md)
