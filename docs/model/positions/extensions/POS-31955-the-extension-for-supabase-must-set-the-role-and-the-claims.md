---
type: Position
description: "The extension for Supabase must set the role and the claims on a connection before it runs a query there."
x-follows-from: [POS-13064]
---

# Scope

Every query for a user, for visitors who haven't signed in, or for `service_role`. The separate client for Supabase's own tables, `db.asServiceRole().supabase`, sets none

# Presented in

* [Glossary](../../../design/glossary.md)
* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
