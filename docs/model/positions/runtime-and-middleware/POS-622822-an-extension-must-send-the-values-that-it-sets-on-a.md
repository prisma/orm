---
type: Position
description: "An extension must send the values that it sets on a connection as parameters, and never put them into the text of the statement."
---

# Scope

Extensions that extend the runtime of a SQL database, because a user's name or id comes from outside and could change the statement as text (SQL injection). PostgreSQL takes no parameter in `SET role = …`, but does in `SELECT set_config($1, $2, false)`

# Presented in

* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
