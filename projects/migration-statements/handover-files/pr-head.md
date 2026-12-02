## Linked issue

Part of TML-3474 ([Linear](https://linear.app/prisma-company/issue/TML-3474/plan-migration-statements)). The first of two pull requests for this case; MongoDB follows.

## At a glance

A user deletes a model and writes a new one that happens to use the same table:

```prisma
// before                              // after
model Account {                        model Person {
  id   Int    @id                        id   Int    @id
  name String                            name String
  @@map("accounts")                      @@map("accounts")
}                                      }
```

Before this change, `db update` and `migration plan` saw the same table, planned nothing, and every `Account` row silently became a `Person` row. Now `db update` stops and asks:

```text
Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person". Deleting deletes them, so "Person" starts empty. Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.
✘ [CLI.CONSENT_REQUIRED] This command requires explicit consent, but it was not provided.
→ Run the command again with --rename Account:Person
→ Run the command again with --delete Account
```

`migration plan` asks the same question. In this example it offers only `--rename`, because a migration could not delete the rows; "When the database does not change at all" explains why.

## Summary

The user may mean "Account is now called Person, keep the rows", or "Account is gone, Person starts empty"; Prisma cannot tell, so it asks, as it already does for every other change that loses data. The same holds for a new field that reuses a removed field's column and a new enum member that reuses a removed member's stored value, on PostgreSQL and SQLite.

## What the two answers do

For a model:

- `--rename Account:Person` keeps the rows; they now belong to `Person`.
- `--delete Account` deletes them, so `Person` starts empty. The table itself stays, because other tables' foreign keys may point at it. If a foreign key would delete or block rows in another table, the question names that table.

For a field (`nick @map("n")` replaced by `alias @map("n")`), `--rename` keeps the column's values. `--delete` drops the column and adds it again for the new field, as for any new field:

- an optional field starts empty, or with its default;
- a required field gets a temporary value in every row, such as `''`, which the user then replaces; under `migration plan`, `--backfill User.alias` lets the user write those values in `migration.ts` instead;
- a required field with no temporary value takes its default, if every row can hold it;
- a required field no single value fits (an enum, a unique field or a foreign key) can be added only to an empty table, so on a table with rows the migration stops before changing anything.

The question says which of these happens. For an enum value (`CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"`), `--rename` keeps the stored values. `--delete` clears them from an optional field and removes them from a list. In a required field it works only once no row holds the value; until then the migration stops before changing anything, and the question says so.

A removed model, field or member is never matched to a new one just because they are stored in the same place. There is one exception. A model can be a variant of a base model (`@@base`), stored in the base model's table. A field that moves from the base model to its variant, or back, keeps its column and values, as a move should.

## When the database does not change at all

In the example, the database needs no change: the table is the same. A contract's storage hash is a hash of its `storage` section, the tables, columns and indexes it describes (not the rows), so here the hash does not change. Both commands used to compare only storage hashes, so they saw no change. They now compare the new contract with the previous one. That includes the first migration `migration plan` writes for a project whose database is already at the contract's storage hash. The comparison raises two problems.

**Where the previous contract comes from.** The project keeps a contract snapshot, a copy of a contract, under `migrations/snapshots/<hash>/`, one per storage hash. Every database at one storage hash shares it. Once a user has answered, the snapshot must hold the new contract, or the next run would ask again, and answering that repeat with `--delete` would delete the new `Person` rows. But a run that has not been asked must not replace it, or the databases that still hold `Account` rows would never be asked. So the snapshot is replaced only by a run that answered every question a plan from the snapshot would ask, or when that plan asks none. With two databases, `staging` (holds `Account` rows) and a fresh `test`:

1. `db init --db <test>` creates the tables for `Person`. A plan from the `Account` snapshot would ask about `Account`, and `db init` takes no answers, so it keeps the snapshot and prints `This run kept the contract snapshot in migrations/snapshots/<hash>/, an earlier version of your contract that describes the same database structure, which db update compares your contract with.`
2. `db update` against `staging` asks about `Account`. Had step 1 replaced the snapshot, `staging` would never be asked and its rows would silently become `Person` rows.
3. The first answer is recorded for every database at that storage hash. So the message says to answer on a database that still holds the old data, such as `staging`, not on `test`, where `--delete Account` would delete rows written for `Person`.

**`migration plan` cannot offer `--delete` here.** A migration only runs on a database whose storage hash differs from its target, so a database already at this storage hash would never run a migration that deletes the rows. The message gives the route that works instead: delete the rows by hand, then record the answer once.

```sql
-- in each database that still holds Account rows
DELETE FROM accounts;
```

```bash
prisma migration plan --rename Account:Person
```

Once no database holds the rows, a rename and a delete leave the same result, so recording the rename records the answer. It writes no migration and needs no database. `prisma db update --delete Account` records the same answer when run against any one database at that storage hash, since `db update` changes a database directly and needs no change of storage hash.

## Pipelines, and a snapshot that cannot be used

- **`db init` and `db update` record the contract snapshot by the rule above on every run that changes a database**, whether or not they also move a ref. (A ref is a named pointer, such as `db`, to the contract a database is at; moving it is "advancing" it.) That includes `--db`, `--no-advance-ref` and CI, where until now they wrote nothing. This settles a question the decision record on refs in CI (ADR 343) had left for later work, and it overrules that record's choice not to store the snapshot there: an unrecorded answer is worse than a new file in a pipeline's checkout. The folder belongs in version control, so a pipeline may now leave new or replaced files there. `db sign` records it by the same rule when it advances a ref.
- **If the snapshot cannot be written after the database changed,** the run still succeeds and warns with `MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`. When the run had answered a question, the warning says the answer was not recorded, so the next run asks again, and prints the command that repeats the answer, including answers given at the prompt.
- **A snapshot that exists but cannot be read** is never replaced or planned around, since without it `db update` cannot see that `Person` reuses `Account`'s table. `db update` stops with `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`, leading with the fix for what made the file unreadable (for example the upgrade instructions, or restoring it from version control). A snapshot folder the file system refuses to read stops `migration plan` too. `db init` and `db sign` keep an unreadable file and warn.

## Breaking changes

- A change like the one above, made with no flag, now stops with `CLI.CONSENT_REQUIRED` and needs `--rename` or `--delete`.
- `migration plan` asks before writing a project's first migration when the database is already at the contract's storage hash, as described above.
- `db update` fails with `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE` when the stored copy of the previous contract cannot be read. Until now it warned and carried on.
- `db init` and `db update` in CI now write files under `migrations/snapshots/`.
- New refusals, listed in the next section.

## Other changes this one needs

Dropping a reused column or emptying a reused table has to be safe for every other object that uses it, so the SQL family's statement planner (`planStatements`, which plans each answered question) learns what those objects are:

- **New refusals**, each naming a working route (usually the rename):
  - a reused column that is a primary key, or that another table's foreign key references, since `--delete` cannot drop it;
  - a variant renamed to a model with no base model;
  - a reused column that another object uses in a way the drop would break. On PostgreSQL: a row-level security policy on a table the contract does not declare, a view, or a foreign key in any schema. On SQLite: a view or another table's trigger that names the column, or a trigger on the table, which SQLite loses when the drop has to rebuild the table. `db update` reads these from the database and refuses before asking;
  - under `migration plan`, which plans from contracts and cannot see objects declared by another contract space (an extension's own tables and types), the drop of a reused column whenever another contract space exists; `db update --delete` against a database works instead;
  - two tables of the same shape trading names (`User` moves to `accounts`, `Account` to `users`): `migration plan` used to report this as no change, and now refuses it as `db update` already did.
- **SQLite checks for triggers when a reused column's drop runs.** `migration plan` cannot see triggers, so the drop checks `sqlite_master` when it runs and stops with `MIGRATION.PRECHECK_FAILED`, naming the triggers, if one would be lost or broken. The migration file records this check on the drop (see API changes).
- **Plans for PostgreSQL tables with check constraints get shorter.** Dropping a column now drops only the checks that name it. Before, dropping any column dropped every check on the table and added them back. Already generated migrations are unchanged.
- **A unique index declared in a SQLite contract is now created unique.** The rebuild that drops a reused column must keep it, and on `main` every SQLite path created it as a plain index, so `db init` failed its verification.
- **A new enum member may take the stored value of a member renamed away.** With `Role { A = "a", B = "b" }` changed to `Role { V = "v", N = "a", B = "b" }`, `--rename Role.A:Role.V` used to be refused because `N` stores `"a"`. It is now allowed: the rows move to `"v"`, and `N` starts with none. Without this, the new question would offer a rename that is then refused.

