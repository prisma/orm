---
type: Position
description: "If one of Supabase's roles is missing in the database, `db verify` and `db sign` must fail."
x-follows-from: [POS-89758]
---

# Scope

The roles `anon`, `authenticated` and `service_role`, in the contract of the extension for Supabase. `db sign` then doesn't sign this contract. It still signs the application's if the database satisfies that one, but fails all the same

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
