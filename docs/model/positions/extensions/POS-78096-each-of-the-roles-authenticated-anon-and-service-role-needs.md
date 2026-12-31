---
type: Position
description: "Each of the roles `authenticated`, `anon` and `service_role` needs to have been granted access to a table before it can query it."
---

# Scope

Supabase, for every table. `service_role` bypasses the policies for row-level security, and not this

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
