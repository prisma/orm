---
type: Position
description: "`asUser` must check the token before it takes a connection, and refuse one that has expired or wasn't signed with the right key."
---

# Scope

The extension for Supabase. The keys come from the address given as `jwksUrl` or from a secret, given as `jwtSecret`. The application must give exactly one of the two, and both or neither is an error

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
