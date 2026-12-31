---
type: Position
description: "The role with which the application logs in may be used for the application's queries only in one place, for Supabase's own tables."
---

# Scope

The extension for Supabase: `db.asServiceRole().supabase`. The runtime itself also reads the contract signature with this role, before a client for a role takes its connection. This is acceptable only because the client can be reached only from the one for trusted code, which bypasses row-level security anyway (POS-14302)

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
