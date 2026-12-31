---
type: Position
description: "If the models name a type or a model of an extension that the config doesn't name, `contract emit` must fail, name the extension and say what to do."
x-follows-from: [POS-74716]
---

# Scope

Names with the extension in front, such as `pgvector.Vector(1536)` or `supabase:auth.AuthUser`. A kind of index has no such prefix, and is refused as unknown. A PostgreSQL extension that a Prisma 7 schema lists needs no extension of Prisma ORM, unless a column is to have its type

# Presented in

* [Extensions](../../design/subjects/extensions.md)
