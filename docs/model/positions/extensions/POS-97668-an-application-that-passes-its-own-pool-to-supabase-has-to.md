---
type: Position
description: "An application that passes its own pool to `supabase()` has to reset the settings that its own code has made on a connection, such as a role, before it gives the connection back."
x-follows-from: [POS-13756]
---

# Scope

The extension for Supabase. The client for Supabase's own tables, `db.asServiceRole().supabase`, sets no role and would otherwise run with these settings

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
