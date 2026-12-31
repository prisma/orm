---
type: Position
description: "The ORM client and the query builder must reach Supabase's own tables only through a separate client, `db.asServiceRole().supabase`."
x-follows-from: [POS-60586]
---

# Scope

The extension for Supabase. The clients for a user and for visitors who haven't signed in must not have it, because whoever can read these tables usually sees the data of all users. If the application refers to such a table with a foreign key, its own queries can't follow it

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
