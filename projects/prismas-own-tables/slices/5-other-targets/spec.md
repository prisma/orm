# Slice 5: SQLite, MySQL, MariaDB and MongoDB get Prisma's own tables as a contract space

Part of [the plan](../../plan.md). Read [design.md](../../design.md) sections 1 to 8, [amendments.md](../../amendments.md) (sections 1, 3, 5, 7, 11, 12 and 13 above all), and the specs of slices 1 to 3 first. The design is strong guidance and our best effort, not a fixed specification. Its purpose is fixed: no upgrade within Prisma 8 fails because of Prisma's own tables, and every name and column Prisma keeps in a database at `8.0.0` is one we can keep for all of Prisma 8. Where the code shows the mechanism wrong, say so with evidence.

PostgreSQL is the pattern. Where this spec is silent, do what PostgreSQL does, and say in the pull request where a target had to differ and why.

## Delivery

Three pull requests, each from `origin/main`, in this order:

1. **SQLite.** Its runner already checks the schema of the application space only, so it has the fewest moving parts. It proves the shape for the other two.
2. **MySQL and MariaDB.** MariaDB uses MySQL's descriptor and adapter, so they change together.
3. **MongoDB.**

Each pull request carries its own docs and plan updates. A target that cannot be finished before `8.0.0` gets a ticket that stands alone, since these targets are at Early Access.

## What is true when this slice is done, on each target

1. **The target descriptor carries a Prisma space**, built as PostgreSQL's is: a contract, a first migration, a head ref and an emit config inside the target package, registered as the descriptor's `contractSpace`. The framework's phase (`applyInstalledContractSpace`) applies it before every command that changes the database. No framework change is expected; if one turns out to be needed, stop and raise it.
2. **A fresh database gets `prisma_signatures`, `prisma_config` and `prisma_ledger`** (MongoDB: three collections of those names), created by the first migration, and no `_prisma_marker`, `_prisma_ledger` or `_prisma_migrations`.
   - `prisma_signatures`: one row per contract space, with `space` (primary key), `core_hash`, `profile_hash`, `invariants` and `signed_at`. No `contract_json`, `canonical_version`, `app_tag` or `meta` (amendments section 3).
   - `prisma_config`: at most one row, holding the policies in the stored form the framework parses today.
   - `prisma_ledger`: as today's ledger, without the never-written `contract_json_before` and `contract_json_after`.
   - Column types are each database's idiomatic ones, matching what the target uses today.
3. **A database created by a release candidate is brought up to date with no manual step.** The first migration moves each marker row into `prisma_signatures`, moves the application row's `meta.policies` into `prisma_config`, copies the ledger, and drops the old tables. On MongoDB the signature documents and the ledger documents of `_prisma_migrations` go to their own collections, and the old collection is dropped. Each step is skipped when its result already holds.
4. **The first migration checks what it finds before adopting a table of these names.** A user's own `prisma_config` (or other name) whose columns are not Prisma's stops the command and names the object. On SQLite the release candidate's marker is accepted with either `updated_at` default (`datetime('now')` before `rc.15`, `strftime(...)` from `rc.15`). A Prisma 7 `_prisma_migrations` table on SQLite or MySQL is another tool's table and is left alone, as on PostgreSQL.
5. **The policies are read from and written to `prisma_config`** through the channel slice 3 added. Deleting the application's signature no longer resets them. A refused or failed read fails closed, as on PostgreSQL. A `meta` that is not valid JSON no longer reads as the default policies, since `meta` is gone.
6. **Commands that only read** (`db verify`, `migration status`, `migration log`, the client's check on first use) report `CONTRACT.PRISMA_SPACE_BEHIND` for a release candidate's database, and never plan from an empty one.
7. **The schema checks see the new tables only where they should.** Introspection hides Prisma's tables from the application's and extensions' spaces, and the Prisma space is not checked against a schema that hides its own tables. On PostgreSQL the runner checks the schema of the application space only; do the same, or show why a target needs otherwise.
8. **The bootstrap goes.** `ensureControlTables`, the `CREATE TABLE IF NOT EXISTS` builders and `db sign`'s second route are removed, as on PostgreSQL.
9. **Messages name the right table or collection.**

## Proof

- An upgrade test per target from a release candidate's database with an application row carrying `meta.policies`, an extension row and ledger rows: after `db migrate`, every row is in its new home, the old tables are gone, and the command obeys the moved policies. A second run changes nothing.
- A fresh-database test, a policies round trip, the runner's check that the policies did not change under it, and the reading commands on a release candidate's database.
- A user's own table of one of the new names stops the first migration.
- SQLite: both `updated_at` defaults are accepted.
- Each new test is seen to fail when the behaviour it covers is broken.

## Boundaries

- No framework change without raising it first.
- Removing the old names from the published target packages' APIs is an API break, recorded with upgrade instructions.
- PostgreSQL is unchanged.

## Docs

ADR 190 (MongoDB's migration state) updated in place; ADR 021, ADR 338 and ADR 339 where they name these targets' tables; the Migration System and MongoDB Family subsystem docs; the glossary; the `prisma-8` skill references; the upgrade instructions for each target; `scripts/lint-marker-word.mjs` once the old names are gone.
