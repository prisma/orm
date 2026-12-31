---
type: Position
description: "The client for Supabase's own tables must set no role, and run as the role with which the application has logged in."
x-follows-from: [POS-44128, POS-644333]
---

# Scope

`db.asServiceRole().supabase`, because `service_role` may not read the tables for signing in. If the application logs in with a role of its own, the client has only the rights of this role: without rights on a table, the read fails, and if the role doesn't bypass row-level security, a read can return fewer rows without an error

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
