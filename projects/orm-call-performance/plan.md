# Plan: ordinary ORM calls faster than Prisma 7

Derived from the [spec](spec.md). Each slice is one pull request with its own before and after from the shop benchmark. The spike branch `wmadden-electric/orm-one-pass-trial` shows that the ideas work; slices are built properly from the spec, not copied from it.

**Merge policy:** Will approves each pull request.

| # | Slice | Depends on | State |
|---|---|---|---|
| 1 | The shop benchmark is in the repository, in `benchmarks/shop` | – | Merged |
| 2 | A call leaves nothing behind for the garbage collector | – | Not started |
| 3 | One decoder, and codecs that never wait | – | Not started |
| 4 | Plain writes start from their one statement | – | Not started |
| 5a | A statement's rows come from one row source | 3 | Not started |
| 5b | The PostgreSQL driver answers with every row at once | 5a | Not started |
| 5c | The ORM and Supabase pass whole results on | 4, 5b | Not started |
| 6 | Per-query work is done once | 2 | Not started |
| 7 | Checkpoint: is Prisma 8 faster than Prisma 7? | 1–6 | Not started |
| 8 | The runtime and driver cost of a call | 7 | Not started |
| 9 | How the PostgreSQL driver reads rows | 7 | Not started |
| 10 | Nested creates | 7 | Not started |
| 11 | Measure what reusing built queries would still save | 8–10 | Not started |

Two slices run at once, because each needs builds and tests on a shared machine: first 1 and 2, then 3 and 4, then 5a to 5c with 6 beside them. Every slice's validation includes typecheck and lint of the packages it touches, and the API checks when it changes a published name.

## 1. The shop benchmark is in the repository

- **Outcome:** anyone can run one command that compares pg, Prisma 7, the last release and the working tree on the ten requests, and a second one that measures our own time per call without a database.
- **Criteria:** every client returns the same data for every request, checked before measuring. Versions run side by side on their own cores, and the report gives times and per-round ratios. It is not part of CI's required checks and is not a workspace package, so Prisma 7 never enters our dependency tree.
- **Validation:** a run on this machine reproduces the spec's columns for pg, Prisma 7 and today's Prisma 8 within the noise. Running one build against a copy of itself shows how large that noise is, and the report always includes such a pair.
- **Beyond PostgreSQL:** the in-process measurement also covers a MongoDB read, a SQL driver without `queryAll`, a read with the cache middleware installed, and one with a list column, because later slices change those too.
- **Notes:** the README of [`benchmarks/shop`](../../benchmarks/shop/README.md) states the principle: measure the queries our guidance leads people to write.

## 2. A call leaves nothing behind for the garbage collector

- **Outcome:** objects made on every call have no inline getters, so a finished call is freed by the next young collection.
- **Criteria:** spec criteria 3 and 16. `tx.invalidated` still changes when read through each client, and a spread activity handle keeps `intercepted`. A test measures how much long-lived memory grows per call; it fails on today's code. A lint rule reports getters in object literals in the packages every call passes through, with named exceptions.
- **Validation:** tests of `framework-components`, `sql-runtime` and `sql-orm-client`.
- **Notes:** the places are the client activity's `id`, the statement activity's `annotations`, `intercepted` on the activity handle and on `guardedHandle`, `invalidated` on the transaction context, the state in `runtime-transaction.ts`, and the callback tools' `indexes`. One existing test expects annotations to be read lazily. The numbers come from the coordinator's scripts and are repeated once slice 1 has merged.

## 3. One decoder, and codecs that never wait

- **Outcome:** `SyncCodecImpl` exists, our SQL codecs use it, and one decoder reads a row column by column, whether it arrives as an object or as values. Parameters are written the same way.
- **Criteria:** spec criteria 3, 11, 12 and 13, and a test that lists every SQL codec we ship as direct, or names it with the reason it is not.
- **Validation:** tests of `relational-core`, `sql-runtime`, the PostgreSQL, MySQL and SQLite targets and the extensions with codecs.
- **Notes:** updates the decision record on asynchronous codecs and the codec authoring guide. Rows as lists of values reach the decoder only in slice 5b, which checks criterion 13 again end to end.

## 4. Plain writes start from their one statement

- **Outcome:** a plain `create()` and an `updateFirst()` by unique key build their statement without planning a graph, and run as a graph with one node through the code every other write uses.
- **Criteria:** spec criteria 1 for plain writes, and 5. A generated test shows that both routes give the same statement and result for everything the short route accepts.
- **Validation:** tests of `sql-orm-client`.
- **Notes:** the spike skipped the graph code, so measure first what the one-node graph costs. If a create then stays above 90% of Prisma 7 with the other changes in place, come back to the design. It merges before 5c, because both change how the ORM runs a graph.

## 5. Rows from one source

The riskiest work, in three pull requests that each leave `main` correct. The gain is judged for the three together.

- **5a, the row source:** the framework has `StatementRows`; `streamStatement`, `runQuery` and the SQL runtime use it, and drivers still answer row by row. Criteria 7 to 10, 14 and 16. Tests of `framework-components`, `sql-runtime` and the MongoDB runtime.
- **5b, `queryAll`:** the PostgreSQL driver has it through pg's own array mode, every wrapper passes it on, and leaving it out of one of ours fails the typecheck. Criteria 6, 13 and 15. Tests of the driver, `sql-runtime`, Supabase and the cache middleware.
- **5c, the layers above:** the ORM and Supabase pass whole results on, through one shared helper for "open this on the first read". Criteria 1 for reads, 5 and 6. Tests of `sql-orm-client` and Supabase.

They update the decision records on the async iterable result and on the driver and codec boundary, and list every published name they add with who imports it.

Where the spike behaved differently from today:

| Behaviour | Decision |
|---|---|
| Mapping a result didn't mark it as read, so a statement could be sent twice | Keep today's |
| A repeated column name gave the first value, not the last | Keep today's |
| When a mapping function throws at row *k*, all rows had been read and the statement had succeeded | Keep today's: `onRow` ran *k* times and the statement ends `stopped` |
| `close()` waited for a paused loop over rows that middleware supplied | Keep today's: it waits only for the first row |
| `throw()` on the iterator recorded no failed statement | Keep today's |
| When decoding and closing both fail, the caller got the decoding error | Change: the first error is the useful one |
| A layer that forgot to pass the fast path on lost it silently | Typecheck and tests, criterion 6 |

## 6. Per-query work is done once

- **Outcome:** the repeated pieces of work in the spec's design 4 happen once.
- **Criteria:** spec criteria 3 and 16. Each piece shows its own gain in the in-process bench, or is left out.
- **Validation:** tests of `relational-core`, `sql-runtime` and `sql-orm-client`.
- **Notes:** comparison methods must still be found by whatever lists a field's members today, or the pull request says what changes. Two clients with different extensions must not see each other's aggregate methods.

## 7. Checkpoint

- **Outcome:** Will sees whether the main goal is reached, before the open-ended work starts: the full shop table on `main` and the two published benchmarks run again. Spec criteria 1 and 4.

## 8 to 10. The rest of the gap to pg

Each starts with a spike of at most one day. An idea becomes a pull request when it meets spec criterion 3, and must then meet criteria 5, 7, 8, 10 and 14 as well. When none does, the slice ends with what was measured. The project stops when no idea is left that saves 5%, other than the cache.

- **8, the runtime and driver cost of a call:** the objects, closures and promises of the two activities, the connection checks, and the decoding set-up.
- **9, how the PostgreSQL driver reads rows:** extending pg's `Query`, or reading the socket's bytes. It has to work with the lowest and newest pg 8 we support, on Node and on Cloudflare's socket, with a tracing tool that patches `client.query`, and for values that cannot be converted, `COPY`, timeouts and a lost connection.
- **10, nested creates:** a cheaper plan, and sending `BEGIN` and `COMMIT` with their neighbours. The second needs its own short design, reviewed before it is built: when a statement fails or the connection drops, the caller must still learn whether the transaction was committed.

## 11. Measure what reusing built queries would still save

- **Outcome:** a number and a recommendation for Will. Building a cache is not part of this plan.

## Close-out

Run the shop table and the two published benchmarks a last time. Add the shop benchmark to the release procedure, compared with the previous release, so that a later change can't undo the work unnoticed. Check that the decision records are current, delete `projects/orm-call-performance/`, and report the final table to Will.
