# Review spec: prisma/orm#29979 (inferred)

> **This spec was constructed by the reviewing agent.** It is inferred, not author-provided. Sources: the pull request title and body (https://github.com/prisma/orm/pull/29979), issue #29407 as quoted there, the review thread by aqrln, the superseded pull request #29468 as described in the body, and the diff `origin/v7...refs/review/pr-29979` (head `5aab413b27`).

Review range: `origin/v7` (`7b02b628c4`) `...` `5aab413b27`. Base branch `v7` (Prisma 7).

## Intent

Stop `@prisma/adapter-pg` from sending a second query on a transaction's single connection while another query on it is still running. pg@8 queues such a query internally but prints a deprecation warning; pg@9 will throw.

## Functional requirements

- FR1: Queries on a transaction (`PgTransaction`, a `pg.PoolClient`) never overlap at `client.query()`.
- FR2: Queries on the pool (`PrismaPgAdapter`) stay concurrent.
- FR3: A failed query rejects only its own caller; later queries on the same transaction still run.
- FR4: The query interpreter keeps loading join children in parallel; the adapter owns serialization.

## Non-goals

- Other adapters (neon, ppg and so on).
- Changing the interpreter or the transaction manager.

## Constraints

- Must compose with `v7`'s transaction close logic (`closed` flag, `runningStatements`, release with error when a statement is running), added after the pull request was written.
- No new dependency.

## Acceptance criteria

- AC1: Concurrent `queryRaw` calls on a transaction reach `client.query()` one at a time.
- AC2: Concurrent `queryRaw` calls on the pool reach `client.query()` concurrently.
- AC3: After a failed query, the next queued query on the transaction succeeds.
- AC4: The interpreter runs join children concurrently.
- AC5: `v7`'s existing transaction close behaviour is unchanged: no double release, no SQL after settlement, connection destroyed when closed with a statement running.

## Risks

- Interaction between statements waiting in the new lock and transaction close (could a queued statement run on a destroyed or re-lent connection?).
- Re-entrancy: `userDefinedTypeParser` receives the queryable and may query from inside `queryRaw`.
