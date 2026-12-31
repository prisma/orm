---
type: Position
description: "An application with the extension for Supabase must connect directly or through Supabase's session pooler, and never through its transaction pooler."
x-follows-from: [POS-15984, POS-407759]
---

# Scope

The extension for Supabase, because it sets the role and the claims for the whole connection. The transaction pooler has port 6543

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
