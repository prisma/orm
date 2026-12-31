# Slice 1b: Prisma waits until an index is finished

Ticket: TML-4483. Pull request: [#31648](https://github.com/prisma/orm/pull/31648), on `main`.

**Problem.** If `prisma db migrate` is interrupted while MongoDB creates an index, the next run can sign the database although the index isn't finished, because MongoDB lists an index before it is finished, and Prisma takes every listed index as done. If documents repeat a value of a unique index, MongoDB then removes the index, and the database stays signed without it.

**Outcome.** An index counts as there only once MongoDB has finished it. The commands that change a database wait for it. Those that check one report it.

## What belongs to this slice

- `db migrate`, `db init` and `db update` wait before they skip an operation that creates an index, and stop if MongoDB can't finish it.
- At the end of a run, before the schema is compared with the contract, they also wait for an unfinished index of the contract that no operation of the run creates. Otherwise the run would stop after its operations, and the next one would repeat them.
- `db verify`, `db sign` and `db schema` tell a finished index from an unfinished one. In a sharded cluster, an index is unfinished as long as any shard is still creating it.
- The permission `collStats`, which reading this needs, is asked for before the first operation. An error of its own says what is missing.
- The errors in which the waiting itself can end.
- The rules, ADRs and reference pages that say when an index counts as there.
- An upgrade note: how to find an index that 8.0.1 signed without, what the user has to know before creating it, and how to give the permission. It is no manual for creating indexes by hand.

## What does not

| Part | Where |
| --- | --- |
| The error for an index that exists under another name, and its payload | TML-4484, TML-4686 |
| When two index filters count as the same | with TML-4484 |
| Steps in the errors of failed checks, going around a migration, planning one again, a refused rename | the later pull request on the steps |
| An index that only some shards of a cluster have: nothing is unfinished there, and waiting doesn't help | TML-4530 |
| An error of the driver that ends the wait, such as a lost connection: passed on as on `main` | TML-4673 |
| Signing after each migration, so that the run after a stop repeats no finished migration | #31646 |
| Repairing a database that already lacks an index | nobody: `db verify` shows it, the upgrade note has the agent show it to the user, and the user decides |

## Accepted

- A command can wait for hours without a sign of progress.
- A database user with a custom role that lacks `collStats` is refused. `db migrate --dry-run` doesn't warn of it.
- On `main`, a run that stops isn't recorded, so the next one starts at the first migration again and repeats operations without a check, such as a `dropCollection`. That is so after every stop today. The waiting adds one: a run that until now signed wrongly can stop instead. #31646 ends the repeating of finished migrations. Operations of the migration that was interrupted can still run again (TML-4578). The coordinator has agreed that no release is cut between the two without need.
- Because an unfinished index is a difference now, `db verify` and `db sign` print their general steps for it: change the database or the contract, or, where the database's policy permits only migrations, sign an earlier contract. None of them fits. Waiting is right, and the message above the steps says so. Better steps need a change in `packages/1-framework`: TML-4510, before GA.
- Somebody created the index by hand, with the fields of its filter in another order: while it is unfinished, the run stops with a refusal instead of waiting. It never signs.

## Done when

1. With a real index that MongoDB is still creating, on a replica set and on a standalone server, the next run signs only after it is finished, and stops if two documents repeat a value.
2. A plan that creates a new unique index and then drops the old one never drops the old one before the new one is finished.
3. `db verify` reports an unfinished index, and `db sign` refuses, also through the command line.
4. A user without `collStats` is refused before the first operation, by an error that names the permission.
5. The upgrade note has been followed on a real server, with the least lucky choice that the text allows.

**A review finding** is held against this page. What lies outside becomes a ticket, unless this change causes the fault or makes it worse.
