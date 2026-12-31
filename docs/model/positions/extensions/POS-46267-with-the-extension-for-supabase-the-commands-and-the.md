---
type: Position
description: "With the extension for Supabase, the commands and the application should connect as the role `postgres`, and never as the role `prisma` from Supabase's guide for Prisma."
---

# Scope

Applications with the extension for Supabase. The role `prisma` has no access to the schema `auth` and can't switch to `anon`, `authenticated` or `service_role`, so no client for a role works with it. An application on Supabase without the extension can use it

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
