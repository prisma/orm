# Ordinary ORM calls faster than Prisma 7, and close to pg

## What this is for

People who write ordinary Prisma 8 ORM calls, without preparing or rewriting anything, should get better throughput than with Prisma 7, and as little overhead over the raw `pg` driver as we can manage. Will Madden set that goal in December 2026, together with three principles:

- **Every change comes from a measurement.** We state a hypothesis, try it, and keep it only if it shows a gain.
- **We measure what users write.** The benchmark uses the queries our own guidance leads people to, always beside Prisma 7 and pg.
- **Large framework changes are welcome when the return is shown.** A query cache comes last, because caches add a lot of complexity.

## Problem

In December 2026 two developers published benchmarks in which ordinary Prisma 8 calls are slower than Prisma 7: [a comparison of the two versions](https://news.sulat.com/2026/12/24/prisma-orm-8/) and [an API benchmark on a company register](https://github.com/ikbenignace/node-vs-rust-api-bench). Our own published benchmark shows Prisma 8 ahead because it uses the prepared SQL builder. Both are right about what they measure, but our guidance tells users to reach for the ORM first.

The cost is mostly ours, not the database's:

- **Reading rows.** A row crosses about six async layers, one at a time, and exists as three different objects on the way. Every value gets its own promise.
- **Planning writes.** Every write is planned as a graph of steps, then folded into one statement.
- **Memory that outlives its call.** V8 gives an object with an inline getter, and a generator function, a hidden class of its own in long-lived memory. When one is made during a call, that class holds the whole call until a full collection. Using an object as a prototype, and a `WeakMap` entry whose value refers to its key, do the same. A finished call keeps 8 to 20 KB this way, and a server with ten calls under way spends 12 ms in each young collection where 5 would do.
- **Repeated work.** Parameters of one immutable query tree are collected several times, comparison methods are created and never called, and aggregate methods are redefined on every chain call.

## What the spikes showed

Each change was tried in the real code, on the branch `wmadden-electric/orm-one-pass-trial`. Node CPU time per request on PostgreSQL, for the same small shop app in each client:

| Request | pg | Prisma 7 | Prisma 8 today | Spike | Spike against Prisma 7 | pg against Prisma 7 |
|---|---:|---:|---:|---:|---:|---:|
| One customer | 43 µs | 150 µs | 187 µs | 119 µs | 77% | 28% |
| 50 customers | 92 µs | 233 µs | 467 µs | 203 µs | 85% | 41% |
| 50 customers, three columns | 66 µs | 178 µs | 400 µs | 156 µs | 90% | 38% |
| 500 customers, awaited | 536 µs | 1,107 µs | 2,876 µs | 774 µs | 74% | 49% |
| 500 customers, `for await` | 370 µs | 928 µs | 2,659 µs | 808 µs | 87% | 43% |
| Order + customer + items | 64 µs | 309 µs | 388 µs | 279 µs | 84% | 20% |
| Customer + 10 orders + items | 74 µs | 474 µs | 568 µs | 359 µs | 77% | 16% |
| Create a customer | 61 µs | 173 µs | 293 µs | 144 µs | 84% | 35% |
| Edit a customer | 59 µs | 184 µs | 304 µs | 149 µs | 83% | 36% |
| Create an order with 3 items | 134 µs | 412 µs | 725 µs | 613 µs | 145% | 29% |

Times are the lowest of six rounds on a shared machine. The percentages are medians of the per-round ratios. The same run also compared two copies of one build. They differed by up to 4 percentage points on most requests and by 7 to 12 on two (three columns, and the order with items to create), so three columns is too close to the 90% ceiling to call.

A build that also keeps the rows pg parsed (design 6) was up to 12 points better. The column above leaves it out, because that choice is still open.

Every request returns the same data as raw pg. Of the 3,317 tests of the framework, SQL runtime, core and PostgreSQL driver packages, two fail: one checks that annotations are read lazily, and one reads a private field through an object that wraps the class, a trap the plan now names. In the ORM client 31 of 2,278 fail: 30 check how comparison methods are attached to a field, and one counts lookups. A review of the spike also found real faults, such as a write that lost its condition. Those known to change data are fixed in the spike, and the rest are criteria below.

| Change, in the order tried | Example | Before | After | pg |
|---|---|---:|---:|---:|
| Read all awaited rows in one pass, with codecs that don't wait | 500 rows | 260% | 91% | 47% |
| One row source for loops and awaited results | 500 rows, `for await` | 244% | 87% | 41% |
| Do per-query work once | Customer + 10 orders + items | 111% | 81% | 16% |
| Build a plain write's one statement directly | Create a customer | 142% | 88% | 36% |
| No inline getters in objects made per call | One customer | 82% | 74% | 28% |

Percentages are of Prisma 7's Node CPU in the same run. The last row was measured with the rows pg parsed kept, so both its numbers are a little low.

The two published benchmarks that started this project were rebuilt here with their main requests, using ordinary ORM calls. Requests per second on one core with 50 connections, median of three rounds, with pg's parsed rows kept:

| Request | pg | Prisma 7 | Prisma 8.0.1 | Spike | Spike against Prisma 7 |
|---|---:|---:|---:|---:|---:|
| One customer | 16,927 | 5,035 | 3,768 | 8,288 | 165% |
| 50 customers | 5,273 | 2,457 | 2,115 | 4,186 | 170% |
| Order with customer and items | 13,260 | 2,822 | 2,438 | 4,222 | 150% |
| Company page from nine queries | 3,254 | 927 | 472 | 1,007 | 109% |
| The same page as one nested read | 11,641 | 1,282 | 831 | 1,535 | 120% |

## Design

### 1. One row source

A query's rows come from one object, the row source, which a caller either loops over or takes all at once. It lives in the framework and replaces the nested async generators:

- **`StatementRows`** runs one statement as an activity: it sends the statement on the first read, hands out its rows, and ends the activity exactly once, whether the caller reads to the end, stops early, or something fails.
- **`AsyncIterableResult`** asks a row source for all its rows when the caller awaits, and for one at a time in a `for await` loop. Users see no difference.
- **Mapping a result**, as the ORM does to rename columns, applies a function to the row source instead of adding a generator around it. It takes the rows from the result it maps, which then counts as read, so a statement can never be sent twice. It is a function that our packages import, not a method on the result.

Each row is handled by a plain function call, so nothing waits unless something has to: an `onRow` hook, a codec that waits, or a driver still fetching. The order stays what it is today: `onRow`, then the row count, then decoding. When decoding row *k* fails, middleware has seen *k* rows, as now. Overlapping `next()` calls are queued, as an async generator queues them.

This changes `packages/1-framework`. The framework already defines a result as rows that may arrive one by one or together, and already runs statements as activities, so no new concept enters it. `streamStatement` and `runQuery`, which MongoDB uses, are built on the same class, so there is one lifecycle to maintain. The framework publishes only what the SQL runtime and the ORM import: `RowSource`, `StatementRows`, the mapping function and the types their signatures name. What `StatementRows` hands to its body is a type of its own, so the published `StatementActivityRun` gains no member.

### 2. A driver may answer with every row at once

A SQL driver gains an optional method, `queryAll(request)`. It returns the column names and each row's values, or `undefined` when the driver fetches rows through a cursor as they are read. The runtime then uses `query()` as today, so drivers written by others keep working. The connection wrappers must pass the method on: the first spike lost most of its gain because one wrapper did not, and nothing failed. So our own wrappers are declared in a way that leaving the method out fails the typecheck, and tests check, for every way to run a query, that the fast path is the one used. `undefined` means that nothing was sent. When a result repeats a column name, the last one wins, as today.

### 3. Codecs that never wait

None of the 187 `fromWire` and `toWire` methods in our SQL packages waits for anything. A codec like that extends a new base class, `SyncCodecImpl`, and writes `fromWireSync` and `toWireSync`; the class derives the asynchronous methods. **One decoder serves every row**, whether it arrives as an object or as a list of values, and decides column by column: only a column whose codec waits, or a list column, gets a promise. So a query keeps most of the gain when the cache middleware is installed, when one codec waits, and on drivers without `queryAll`. Direct values are always handled before anything that waits is started, so a failure never leaves a promise unhandled.

The runtime uses the direct methods only when the asynchronous ones are still the derived ones, so a class that overrides only `fromWire` has its override called. CipherStash's codecs wait, extend `CodecImpl` and need no change.

The decision record on asynchronous codecs foresaw this: a synchronous path added later, opt-in, with the asynchronous one unchanged.

### 4. Per-query work, once

- Collect a query tree's parameters once; the tree is frozen.
- Create a field's comparison method when it is first used.
- Define the aggregate methods once per collection class and client.
- Reuse a column's frozen codec reference, and look its codec up by that reference.
- Skip the copies made for middleware that changes plans or parameters when no middleware does.
- Leave nothing behind in long-lived memory: no getters written inline, generator functions created, prototypes made or self-referring `WeakMap` entries added during a call.

### 5. Plan a write without steps that are then thrown away

Every write is planned as a graph of steps, and rules then fold steps together. With `RETURNING`, the plan includes a read-back that is always folded into the write, and an update by unique key includes a lookup that is folded as well. The planner now leaves both out when the check that the rule makes says that it would fold them, and it stops doing some work twice. In a trial, our own time fell by a quarter for a create, by more than a third for an update by key, and by a tenth for a nested create.

The first design built the statement of a plain write directly, beside the planner. In the trial it saved only 4 to 6 µs more per call, and it would have been a second place that decides what a write means. The spike did that, so its numbers for writes above are better than this design gives by itself.

### 6. Then the rest of the gap to pg

The shortest path builds the query as the spike does and then goes straight to pg, without middleware, cancellation or error details. In an earlier run it was 25 to 45% below the spike on reads. We don't know yet how much of that is needed for what the runtime does. Each idea is tried before it is built:

- **What a call costs in the runtime and the driver:** the objects, closures and promises of the two activities, the connection checks and the decoding set-up. This is the largest part for small queries.
- **Reading rows without copying them.** The driver can keep the values pg parsed, by extending pg's exported `Query`, or read them from the socket's bytes. The first gained up to 12 points of Prisma 7's time. The second brought 500 rows from 579 to 366 µs in a stand-alone test, below pg itself, but depends on pg's internals. We decide between them before building either.
- **Nested creates** cost 1.4 times Prisma 7. Creating the order and its items in one SQL statement would remove most of that, but it is not safe in general: a trigger or a row-level security policy on the item could not see the new order. So we try a cheaper plan, and sending `BEGIN` and `COMMIT` together with their neighbours.
- **Reusing built queries.** A stand-alone test brought one row from 90 to 61 µs and a read with relations from 189 to 102. The decision record on prepared statements rejects an automatic cache. When everything else is done, we measure what it would still save and bring Will that number.

**When we stop:** when no idea left, other than the cache, saves at least 5% on any request in a paired run.

## Alternatives rejected

- **Hand rows over in batches of arrays between layers.** It needs every layer to handle arrays and changes what middleware sees when a read fails partway. The row source gives the same gain without either.
- **Keep the generators and only make each cheaper.** Measured: 500 rows stayed 1.3 to 1.5 times slower than Prisma 7.
- **Let `fromWire` return a value or a promise.** It breaks every caller that uses the result as a promise.

## Non-goals

- Preparing queries automatically, and compiling them with the application's code.
- MongoDB, MySQL and SQLite drivers get `queryAll` in later work. They keep working through `query()` and gain from the shared changes.
- The query linter (TML-4527) and the published benchmark page.

## Acceptance criteria

Performance, on the shop benchmark, which is committed to the repository, with Prisma 7 and pg in the same run. A result is the median of the per-round ratios over at least five rounds:

1. Every read, awaited or looped, and every plain write uses at most 90% of Prisma 7's Node CPU.
2. The report shows each request's ratio to pg. At the end of the project, no idea from design 6 except the cache is left untried.
3. Every pull request names, before measuring, the requests it should improve, and states their before and after. The change is kept when it saves at least 5% on one of them in two separate paired runs, each comparing with two copies of the old build so that the noise is visible, and the saving is larger than the difference between the copies. No other request gets more than 5% slower in both runs. Pull requests that only pay off together are judged together.
4. The two published benchmarks that started this, run again on the finished build, give Prisma 8 more requests per second than Prisma 7 with ordinary ORM calls. They run once the known improvements have merged, and again at the end.

Target, to be confirmed by its own spike: a nested create uses at most as much as Prisma 7.

Behaviour:

5. Every benchmark request returns what raw pg returns, and each write stores the same rows with the same SQL as before, including a write that needs several statements. `tx.invalidated` still changes when read through each client.
6. For every way to run a query (runtime, held connection, transaction, prepared statement, ORM call, Supabase role), a test proves that awaiting it and looping over it read through `queryAll`, and that awaiting it never goes row by row.
7. When reading row *k* fails, in a codec, in `onRow` or in a mapping function, middleware has seen the same rows, and the statement ends with the same outcome, error and `rowCount` as before. One thing changes: when closing fails too, the caller gets the first error, not the closing one that hides it. `throw()` on the iterator still records a failed statement.
8. Two overlapping `next()` calls return the first two rows in order and send the statement once. Stopping before the first read sends nothing. Stopping early closes the source once and reports `stopped`, and an error while closing reaches the caller.
9. Awaiting a result again returns the same array and sends nothing, as now. Any other second read, and any read of a result that was mapped, rejects with `RUNTIME.ITERATOR_CONSUMED` and sends nothing.
10. Aborting between two rows of a loop or during `onRow` rejects with `RUNTIME.ABORTED` and releases the connection, with and without a cursor. An abort while the driver answers rejects when a row arrives, as today.
11. A codec that extends one of ours and overrides only `fromWire` or `toWire` has its override called, in a plain row, inside an `.include()` and for a parameter.
12. When a waiting codec and a direct one both fail, in a row or in the parameters, the call rejects once and Node reports no unhandled rejection.
13. A raw statement that repeats a column name returns the same value as before, with and without an `onRow` middleware.
14. `close()` waits for the same work as before, and reading in a transaction that has ended is refused as before.
15. A driver without `queryAll` works unchanged.
16. Existing tests keep their expectations. A test that has to change is named in the pull request with the reason.

## Constraints and assumptions

- Constraint: version 8.0 is released. The public API only gains names, and each new name says in its pull request who uses it.
- Constraint: the decision records this changes are updated in the same pull requests: asynchronous codecs (a synchronous path now exists), the async iterable result (the decoder may see all rows at once) and the driver and codec boundary (`queryAll`).
- Riskiest assumption: the spike's gains survive once every path and edge case is covered. The decoder and the row source are therefore built early.
- Assumption: the ratios measured on this shared machine hold elsewhere.
