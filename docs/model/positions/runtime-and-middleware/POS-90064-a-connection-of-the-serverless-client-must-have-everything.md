---
type: Position
description: "A connection of the serverless client must have everything that the client made by `postgres()` has, except `connect`."
---

# Scope

PostgreSQL. Code that was written for `db` of the one then also works with the other, if it sends every query in a transaction through `tx`, ends a loop over rows before the next query if `cursor` is set, and awaits every query before the connection is closed. A function for both types its parameter as `PostgresServerlessConnection<Contract>`, because `PostgresClient<Contract>` refuses a connection

# Presented in

* [Glossary](../../../design/glossary.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
