---
type: Position
description: "What an extension sets on a connection for queries, such as a role and the claims, must belong to the connection, and not to the single call."
---

# Scope

Extensions that extend the runtime of a SQL database, such as the one for Supabase, because a call that reaches the connection in another way would lack it. The ORM client, for example, takes connections by itself, and can send several statements for one call

# Presented in

* [The extension for Supabase](../../design/subjects/extensions/supabase.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
