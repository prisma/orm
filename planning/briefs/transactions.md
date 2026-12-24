# MongoDB transactions

Linear project: "MongoDB GA: transactions" (P-TML-1221), in the initiative MongoDB GA. TML-2875 holds an earlier design in its comment.

## The problem

The MongoDB client has no `db.transaction()`. Prisma 6 had `$transaction`, and our PostgreSQL client has `db.transaction()`. A Prisma 6 team can't port code that must write two documents together. Other GA work leans on it: nested writes come after GA, and Prisma 8 doesn't carry out `onDelete`, so for both we tell users to write the steps themselves in a transaction.

Nothing is built. The driver, the runtime and the client have no session. Evidence: `queries.md`, section 5, which ran the difficult cases with the plain driver.

## What Will knows

He agreed on 2026-12-24 that transactions are part of MongoDB GA, because Prisma 6 had them, and that our own session builds them: "we will build them". That settles who does it. He hasn't seen a design. The project was Alexey Orlenko's until now, and he had built the SQLite half. His design in TML-2875 is good input; nobody has told him directly that it moved here, apart from a comment on his old Linear project.

## What the design says

PostgreSQL is the reference, except where MongoDB differs. These are the places where I see that it does. Check each.

- **Shape.** ADR 326 and `postgres-members.ts`: `db.transaction(async (tx) => ...)`, `tx` with the client's query members, a committed result, a rollback when the callback throws. The client API session (ragnar-94) is renaming those members: `db.orm.User`, `db.mql`, `db.query(plan)`. Build on its names.
- **Nesting.** ADR 326: "A nested `transaction(cb)` always opens a savepoint", and it rejects joining the outer transaction, because "a joined transaction gives up that guarantee without saying so". MongoDB has no savepoints. So by that record `tx` can't have a `transaction` that joins. Say what a function that opens its own transaction does when it is called inside one.
- **A caught error.** On PostgreSQL `db.transaction()` rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED` when a statement failed and the callback caught the error (prisma/orm#31592). MongoDB behaves the same: the server aborts at once, and an explicit commit fails. The runtime has to keep the first failure, because the server's own message says only that the transaction was aborted. PostgreSQL's advice, to put a statement that may fail in a nested transaction, doesn't work here.
- **Retries.** Two transactions that update one document don't wait on MongoDB: the second fails at once with a write conflict, and MongoDB expects the whole transaction to run again. The driver's `withTransaction` does that by itself, but in our run it called the callback again and again when the callback caught the error. The project intent and ADR 003 are against hidden repeats. Decide what we do and how a user recognises such an error. Prisma 6 left it to the user.
- **Never without a transaction.** The earlier design: "Never silently runs without a transaction on a standalone server, and the error makes the replica-set requirement clear." The server versions session (parmenides-35) is settling what we check about a server when we connect and sign.
- **Middleware.** ADR 271: a transaction is an activity, and a statement in it is finalized when it ends. "10. MongoDB Family" says "Mongo has no transactions, so every statement is finalized right after it ends", which stops being true.
- **`upsert`.** The client API session sends an upsert a second time after a duplicate-key error. Inside a transaction that can't work, because the error has ended it. Agree with that session what happens.
- **Options.** PostgreSQL takes an isolation level and a timeout. MongoDB has read and write concern and a time limit of 60 seconds on the server. The earlier design leaves options out of the first version. What can be added later without breaking anyone can wait.

Also read: ADR 187 on transaction-scoped streams (two records have that number), "4. Runtime & Middleware Framework", and `docs/reference/mongodb-primitives-reference.md`, section 9. The data transforms of migrations in a transaction (TML-2282) are not part of this and come after GA.
