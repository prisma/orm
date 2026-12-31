---
type: ADR
title: "A migration starts only at a contract in the migration graph"
description: "A migration may start only at a contract that a migration on disk starts or ends at, or at the empty one. The exception is an empty graph: from a ref, `migration plan` then also writes a first migration up to it. Planning never opens a connection, and `db migrate` refuses a database whose signature is outside the graph."
x-presents: [POS-81724, POS-44908, POS-74183, POS-62109]
x-belongs-to: "/design/subjects/migrations/refs.md"
---

# ADR 218 — A migration starts only at a contract in the migration graph

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Refs](../../design/subjects/migrations/refs.md). <!-- recall -->

**Status:** Accepted

## Context

A database can move without a migration, and then the migrations on disk don't know its contract. This happens to everybody who develops with `db init` and `db update` first, and ships with migrations later. Without the rule below, it would go like this:

1. `db init` makes the database satisfy contract **A**, and signs it. There is no migration yet.
2. The developer changes the contract, and `db update` changes the database, signs it with contract **B**, and moves the `db` ref there. There is still no migration.
3. They change it again to **C**. `migration plan` starts at the `db` ref, and writes a migration from **B** to **C**.
4. On the developer's own database, which is signed with **B**, `db migrate` runs this migration. On a database that isn't at **B**, such as production or a new one, it refuses, because no path in the migration graph leads to **B**.

The developer doesn't notice, because it works for them, and commits the migration.

## Decision

**A migration of the application may start only at a contract that is in the migration graph, or at the empty contract.**[^POS-81724] A contract is in the graph if a migration on disk starts or ends there. Once there are migrations, `migration plan` and `migration new` refuse any other start with `MIGRATION.HASH_NOT_IN_GRAPH`, whether it comes from `--from` or from the `db` ref.

[^POS-81724]: **POS-81724.** A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse. *Scope:* The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from`, the `db` ref or the ref after `--advance-ref`. The error is `MIGRATION.HASH_NOT_IN_GRAPH`. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph, if the start comes from a ref.


**Before the first migration, `migration plan` writes the missing one itself.** The graph is empty then, so the rule alone would refuse every `db` ref. If the start comes from a ref, the command first writes a migration from the empty contract to the start. If the target is another contract, it then writes the migration from there to the target.[^POS-44908] In the example, the first one leads to **B** and the second to **C**. The command takes the contract of the start from the snapshot store, where `db update` has put it together with the ref. `migration new` refuses instead, and asks for `migration plan` first. While there are no migrations, neither command accepts a hash as the start.

[^POS-44908]: **POS-44908.** If the migration graph is empty and the start is a contract with a snapshot, `migration plan` must first write a migration from the empty contract to this start, and then, if the target is another contract, one from there to the target. *Scope:* The application's contract space, if the start comes from a ref, such as `db`. A hash as the start is refused as long as there are no migrations. `migration new` refuses instead of writing the first migration, unless `--from @empty` is passed.


**`migration plan` never connects to a database.**[^POS-74183] It relies on the `db` ref for the contract of the development database. This is the price of planning without a database: the ref can be behind, or [come from a colleague](../../design/subjects/migrations/refs.md#the-ref-db-normally-records-the-contract-of-your-development-database).

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Scope:* Every target.


**`db migrate` refuses a database whose signature names a contract outside the graph,** with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, before it runs an operation. This holds for the contract space of an extension, too, except for one that ships no migrations.[^POS-62109] In the example, a colleague's database that is still signed with **A** is refused ([ADR 307](ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md) says what helps there).

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Scope:* Every contract space, on every target, also in a dry run. The error is `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. An extension that ships no migrations is the exception. `migration status` only warns.


**The refusal of a start outside the graph prints commands that lead back into it, and doesn't guess the cause.**[^POS-72737] `db update` may have moved the ref, `db.json` may come from another branch, or a migration may have been removed: the way back doesn't depend on that, but only on the [kind of start](../subsystems/7.%20Migration%20System.md#migration-plan). They never include `migration ref set`, because it refuses a contract outside the graph.[^POS-96249]

[^POS-72737]: **POS-72737.** The refusal of a start outside the graph must print commands that lead back into the graph, and must not guess why the contract is outside. *Scope:* `migration plan` and `migration new` if the start is a ref, and `migration plan` if it is a full hash.
[^POS-96249]: **POS-96249.** `migration ref set` must refuse a contract that is not in the migration graph. *Scope:* Every ref of the application.


## Consequences

- Whoever goes from `db update` to migrations gets migrations that run on a new database, too. A graph that already starts at a contract to which no migration leads isn't repaired by this rule.
- The first plan can write two migrations instead of one. Both are visible in `git status` before the commit.

## Alternatives considered

- **`migration plan` reads the signature from the database.** Rejected: planning would no longer work without a database, and later features would read more and more from it.
- **Refuse `--from` if later migrations already lead on from there.** Rejected: older projects often plan with `--from production` while the `db` ref is further on. This is a valid way to work.
- **Write the missing migration whenever the start is outside the graph.** Rejected: somebody who forgot `--from` would get migrations that they didn't want. Before the first migration, there is no other contract in the graph that they could have meant.[^POS-64866]
- **A folder for each ref, with its own copy of the contract.** Rejected: existing projects would have to move their files, and the snapshot store has the contract already.

[^POS-64866]: **POS-64866.** If the start of a new migration is outside the migration graph, no command may write the missing migration to it without being asked. *Scope:* The application's contract space. The only exception is `migration plan` on an empty graph.


## Note on the file

It keeps its old name, because published packages link to it. Two former decisions of this record stand elsewhere now: how snapshots are stored ([ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)), and [which commands move a ref](../../design/subjects/migrations/refs.md#by-default-db-migrate-and-db-update-change-only-the-ref-db).
