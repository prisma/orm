
# Prisma 8 — Supabase

> **Edit your data contract. Prisma handles the rest.**

This skill covers using Prisma 8 against a **Supabase** project end-to-end: composing the Supabase extension pack, referencing Supabase-owned tables from your contract, authoring row-level-security (RLS) policies, and running role-bound queries through the `supabase()` runtime.

## When to Use

- User has a Supabase project (or wants one) and is wiring Prisma 8 into it.
- User wants RLS policies on their tables (`policy_select`, `@@rls`, `auth.uid()`).
- User wants per-request role binding (`asUser(jwt)`, `asAnon()`, `asServiceRole()`).
- User wants a foreign key into `auth.users` (cross-space FK).
- User wants to read Supabase-internal tables (`auth.*`, `storage.*`) as an admin.
- User mentions: *supabase, RLS, row level security, policy, anon, authenticated, service_role, auth.users, auth.uid(), JWT, jwtSecret, jwksUrl, SUPABASE.JWT_INVALID, RoleBoundDb, session pooler*.

## When Not to Use

- General contract editing (models, fields, relations) → `references/contract.md`.
- Non-Supabase `db.ts` wiring, middleware, teardown → `references/runtime.md`.
- General query shapes (filtering, includes, aggregates) → `references/queries.md` — everything there applies to a role-bound `db` too.
- Migration planning / applying → `references/migrations.md`.

## Key Concepts

- **The pack is an `external` contract space.** `@prisma/orm-extension-supabase/pack` ships a complete, introspection-generated contract of everything Supabase owns — the `auth` and `storage` schemas, their native enum types, and the platform roles (`anon`, `authenticated`, `service_role`) — all with control policy `external`. Composed via `extensions`, it means: the migration planner **emits no DDL** for those objects (Supabase manages them), and `db verify` **confirms they exist** in the live database. Your own tables stay `managed` as usual.
- **Roles come from the pack; you never declare them.** RLS `roles = [authenticated]` identifiers resolve against the composed contract. Pointing the runtime at a non-Supabase Postgres fails verify with a `not-found` issue naming the missing role — the common "wrong database" misconfiguration surfaces before queries run.
- **The runtime is role-first.** `supabase()` returns a `SupabaseDb` with **no top-level query surface** — there is no `db.sql` / `db.orm` until you bind a role. `await db.asUser(jwt)` / `db.asAnon()` / `db.asServiceRole()` each return a `RoleBoundDb` exposing `.sql`, `.orm`, `.raw`, `.prepare(...)`, `.query(plan)` (rows), `.execute(plan)` (affected count), `.enums`, `.nativeEnums`, and `.transaction(fn)`. This is deliberate: in a Supabase app there is no meaningful "no role" execution context, and defaulting to the connection's login role is a silent-RLS-bypass footgun. The one exception is the `.supabase` admin root on `asServiceRole()`, which runs as the login role on purpose (see *Admin reads*).
- **Role binding is below middleware and cannot leak.** Each role-bound query runs on a connection that had `set_config('role', …)` and `set_config('request.jwt.claims', …)` applied beneath the user-middleware chain, with `RESET ALL` on release. Postgres-side `auth.uid()` / `auth.jwt()` read those session vars — RLS enforcement is Postgres's job; the runtime's job is binding the context.
- **RLS is enforced by policies *and* grants.** Policies filter *rows*; `GRANT` controls *table access*. Prisma 8 authors and migrates the policies; it does not author grants (see *What Prisma 8 doesn't do yet*). A role with policies but no `GRANT` gets a permission error, not filtered rows. On Supabase your `public` tables already carry the platform-role grants via default privileges (see *Workflow — Grants*).
- **JWT validation is eager and configurable — current Supabase projects need `jwksUrl`.** `asUser(jwt)` verifies the token (via `jose`) *before* any connection is acquired: signature + expiry against `jwksUrl` (asymmetric signing keys — **the default on current Supabase projects**, which sign ES256) **xor** `jwtSecret` (the symmetric HS256 secret — legacy projects only). Both or neither → a structured error with code `SUPABASE.CONFIG_INVALID`. Bad tokens throw a structured error with code `SUPABASE.JWT_INVALID` and a typed `meta.reason` — including a mismatch between the token's algorithm and the configured key source (an ES256 token against a `jwtSecret` client names the problem and tells you to switch to `jwksUrl`). The Postgres role is derived from the token's `role` claim (defaults to `authenticated`). Note: `supabase status` still prints a `JWT_SECRET` even on projects that sign ES256 — its presence does not mean your project uses it.
- **Admin access to `auth.*` / `storage.*` is a secondary root on `service_role` only.** `db.asServiceRole().supabase` exposes the pack's own contract (`.sql`, `.orm`, `.nativeEnums`, `.execute`). Its queries run as the role in your connection string (`postgres` with the project's own connection string), not as `service_role`: Supabase grants the `auth` tables to `postgres`, not to `service_role`. With that connection string it needs no grants. `asUser` / `asAnon` have no `.supabase`, and the primary `asServiceRole().sql` / `.orm` stay scoped to *your* contract.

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

**The admin root runs as your connection's login role.** Supabase gives the `auth` tables to `postgres`, the role in the project's connection string, and not to `service_role`, so `.supabase` does not switch role. It works on a stock project with no setup. If `DATABASE_URL` logs in as a role you created yourself, the admin root has only that role's privileges. Supabase gives a new role nothing in `auth`, so unless the role has privileges on the tables you read, reads fail with `permission denied for table users` (sqlState `42501`); and without `BYPASSRLS` (which `postgres` has), row-level security on `auth` and `storage` tables can return fewer rows with no error. With a `pg.Pool` you pass in, a role your own code left on a connection with `SET ROLE` applies too, so reset it before releasing the connection. Use the project's `postgres` connection string for an app that reads `auth.*`.

Other boundaries to respect:

- `asUser` / `asAnon` have **no** `.supabase`.
- The admin root has **no** `.transaction`: it is a separate contract-bound runtime sharing the pool, and a transaction spanning both roots is out of scope.
- For user *management* (creating users, password resets), prefer the Supabase Auth admin API: Supabase-internal schemas can drift across platform upgrades. Direct SQL through `.supabase` is for ad-hoc admin reads.
- It runs as your login role, `postgres` with the project's own connection string, so writes to `auth.*` succeed too: do not write there.

## Workflow — Grants

The concept: RLS policies are row filters on top of ordinary table privileges — a role with policies but no `GRANT` gets `permission denied`, not filtered rows. A Supabase app needs no grants of its own:

- **Your own `public` tables need nothing.** Supabase ships `ALTER DEFAULT PRIVILEGES` on `public`, so tables created by `prisma db init` / `prisma db migrate` connected as `postgres` inherit full grants for `anon` / `authenticated` / `service_role` automatically — the same as dashboard-created tables. RLS policies are what actually protect the rows; do not add per-table grants, and do not narrow the defaults unless you have a reason.
- **Admin reads of `auth.*` / `storage.*` need nothing either** — the admin root runs as your login role, and with the project's `postgres` connection string that role can read those tables (see *Admin reads* above).

Symptom of a missing privilege: `permission denied for table …` (sqlState `42501`) instead of an empty result. On a `public` table, check that table's grants: the project's default privileges, or the table's own grants, were narrowed. On `auth.*` through the admin root, it means the role `DATABASE_URL` logs in as has no privileges on that table, which is the case for any role other than `postgres` that was not given them.

## Workflow — Connecting to a real Supabase project

The concept: the runtime needs a **direct, session-capable** Postgres connection — it binds roles with session-scoped `set_config` + `RESET ALL`.

- **Session pooler** (`aws-0-<region>.pooler.supabase.com:5432`, username `postgres.<project-ref>`) — works everywhere, IPv4. The default choice.
- **Direct connection** (`db.<project-ref>.supabase.co:5432`) — works, but is **IPv6-only** on new projects; from IPv4-only environments it fails DNS/connect.
- **Transaction pooler (port 6543) — do not use.** Transaction pooling breaks session GUCs; role binding will misbehave.

`.env` carries `DATABASE_URL` and the JWT key source. For current projects that is `SUPABASE_JWKS_URL` — `https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json` (local stack: `http://127.0.0.1:54321/auth/v1/.well-known/jwks.json`). Only legacy HS256 projects use `SUPABASE_JWT_SECRET` (Project Settings → API → JWT Secret) — and note `supabase status` prints a `JWT_SECRET` even on ES256 projects, so don't infer the mode from its presence; check the JWKS endpoint or a token's header `alg`.

## Workflow — A custom `prisma` role

The concept: Supabase's own Prisma guide creates a role named `prisma` for the CLI. Decide first whether to use it:

- **The contract reaches into `auth`** (a `supabase:auth.AuthUser` relation, or `auth.uid()` / any `auth.*` call in a policy), as RLS through `supabase()` almost always does: do not use the role. Connect the CLI and the runtime as `postgres`, through the one `DATABASE_URL`. The role cannot create those objects (`permission denied for schema auth`), and `postgres` cannot grant it USAGE on `auth` or REFERENCES on `auth.users`, since it holds them without grant option.
- **The contract has tables in a namespace other than `public`**: connect as `postgres` too. The role may not create that schema, and creating it by hand does not help, since `db migrate` still runs `CREATE SCHEMA`. Whichever role migrates, Supabase gives `anon` / `authenticated` / `service_role` no access to a schema the project creates: grant them usage on the schema and privileges on its tables.
- **Otherwise** (`public` only, nothing in `auth`) the role works with the setup below.

Run as `postgres` after the guide's setup, before `db init`; both kinds of statement need `postgres` to be a member of the role, which the guide's `grant prisma to postgres` gives:

```sql
create schema if not exists prisma authorization prisma;
alter default privileges for role prisma in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role prisma in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role prisma in schema public grant all on routines to anon, authenticated, service_role;
```

- **The schema.** Prisma keeps its own records in schema `prisma`, which the first `db init` / `db update` / `db migrate` creates. The role may not create schemas, so without this the command fails with `permission denied for database postgres`. `grant create on database postgres to prisma` also works, but gives the role more. If schema `prisma` already exists, `if not exists` leaves its owner as it is. When it is empty, run `alter schema prisma owner to prisma`. When it holds tables, do not change it: if they are Prisma's, another role has migrated this database, so keep migrating as that role; if they are the project's own, that schema needs another name, because Prisma keeps only its own tables in `prisma`.
- **The grants.** Supabase's default privileges on `public` cover only tables `postgres` creates; without these, role-bound queries on the role's tables fail with `permission denied for table …`. For tables created earlier: `grant all on all tables in schema public to anon, authenticated, service_role` (and sequences, routines).
- **Two connection strings.** The runtime still connects as `postgres`: binding `anon` / `authenticated` / `service_role` needs membership in them, which `postgres` has and the guide's role lacks (`permission denied to set role`). Granting them to `prisma` would give the CLI's role everything `service_role` may do. The session pooler username for the role is `prisma.<project-ref>`.

```typescript
// prisma.config.ts: the CLI connects as prisma
orm: ormConfig({
  contract: './src/contract.prisma',
  extensions: [supabasePack],
  db: { connection: process.env['MIGRATE_DATABASE_URL']! },
}),
```

```typescript
// db.ts: the runtime connects as postgres
export const db = await supabase({ contract, url: process.env['DATABASE_URL'], jwksUrl: process.env['SUPABASE_JWKS_URL'] });
```

**The search path, only when needed.** The role's default search path is `"$user", public`, and for a role named `prisma` `"$user"` is Prisma's schema. Prisma's own queries are unaffected, but unqualified names in raw SQL resolve there first (`create table notes` lands in `prisma.notes`), and an extension in `namespace unbound` is created there and refused (see `references/contract.md`). And without `extensions` on the path, a column whose type comes from an extension declared in `namespace extensions` fails with `type "vector" does not exist`. When the project has any of the three, propose this to the user; do not run it without their approval:

```sql
alter role prisma set search_path = public, extensions;
```

`extensions` is there because Supabase installs extensions in it and, by default, only `postgres` has it on its path. A role with another name needs the statements above with its own name, and, when the project uses an extension Supabase installed in `extensions`, `alter role <name> set search_path = "$user", public, extensions`.

## Common Pitfalls

1. **Using the transaction pooler (port 6543).** Session GUC role binding requires a session-capable connection — use the session pooler (5432) or the direct connection.
2. **Wiring `jwtSecret` because `supabase status` prints a `JWT_SECRET`.** Current projects sign ES256; `asUser` then throws `SUPABASE.JWT_INVALID` explaining the token is ES256 and the client needs `jwksUrl`. Configure `SUPABASE_JWKS_URL`; reserve `jwtSecret` for legacy HS256 projects.
3. **Adding grants.** Neither your `public` tables nor admin reads of `auth.*` need grants (when the CLI connects as `postgres`, Supabase's default privileges cover the first; a custom role needs its own, see *Workflow — A custom `prisma` role*; the admin root runs as your login role for the second, and `postgres` from the project's connection string can read them). RLS protects the rows of your `public` tables; it filters admin reads only when the login role lacks `BYPASSRLS`, and `postgres` has it. `permission denied` (42501) means a missing privilege, not a filtered result — see *Workflow — Grants*.
4. **Expecting `db.sql` / `db.orm` on the top-level `db`.** The Supabase db is role-first; bind a role, query the `RoleBoundDb`.
5. **Forgetting `await`** — on the `supabase()` factory and on `asUser(jwt)`. Both are async; `asAnon()` / `asServiceRole()` are not.
6. **Expecting `.supabase` on `asUser` / `asAnon`.** Admin access to `auth.*` is `service_role`-only by construction.
7. **A `policy_*` block whose target lacks `@@rls`.** Emit fails with `PSL_EXTENSION_TARGET_MODEL_MISSING_ATTRIBUTE` — add `@@rls` to the model.
8. **Unquoted camelCase columns or missing casts in predicates.** Predicates are verbatim SQL: `"userId"` needs quotes; compare uuid to `auth.uid()` with a `::uuid` cast where the column isn't already `uuid`.
9. **Passing both `jwksUrl` and `jwtSecret`** (or neither) — the `supabase()` promise rejects with `SUPABASE.CONFIG_INVALID`. It's an async factory, so the misconfiguration surfaces as a rejection (`await` / `.catch`), not a synchronous throw.
10. **Treating an RLS-filtered write as an error.** An `UPDATE` against a row the role can't see affects **0 rows** (no exception); only `withCheck` violations raise.
11. **Using Supabase's Prisma guide's `prisma` role as is.** A contract that reaches into `auth` fails with `permission denied for schema auth`; without that, the first `db init` fails with `permission denied for database postgres`, its tables get no grants for the API roles, and `supabase()` cannot bind roles — see *Workflow — A custom `prisma` role*.

## What Prisma 8 doesn't do yet

- **`GRANT` authoring.** Table privileges are not contract elements; a Supabase app relies on Supabase's defaults and needs none. If you want grants managed by the contract, file via `references/feedback.md`.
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
- [ ] `auth.*` / `storage.*` reads go through `asServiceRole().supabase` only, with `DATABASE_URL` logging in as `postgres` (the project's own connection string), or as a role that already has privileges on the tables you read; no grants added.
- [ ] No per-table grants added for your own `public` tables when the CLI connects as `postgres` — Supabase default privileges cover them; RLS does the protecting.
- [ ] Connection is session-capable: session pooler or direct connection — never the 6543 transaction pooler.
- [ ] A contract that reaches into `auth` connects the CLI and the runtime as `postgres`; otherwise a custom CLI role from Supabase's Prisma guide has schema `prisma` and default privileges for the API roles, and the runtime still connects as `postgres`.
- [ ] Did NOT confabulate a `/control` subpath, a top-level `db.sql`, `.supabase` on non-service roles, or grant authoring in the contract.
