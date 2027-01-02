---
type: ADR
title: "Migration intent is stated on the command line, not in the contract"
description: "If a change could mean several things, the user says which with `--rename`, `--delete`, `--convert` or `--backfill`, in the contract's names. The contract source has no hint. The planner never guesses a rename, except that MongoDB pairs models by collection. It asks before data is lost unless the database's policy permits it. SQL and values belong in `migration.ts`, not on the command line."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/data-contract.md"
  - "/design/subjects/declined-features.md"
---

# ADR 348 — Migration intent is stated on the command line, not in the contract

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted

## Decision

When a change between two contracts could mean more than one thing, the user says which on the command line, in the names of their contract:

```bash
prisma migration plan --name tidy-users --rename Profile:User --rename User.name:User.fullName --delete Legacy
prisma db update --rename Profile:User --delete Legacy --allow User
```

- **Four verbs over the contract's own names.** `--rename` keeps data under a new name (a namespace, model, field, enum value or value object field). `--delete` consents to losing a subject's data. `--convert` answers a type change, or a changed discriminator value, by keeping the data. `--backfill` asks for a step that fills a field that has become required. `db update` adds `--allow`, consent to an operation that changes who can read or write a model's data.
- **Statements never enter the contract.** They are not part of `contract.json` or its hashes. For `migration plan` the written migration is the record of what was meant; for `db update`, the database is.
- **The planner never guesses a rename.** A model, field or enum value with the same coordinate on both sides is the same thing ([ADR 324](<./ADR 324 - The same coordinate is the same object.md>)), and the planner does not infer a rename from similar shapes. ADR 324's one exception is MongoDB, where a model that no statement and no name pairs is paired by the collection it keeps. A change that would lose data is planned only when a statement covers it, or, for `db update`, when the database's data protection policy permits data loss. Otherwise each uncovered loss becomes a question: in a terminal the command asks it, and the answer is the same statement; where nobody can answer, the command fails and prints the flags that answer it.
- **No value or expression on the command line.** `--convert` of a field and `--backfill` write a placeholder into `migration.ts` where the conversion or the value goes, and the user writes it there. `--convert` of a variant needs no code: the plan rewrites the stored discriminator value.
- **One meaning for both commands.** `migration plan` and `db update` share the planner, so a statement means the same to both; `db update` is a migration planned in memory and applied at once. `--convert` of a field and `--backfill` need a slot in a migration file, so `db update` refuses them (`MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE`); it runs `--convert` of a variant.
- **A statement that cannot be used is an error.** A name that does not resolve in the origin or destination contract, a rename onto an existing name, a statement a control policy forbids, or a consent that answers no question all fail before anything is written or applied.

[Migration System § Statements](../subsystems/7.%20Migration%20System.md#statements) has the full behaviour: the questions, the resolution of names against the origin and destination contracts, and what each statement produces on each database.

## Why

The two contracts cannot say whether a model that is gone was renamed or meant to be deleted, or whether a type change should keep the data. Something has to say it, and the user is the only one who knows.

A statement applies to one planning run. Nothing has to be left in the source afterwards, and nothing has to track whether every environment has used it: the migration file carries the operations it produced, and `db update` applies at once and keeps no migration file, so its statements apply to that one run and leave nothing for another environment to replay.

The user writes the names they wrote in the contract source, never storage names, SQL or literal values, because the contract source is the vocabulary they work in. A conversion or a fill value needs the expressiveness of the migration file, which is where the hand-written route already is; a statement is a shorthand for what a user could write in `migration.ts` by hand, and that route stays.

Refusing to guess keeps planning deterministic and makes data loss something a person chose. Asking each question in a terminal, with the answers spelled as the flags, keeps the interactive path and the scripted path the same.

## Consequences

- Both sides of a statement resolve against a contract, so the old names need the origin contract. `migration plan` has it from its origin; `db update` reads it from the snapshot of the contract the database is signed with. When there is none, a `--rename`, `--convert` or `--backfill` statement fails with `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`, which says how to store one; `--delete` and `--allow` need no origin contract.
- A script that always passes the same statement fails on the second run, because the old name no longer exists. That is deliberate: a statement is intent for one run.
- Some changes are not offered as statements and stay hand-written migrations: splitting or merging tables, moving a field between models, changing a primary key, moving a variant between single-table and multi-table storage, making an existing model a variant.
- Moving a variant between single-table and multi-table storage stays hand-written, but the planner does not leave the user to notice it. Its plan starts with a check that the base table holds no row of the variant, which stops the apply before anything changes and says how to write the move by hand. Because of that check, the plan drops the columns or the table only the moving variant used without a question: they hold none of its values. Once the user deletes the check to apply a hand-written move, their copy of the rows takes its place. On PostgreSQL it also clears the variant's values from columns other variants keep, after the structural steps and without a question, for the same reason; on SQLite and MySQL the hand-written copy does it.
- A variant field that leaves a column another variant keeps (`Bug.note` renamed or removed while `Chore.note` stays in `note`) is cleared from that variant's rows, and the plan asks about it as `--delete Bug.note`. This is on PostgreSQL only for now; SQLite and MySQL keep the old values in the column.

## Alternatives considered

- **A hint in the contract source, such as `@@hint(was: "Profile")`.** Intent in the source has to survive until every environment has applied it, which needs rules for spent and ignored hints and a contract section the hashes and snapshots must leave out. Atlas and Terraform both moved from the command line to a declaration in the source, because a command-line statement is not in version control and a prompt cannot be answered by a script. Here the migration file is in version control, and every question is answerable by a flag.
- **Detecting rename candidates and asking "did you rename X to Y?"**, as Django and Drizzle do. It guesses, it helps only when a candidate pair exists, and those tools carry open complaints that a script cannot answer it ahead of time.
- **A conversion expression or a fill value on the command line,** such as `--convert User.age:"nullif(trim($value),'')::integer"` or `--fill 0`. Users cannot be expected to type SQL into a shell, and a JSON literal has no types, which reopens the gap the data-type and cast design closes for defaults ([ADR 254](<./ADR 254 - Data types and casts.md>)).
- **`--placeholder` in place of `--convert`.** It names the mechanism, not the intent, and would let the planner never do more of the work without changing the flag.
- **A blanket `--confirm` for every destructive change.** It consents to losses the user has not seen; `--delete` names each subject.

What would reopen this decision: none is recorded.
