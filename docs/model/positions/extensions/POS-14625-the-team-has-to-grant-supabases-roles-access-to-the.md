---
type: Position
description: "The team has to grant Supabase's roles access to the application's tables itself, and should do so only for tables with row-level security."
x-follows-from: [POS-78096]
---

# Scope

Applications with the extension for Supabase, for `anon`, `authenticated` and `service_role`. Prisma ORM never plans such a grant. The team writes it in SQL: if `db migrate` changes the database, as a `rawSql` operation in the migration that creates the table. For a table that is already deployed, the team runs the SQL once in each database, and adds the operation to the next migration that changes the contract, not to one that has been applied, nor to one of its own. Until then, it also runs the SQL in each new database. In a namespace other than `public`, the roles also need access to the schema. Supabase's Data API uses the same roles, so access to a table without row-level security exposes all its rows

# Presented in

* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
