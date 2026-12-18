---
changes:
  - id: supabase-admin-root-login-role
    summary: |
      `db.asServiceRole().supabase` from `@prisma/orm-extension-supabase/runtime` now runs its queries as the role in the client's connection string, not as `service_role`. On a Supabase project that role is `postgres`, which can read the `auth` tables, so admin reads of `auth.*` work with no grants. Grants to `service_role` on `auth` tables, added only for these reads, are no longer needed.
    detection:
      glob: "**/*.{sql,ts,mts,cts,js,mjs,cjs}"
      matches:
        - 'ON\s+(TABLE\s+)?auth\.\w+\s+TO\s+service_role'
---

## `supabase-admin-root-login-role`

No code change is required. Queries through `db.asServiceRole().supabase` (its `sql`, `orm`, `query` and `execute`) now run as the role the client logs in as, without switching to `service_role`. The rest of the `asServiceRole()` client still runs as `service_role`.

For every file matched by `detection` that grants `service_role` privileges on an `auth` table only so that `.supabase` could read it, tell the user the grant is no longer needed, and leave it in place unless they ask to remove it.

If the application's `DATABASE_URL` logs in as a role other than `postgres` (for example a role created for Prisma), `.supabase` reads of `auth.*` now fail with `permission denied for table …`, because Supabase gives such a role no access to `auth`. Tell the user that `.supabase` needs the project's `postgres` connection string to read `auth.*`.
