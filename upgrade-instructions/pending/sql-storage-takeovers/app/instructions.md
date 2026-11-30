---
changes:
  - id: sql-storage-takeover-is-asked
    summary: |
      On PostgreSQL and SQLite, a change that removes a model, field or enum member and adds another stored the same way (the same table, column or stored value) now asks about the removed one. Pass `--rename Old:New` to keep its data, as before, or `--delete Old` to start the new one empty.
  - id: sql-enum-rename-to-a-freed-value
    summary: |
      `--rename Role.A:Role.V` is no longer refused when a new member stores the old value of `Role.A`. A member that keeps its name may take the stored value of a member the change removes; the removed member is asked about.
  - id: migration-plan-same-storage
    summary: |
      `migration plan` now plans from the snapshot of the contract it starts from even when the storage does not change. It asks about what such a change would lose, offering `--rename` and not `--delete`, and writes no migration for a rename. A swap of two tables or columns of the same shape, which it used to report as no change, is now refused, as by `db update`. `db update --db <url>` now writes the snapshot of the contract it applies, though it advances no ref.
---

# A new model, field or enum member in the storage of a removed one is asked about

Nothing pairs a removed model, field or enum member with a new one that uses its table, column or stored value. Before, the data of the removed one read as the new one's, with no question. Now the command asks about the removed one.

## `sql-storage-takeover-is-asked`

Before, removing `model Account` and adding `model Person` with `@@map("accounts")` planned nothing, and the rows of `Account` became rows of `Person`. The same held for a field (`nick @map("n")` replaced by `alias @map("n")`) and an enum member (`CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"`).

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

To start the new one empty, pass `--delete Account`, `--delete User.nick` or `--delete Status.CANCELLED`. A script that ran such a change with no flag now fails with `CLI.CONSENT_REQUIRED`; add the flag it prints.

## `sql-enum-rename-to-a-freed-value`

Before, with `Role { A = "a", B = "b" }` changed to `Role { V = "v", N = "a", B = "b" }`, `--rename Role.A:Role.V` was refused because `N` stores `"a"`. Now it rewrites the rows of `A` to `"v"`, and `N` starts with none. `--rename Role.A:Role.N` keeps them under `N`.

Before, `Status { ARCHIVED = "archived", DONE = "done" }` changed to `Status { ARCHIVED = "done" }` was refused, with a route in two plans. Now it is one plan: it asks about `Status.DONE`, removes `"done"`, then replaces `"archived"` with `"done"`. The route in two plans still works.

## `migration-plan-same-storage`

When the change keeps the storage, such as the `Account` to `Person` change above, `migration plan` used to report no change. Now it asks. With `--rename Account:Person` it writes no migration, since the data already reads as `Person`. It does not offer `--delete Account`: no migration can carry it, since a database already at that storage runs no migration to reach it. To start `Person` empty, delete the rows of `accounts` in each database yourself, then pass `--rename Account:Person`.

One answer covers every database at that storage. The project keeps one contract per storage, so after `db update --delete Account` against one database, another database at the same storage is not asked again, and its rows read as `Person`'s.

A swap of two tables or columns of the same shape (`User` moves to `accounts` and `Account` to `users`) used to be reported as no change by `migration plan`, and the rows then read as the other model's. It is now refused, as `db update` refuses it; its message gives a route through names nothing uses.
