
# Prisma 8 — Supabase

> **Edit your data contract. Prisma handles the rest.**

This skill covers using Prisma 8 against a **Supabase** project end-to-end: composing the Supabase extension pack, referencing Supabase-owned tables from your contract, authoring row-level-security (RLS) policies, and running role-bound queries through the `supabase()` runtime.

## When to Use

- User has a Supabase project (or wants one) and is wiring Prisma 8 into it.
- User wants RLS policies on their tables (`policy_select`, `@@rls`, `auth.uid()`).
- User wants per-request role binding (`asUser(jwt)`, `asAnon()`, `asServiceRole()`).
- User wants a foreign key into `auth.users` (cross-space FK).
- User wants to read Supabase-internal tables (`auth.*`, `storage.*`) as an admin.
- User is on Supabase without this extension and connects as the `prisma` role of Supabase's Prisma guide → *Workflow — A custom `prisma` role*.
- User mentions: *supabase, permission denied, RLS, row level security, policy, anon, authenticated, service_role, auth.users, auth.uid(), JWT, jwtSecret, jwksUrl, SUPABASE.JWT_INVALID, RoleBoundDb, session pooler*.

## When Not to Use

- General contract editing (models, fields, relations) → `references/contract.md`.
- Non-Supabase `db.ts` wiring, middleware, teardown → `references/runtime.md`.
- General query shapes (filtering, includes, aggregates) → `references/queries.md` — everything there applies to a role-bound `db` too.
- Migration planning / applying → `references/migrations.md`.

## Key Concepts

- **Supabase owns what the pack describes.** `@prisma/orm-extension-supabase/pack` ships a complete, introspection-generated contract of Supabase's `auth` and `storage` schemas, with their native enum types, and of the platform roles (`anon`, `authenticated`, `service_role`). The migration planner **emits no DDL** for those objects. In `db verify`, a difference in a Supabase table, column, index, constraint or enum is a **warning** under "Schema warnings": the check passes and `db sign` signs. Supabase changes its tables between platform versions, so do not try to change them back. What the pack does not declare, such as a column Supabase added or the app's own policy on `storage.objects`, is reported only with `--strict`, as a warning. Act only when a warning names a table or column the app queries, because that query can fail. A missing role, or a missing target of the app's own foreign key, still **fails** both commands. Your own tables stay `managed` as usual.
- **Roles come from the pack; you never declare them.** RLS `roles = [authenticated]` identifiers resolve against the composed contract. Pointing the runtime at a non-Supabase Postgres fails verify with a `not-found` issue naming the missing role — the common "wrong database" misconfiguration surfaces before queries run.
- **The runtime is role-first.** `supabase()` returns a `SupabaseDb` with **no top-level query surface** — there is no `db.sql` / `db.orm` until you bind a role. `await db.asUser(jwt)` / `db.asAnon()` / `db.asServiceRole()` each return a `RoleBoundDb` exposing `.sql`, `.orm`, `.raw`, `.prepare(...)`, `.query(plan)` (rows), `.execute(plan)` (affected count), `.enums`, `.nativeEnums`, and `.transaction(fn)`. This is deliberate: in a Supabase app there is no meaningful "no role" execution context, and defaulting to the connection's login role is a silent-RLS-bypass footgun. The one exception is the `.supabase` admin root on `asServiceRole()`, which runs as the login role on purpose (see *Admin reads*).
- **Role binding is below middleware and cannot leak.** Each role-bound query runs on a connection that had `set_config('role', …)` and `set_config('request.jwt.claims', …)` applied beneath the user-middleware chain, with `RESET ALL` on release. Postgres-side `auth.uid()` / `auth.jwt()` read those session vars — RLS enforcement is Postgres's job; the runtime's job is binding the context.
- **RLS is enforced by policies *and* grants.** Policies filter *rows*; `GRANT` controls *table access*. Prisma 8 authors and migrates the policies; it does not author grants (see *What Prisma 8 doesn't do yet*). A role with policies but no `GRANT` gets a permission error, not filtered rows. New tables need an explicit `GRANT` (see *Workflow — Grants*).
- **JWT validation is eager and configurable — current Supabase projects need `jwksUrl`.** `asUser(jwt)` verifies the token (via `jose`) *before* any connection is acquired: signature + expiry against `jwksUrl` (asymmetric signing keys — **the default on current Supabase projects**, which sign ES256) **xor** `jwtSecret` (the symmetric HS256 secret — legacy projects only). Both or neither → a structured error with code `SUPABASE.CONFIG_INVALID`. Bad tokens throw a structured error with code `SUPABASE.JWT_INVALID` and a typed `meta.reason` — including a mismatch between the token's algorithm and the configured key source (an ES256 token against a `jwtSecret` client names the problem and tells you to switch to `jwksUrl`). The Postgres role is derived from the token's `role` claim (defaults to `authenticated`). Note: `supabase status` still prints a `JWT_SECRET` even on projects that sign ES256 — its presence does not mean your project uses it.
- **Admin access to `auth.*` / `storage.*` is a secondary root on `service_role` only.** `db.asServiceRole().supabase` exposes the pack's own contract (`.sql`, `.orm`, `.nativeEnums`, `.execute`). Its queries run as the role in your connection string (`postgres` with the project's own connection string), not as `service_role`: Supabase grants the `auth` tables to `postgres`, not to `service_role`. As `postgres` it needs no grants. `asUser` / `asAnon` have no `.supabase`, and the primary `asServiceRole().sql` / `.orm` stay scoped to *your* contract.

## Workflow — Wire the pack into the config

The concept: the pack registers the Supabase contract space so your contract can reference it and the planner/verifier know what Supabase owns. Its descriptor is the `pack` export and it goes into the ordinary `extensions` array of the target config, inside the standard envelope (see `references/contract.md` § *Key Concepts*). It imports `definePrismaConfig` from `prisma/config`, which the project's `prisma` development dependency provides (`prisma orm init` adds it):

```typescript
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import supabasePack from '@prisma/orm-extension-supabase/pack';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: './src/contract.prisma',
    extensions: [supabasePack],
    migrations: { dir: 'migrations' },
  }),
});
```

## Workflow — Contract: FK into `auth.users` + RLS policies

The concept: your models live in your namespaces (`public`); Supabase's live in the pack's (`auth`, `storage`). A relation field typed `supabase:auth.AuthUser` is a **cross-space FK** — the planner emits `REFERENCES "auth"."users"("id")`, and the target table is verified, never migrated. A query cannot follow the relation: `include('user')`, a filter through `user` and a nested write to it are compile errors, and at run time they fail with `ORM.RELATION_OTHER_SPACE`. Use the foreign key field (`userId`) by value. RLS policies are top-level `policy_<operation>` blocks in the same namespace as their target model, and the target model must opt in with `@@rls`. Mirror `examples/supabase/src/contract.prisma`:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}

namespace public {
  model Profile {
    id       Uuid   @id @onCreate(uuid())
    username String
    userId   Uuid   @unique
    user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
    @@map("profile")
    @@rls
  }

  // authenticated may read only their own profile.
  policy_select profile_owner_read {
    target = Profile
    roles  = [authenticated]
    using  = sql`"userId"::uuid = auth.uid()`
  }

  // anon may read every profile (a public directory listing).
  policy_select profile_public_read {
    target = Profile
    roles  = [anon]
    using  = sql`true`
  }

  // authenticated may update only their own profile, and may not
  // reassign it to another owner (WITH CHECK).
  policy_update profile_owner_write {
    target    = Profile
    roles     = [authenticated]
    using     = sql`"userId"::uuid = auth.uid()`
    withCheck = sql`"userId"::uuid = auth.uid()`
  }
}
```

`+postgres18` is for PostgreSQL 18; include the mixin for the project's version instead, such as `+postgres17` (Supabase runs 15 or 17; `select version()` shows which).

The `Uuid` constructor selects native UUID storage in type position. The legacy `@db.Uuid` spelling is removed; rewrite any `String @db.Uuid` alias or field as `Uuid` before emitting.

The pieces:

- **Per-operation policy blocks**: `policy_select`, `policy_insert`, `policy_update`, `policy_delete`, `policy_all`. Body is `key = value`: `target` (a model in this namespace), `roles` (resolve against the composed contract — the pack supplies `anon` / `authenticated` / `service_role`), `using`, and (for write operations) `withCheck`. `using` and `withCheck` are `sql` literals, as in `` using = sql`"userId"::uuid = auth.uid()` ``; a quoted string is refused, and the error message gives the rewrite. Multiple permissive policies per `(target, operation)` are valid — Postgres ORs them. A block may also carry `@@map("physical name")` to adopt an existing live policy under its exact name (no wire-name hash; drift detection then byte-compares the body against Postgres's reprint, so keep the text as captured — hand-authoring it warns).
- **`@@rls` is required on policy targets.** A `policy_*` block whose target model lacks `@@rls` fails emit with `PSL_EXTENSION_TARGET_MODEL_MISSING_ATTRIBUTE`. A model with `@@rls` and *no* policies is also meaningful: RLS enabled, deny-all.
- **Predicates are `sql` literals holding verbatim SQL.** Quote camelCase column names inside them with ordinary double quotes (`"userId"`; inside a backtick `sql` literal the only escapes are `` \` `` and `\\`), and cast where needed — `auth.uid()` returns `uuid`. Renames in your contract do not rewrite predicate bodies.
- **TS-builder parity exists.** `@prisma/orm-postgres/contract-builder` exports `policySelect` / `policyInsert` / `policyUpdate` / `policyDelete` / `policyAll`, `rlsEnabled(Model)`, and `role('anon')` — mirroring the PSL lowering key-for-key (identical emitted wire names). PSL is the canonical path shown here.

Emit + migrate as usual (`prisma contract emit`, then `references/migrations.md`). The plan creates your table, its FK, `ENABLE ROW LEVEL SECURITY`, and the `CREATE POLICY` statements — and **no DDL for `auth.*`**.

## Workflow — `db.ts` with the `supabase()` factory

The concept: instead of the stock `postgres()` factory, a Supabase app builds its client with `supabase()` from the extension's `/runtime` subpath. The factory is **async** (it prepares JWT key material — including the one-time JWKS fetch when `jwksUrl` is set), and the result is role-first.

```typescript
// src/prisma/db.ts
import { supabase } from '@prisma/orm-extension-supabase/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export const db = await supabase({
  contract,
  url: process.env['DATABASE_URL'],        // direct Postgres connection — see pitfalls
  jwksUrl: process.env['SUPABASE_JWKS_URL'], // https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json
  // Legacy HS256 projects use jwtSecret: process.env['SUPABASE_JWT_SECRET'] instead — exactly one of the two.
});
```

Options beyond the basics: `middleware` (same composition as `postgres()` — see `references/runtime.md`; middleware never sees the role-binding `set_config` calls), `poolOptions`, `pg` (BYO `pg.Pool` instead of `url`; a `pg.Client` is rejected with `SUPABASE.CONFIG_INVALID`), `password` (with `url` or `binding: { kind: 'url', url, password }` when the URL has none: a string, or a function that returns one or a promise of one, such as a short-lived token; the same checks as on `postgres()` apply, apart from a `pg.Client`, which fails with `SUPABASE.CONFIG_INVALID` first; for example, `password` next to a `pg.Pool` or with a URL that already has a password fails with `RUNTIME.BINDING_INVALID`). Teardown is `await db.close()` / `await using` exactly as in `references/runtime.md` — the same script-hang rules apply.

## Workflow — Role-bound queries

The concept: bind the role that should execute the request, then query through the returned `RoleBoundDb` — every query surface from `references/queries.md` works, RLS-filtered by Postgres.

```typescript
// A signed-in user: rows are RLS-scoped to the JWT's auth.uid().
const userDb = await db.asUser(jwt); // async — rejects with code SUPABASE.JWT_INVALID on a bad/expired token
const mine = await userDb.orm.public.Profile.select('id', 'username').all();

// The anon role: sees what anon policies permit.
const listing = await db.asAnon().orm.public.Profile.select('id', 'username').all();

// service_role: BYPASSRLS — sees everything in YOUR contract.
const all = await db.asServiceRole().orm.public.Profile.select('id', 'username').all();

// Writes ride the same surfaces; RLS filters them too. An UPDATE against
// another owner's row affects 0 rows; a withCheck violation raises an error.
const updated = await userDb.orm.public.Profile
  .where({ userId: me })
  .updateAndCount({ username: 'new-name' });
```

Notes: `asAnon()` / `asServiceRole()` are sync; only `asUser` is async. Multi-namespace contracts address models by coordinate (`orm.public.Profile`, `sql.public.profile`) — see `references/queries.md` § *Namespace-aware accessors*. `RoleBoundDb.transaction(fn)` wraps work in a transaction on the role-bound session; its `tx` offers `sql`, `orm` (with the client's custom collection classes), `raw`, `prepare`, `query`, `execute`, `enums` and `nativeEnums`, and runs every statement under the bound role. A prepared statement runs on what it is given: `ps.query(userDb, params)` runs under that client's role, and `ps.query(tx, params)` runs inside the transaction.

## Workflow — Admin reads of `auth.*` / `storage.*`

The concept: Supabase-internal tables are not part of your contract, so they are not on your query surfaces. The `service_role` binding carries a **secondary root** — `db.asServiceRole().supabase` — which is the *pack's* contract surface:

```typescript
const admin = db.asServiceRole();

// SQL builder over the pack contract — rows come from `query`, not `execute`:
const users = await admin.supabase.query(
  admin.supabase.sql.auth.users.select('id', 'email').build(),
);

// ORM over the pack contract:
const sessions = await admin.supabase.orm.auth.AuthSession.select('id', 'aal').all();

// Native enum values (e.g. auth.aal_level) come typed:
type AalLevel = (typeof admin.supabase.nativeEnums.auth.AalLevel)['Value'];
```

**The admin root runs as your connection's login role.** Supabase gives the `auth` tables to `postgres`, the role in the project's connection string, and not to `service_role`, so `.supabase` does not switch role. It works on a stock project with no setup. If `DATABASE_URL` logs in as a role you created yourself, the admin root has only that role's privileges. Supabase gives a new role nothing in `auth`, so unless the role has privileges on the tables you read, reads fail with `permission denied for table users` (sqlState `42501`); and without `BYPASSRLS` (which `postgres` has), row-level security on `auth` and `storage` tables can return fewer rows with no error. With a `pg.Pool` you pass in, a role your own code left on a connection with `SET ROLE` applies too, so reset it before releasing the connection.

Other boundaries to respect:

- `asUser` / `asAnon` have **no** `.supabase`.
- The admin root has **no** `.transaction`: it is a separate contract-bound runtime sharing the pool, and a transaction spanning both roots is out of scope.
- For user *management* (creating users, password resets), prefer the Supabase Auth admin API: Supabase-internal schemas can drift across platform upgrades. Direct SQL through `.supabase` is for ad-hoc admin reads.
- It runs as your login role, `postgres` with the project's own connection string, so writes to `auth.*` succeed too: do not write there.

## Workflow — Grants

The concept: RLS policies filter rows on top of ordinary table privileges. A role with policies but no `GRANT` gets `permission denied for table …` (sqlState `42501`), not filtered rows. This includes `service_role`: it bypasses policies, not grants.

Grant each of your tables to the roles that use it. Supabase no longer does it for new tables in `public` ([since 2026](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically)), and never did for other namespaces. For the `Profile` model above:

```sql
grant select, update on public.profile to authenticated;
grant select on public.profile to anon;
grant select, insert, update, delete on public.profile to service_role;
```

- Grant only what the policies allow, and only on models with `@@rls`. The Data API uses the same roles, so a grant on a table without RLS exposes all its rows.
- Inserting into a table with an `autoincrement()` field also needs `grant usage on sequence public.<table>_<column>_seq to <role>`.
- In a namespace other than `public`, the roles also need `grant usage on schema <namespace> to <role>`.

Where to put them:

- **Database changed by `db init` / `db update`:** run the SQL as `postgres`, for example in Supabase's SQL editor.
- **New table, deployed with `db migrate`:** add one `rawSql` step per role at the end of the `migration.ts` that creates the table.
- **Table already deployed:** run the SQL once in each database, and add the steps to the next migration that changes the contract. Until that migration exists, run the SQL in each new database too. Do not edit an applied migration. Do not write a migration with only these steps: `db migrate` refuses it, and every later deploy, until you delete it.

```typescript
// `rawSql` comes from '@prisma/orm-postgres/migration'
rawSql({
  id: 'grant.profile.authenticated',
  label: 'Grant authenticated access to profile',
  operationClass: 'widening',
  target: { id: 'postgres' },
  precheck: [
    { description: 'profile exists', sql: `SELECT to_regclass('public.profile') IS NOT NULL AS "result"` },
  ],
  execute: [
    { description: 'grant on profile', sql: 'GRANT SELECT, UPDATE ON public.profile TO authenticated' },
  ],
  postcheck: [
    {
      description: 'authenticated may read and update profile',
      sql: `SELECT has_table_privilege('authenticated', 'public.profile', 'SELECT')
        AND has_table_privilege('authenticated', 'public.profile', 'UPDATE') AS "result"`,
    },
  ],
}),
```

The postcheck must cover every privilege granted, each in its own call: the runner skips the step when the postcheck already holds, and `has_table_privilege` with a list is true when the role has any one of them. Then run `node <migration folder>/migration.ts`, which only rewrites the migration's files; `db migrate` applies them.

## Workflow — Connecting to a real Supabase project

The concept: the runtime needs a **direct, session-capable** Postgres connection — it binds roles with session-scoped `set_config` + `RESET ALL`.

- **Session pooler** (`aws-0-<region>.pooler.supabase.com:5432`, username `postgres.<project-ref>`) — works everywhere, IPv4. The default choice.
- **Direct connection** (`db.<project-ref>.supabase.co:5432`) — works, but is **IPv6-only** on new projects; from IPv4-only environments it fails DNS/connect.
- **Transaction pooler (port 6543) — do not use.** Transaction pooling breaks session GUCs; role binding will misbehave.

`.env` carries `DATABASE_URL` and the JWT key source. For current projects that is `SUPABASE_JWKS_URL` — `https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json` (local stack: `http://127.0.0.1:54321/auth/v1/.well-known/jwks.json`). Only legacy HS256 projects use `SUPABASE_JWT_SECRET` (Project Settings → API → JWT Secret) — and note `supabase status` prints a `JWT_SECRET` even on ES256 projects, so don't infer the mode from its presence; check the JWKS endpoint or a token's header `alg`.

## Workflow — A custom `prisma` role

The concept: Supabase's own Prisma guide creates a login role named `prisma`. **With this extension, do not use it:** connect the CLI and the runtime as `postgres`, through one `DATABASE_URL`. The role has no access to `auth`, and `postgres` cannot grant it. So `db verify` warns that the pack's `auth` tables are missing, a foreign key into `auth.users` or a policy that calls `auth.uid()` fails with `permission denied for schema auth`, and `supabase()` cannot bind roles (`permission denied to set role`).

A project on Supabase without this extension (plain `@prisma/orm-postgres`) can use the role. After the guide's setup, with the user's approval, run as `postgres`:

```sql
grant create on database postgres to prisma;
alter role prisma set search_path = public, extensions;
```

- **The grant.** Prisma creates its own schema `prisma`, and a planned migration runs `CREATE SCHEMA IF NOT EXISTS` for every namespace, `public` included. PostgreSQL requires this privilege even when the schema exists; without it: `permission denied for database postgres`.
- **The search path.** The default is `"$user", public`, and for this role `"$user"` is Prisma's own schema, so unqualified names in raw SQL would resolve there. A role with another name uses `"$user", public, extensions`. It applies to new connections only.
- **For an extension such as `vector`**, also run `grant usage on schema extensions to prisma`; without it PostgreSQL skips that schema (`type "vector" does not exist`). Declare it as `namespace extensions { extension vector {} }`. The migration installs it there, or keeps the one already there. If `vector` is already in `public`, declare `extension vector {}` at the top level instead.
- The session pooler username is `prisma.<project-ref>`.

## Common Pitfalls

1. **Using the transaction pooler (port 6543).** Session GUC role binding requires a session-capable connection — use the session pooler (5432) or the direct connection.
2. **Wiring `jwtSecret` because `supabase status` prints a `JWT_SECRET`.** Current projects sign ES256; `asUser` then throws `SUPABASE.JWT_INVALID` explaining the token is ES256 and the client needs `jwksUrl`. Configure `SUPABASE_JWKS_URL`; reserve `jwtSecret` for legacy HS256 projects.
3. **Leaving out grants.** A role-bound query on a new table fails with `permission denied for table …` (42501) until its role is granted access. See *Workflow — Grants*.
4. **Expecting `db.sql` / `db.orm` on the top-level `db`.** The Supabase db is role-first; bind a role, query the `RoleBoundDb`.
5. **Forgetting `await`** — on the `supabase()` factory and on `asUser(jwt)`. Both are async; `asAnon()` / `asServiceRole()` are not.
6. **Expecting `.supabase` on `asUser` / `asAnon`.** Admin access to `auth.*` is `service_role`-only by construction.
7. **A `policy_*` block whose target lacks `@@rls`.** Emit fails with `PSL_EXTENSION_TARGET_MODEL_MISSING_ATTRIBUTE` — add `@@rls` to the model.
8. **Unquoted camelCase columns or missing casts in predicates.** Predicates are verbatim SQL: `"userId"` needs quotes; compare uuid to `auth.uid()` with a `::uuid` cast where the column isn't already `uuid`.
9. **Passing both `jwksUrl` and `jwtSecret`** (or neither) — the `supabase()` promise rejects with `SUPABASE.CONFIG_INVALID`. It's an async factory, so the misconfiguration surfaces as a rejection (`await` / `.catch`), not a synchronous throw.
10. **Treating an RLS-filtered write as an error.** An `UPDATE` against a row the role can't see affects **0 rows** (no exception); only `withCheck` violations raise.

## What Prisma 8 doesn't do yet

- **`GRANT` authoring.** Table privileges are not contract elements; write them as SQL or a `rawSql` step (see *Workflow — Grants*). If you want grants managed by the contract, file via `references/feedback.md`.
- **Transactions spanning the app root and the `.supabase` admin root.** The two roots are separate contract-bound runtimes sharing one pool; a cross-root transaction is not supported.
- **Triggers / functions as contract elements.** The classic "create a profile row on signup" `auth.users` trigger is authored as raw SQL against your database, not in the contract. `auth.uid()` etc. appear only inside opaque policy predicate strings.
- **Supabase Realtime, storage uploads, PostgREST / `@supabase/supabase-js` interop, edge runtimes.** Out of scope for the extension — it speaks Postgres directly (Node.js / Bun).

## Reference Files

- `examples/supabase` — the canonical runnable app: config, contract, `db.ts`, acceptance tests, README.
- `packages/3-extensions/supabase/README.md` — package-level reference (JWT modes, role-binding model, unsupported scope).
- `packages/3-extensions/supabase/src/runtime/supabase.ts` — the authoritative options/type surface (`SupabaseOptions`, `RoleBoundDb`, `ServiceRoleDb`).

## Checklist

- [ ] `extensions: [supabasePack]` (the `pack` export) in `ormConfig({...})` inside `definePrismaConfig({ orm: ... })`.
- [ ] Cross-space FK typed `supabase:auth.AuthUser` with explicit `fields` / `references` (+ `onDelete` if wanted).
- [ ] Every policy target model carries `@@rls`; predicates quote camelCase columns and cast for `auth.uid()`.
- [ ] `db.ts` uses `await supabase({ contract, url, jwksUrl | jwtSecret })`, with `contract` from `contractFromJson<Contract>(contractJson)` of `@prisma/orm-postgres/static` — exactly one JWT key source; `jwksUrl` for current projects, `jwtSecret` only for legacy HS256.
- [ ] Queries go through a `RoleBoundDb` from `asUser` / `asAnon` / `asServiceRole`; `asUser` is awaited.
- [ ] `auth.*` / `storage.*` reads go through `asServiceRole().supabase` only.
- [ ] Each of your tables is granted to the roles that use it, only on models with `@@rls`, and in the migration when `db migrate` deploys.
- [ ] Connection is session-capable: session pooler or direct connection — never the 6543 transaction pooler.
- [ ] With this extension, the CLI and the runtime connect as `postgres`, not as Supabase's `prisma` role.
- [ ] Did NOT confabulate a `/control` subpath, a top-level `db.sql`, `.supabase` on non-service roles, or grant authoring in the contract.
