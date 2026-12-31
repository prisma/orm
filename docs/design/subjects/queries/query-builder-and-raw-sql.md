---
type: Subject Page
title: "The query builder and raw SQL"
description: "What the rows of a query in the SQL query builder look like, how rows are locked, and how raw SQL declares its result and is combined with the builder. For example: a nested selection comes back as flat rows, and a column that raw SQL returns without declaring it is dropped. The reasons for having both are on \"Queries\"."
x-presents: [POS-42598, POS-30422]
x-belongs-to: /design/subjects/queries.md
---

# The query builder and raw SQL

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

With the query builder and with raw SQL, you write one SQL statement yourself, and Prisma ORM adds none.[^POS-46643] There is one thing that the builder adds to a statement: values for fields that the client fills in, such as an `id` with `@onCreate`, if you have left them out ([Types and values](../types-and-values.md)).[^POS-53906]

[^POS-46643]: **POS-46643.** A query in the query builder, or a raw query, must be exactly one plan. *Scope:* Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several. *Explained in:* [Glossary](../../glossary.md#query-builder), [Queries](../queries.md), [Queries: Queries](../queries.md#queries)
[^POS-53906]: **POS-53906.** With `@onCreate`, the client must generate a missing value before it sends the row, and with `@onUpdate`, it must do the same for an update that sets at least one field. *Scope:* Writes of the ORM client on every database, and of the query builder on SQL databases. The query builder on MongoDB, raw SQL and raw commands get no generated values. *Explained in:* [Queries](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client)

The two differ in what Prisma ORM knows. The query builder has the tables and columns of the contract, and so it knows the type of each result.[^POS-75071] In raw SQL, you declare it.[^POS-75071] This page first says what follows from this for joins, aggregates and nested selections in the builder, and how a read locks its rows. Then it turns to raw SQL: how you declare a result, how the two are combined, and which text the database receives. The examples use the tables `users` and `posts` from [Queries](../queries.md).

[^POS-75071]: **POS-75071.** TypeScript must know the type of a row before the query runs: which fields it has from what the query selects, and the type of each field from the contract. *Scope:* Queries in the ORM client on every database, and in the query builder on SQL databases. In raw SQL, the author declares the type. *Explained in:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs)

## You query a view like a table, but can't write to it

With the ORM client and the query builder, a query names a view, or another source that can only be read, in the same way as a table.[^POS-96901] Neither of the two has a way to write to it.[^POS-70158] In the SQL, the *adapter*, the part of Prisma ORM that writes the statement, may name a view of the database or write out its definition, which means the same.[^POS-46545]

[^POS-96901]: **POS-96901.** A query must be able to read a view, or another source that can only be read, in the same way as a table. *Scope:* Queries on SQL databases.
[^POS-70158]: **POS-70158.** Prisma ORM must offer no way to write to a view, or to another source that can only be read. *Scope:* The ORM client and the query builder on SQL databases.
[^POS-46545]: **POS-46545.** The adapter may name a view of the database in the SQL or write out the view's definition, and both must mean the same. *Scope:* Every query on a SQL database that reads a view.

## A join decides which columns can be null

The type of a result says which columns a join can leave empty, also if they are never `NULL` in their table.[^POS-90526] They are missing in a row that has found no partner:

[^POS-90526]: **POS-90526.** If a join can leave a side without a row, the type of the result must let every column of this side be `null`, also one that is never `NULL` in its table. *Scope:* Joins in the query builder for SQL databases. An inner join adds `null` to neither side, a left join to the right one, a right join to the left one, and a full join to both. *Explained in:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs)

| Join of `users` with `posts` | Columns that can be `null` in addition |
| --- | --- |
| Inner join | None |
| Left join | Those of `posts` |
| Right join | Those of `users` |
| Full join | Those of both[^POS-90526] |

Right and full joins need a [capability](../databases/capabilities.md), and so do lateral joins, whose subquery can refer to the row beside it ([ADR 020](../../../architecture%20docs/adrs/ADR%20020%20-%20Result%20Typing%20Rules.md)).[^POS-44736]

[^POS-44736]: **POS-44736.** Right joins, full joins and lateral joins must each need a capability in the contract. *Scope:* The query builder for SQL databases. A lateral join is one whose subquery can refer to the row beside it.

## Each target declares what the aggregates of its database return

The target, which is the support for one database, declares each aggregate with its result, and the types and the conversion of the value both come from this declaration.[^POS-37824] An extension does the same for those that it adds.[^POS-37824] What type `sum` has in the database depends on the database and the column: PostgreSQL gives the sum of an `integer` column the type `bigint`, and that of a `bigint` column the type `numeric`. Over no rows, `count` gives `0`, and `sum`, `avg`, `min` and `max` give `null`, as in SQL.[^POS-56138]

[^POS-37824]: **POS-37824.** The target must declare each aggregate with its result, and both the type and the conversion of the value must come from this declaration. *Scope:* Every aggregate on SQL databases. An extension declares those that it adds.
[^POS-56138]: **POS-56138.** Over no rows, `count` must give `0`, and `sum`, `avg`, `min` and `max` must give `null`. *Scope:* Aggregates in the query builder and the ORM client on SQL databases.

In your application, `count` is a JavaScript `number`, and so is `sum` over integers of a fixed size.[^POS-11326] A column for integers of any size gives a `bigint`, and so does its sum.[^POS-11326] An aggregate whose name says so returns its value without making a `number` of it: `countBigInt`, `sumBigInt`, `avgDecimal`.[^POS-18820] You choose for each call, because a `bigint` from every `count` would be a nuisance: `JSON.stringify` refuses it.[^POS-18820] An extension can add an aggregate, such as a median, and the builder and the ORM client then both have it.[^POS-14722] If its name isn't `count`, `sum`, `avg`, `min` or `max`, it can be used only in what a query returns, and not to filter or sort ([ADR 347](../../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate's%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-47442]

[^POS-11326]: **POS-11326.** `count`, and `sum` over integers of a fixed size, must return a `number`. *Scope:* The query builder and the ORM client on SQL databases. A sum over a column for integers of any size is a `bigint`, and a sum over no rows is `null`. *Explained in:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [Types and values](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-18820]: **POS-18820.** `countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call. *Scope:* Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once. *Explained in:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [Types and values](../types-and-values.md#decimal-is-read-exactly-but-can-be-rounded-when-written)
[^POS-14722]: **POS-14722.** An extension may add an aggregate, and the query builder and the ORM client must then both have it. *Scope:* SQL databases, for example a median. *Explained in:* [Extensions](../extensions.md#anybody-can-write-an-extension-with-the-same-published-packages-as-prisma), [Writing an extension](../extensions/writing-an-extension.md#an-extension-lists-what-it-adds-in-two-descriptors)
[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Scope:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Explained in:* [Extensions: Extensions](../extensions.md#extensions), [Extensions: Queries call an extension's functions like built-in ones](../extensions.md#queries-call-an-extensions-functions-like-built-in-ones), [Queries](../queries.md#an-extension-can-add-query-functions-or-a-new-way-to-write-queries)

## Rows stay flat, also if you nest a selection

The builder leaves the rows as SQL returns them, also if you have nested a selection, for example a `title` inside `post`. The value is then in `post_title`, while the type of the row keeps the nesting:[^POS-42598]

[^POS-42598]: **POS-42598.** The query builder must return flat rows also for a nested selection, whose type keeps the nesting. *Scope:* The query builder for SQL databases. The value of `title` inside `post` is in `post_title`. Whoever wants nested objects makes them from the row.

```ts
// the row:  { email: 'ada@example.com', post_title: 'Hello' }
// its type: { email: string; post: { title: string } }
```

So a value isn't where the type says. This is a deliberate trade-off. Shaping a result stays cheap and predictable, and if you want nested objects, you make them from the row.[^POS-42598]

If two columns of a result would get the same name, the builder refuses the query.[^POS-45163] Otherwise one value would silently replace the other.

[^POS-45163]: **POS-45163.** The query builder must refuse a query in which two columns of the result would get the same name. *Scope:* The query builder for SQL databases, also if the names collide only because a nested selection comes back flat.

## A read can lock its rows until the transaction ends

A read with `forUpdate()` locks its rows, and whoever else wants to lock or change them has to wait until your transaction ends[^POS-934751], unless they use one of the options below. Without a lock, two requests that want to sell the last item can both read a stock of 1, and both sell it. If both read the row with `forUpdate()`, the second one waits until the transaction of the first has ended, and then reads a stock of 0. A read without a lock doesn't wait, so every request that decides by the stock has to lock the row.[^POS-222546] The read and the write that follows from it have to be in the same transaction.[^POS-28293] Outside of one, the lock ends with the statement and protects nothing.[^POS-28293]

[^POS-934751]: **POS-934751.** A read with `forUpdate()` must make whoever wants to lock or change its rows wait until the transaction ends. *Scope:* The query builder and the ORM client on SQL databases. A read without a lock doesn't wait, and neither does one with `skipLocked` or `nowait`. The other three methods leave more to others: two reads with `forShare` don't wait for each other, while a change of the row, or a read with `forUpdate`, has to wait.
[^POS-222546]: **POS-222546.** If a decision depends on a row, every request that decides by it has to read the row with a lock. *Scope:* Applications on SQL databases, for example a shop that sells the last item. A read without a lock doesn't wait for the others, so two requests can both read the same stock and both sell it.
[^POS-28293]: **POS-28293.** A read that locks rows and the write that follows from it have to be in the same transaction. *Scope:* Every read with one of the four lock methods. Outside of a transaction, the lock ends with the statement and protects nothing.

`forUpdate` is the strongest of four methods, which are named after the SQL.[^POS-76515] The others are `forNoKeyUpdate`, `forShare` and `forKeyShare`, and they leave more to other transactions: two that read with `forShare` don't wait for each other, while a change of the row, or a read with `forUpdate`, has to wait.[^POS-76515] [^POS-934751]

[^POS-76515]: **POS-76515.** The four methods that lock rows must be named after the SQL: `forUpdate`, `forNoKeyUpdate`, `forShare` and `forKeyShare`. *Scope:* The query builder and the ORM client on SQL databases.

A lock can also have an option. With `skipLocked`, a read leaves out the rows that somebody else has locked, and with `nowait`, it fails at once instead of waiting.[^POS-320674] Each kind of lock and each option has a [capability](../databases/capabilities.md) of its own, because databases support them independently of each other.[^POS-67790] In the query builder, `forUpdate()` needs `db.forUpdate`, and with `skipLocked` also `db.lockSkipLocked`. In the ORM client, a lock always needs `db.lockOf` as well, because the ORM client names the table whose rows are to be locked.[^POS-67790]

[^POS-320674]: **POS-320674.** With `skipLocked`, a read must leave out the rows that somebody else has locked, and with `nowait`, it must fail at once instead of waiting. *Scope:* Reads with a row lock in the query builder and the ORM client on SQL databases, if the contract lists the capability for the option.
[^POS-67790]: **POS-67790.** Each kind of row lock and each option of one must have a capability of its own. *Scope:* SQL databases, in the query builder and the ORM client, such as `db.forUpdate` and `db.lockSkipLocked`. In the ORM client, a lock always needs `db.lockOf` as well, because it names the table whose rows are to be locked. *Explained in:* [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them)

A lock never gets lost silently.[^POS-42428] An adapter writes it or refuses it, and a combination that can't work, such as a lock with grouping, is refused before anything is sent.[^POS-42428][^POS-88145] One case is left to the database: if you lock the side of an outer join that can be empty, PostgreSQL refuses the statement, and its own error names the problem.[^POS-88145] The ORM client locks only the rows of the model itself, and refuses a lock together with `include` ([ADR 261](../../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL%2C%20with%20one%20capability%20per%20strength%20or%20option.md)).[^POS-51744][^POS-38551]

[^POS-42428]: **POS-42428.** An adapter must either write a row lock or refuse it, and never leave it out silently. *Scope:* Every adapter for a SQL database.
[^POS-88145]: **POS-88145.** A row lock in a combination that can't work must be refused before anything is sent. *Scope:* The query builder and the ORM client on SQL databases, for example a lock together with grouping. The exception is a lock in the query builder on the side of an outer join that can be empty: the database refuses it.
[^POS-51744]: **POS-51744.** The ORM client must refuse a row lock together with `include`. *Scope:* Every row lock in the ORM client on SQL databases.
[^POS-38551]: **POS-38551.** The ORM client must lock only the rows of the model itself. *Scope:* Every row lock in the ORM client on SQL databases.

## In raw SQL, you declare which columns come back

A raw statement isn't finished until you have said what it returns.[^POS-23014] `returnsRow` declares the columns, and `affectedCount` says that only the number of changed rows is wanted.[^POS-23014] This is all that Prisma ORM knows about the result:

[^POS-23014]: **POS-23014.** The author of a raw SQL statement must declare what it returns: with `returnsRow` the columns, or with `affectedCount` that only the number of changed rows is wanted. *Scope:* Every raw statement with `db.raw.sql`. It isn't finished before. *Explained in:* [Queries: Raw SQL is for statements that are clearest in SQL](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql), [Queries: For a single query, you can use the builder or SQL instead](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead)

- **If a declared column is missing, that is an error,** because you have to see that the two don't match.[^POS-74657]
- **A column that wasn't declared is dropped.**[^POS-30422] So you can add one to a `SELECT` without breaking the code that uses the rest.

[^POS-74657]: **POS-74657.** If the result of a raw SQL statement lacks a declared column, Prisma ORM must report an error. *Scope:* Every raw statement with `returnsRow`. A column that comes back without being declared is no error. *Explained in:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql)
[^POS-30422]: **POS-30422.** A column that a raw SQL statement returns without having declared it must be dropped, without an error. *Scope:* Every raw statement with `returnsRow`.

A column that belongs to a table is declared with the table's column, and takes over its type and whether it can be `NULL`.[^POS-59202] For a computed column, you name the *codec* that reads it, such as `pg/int8@1`.[^POS-59202] A codec converts one type of value between the database and the application ([Types and values](../types-and-values.md)).

[^POS-59202]: **POS-59202.** The author of a raw SQL statement must declare a returned column of a table with the table's column, and a computed one with the codec that reads it. *Scope:* Every column in `returnsRow`. A column of a table brings its type and whether it can be `NULL`. *Explained in:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql)

## You can combine the query builder and raw SQL in one query

For a piece of SQL in a query of the builder, you say which type it returns, and it is then used like any other expression:[^POS-25803]

[^POS-25803]: **POS-25803.** A query in the query builder may contain a piece of raw SQL, whose author says which type it returns. *Scope:* The query builder for SQL databases. The piece is then used like any other expression. *Explained in:* [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough), [Queries](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead)

```ts
db.sql.public.users
  .select('id')
  .select('upperEmail', (f, fns) => fns.raw`UPPER(${f.email})`.returns('pg/text@1'))
  .build();
```

A query of the builder can also be part of another one of the builder, for example as a table that is joined.[^POS-18700]

[^POS-18700]: **POS-18700.** A query of the query builder may stand in another one of the builder, for example as a table that is joined. *Scope:* The query builder for SQL databases.

A raw statement can contain a whole query, from the builder or in raw SQL.[^POS-17009] For example, `INSERT INTO … ${query}` writes the rows that a query of the builder finds. Its parameters come along, in their place.[^POS-87795] Only a query that returns rows can be put into a raw statement, so an `UPDATE` can be if it has a `RETURNING`.[^POS-17009] The outer statement declares its own result, because it can rename, combine or leave out the columns of the inner one.[^POS-82413] No parentheses are added, because some places in SQL need them and others forbid them: you write them.[^POS-89587]

[^POS-17009]: **POS-17009.** A raw SQL statement may contain a whole query, from the query builder or in raw SQL. *Scope:* Every query that returns rows, on SQL databases. An `UPDATE`, for example, can be put in only if it has a `RETURNING`. *Explained in:* [Queries](../queries.md#for-a-single-query-you-can-use-the-builder-or-sql-instead)
[^POS-87795]: **POS-87795.** The parameters of a query that is put into a raw SQL statement must come along, in their place. *Scope:* Every query from the query builder or in raw SQL that is put into a raw statement.
[^POS-82413]: **POS-82413.** A raw SQL statement that contains another query must declare its own result. *Scope:* Every raw statement with another query in it. What the inner query returns isn't taken over, because the outer one can rename, combine or leave out its columns. The author can reuse the declaration of a column of an inner raw query, as in `inner.returns.postCount`.
[^POS-89587]: **POS-89587.** Prisma ORM must add no parentheses around a query that is put into a raw SQL statement. *Scope:* Every query from the query builder or in raw SQL that is put into a raw statement. The author writes them where SQL needs them.

## Raw SQL sends a backslash that JavaScript would drop

If JavaScript doesn't know an escape sequence in raw SQL, such as `\s`, Prisma ORM sends it as you have written it, although JavaScript would drop the backslash. The one exception is `\$`, below.[^POS-31722] The text of a raw statement is a template of JavaScript. Without this rule, a regular expression such as `'\s+'` would reach the database as `'s+'`, and remove the letter "s" instead of spaces. What JavaScript knows, such as `\n` for a new line, keeps its meaning.[^POS-31722]

[^POS-31722]: **POS-31722.** Prisma ORM must send a backslash in raw SQL as it is written if JavaScript doesn't know it and would drop it, such as in `\s`. *Scope:* Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript. The exception is `\$`, which is sent as `$`, so a regular expression that looks for a dollar sign needs `\\$`. What JavaScript knows, such as `\n`, keeps its meaning, and `\b` and `\x41` are refused.

**Some escape sequences are refused.** `\b`, and `\x` with two hexadecimal digits, as in `\x41`, mean something in JavaScript, but in SQL they nearly always mean something else. `\b` is almost always part of a regular expression, and `\x` with digits is how PostgreSQL writes binary data. The wrong text would be stored without an error, so Prisma ORM reports one.[^POS-62704]

[^POS-62704]: **POS-62704.** Prisma ORM must refuse `\b` and `\x41` in raw SQL. *Scope:* Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript, in which the two nearly always mean something else than in SQL, so the wrong text would be stored without an error. `\x41` stands for `\x` with any two hexadecimal digits.

**One loses its backslash without an error.** `\$` is sent as `$`, because `\${` is the usual way to write `${` in a template.[^POS-31722] A regular expression that looks for a dollar sign therefore needs `\\$` ([ADR 247](../../../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).
