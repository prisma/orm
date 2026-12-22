# A write through a filtered collection honors its `where()`

Design note for change 2 of [spec.md](../spec.md) and question 2 of [findings.md](../findings.md). Status: decided 2026-12-18 (write, then check in the same transaction), and built.

## What users are promised

`create`, `createAll`, `createAndCount` and `upsert` on a filtered collection write only rows inside the filter. A row outside it makes the call throw, and the call writes nothing: atomic for the whole call, every row or none. For `upsert`, both the inserted row and the existing row it would update must be inside the filter. A limit, offset, cursor, `distinct` or `distinctOn` before these calls is refused; an order, `select()` and `include()` are accepted. An STI variant's own filter is not checked again, because the create writes the discriminator itself. The user still passes every value.

## The decision this note asks to revisit: how the database checks the row

The decision with Will names one mechanism: the insert checks each row in the same statement, `INSERT … SELECT <values> WHERE <filter applied to the values>`, and for `upsert`, `ON CONFLICT … DO UPDATE … WHERE <filter>`. Reading the code, that mechanism keeps the promise only for part of what users write, and each gap needs a refusal or its own renderer path:

1. **Values the row does not give.** In `INSERT … SELECT`, a column the row leaves out has no value to put in the filter, and `DEFAULT` is not allowed in a select list. So a filter on a column the database fills, such as the soft-delete scope `where({ deletedAt: null })` of ADR 293 when the create leaves `deletedAt` out, or any default or generated column, cannot be checked and has to be refused. A batch whose rows give different columns, which today renders `DEFAULT` in a multi-row `VALUES`, has to be split by column set.
2. **Rows written by more than one statement.** An MTI variant's create writes its base row and its variant row in two inserts, so a filter on a variant field cannot be put on either. A nested create's foreign key arrives from the parent at run time (`withPayload`), after the statement's filter would have been built.
3. **Several rows, all or none.** `INSERT … SELECT v1 WHERE f(v1) UNION ALL SELECT v2 WHERE f(v2)` inserts the rows that pass and skips the rest. Making it all-or-nothing needs every row's check in every branch (size grows with the square of the batch), or a transaction anyway.
4. **New SQL in every target.** The insert AST has no select source; adding one means a new form in the PostgreSQL, SQLite, MySQL and MariaDB renderers. MySQL needs `FROM DUAL`, and its row alias for `ON DUPLICATE KEY UPDATE` (`AS new`) does not apply to `INSERT … SELECT`, so the upsert path there changes shape too.
5. **`upsert` on MySQL and MariaDB.** `ON DUPLICATE KEY UPDATE` has no `WHERE`. Guarding each assignment with `IF(<filter>, new, old)` keeps an outside row unchanged, but the outcome cannot be told apart: "no row matched the filter" and "the update set the same values" both report 0 affected rows unless the connection uses `CLIENT_FOUND_ROWS`. So `upsert` with `where()` would have to stay refused there.

## The proposal: write, then check in the same transaction

Each filtered write runs in a transaction. After it writes, one more statement reads the written rows back by their keys **with the collection's filter added**. If it finds fewer rows than were written, the call throws, and the transaction rolls back, so nothing is written.

- **Statement shape, every database:** the insert or upsert is the one the call sends today. The check is a `SELECT <keys> FROM <table> WHERE <keys of the written rows> AND <the collection's filter>`. It is the existing `FindByKeys` read-back node, which `create` already uses on MySQL and wherever a write cannot return its rows, with the filter added. No new AST form and no renderer change.
- **Detecting the row outside the filter:** the check finds fewer rows than were written. For a batch, the rows missing from its result are the ones outside the filter, so the error can name them by index.
- **Atomicity:** the runner already opens a transaction for a write of more than one statement (`run-graph.ts`); a filtered write always has two. Inside `db.transaction(fn)` it is a savepoint. When the queryable cannot open a transaction (`transaction` is absent), a filtered write is refused, because it could not roll back.
- **What it checks:** the stored row, so database defaults, generated keys, MTI variant fields (the check of a variant create reads the variant table, confirmed by `filtered-writes-graph.test.ts`), nested creates and relation filters (`some`, `none`, `every`) all work with the filter as it is. No filter shape is refused.
- **`upsert`, every database including MySQL and MariaDB:** before it writes, it reads the row its conflict values match, locking it where the contract requires `db.forUpdate`, and throws when that row exists and is outside the filter (`problem: 'existing-row-outside-filter'`). Without that read, an update that sets the filtered fields could move a row from outside the filter into it, and the check after the write would pass. After the write, the row it inserted or updated is read back by its conflict columns with the filter, as for a create, so an update cannot move a row out of the filter either. One gap remains in the transaction the ORM opens itself, which runs at read committed on PostgreSQL, MySQL and MariaDB (the MySQL and MariaDB clients open it at read committed on purpose): a row another transaction inserts between the read and the upsert is not locked by the read, and the upsert can update it when its update moves the row into the filter. Inside a caller's `db.transaction()` at repeatable read or serializable it is closed: MySQL and MariaDB take a gap lock, PostgreSQL raises a serialization error. SQLite has no gap: a transaction that has read cannot write over a row committed since, and fails as busy. Ways to close it in the ORM's own transaction are recorded in `deferred.md`. `upsert` with `where()` then works on all four databases.
- **Refusals that remain:** a filtered write on a table with no primary key or unique key (the check needs keys to find the rows; the same requirement `include()` on a write already has), and on a queryable without transactions.

What users see differently from the in-statement check: a row outside the filter is written and then rolled back inside the transaction, so insert and update triggers fire for it, and a sequence or auto-increment value is used up. Nothing outside the transaction ever sees the row. The cost is one more statement per filtered write, and a transaction for a single-row create that today is one statement. Unfiltered writes are unchanged.

## Error

`ORM.ARGUMENT_INVALID`, the code the ORM uses for a call whose input does not fit the call, with `problem: 'row-outside-filter'`, the model, the method and the indexes of the rows outside it. The message: `create() on model "User" wrote a row outside the collection's filter, so nothing was written`. A new code is not needed: the user's input (the values against the filter) is what is wrong.

## Other parts

- `write-guards.ts` gains a guard for these four writes: limit, offset, cursor, `distinct`, `distinctOn` refused, an order accepted.
- `upsert()`'s refusal of `where()` (prisma/orm#31470) is replaced by the check.
- Nested creates through relation mutators: their collections carry no user filter, so nothing changes for them; the tests keep covering them.

## Recommendation

Build the write-then-check form. It keeps every promise above on all four databases, needs no new SQL, and refuses nothing the user can reasonably write. The in-statement form saves one statement per filtered write and never writes an outside row even inside the transaction, but it needs a new insert form in four renderers, refuses filters on columns the row leaves out (including the soft-delete scope), cannot cover MTI variant fields or nested payloads, and cannot honor `where()` on `upsert` on MySQL and MariaDB.

## Why this fits ADR 003

ADR 003 makes one query plan one statement, and allows several statements only as explicit orchestration, such as a transaction. The ORM's statement graph is that orchestration: it already runs nested writes and read-backs as several statements in one transaction (`run-graph.ts`). The filter check is one more node in that graph, and every statement it sends is a single statement. The cost is stated in the README: a transaction and extra reads for each filtered write (one after a create, per batch of keys; one or two before an upsert and one after), and a row written and rolled back fires its triggers and uses its sequence value.

## Changes after review

- The check runs after the call's nested writes, so a relation filter sees the related rows the call wrote.
- A filtered write needs an interactive transaction, so it is refused with `ORM.CAPABILITY_MISSING` on a contract that does not require `conn.interactiveTransactions`, as `transaction()` is. `ORM.OPERATION_UNSUPPORTED` with `reason: 'no-transaction'` is left for a queryable built by hand without `transaction`.
- A table the check cannot read back raises `ORM.ROW_IDENTITY_MISSING`, the code `include()` on a write uses for the same cause.
- Without `db.returning`, a filtered `createAndCount()` of several rows with generated keys is refused with `ORM.OPERATION_UNSUPPORTED`, not `CAPABILITY_MISSING`: MySQL and MariaDB cannot provide `db.returning`. Building it as `createAll()` does is not a way around it, because `createAll()` of such rows is refused for the same reason. A filtered skip without `db.returning` is refused too; no supported database reaches that case.
