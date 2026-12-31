---
type: Position
description: "A table or an enum type of Supabase that is missing or differs from the extension's contract must only be a warning."
x-follows-from: [POS-89758]
---

# Scope

`db verify` and `db sign`, for the schemas `auth` and `storage`, because Supabase owns them and changes them. This includes columns, indexes and constraints. What the extension's contract doesn't have there, such as a new table or the application's own policy on `storage.objects`, is reported only with `--strict`, and as a warning. Supabase's other schemas are never reported. The exception is a foreign key of the application to such a table: if the key or its table is gone, both commands fail (POS-88267), unless the application's own table has the control policy `observed`. A missing role is an error, too. A query that uses what has changed can still fail

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
