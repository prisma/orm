---
type: Position
description: "The client that an extension gives to an application must have no way to a connection that the extension hasn't prepared."
---

# Scope

Extensions that set a user, a role or the like on a connection, because a query without it can return the rows of others, and no error tells anybody. The runtime's own `connection()` and `execute()` are such a way, so the application never gets the runtime itself. The exception is a client that sets nothing on purpose, as the one for Supabase's own tables (POS-13756)

# Presented in

* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
