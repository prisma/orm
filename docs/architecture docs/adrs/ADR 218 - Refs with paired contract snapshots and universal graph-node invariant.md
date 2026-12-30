---
type: ADR
title: "A migration starts only at a contract in the migration graph"
description: "A migration may start only at a contract that a migration on disk starts or ends at, or at the empty one. The exception is an empty graph: `migration plan` then also writes a first migration up to the `db` ref. Planning never opens a connection, and `db migrate` refuses a database whose signature is outside the graph."
x-presents: [POS-81724, POS-44908, POS-74183, POS-62109]
x-belongs-to: "/design/subjects/migrations/refs.md"
---

# ADR 218 — A migration starts only at a contract in the migration graph

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Refs](../../design/subjects/migrations/refs.md). <!-- recall -->

**Status:** Accepted

This file keeps its old name, because published packages link to it. It used to contain two more decisions, which now stand elsewhere. Snapshots are stored by the hash of their contract ([ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)), and [Refs](../../design/subjects/migrations/refs.md#which-commands-move-a-ref) says which commands move a ref.

## Context

Three things say where a project stands: refs name contracts, the migrations on disk form a graph of contracts, and the contract signature in the database names the contract with which it was last signed. If somebody develops with `db init` and `db update`, and then ships with `migration plan` and `db migrate`, the three can come apart without anybody noticing:

1. `db init` makes the database satisfy contract **A**, and signs it. There is no migration yet.
2. The developer changes the contract, and `db update` changes the database, signs it with contract **B**, and moves the `db` ref there. There is still no migration.
3. They change it again to **C**. `migration plan` starts at the `db` ref, and writes a migration from **B** to **C**.
4. On the developer's own database, which is signed with **B**, `db migrate` runs this migration. On every other database, such as production or a new one, it refuses, because no path in the graph leads to **B**.

So the migration works only where it was written, and may be committed before anybody notices.

## Decision

**A migration of the application may start only at a contract that is in the migration graph, or at the empty contract.**[^POS-81724] A contract is in the graph if a migration on disk starts or ends there. A valid hash that no migration names isn't in it. The rule is the same whether the start comes from `--from` or from the `db` ref. If the graph has migrations, `migration plan` and `migration new` refuse any other start with `MIGRATION.HASH_NOT_IN_GRAPH`. `migration ref set` is stricter: it accepts only a contract at which a migration ends.[^POS-96249]

[^POS-81724]: **POS-81724.** A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse. *Applies to:* The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from` or the `db` ref. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph.
[^POS-96249]: **POS-96249.** `migration ref set` must refuse a contract at which no migration ends. *Applies to:* Every ref of the application, also for a contract at which a migration only starts.

**On an empty graph, `migration plan` first writes the missing migration instead,** from the empty contract to the start, if the start comes from a ref. If the target is another contract than the start, it then writes the migration from there to the target.[^POS-44908] This needs a snapshot of the start, which `db update` has stored together with the ref. So the example above works: the first migration leads to **B** and the second to **C**, and both are visible in `git status` before the commit.

[^POS-44908]: **POS-44908.** If the migration graph is empty and the start is a contract with a snapshot, `migration plan` must first write a migration from the empty contract to this start, and then, if the target is another contract, one from there to the target. *Applies to:* The application's contract space, if the start comes from a ref, such as `db`. `migration new` refuses instead.

**`migration plan` never connects to a database.**[^POS-74183] It takes from the `db` ref with which contract the development database was last signed.

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Applies to:* Every target.

**`db migrate` refuses a database whose signature names a contract outside the graph,** with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, before it runs an operation. This holds for the contract space of an extension, too, except for one that ships no migrations.[^POS-62109] `migration plan` can't see such a database. If the signature is in the graph, but no path leads from there to the target, the code is `MIGRATION.PATH_UNREACHABLE`.

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Applies to:* Every contract space, on every target, also in a dry run. An extension that ships no migrations is the exception. `migration status` only warns.

**The refusal of a ref outside the graph prints commands that lead back into it, and doesn't guess the cause.**[^POS-72737] `db update` may have moved the ref, `db.json` may come from another branch, or a migration may have been removed. The way back is the same for all of these, and depends only on what the start was:

[^POS-72737]: **POS-72737.** The refusal of a start outside the graph must print commands that lead back into the graph, and must not guess why the contract is outside. *Applies to:* `migration plan` and `migration new` if the start is a ref, and `migration plan` if it is a full hash.

| Start | What the refusal prints | Why |
| --- | --- | --- |
| The `db` ref | The refused command without its `--to`, so to the emitted contract, from each end of the graph. Then `db update --advance-ref db`, if the ref isn't at the emitted contract[^POS-72737] | A plan to the ref's own contract could put a contract that `db update` only passed through into the history that ships |
| Another ref | `migration plan --from <end> --to <ref>`, then the refused command | The next deploy of this environment goes to the contract of the ref. The plan brings it into the graph, so that a path leads there |
| A full hash that no migration names | The refused command, from each ref in the graph, or if there is none, from each end of the graph | Only a contract in the graph can be a start[^POS-81724] |

`migration ref set` isn't among them, because it refuses a contract at which no migration ends.[^POS-96249] The [Migration System page](../subsystems/7.%20Migration%20System.md#migration-plan) describes the printed commands in detail.

## Consequences

- Whoever goes from `db update` to migrations gets migrations that also run on other databases.
- The first plan can write two directories instead of one.

## Alternatives considered

- **`migration plan` reads the signature from the database.** Rejected: planning would no longer work without a database, and later features would read more and more from it. The `db` ref and its snapshot achieve the same.
- **Refuse `--from` if it isn't at the end of the graph, once there are migrations.** Rejected: older projects often plan with `--from production` while the `db` ref is further on. This is a valid way to work.
- **Write the missing migration whenever the start is outside the graph.** Rejected: somebody who forgot `--from` would get migrations that they didn't want. So it happens only if the graph is empty.[^POS-64866]
- **A folder for each ref, with its own copy of the contract.** Rejected: existing projects would have to move their files, and the shared store has the contract already.

[^POS-64866]: **POS-64866.** If the start of a new migration is outside the migration graph, no command may write the missing migration to it without being asked. *Applies to:* The application's contract space. The only exception is `migration plan` on an empty graph.

