# Slice 1b: Prisma waits until an index is finished

Tickets: TML-4483, TML-4510. Pull request: [#31648](https://github.com/prisma/orm/pull/31648), on `main`.

**Problem.** MongoDB lists an index as soon as it starts to create it, and goes on when the client is gone. Prisma takes every listed index as done. So if `prisma db migrate` is interrupted while MongoDB creates an index, the next run can sign the database although the index isn't finished. If documents repeat a value of a unique index, MongoDB then removes the index, and the database stays signed without it.

**Outcome.** An index counts as there only once MongoDB has finished it. The commands that change a database wait for it. Those that check one report it, and advise to wait.

## What belongs to this slice

- `db migrate`, `db init` and `db update` wait before they skip an operation that creates an index, and stop if MongoDB can't finish it.
- They also wait at the end of a run, when the schema is compared with the contract and only unfinished indexes differ.
- `db verify`, `db sign` and `db schema` tell a finished index from an unfinished one. In a sharded cluster, an index is unfinished as long as any shard (a server with a part of the data) is still creating it.
- **What MongoDB itself does with an index of the contract is never reported as an ordinary difference,** because the steps for one say to change the contract, the migration or the database. While MongoDB creates it, `db verify` and `db sign` print one step for it: wait, then run the command again. A wait that ends badly is reported as a failed wait, wherever the run waited.
- **In `packages/1-framework`,** only `in-progress` as a further reason for a difference, its step, its value in `--json`, and the summary of `db init` and `db update` when planned operations had nothing left to do. The README of the command line also links to what a dry run doesn't check. The cause means the same on every database, and no name, text or test there speaks of MongoDB or of indexes. Anything more there needs the owner's permission first.
- The permission `collStats`, which reading the state of an index needs, is checked before the first operation. MongoDB's built-in roles for reading and writing have it.
- An upgrade note: how to find an index that 8.0.1 signed without, what the user has to know before creating it, that a repeated run can take longer than the time limit of its job, and how to give the permission. It is no manual for creating indexes by hand.

## What does not

| Part | Where |
| --- | --- |
| Showing what a run is working on. A run that waits shows as little as a first run that creates the same index | TML-4724 |
| The error for an index that exists under another name, and its payload | TML-4484, TML-4686 |
| When two index filters count as the same | with TML-4484 |
| Steps in the errors of failed checks, such as for a database that had drifted before the run, but not for an index for which the run waited; going around a migration, planning one again, a refused rename | the later pull request on the steps |
| An index that only some shards of a cluster have: nothing is unfinished there, and waiting doesn't help | TML-4530 |
| An error of the driver that ends the wait, such as a lost connection | passed on as on `main` |
| Signing after each migration, so that the run after a stop repeats no finished migration | #31646 |
| Repairing a database that already lacks an index | nobody: the upgrade note says how to find it, and the user decides |

## Accepted

- A database user with a custom role that lacks `collStats` is refused. `db migrate --dry-run` doesn't warn of it.
- A run that until now signed wrongly can stop instead. As after every stop on `main`, the next one starts at the first pending migration again. #31646 ends that for finished migrations, TML-4578 is about the interrupted one. No release is cut between this slice and #31646 without need.
- If an unfinished index and an ordinary difference meet at the end of a run, the run stops at once with the general steps. They also cover the index, but its text says that MongoDB is still creating it, and that it counts as there once it is finished.
- Somebody created the index by hand, with the fields of its filter in another order: while it is unfinished, the run stops with a refusal instead of waiting. It never signs.

## Done when

1. With a real index that MongoDB is still creating, on a replica set and on a standalone server, the next run signs only after it is finished. If two documents repeat a value, it stops, and the error names the collection, the index and the value.
2. A plan that creates a new unique index and then drops the old one never drops the old one before the new one is finished.
3. If an index is gone after a run has waited for it at its end, the run doesn't sign. The error names the index and says when MongoDB removes one, but not that it did, because somebody can have dropped it. If nothing else differs, no step says to change the contract or the migration. Once the user has removed the repeated value and created the index, the same command signs.
4. Through the command line, with a real unfinished index: `db verify` reports it, `db sign` refuses, and the only step is to wait, also where the database's change policy permits only migrations (there with `db sign --force`). Another difference beside it keeps its own steps. `--json` has the reason `in-progress`, and `db schema` shows the index as not finished. In a sharded cluster, that holds while one shard is still creating it.
5. After a wait, the summary of `db init` and `db update` doesn't contradict the list below it, also if only some operations had nothing left to do.
6. Somebody who reads the framework's part for PostgreSQL finds it true there: `in-progress` fits an index that `CREATE INDEX CONCURRENTLY` is still creating, and its definition excludes one that such a command has left invalid. What PostgreSQL users see stays the same, except the summary when planned operations had nothing left to do.
7. A user without `collStats` is refused before the first operation, by an error that names the permission. One with the role `readWrite` isn't.
8. The upgrade note has been followed on a real server, with the least lucky choice that the text allows.
9. The rules, ADRs, reference pages and the skill are corrected: none says that a listed index counts as there, or advises to change the contract for an unfinished one. ADR 038, the error reference and `running.md` have the ending of criterion 3.

**A review finding** is held against this page. What lies outside becomes a ticket, unless this change causes the fault or makes it worse.
