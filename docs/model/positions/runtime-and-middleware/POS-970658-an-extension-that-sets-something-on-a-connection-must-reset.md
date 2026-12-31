---
type: Position
description: "An extension that sets something on a connection must reset it before giving the connection back to the pool, and destroy the connection if this fails."
x-follows-from: [POS-13064]
---

# Scope

Extensions that extend the runtime of a SQL database, because the next request would otherwise run with the settings of the last one. On PostgreSQL, `RESET ALL` leaves a role as it is, so an extension that has set one also sends `RESET ROLE`. The extension for Supabase does it for every connection on which it has set a role

# Presented in

* [Glossary](../../../design/glossary.md)
* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
