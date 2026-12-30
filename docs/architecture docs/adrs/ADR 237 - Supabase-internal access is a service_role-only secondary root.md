---
type: ADR
title: "Supabase-internal access is a `service_role`-only secondary root"
description: "Applications query Supabase's own tables, such as `auth.users`, only through `db.asServiceRole().supabase`, a separate client for the extension's contract. Its queries run as the role that logs in, and not as `service_role`. The two contracts are never merged, so no query or transaction spans both. It is meant for reading: use Supabase's admin API to manage users."
x-belongs-to: "/design/subjects/extensions.md"
---

# ADR 237 — Supabase-internal access is a `service_role`-only secondary root

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Extensions](../../design/subjects/extensions.md). <!-- recall -->

**Status:** Accepted

A Supabase app sometimes needs to read Supabase-owned tables — `auth.users`, `auth.sessions`, `storage.objects` — for admin work: seeding test users, auditing sessions, joining storage metadata into a report. Those tables belong to the Supabase extension's contract, not the app's. This is how the app reaches them:

```ts
const admin = db.asServiceRole();

// The secondary root: the extension contract's own query surface.
const users = await admin.supabase.orm.auth.AuthUser.select('id', 'email').all();
const sessions = await admin.supabase
  .execute(admin.supabase.sql.auth.sessions.select('id', 'aal').build())
  .toArray();

// The primary surfaces stay app-only, on every role:
admin.orm.public.Profile;         // ✅ the app's own contract
admin.orm.auth?.AuthUser;         // ✗ does not exist — auth.* is not in the app contract
db.asAnon().supabase;             // ✗ does not exist — .supabase is service_role-only
(await db.asUser(jwt)).supabase;  // ✗ does not exist
```

`admin.supabase` is a **secondary root**: a complete, separate query surface (`.sql`, `.orm`, `.nativeEnums`, `.execute`) bound to the *extension's* contract, present only on the `service_role`-bound db. `service_role` decides who may reach it; the role the client logs in as runs its queries, with no role switch, because on Supabase that role (`postgres`) is the one that can read the `auth` tables.

## Decision

Admin access to Supabase-internal tables is exposed as a secondary root on `asServiceRole()` and nowhere else. Structurally:

- The `.supabase` facet is the extension contract's **own intact execution context** — its own `ExecutionContext` and a second runtime bound to it — sharing the app runtime's driver/pool.
- Its queries run as the login role: they do not set `role` or `request.jwt.claims`. The app root of `asServiceRole()` still runs as `service_role`.
- The app contract and the extension contract are **never merged**. Each runtime stays bound to exactly one contract.
- Contract signature verification is off for the extension-bound runtime: that check compares a contract with the application's signature, and the extension contract is a different contract with a signature of its own.
- `asUser` / `asAnon` have no `.supabase` at the type level, and `asServiceRole()`'s primary `.sql` / `.orm` stay scoped to the app contract.

Cross-space *querying* — reaching another contract's tables from the app contract's own query surface — is deliberately not built. Cross-space **FK references** (`supabase:auth.AuthUser` in a relation) are the supported boundary crossing: they let the app's schema point at extension-owned rows, while each contract keeps its own query surface.

## Why the capability is on `service_role`, and why it runs as the login role

Reading Supabase's own tables is admin work: it sees every user's rows and bypasses row-level security. In a Supabase app, `service_role` is the binding that means "trusted server code, no RLS", so the capability belongs there and nowhere else. Requests bound with `asUser` or `asAnon` act for an end user and cannot express the attempt.

The queries cannot run *as* `service_role`, though. Supabase gives `service_role` usage on the `auth` schema but no privileges on its tables: `SELECT` on `auth.users` as `service_role` fails with `permission denied for table users`. The tables belong to `supabase_auth_admin`, and Supabase grants them in full to `postgres`, the role a Supabase connection string logs in as. (`service_role` does hold privileges on the `storage` tables.) So the `.supabase` root runs as the login role, which works on a stock project with no grants and no database changes, as Prisma should.

Running as the login role means the root has whatever that role has, and whatever session settings the connection carries. Role-bound sessions reset the role and claims before they return a connection to the pool, so the root never inherits a bound role; on a `pg.Pool` the app passes in, settings the app's own code leaves on a connection do reach it. With the `postgres` connection string that includes writes to `auth.*`; see the consequences below. An app that logs in as a role of its own, such as one created for Prisma, gets what that role has. Supabase gives a new role no access to `auth`, so unless that role has been given privileges on the `auth` tables, its admin reads fail with `permission denied`.

(The widespread "you can't query `auth.users` on Supabase" advice describes the PostgREST/`supabase-js` HTTP path, which excludes the `auth` schema from its API. It does not apply to a direct connection.)

## Why two runtimes instead of one

The runtime layer is contract-bound by construction: every plan carries the storage hash of the contract it was built from, and the family adapter rejects a plan whose hash doesn't match the executing runtime's contract (`PLAN.HASH_MISMATCH`). A query built against the extension contract therefore *must* execute on a runtime bound to the extension contract — the app runtime would refuse it.

So the facade holds two runtimes — app-bound and extension-bound — sharing one pool. The app runtime binds roles on session-coupled connections ([ADR 230](ADR%20230%20-%20Runtime%20target%20layer%20session-coupled%20connections.md)); the extension runtime takes connections from the same pool without binding a role. Each contract keeps its own codec registry, its own hashes, its own verification posture. The seam between them is the pool, which is exactly the resource that is safe to share.

Because they share the driver, they close together. Neither runtime owns the driver. `close()` closes both, which makes both refuse new work at once and waits for the work in flight on both, then closes the driver once, and only when the client created the pool.

## Consequences

- **No transaction spans the two roots.** The app root and the `.supabase` root are separate runtimes that do not share a pinned connection; `RoleBoundDb.transaction(...)` exists on the app root only. Work that must be atomic across app and `auth.*` tables doesn't fit this surface.
- **Admin reads, not user management.** Supabase-internal schemas can drift across platform upgrades. Direct SQL through `.supabase` is appropriate for ad-hoc and admin reads; for creating users, password resets, and similar lifecycle operations, the Supabase Auth admin API is the stable interface. The login role can write to `auth.*`, so this is documentation-level guidance, not enforced.
- **The extension's schema fidelity is verifiable.** Because the extension contract is a real contract with its own context, `db verify` can check the live database against it (shape of `auth.*` / `storage.*`, presence of the platform roles) under the `observed` control policy: a difference in a table is a warning, a missing role is a failure, and no DDL is ever planned for those objects.
- **A future aggregate-contract runtime has a clean upgrade path.** A single runtime bound to a composed app + extension contract aggregate would serve both roots natively and provide the substrate for real cross-space querying. The secondary-root surface is forward-compatible with that: `admin.supabase.*` call sites would keep working with the facade re-implemented over the aggregate.

## Alternatives considered

- **Merge the two contracts into one and bind a single runtime to the merged result.** Rejected. The runtime is contract-bound by storage hash, so a merged contract mints a third hash matching neither source — every existing plan and the database's contract signature check break. Merging also collides the codec registries (one registry per contract, keyed by codec id) and has no answer for contract signature verification (the app space owns a signature; the external extension space must not be checked against it). The contract is the unit of identity throughout the stack; merging dissolves that identity.
- **Expose extension tables inside the app contract's queryable surface** (i.e. make `db.asUser(jwt).sql.auth.users` work). Rejected. It reads as cross-space querying but is really a silent merge with the same identity problems, and it puts `auth.*` behind roles that hold no grants on it — every such query fails at the database with a permission error the type system implied could not happen.
- **Have users hand-construct a second db bound to the extension contract.** Workable without framework support — and rejected as the *shipped* answer: it duplicates the pool (or forces manual pool-sharing plumbing) and leaves the "which binding may even try this" question to convention instead of types. The facade does exactly this composition once, correctly, and types the capability onto the admin binding.
- **Run the root as `service_role` and have users grant it the tables they read.** Rejected. A stock project fails until the user runs `GRANT SELECT ON auth.<table> TO service_role` for each table, and Prisma should work without users changing roles or grants.
- **Read through a `security definer` function owned by `postgres`.** Supabase documents this for roles that need one value from `auth`. Rejected: it needs a function created in the user's database, which the extension does not own, and it returns fixed shapes instead of the contract's query surface.
