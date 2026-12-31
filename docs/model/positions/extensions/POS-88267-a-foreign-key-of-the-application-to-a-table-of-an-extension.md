---
type: Position
description: "A foreign key of the application to a table of an extension must be checked with the application's contract, and be an error if the key or the table to which it refers is gone."
x-follows-from: [POS-35131]
---

# Scope

`db verify` and `db sign`, for example for a foreign key to Supabase's `auth.users`. If the application's own table has the control policy `observed`, it is only a warning, as for any other foreign key

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
