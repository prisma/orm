---
type: Position
description: "A command must report a failure of the database or the network as an error with a code of Prisma ORM."
---

# Scope

Every command, with two exceptions: `orm init --probe-db` only warns if the check of the server fails, unless `--strict-probe` is passed, and a failure to send a telemetry report stays invisible. In the application, a query that fails in a SQL database throws a `SqlQueryError` or a `SqlConnectionError`, with these exceptions, which are errors with a code: a commit or rollback that fails, a query that exceeds the time limit of `pg`, a prepared statement on PostgreSQL that fails again after it was prepared anew, and a serverless client that can't connect

# Presented in

* [Errors](../../../design/subjects/errors.md)
