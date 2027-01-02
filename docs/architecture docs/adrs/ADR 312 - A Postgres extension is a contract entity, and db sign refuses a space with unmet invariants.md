---
type: ADR
title: "A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants"
description: "The application declares each PostgreSQL extension that it needs in its contract, such as `extension vector {}`, in the schema that it chooses. Prisma creates and verifies it, and records no version. A Prisma extension that declares one is refused. `db sign` refuses an extension's contract space if a migration that the space requires hasn't run. `contract emit` writes the files of these spaces."
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/migrations.md"
  - "/design/subjects/extensions.md"
  - "/design/subjects/data-contract/prisma-schema-language.md"
---

# ADR 312 — A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

**Status:** Accepted
**Amended by:** [ADR 321 — An extension in the unbound namespace is found through the search_path, never in Prisma's schema](ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma's%20schema.md)
**Date:** 2026-10-29
**Amends:** [ADR 212 — Contract spaces](ADR%20212%20-%20Contract%20spaces.md)
**Builds on:** [ADR 221 — Contract IR two planes with uniform entity coordinate and pack-contributed entity kinds](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md), [ADR 225 — Three-layer extensibility for pack-contributed entity kinds](ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)

---

## At a glance

The application's contract declares the Postgres extensions its database needs, as it declares tables and enums, including the ones an extension package's types need:

```prisma
extension pg_trgm {}
extension vector {}

namespace extensions {
  extension postgis {}
}
```

The pgvector package brings the `vector` type, its codecs and its query operations; it declares no extension. Against a database that already has `vector` and `pg_trgm`, adoption is two commands:

```bash
prisma contract emit
prisma db sign --db "$DATABASE_URL"
```

`db sign` checks the database against the contract. `vector` and `pg_trgm` are part of it, so the check proves they are installed, and sign writes the contract signature. A database built from `migrations/` alone gets both extensions from the planner, before the tables whose columns use their types.

## Decision

1. **`extension` is an entity kind of the Postgres target.** It is stored at `storage.namespaces.<namespace>.entries.extension.<name>` and holds the extension's name and an optional `control`. It has the whole lifecycle the `native_enum` kind has:
   - PSL `extension <name> {}`, and `extension(name)` in the TypeScript builder;
   - introspection from `pg_extension` joined to `pg_namespace`;
   - verification;
   - planning: `CREATE EXTENSION IF NOT EXISTS … WITH SCHEMA …`, `DROP EXTENSION` without `CASCADE` (destructive), and `ALTER EXTENSION … SET SCHEMA`;
   - `contract infer` and `contract print`.
2. **An extension is declared in the namespace of the schema its objects are created in.** PostgreSQL records one schema per extension (`pg_extension.extnamespace`). A top-level declaration is in `public`. An extension's name is unique across the database, so a contract that declares one name in two namespaces is refused.
3. **The version is not recorded.** Hosts offer different versions, and nothing pins one.
4. **Extensions no contract declares are never reported**, in strict mode or not. Every database has `plpgsql`, and hosts preinstall many more. A declared extension that is missing fails verification in both modes, and one installed in another schema fails as an incompatible declaration.
5. **The application declares every extension; a pack declares none.** Where a package's types or operations need an extension, as pgvector's need `vector`, PostGIS's `postgis` and citext's `citext`, the application declares it in its contract, in the schema it chooses. A composed pack whose contract declares an extension, or any entity whose name is unique across the database, is refused when a command loads the configuration, and the message names the package to upgrade. Prisma adds no check that a contract declares what a package's types need: on a database without the extension, the first `CREATE TABLE` with a column of its type fails inside the apply's transaction, which rolls back.
6. **`db sign` refuses a contract space whose head ref requires an invariant that its contract signature does not record.** A space with no signature is refused only when its head ref lists invariants. Sign writes no signature, snapshot or `db` ref for a refused space and reports `MIGRATION.SIGN_INVARIANTS_MISSING`, naming the space and each missing invariant. Every other space that verifies is signed, and the command exits 4. Sign still never runs a migration operation. Only extension spaces can be refused: the application space's head ref is the emitted contract, which lists no invariants.
7. **`contract emit` writes each composed pack's pinned files** under `migrations/<space-id>/` for a pack that has a contract space, as `migration plan` does, and lists them in its output. The pinned files mirror the installed pack, so after a pack is upgraded or downgraded in `node_modules`, the next emit moves `refs/head.json` to that pack's head. `contract emit --output-path`, which writes the contract outside the project, writes no pinned files.

## Why

`db sign` has one rule: it checks the database against each contract space's contract and, where the check passes, writes the contract signature. Without an extension kind in the contract, an extension could only be installed by a hand-written migration operation that records an invariant. On a database that already had the extension, `db sign` would have nothing to check. It would write the signature without the invariant, and then `db verify` would fail on the missing invariant and `db migrate` would find no path.

An invariant is a promise that a migration ran. Only running the migration keeps that promise, and sign never runs one. So sign refuses a space whose invariants are not on its signature, instead of writing a signature that every later command rejects. A pack that installs objects the contract cannot describe, such as functions and operators, keeps its migration and invariant, and such a database is adopted with `db migrate`.

The application declares the extensions, not the packs, because an extension's placement is the project's choice and one database holds each extension once. A pack's contract space is applied before the application's, with no schema it can know, so a pack that created its extension put it in the connection's current schema: for a role named `prisma`, Prisma's own schema. The application could not correct that, because a second declaration of the same extension had to be refused. A contract space exists only for what a package installs in the database; pgvector, PostGIS and citext install nothing once the extension is the application's, so they carry none.

The planner already orders operations by kind. An extension's operations run in the `dep` bucket after schemas and before types and tables, so a column whose type the extension provides is created after the extension.

The schema node for an installed extension sits on the database root, not under a namespace node. The differ pairs nodes within their parent. Under namespaces, an extension moved to another schema would be one missing node and one extra node. On the root it pairs by name, so a move is one difference and plans `SET SCHEMA`. The contract side keeps the extension under its namespace, as decision 2 says.

## Consequences

- A Prisma 7 project adopts Prisma 8 with `contract emit` and `db sign` when its datasource `extensions` list names its extensions. The Prisma 7 reader turns each listed extension into an `extension` entry of the application's contract: in the namespace of its `schema:` argument, or in the unbound namespace when it names none, since Prisma 7 created such an extension wherever the connection's search path put it ([ADR 321](ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma's%20schema.md)). A listed extension needs no pack; a pack is needed only for a column of its type.
- A project that composed pgvector, PostGIS or citext when they carried a contract space adds the extension to its contract, emits, plans and migrates. On a database that already has the extension, the new migration's `CREATE EXTENSION IF NOT EXISTS` is skipped because its postcheck holds, and the apply's signature write removes the package's old signature row.
- [ADR 212](ADR%20212%20-%20Contract%20spaces.md) is amended in two places:
  - its IR boundary section said `CREATE EXTENSION` is the body of a migration operation; it is now planned from the contract;
  - its "What apply-time does not need" section said only `migrate` writes the pinned files; `contract emit` writes them too.
- The objects an extension creates belong to the extension, not the application. PostGIS creates the table `spatial_ref_sys`, and PostgreSQL refuses to drop a table an extension owns. So Postgres introspection leaves out a table or native enum type that an extension owns (a `pg_depend` row of type `e`), unless the contract declares one of that name in the schema being read. `db verify` in strict mode does not report it, `db update` does not plan to drop it, and `contract infer` does not print it.
- A table or enum type an extension owns that a contract declares is still treated like any other table or enum type. This is a known gap. A Prisma 7 project on a PostGIS database reaches it through the `spatial_ref_sys` model its `db pull` wrote, which the Prisma 7 reader turns into a declared table ([ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).
  - While the contract declares the table, `db verify` in strict mode reports PostGIS's check constraint `spatial_ref_sys_srid_check` as extra, and `db update` plans to drop it. The PostGIS package's test `extension-owned-table.live.test.ts` records that plan.
  - A project that does not query the table removes the model before its first `contract emit` and `db sign`, and is then unaffected. Once a signed contract declares the table, removing the model makes `db update` and `migration plan` plan a `DROP TABLE`, which PostgreSQL refuses: `db update` introspects with the signed contract as well as the new one, so it keeps the table, and `migration plan` compares the two contracts. The [Prisma 7 adoption example](../../../examples/prisma7-adoption/README.md) says how to recover.
  - The intended end state is that no command plans a change to an object an extension owns, whether the old contract, the new one or both declare it. For `db update`, introspection can mark the object as owned by its extension. That does not help `migration plan`, which never reads the database, so the contract itself, or what the planner knows about the extension, must say which objects the extension owns.
- `contract infer` writes every installed extension except `plpgsql`, in the schema it is installed in. A Supabase database's inferred contract declares the extensions Supabase installed, such as `namespace extensions { extension uuid-ossp {} }`.
- CipherStash is unchanged. Its EQL bundle is functions, operators and casts that the contract cannot describe, so it keeps its migrations and invariants, and `db sign` refuses a database that has not run them.

## Alternatives considered

- **`db sign` proves an invariant by running the migration operation's postcheck.** A postcheck shows the operation's result exists, not that the migration ran: a data invariant may record work no check can see. Sign would also gain a second mode, deciding per operation whether a check stands in for a run.
- **A `schema` field on the extension.** The contract already says where an entity lives: the namespace it is declared in. A field would be a second way to say it, and the two could disagree.
- **Report extensions no contract declares in strict mode.** Every database has `plpgsql`, and every host preinstalls its own set, so strict mode would fail on every hosted database.
- **Record and plan the extension's version.** Hosts offer different versions of the same extension, and an `ALTER EXTENSION … UPDATE` is the host's decision. A recorded version would fail verification on hosts that offer another.
- **Each pack declares the extension it needs in its own contract.** `db sign` could check the extension against the pack's contract, but the pack's space is applied before the application's with no schema the project chose, so the extension landed in whatever schema the connection put first, Prisma's own included, and the application could not declare it elsewhere without a second, refused declaration.
- **Packages state the extensions their types need, and Prisma checks the contract declares them.** It would be a new construct for packages, for a failure PostgreSQL already reports inside the apply's transaction.
