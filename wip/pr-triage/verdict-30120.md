# #30120 fix(sqlite): serialize interactive transactions in-process to prevent worker thread starvation (#29870)

Base `main`, author `webdevsamran`, opened 2026-08-25, rebased and pushed 2026-11-26 and 2026-11-27, signed off. Mergeable. CI never approved. No reply from the team.

**What it changes.** In the SQLite facade (`packages/3-targets/sqlite/9-facade/src/runtime/sqlite.ts`), `transaction()` now waits for the previous transaction on the same database file to settle. A module-level map keyed by the file's resolved path makes separate clients on one file share the queue; `:memory:` clients queue per client.

**Safety.** One source file and one test file. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29870 is open, filed by `mumuon` (not the author). It is a Prisma 7 report (`@prisma/client` 6.19.2, Rust query engine worker threads, `P1008`). That mechanism does not exist in Prisma 8.
2. Prisma 8 has a related bug of its own. The driver opens a new `node:sqlite` `DatabaseSync` for each transaction with `PRAGMA busy_timeout = 5000` (`packages/3-targets/sqlite/3-driver/src/sqlite-driver.ts:57-62`, `:254-257`). `DatabaseSync` runs on the main thread, so a second writer waiting for the lock blocks the whole event loop for up to five seconds, and the transaction holding the lock cannot reach its `COMMIT` meanwhile. Not reproduced here.
3. Partly the right layer. It only orders transactions against each other. An ordinary write on the client's main connection (`sqlite-driver.ts:273-275`) while a transaction holds the lock still blocks the event loop the same way. Connection management belongs to the driver, which is where the related open pull request #31164 works.
4. The new tests use `:memory:` and callbacks that write nothing, so they show the queue orders callbacks but would pass without any locking problem. No test reproduces the stall. Not executed, needs CI.
6. Same risk for non-transaction writes, as above. No other SQLite path checked queues.

**Direction.** A fix on `main` for an Early Access target. Where SQLite serialises writers (facade, driver, or one shared write connection) is a design choice, and it overlaps #31164 and the open question of where a single-connection client makes statements wait.

**Verdict: Blocked on us.** A maintainer decides where SQLite write serialisation lives before this is reviewed in detail. Fix quality: partial (missing ordinary writes during a transaction, and a test that reproduces the stall).

**Draft reply:**
> Thank you for this and for keeping it rebased. You're right that concurrent SQLite transactions stall in Prisma 8 too, although the cause here is different from #29870: `node:sqlite` waits for the lock on the main thread, so the whole process blocks. Before we review the details we need to decide where this belongs, because a write outside a transaction blocks the same way and the driver is where connections are managed. We'll come back to you here with that decision.
