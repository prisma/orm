# @prisma/orm-extension-supabase

Supabase's own database schema, its platform roles, and a role-binding runtime for Prisma 8.

> **Maturity level: Early Access.** This package is published so that you can try it. It may have known failures, and any new version may change it. To move to a new release of it, you edit its line in your `package.json` by hand. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

```bash
pnpm add "@prisma/orm-extension-supabase@~8.0.1-ea.0"
```

The command is written for release 8.0. For a later release, such as 8.3, write `8.3.0` in place of `8.0.1`.

`pg` and `@types/pg` are peer dependencies, as they are of `@prisma/orm-postgres`: the `pg.Pool` an application passes to `supabase({ pg })` is the application's own.

## Entrypoints

| Namespace | Surface |
| --- | --- |
| `/pack` | the extension pack an application composes into `extensions: [...]` — pure, no runtime imports |
| `/runtime` | `supabase({...})`, whose `asUser(jwt)` / `asAnon()` / `asServiceRole()` bind the Postgres role and JWT claims per session |
| `/contract` | branded model handles (`AuthUser`, `AuthIdentity`, `AuthSession`, `StorageBucket`, `StorageObject`) for cross-space foreign keys from an application contract |

## Responsibilities

Ships a faithful contract of Supabase's `auth` and `storage` schemas — every `auth` and `storage` table of the reference platform version, their native enum types, and the `anon` / `authenticated` / `service_role` roles. The migration planner emits no DDL for them because Supabase manages them. In `db verify`, a difference in one of the tables is a warning, because Supabase changes them and you cannot change them back; a missing role, or a missing target of your own foreign key, is a failure. What the contract does not declare in those two schemas, such as a column Supabase added, is reported only with `--strict`, as a warning. Schemas the pack does not declare are not reported.

The runtime binds a Postgres role and JWT claims to each session, and `asServiceRole().supabase.{sql,orm}` exposes the pack's own `auth` and `storage` tables as a `service_role`-only secondary root.

The contract is introspected from a checked-in reference capture rather than hand-authored, so it can be regenerated against a newer Supabase platform version.
