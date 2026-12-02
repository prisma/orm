---
changes:
  - id: sql-reused-storage-is-asked
    summary: |
      On PostgreSQL and SQLite, a change that removes a model, field or enum value and adds another stored the same way (the same table, column or stored value) now asks about the removed one. Pass `--rename Old:New` to keep its data, as before, or `--delete Old` to start the new one empty.
  - id: sql-enum-rename-to-a-freed-value
    summary: |
      `--rename Role.A:Role.V` is no longer refused when a new enum value has the old stored value of `Role.A`. An enum value that keeps its name may take the stored value of one the change removes; the removed one is asked about.
  - id: migration-plan-same-storage
    summary: |
      `migration plan` now plans from the snapshot of the contract it starts from even when the database's structure does not change. It asks about what such a change would lose, offering `--rename` and not `--delete`, and writes no migration for a rename. A swap of two tables or columns of the same shape, which it used to report as no change, is now refused, as by `db update`. `db update --db <url>` now writes the snapshot of the contract it applies, though it advances no ref. A command that answers no question, such as `db init` or `db sign`, no longer replaces the snapshot of another contract for databases of the same structure when a plan from it would ask; it keeps it and says so.
---

# A new model, field or enum value stored where a removed one was is asked about

Nothing pairs a removed model, field or enum value with a new one that uses its table, column or stored value. Before, the data of the removed one read as the new one's, with no question. Now the command asks about the removed one. Only a new field of the same model counts as reusing a removed field's column, so a field moved between a base model and its variant keeps its column with no question.

## `sql-reused-storage-is-asked`

Before, removing `model Account` and adding `model Person` with `@@map("accounts")` planned nothing, and the rows of `Account` became rows of `Person`. The same held for a field (`nick @map("n")` replaced by `alias @map("n")`) and an enum value (`CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"`).

Now `db update` and `migration plan` ask:

```text
✘ [CLI.CONSENT_REQUIRED] This command requires explicit consent, but it was not provided.
→ Run the command again with --rename Account:Person
→ Run the command again with --delete Account
```

To keep the data, as before, pass the rename:

```bash
prisma db update --rename Account:Person
prisma db update --rename User.nick:User.alias
prisma db update --rename Status.CANCELLED:Status.VOIDED
```

To let the data go, pass `--delete Account`, `--delete User.nick` or `--delete Status.CANCELLED`. `Person` then starts empty. A new optional field starts empty, or with its default; a new required field gets a temporary value in every row (such as `''`) when the plan can give one, and otherwise takes its default when every row can hold it; one that no one value fits (an enum, one in a unique constraint, or a foreign key) can be added only to an empty table, so on a table with rows `--delete User.nick` stops before changing anything. In a required field, `--delete Status.CANCELLED` works only once no row holds `"cancelled"`; until then it stops before changing anything. A script that ran such a change with no flag now fails with `CLI.CONSENT_REQUIRED`; add the flag it prints. On PostgreSQL, the delete of every row of a table that `--delete Account` plans stops before it runs, changing nothing, when row-level security filters the table's rows for the role that applies it, since that role would leave the rows it cannot see; apply it as a superuser, a role with `BYPASSRLS`, or the table's owner when the table does not force row-level security. On PostgreSQL, `--delete User.nick` is refused, with the rename offered, when a row-level security policy of a table the contract does not manage uses the column, or another object the plan does not drop first, such as a view, a trigger or a foreign key from a table the contract does not declare, and under `migration plan` when another contract space declares the default namespace or one the contracts name; `db update --delete User.nick` against a database works there. On SQLite, `db update --delete User.nick` is refused the same way when a view or trigger names the column, or when dropping it rebuilds the table (because a key or index names the column) and a view or another table's trigger names the table, or the table has a trigger of its own, which the rebuild would drop. Under `migration plan`, which cannot see triggers, the drop checks for such a trigger when it is applied and stops, changing nothing. To find these objects, `db schema --json` now lists on each PostgreSQL table, under `columnDependents`, the objects that keep the database from dropping one of its columns, other than policies it lists under their own table; a foreign key into the table appears there as well as on the table it belongs to. On SQLite, `db schema --json` now lists under `annotations.sqlite.dependents` of a table the views and triggers whose SQL names it, with the columns each names (a text match, so it may list a column the SQL does not use).

`db init` and `db update` now write `migrations/snapshots/<hash>/` on every apply, even with `--db`, in CI and with `--no-advance-ref`, where they write no ref, so a later `db update` against that database plans from it. Commit the folder to version control. A pipeline that runs these commands may now find new files in that folder, or a changed one when the run answered a question about a change that needed no change to the database's structure: commit them, or expect the changes. A snapshot that cannot be written is the warning `MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`, and the command still exits 0; when the run answered statements, run the command it prints, so the next run does not ask again.

## `sql-enum-rename-to-a-freed-value`

Before, with `Role { A = "a", B = "b" }` changed to `Role { V = "v", N = "a", B = "b" }`, `--rename Role.A:Role.V` was refused because `N` stores `"a"`. Now it rewrites the rows of `A` to `"v"`, and `N` starts with none. `--rename Role.A:Role.N` keeps them under `N`.

Before, `Status { ARCHIVED = "archived", DONE = "done" }` changed to `Status { ARCHIVED = "done" }` was refused, with a route in two plans. Now it is one plan: it asks about `Status.DONE`, removes `"done"`, then replaces `"archived"` with `"done"`. The route in two plans still works.

## `migration-plan-same-storage`

When your change needs nothing in the database's structure to change, such as the `Account` to `Person` change above, `migration plan` used to report no change. Now it asks. With `--rename Account:Person` it writes no migration, since the data already reads as `Person`. It does not offer `--delete Account`: `db migrate` would run no migration on the databases whose structure already matches your contract, so no migration can delete the data. To delete the rows instead, delete them by hand in each of those databases, then answer with `--rename Account:Person` to `prisma migration plan`, which records it without connecting to a database (use this when your databases' change policy refuses `db update`); with the rows gone, the rename has the same result as a delete. In place of the rename, run `prisma db update --delete Account` against one of those databases; it deletes nothing more. For an enum value in a required field, first change the field in every row that holds its stored value to another of the enum's stored values, since the migration that `--delete` runs stops if any row holds it; not to that of the new enum value with the same stored value, which also stores it. For a field, change the column's values to what the new field should hold, then record them with `--rename` (for example `--rename User.nick:User.alias`), on `migration plan` or `db update`.

One answer covers every database whose structure matches the contract. The project keeps one contract per storage hash, so after `db update --delete Account` against one database, the others are not asked again, and their rows read as `Person`'s; `db update` warns of this and says what to change by hand in any of them that still holds the data it deleted; for an enum value it names the stored value, and the new enum value not to use when it has the same stored value.

A command that answers no question does not decide this for other databases. Before, `db init --db <new database>` at `Person` replaced the project's contract snapshot for databases of that structure, and `db update` against a database that still held `Account` rows then asked nothing. Now `db init` and `db sign` keep the `Account` contract when a plan from it would ask, and say `This run kept the contract snapshot in migrations/snapshots/<hash>/, an earlier version of your contract that describes the same database structure, which db update compares your contract with.` The next `db update` against a database whose structure matches your contract asks about `Account`, on whichever database it runs against, the new one included; answer with `--rename Account:Person` to keep the rows. That first answer is recorded for all of those databases, and later `db update` runs do not ask, so give it on a database that holds `Account` rows: the new database holds rows written for `Person`, and `--delete Account` there would delete them. A run that cannot tell whether a plan from the earlier contract asks also keeps it, and the warning gives the reason. A stored contract that exists but cannot be read (a missing or empty `contract.json` in its folder, a file that does not parse, has no format version, does not match its hash, or no longer deserializes) is never replaced: `db update` against a database at it refuses with `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`, and `db init` and `db sign` keep it and warn. Follow the fix the message gives first: for a file an earlier release wrote, the upgrade instructions of each release since; otherwise restore the file from version control. Before, `db update` warned and planned without it, so it could not see that `Person` is stored where `Account` was, asked nothing, and replaced the file.

A swap of two tables or columns of the same shape (`User` moves to `accounts` and `Account` to `users`) used to be reported as no change by `migration plan`, and the rows then read as the other model's. It is now refused, as `db update` refuses it; its message gives a route through names nothing uses.
