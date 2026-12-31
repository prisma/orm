---
type: Position
description: "The application must choose a role before it can query: what `supabase()` creates has no methods for queries, and `asUser`, `asAnon` and `asServiceRole` each give a client that has them."
---

# Scope

The extension for Supabase. If it fell back to the role with which the application logs in, it could silently bypass row-level security, as the role `postgres` does

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
