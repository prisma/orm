---
type: Subject Page
title: "The query builder and raw SQL"
description: "What the rows of a query in the SQL query builder look like, how rows are locked, and how raw SQL declares its result and is combined with the builder. For example: a nested selection comes back as flat rows, and a column that raw SQL returns without declaring it is dropped. The reasons for having both are on \"Queries\"."
x-presents: [POS-42598, POS-30422]
x-belongs-to: /design/subjects/queries.md
---

# The query builder and raw SQL

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Queries](../queries.md). <!-- recall -->

Both write one SQL statement.[^POS-46643] The query builder knows the tables and columns of the contract, and so it knows the type of each result.[^POS-75071] In raw SQL, the author declares it.[^POS-75071] The examples use the tables `users` and `posts` from [Queries](../queries.md).

[^POS-46643]: **POS-46643.** A query in the query builder, or a raw query, must be exactly one plan. *Applies to:* Every query in the query builder and every raw query, on every database. Work that needs several statements is written as several plans. Only a call of the ORM client can run several. *Why:* [Queries](../queries.md), [Queries: Queries](../queries.md#queries), [Queries: The query builder writes one SQL statement from tables and columns](../queries.md#the-query-builder-writes-one-sql-statement-from-tables-and-columns), [Queries: One call of the ORM client can run several plans](../queries.md#one-call-of-the-orm-client-can-run-several-plans)
[^POS-75071]: **POS-75071.** TypeScript must know the type of a row before the query runs: which fields it has from what the query selects, and the type of each field from the contract. *Applies to:* Queries in the ORM client on every database, and in the query builder on SQL databases. In raw SQL, the author declares the type. *Why:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs)

## A join decides which columns can be null

A column that is never `NULL` in its table can still be missing in a result, if its row found no partner. The type of the result shows this:[^POS-90526]

[^POS-90526]: **POS-90526.** If a join can leave a side without a row, the type of the result must let every column of this side be `null`, also one that is never `NULL` in its table. *Applies to:* Joins in the query builder for SQL databases. An inner join adds `null` to neither side, a left join to the right one, a right join to the left one, and a full join to both. *Why:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs)

| Join of `users` with `posts` | Columns that can be `null` in addition |
| --- | --- |
| Inner join | None |
| Left join | Those of `posts` |
| Right join | Those of `users` |
| Full join | Those of both |

Right and full joins need a [capability](../queries.md#what-only-some-databases-can-do-is-available-only-if-the-contract-lists-it), and so do lateral joins, whose subquery can refer to the row beside it ([ADR 020](../../../architecture%20docs/adrs/ADR%20020%20-%20Result%20Typing%20Rules.md)).[^POS-44736]

[^POS-44736]: **POS-44736.** Right joins, full joins and lateral joins must each need a capability in the contract. *Applies to:* The query builder for SQL databases. A lateral join is one whose subquery can refer to the row beside it.

## Each database declares what its aggregates return

What `sum` returns depends on the database and the column: PostgreSQL adds up two sizes of integer into two different types. So the target, the support for one database, declares each aggregate with its result, and the types and the conversion of the value both come from this declaration.[^POS-37824] Over no rows, `count` gives `0`, and `sum`, `avg`, `min` and `max` give `null`, as in SQL.[^POS-56138]

[^POS-37824]: **POS-37824.** The target must declare each aggregate with its result, and both the type and the conversion of the value must come from this declaration. *Applies to:* Every aggregate on SQL databases. An extension declares those that it adds.
[^POS-56138]: **POS-56138.** Over no rows, `count` must give `0`, and `sum`, `avg`, `min` and `max` must give `null`. *Applies to:* Aggregates in the query builder and the ORM client on SQL databases.

`count` returns a `number`, and so does `sum` over integers of a fixed size.[^POS-11326] A column for integers of any size gives a `bigint`, and so does its sum.[^POS-11326] An aggregate whose name says so returns its value without making a `number` of it: `countBigInt`, `sumBigInt`, `avgDecimal`.[^POS-18820] The choice is made for each call, because a `bigint` from every `count` would be a nuisance: `JSON.stringify` refuses it.[^POS-18820] An extension can add an aggregate, such as a median, and the builder and the ORM client then both have it.[^POS-14722] If its name isn't `count`, `sum`, `avg`, `min` or `max`, it can be used only in what a query returns, and not to filter or sort ([ADR 347](../../../architecture%20docs/adrs/ADR%20347%20-%20An%20aggregate's%20result%20type%20is%20contributed%20per%20operation%20and%20input.md)).[^POS-47442]

[^POS-11326]: **POS-11326.** `count`, and `sum` over integers of a fixed size, must return a `number`. *Applies to:* The query builder and the ORM client on SQL databases. A sum over a column for integers of any size is a `bigint`, and a sum over no rows is `null`. *Why:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [Types and values](../types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)
[^POS-18820]: **POS-18820.** `countBigInt` and `sumBigInt` must return an exact `bigint` or fail, `avgDecimal` must return the database's decimal mean without converting it to a `number`, and the author must choose them for each call. *Applies to:* Aggregates on SQL databases. `avgDecimal` exists only where the database has a decimal result for it, such as PostgreSQL. A mean such as 1/3 is as exact as the database computes it. There is no choice for all calls at once. *Why:* [Queries](../queries.md#typescript-knows-the-type-of-a-result-before-the-query-runs), [Types and values](../types-and-values.md#prisma-orm-reads-a-bigint-or-a-decimal-with-all-its-digits-or-reports-an-error)
[^POS-14722]: **POS-14722.** An extension may add an aggregate, and the query builder and the ORM client must then both have it. *Applies to:* SQL databases, for example a median. *Why:* [Extensions](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client)
[^POS-47442]: **POS-47442.** A query function that an extension registers must be used like a built-in one, in the query builder and in the ORM client, and with types. *Applies to:* Every function that an extension registers for queries on SQL databases. An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort. A function without `self` is called only through `fns`. *Why:* [Extensions](../extensions.md), [Extensions: An extension can add query functions such as `cosineDistance`, and methods of the ORM client](../extensions.md#an-extension-can-add-query-functions-such-as-cosinedistance-and-methods-of-the-orm-client), [Queries](../queries.md#an-extension-can-add-functions-and-even-a-new-way-to-write-queries)

## Rows stay flat, even if the selection is nested

A selection can be nested, for example with a `title` inside `post`, because a nested type is easier to use than a flat list of names. SQL returns flat rows, though, and the builder leaves them so: the value is in `post_title`.[^POS-42598] The type keeps the nesting.[^POS-42598] This is a deliberate trade-off. Shaping a result stays cheap and predictable, and whoever wants nested objects makes them from the row.[^POS-42598]

[^POS-42598]: **POS-42598.** The query builder must return flat rows also for a nested selection, whose type keeps the nesting. *Applies to:* The query builder for SQL databases. The value of `title` inside `post` is in `post_title`. Whoever wants nested objects makes them from the row.

If two columns of a result would get the same name, the builder refuses the query.[^POS-45163] Otherwise one value would silently replace the other.

[^POS-45163]: **POS-45163.** The query builder must refuse a query in which two columns of the result would get the same name. *Applies to:* The query builder for SQL databases, also if the names collide only because a nested selection comes back flat.

## A read can lock its rows until the transaction ends

Two requests that want to sell the last item both read a stock of 1, and both sell it. If both read the row with `forUpdate()`, the second one waits until the transaction of the first has ended, and then reads a stock of 0. So the read and the write that follows from it have to be in the same transaction.[^POS-28293] Outside of one, the lock ends with the statement and protects nothing.[^POS-28293]

[^POS-28293]: **POS-28293.** A read that locks rows and the write that follows from it have to be in the same transaction. *Applies to:* Every read with one of the four lock methods. Outside of a transaction, the lock ends with the statement and protects nothing.

`forUpdate` is the strongest of four methods, which are named after the SQL.[^POS-76515] The others are `forNoKeyUpdate`, `forShare` and `forKeyShare`, and they leave more to other transactions: two that read with `forShare` don't wait for each other, while a change of the row, or a read with `forUpdate`, has to wait.[^POS-76515] Each kind of lock is a capability.[^POS-37669]

[^POS-76515]: **POS-76515.** The four methods that lock rows must be named after the SQL: `forUpdate`, `forNoKeyUpdate`, `forShare` and `forKeyShare`. *Applies to:* The query builder and the ORM client on SQL databases.
[^POS-37669]: **POS-37669.** Each kind of row lock must be a capability of its own. *Applies to:* The four lock methods, on SQL databases.

A lock never gets lost silently.[^POS-42428] An adapter writes it or refuses it, and a combination that can't work, such as a lock with grouping, is refused before anything is sent.[^POS-42428][^POS-88145] One case is left to the database: if the author locks the side of an outer join that can be empty, PostgreSQL refuses the statement, and its own error names the problem.[^POS-88145] The ORM client locks only the rows of the model itself, and refuses a lock together with `include` ([ADR 261](../../../architecture%20docs/adrs/ADR%20261%20-%20Row%20locks%20are%20a%20select%20clause%20named%20after%20the%20SQL%2C%20with%20one%20capability%20per%20strength%20or%20option.md)).[^POS-51744][^POS-38551]

[^POS-42428]: **POS-42428.** An adapter must either write a row lock or refuse it, and never leave it out silently. *Applies to:* Every adapter for a SQL database.
[^POS-88145]: **POS-88145.** A row lock in a combination that can't work must be refused before anything is sent. *Applies to:* The query builder and the ORM client on SQL databases, for example a lock together with grouping. The exception is a lock in the query builder on the side of an outer join that can be empty: the database refuses it.
[^POS-51744]: **POS-51744.** The ORM client must refuse a row lock together with `include`. *Applies to:* Every row lock in the ORM client on SQL databases.
[^POS-38551]: **POS-38551.** The ORM client must lock only the rows of the model itself. *Applies to:* Every row lock in the ORM client on SQL databases.

## The author of raw SQL declares which columns come back

A raw statement isn't finished until its author has said what it returns.[^POS-23014] `returnsRow` declares the columns, and `affectedCount` says that only the number of changed rows is wanted.[^POS-23014] This is all that Prisma ORM knows about the result:

[^POS-23014]: **POS-23014.** The author of a raw SQL statement must declare what it returns: with `returnsRow` the columns, or with `affectedCount` that only the number of changed rows is wanted. *Applies to:* Every raw statement with `db.raw.sql`. It isn't finished before. *Why:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express)

- **If a declared column is missing, that is an error,** because the author has to see that the two don't match.[^POS-74657]
- **A column that wasn't declared is dropped.**[^POS-30422] So somebody can add one to a `SELECT` without breaking the code that uses the rest.

[^POS-74657]: **POS-74657.** If the result of a raw SQL statement lacks a declared column, Prisma ORM must report an error. *Applies to:* Every raw statement with `returnsRow`. A column that comes back without being declared is no error. *Why:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express)
[^POS-30422]: **POS-30422.** A column that a raw SQL statement returns without having declared it must be dropped, without an error. *Applies to:* Every raw statement with `returnsRow`.

A column that belongs to a table is declared with the table's column, and takes over its type and whether it can be `NULL`.[^POS-59202] For a computed column, the author names the *codec* that reads it, such as `pg/int8@1`.[^POS-59202] A codec converts one type of value between the database and the application ([Types and values](../types-and-values.md)).

[^POS-59202]: **POS-59202.** The author of a raw SQL statement must declare a returned column of a table with the table's column, and a computed one with the codec that reads it. *Applies to:* Every column in `returnsRow`. A column of a table brings its type and whether it can be `NULL`. *Why:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express)

## A piece of SQL can stand in a query of the builder, and a query of the builder in raw SQL

A piece of SQL can stand in a query of the builder. It says which type it returns, and is then used like any other expression:[^POS-25803]

[^POS-25803]: **POS-25803.** A query in the query builder may contain a piece of raw SQL, whose author says which type it returns. *Applies to:* The query builder for SQL databases. The piece is then used like any other expression. *Why:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express)

```ts
db.sql.public.users
  .select('id')
  .select('upperEmail', (f, fns) => fns.raw`UPPER(${f.email})`.returns('pg/text@1'))
  .build();
```

A query of the builder can also stand in another one of the builder, for example as a table that is joined.[^POS-18700]

[^POS-18700]: **POS-18700.** A query of the query builder may stand in another one of the builder, for example as a table that is joined. *Applies to:* The query builder for SQL databases.

A raw statement can contain a whole query, from the builder or in raw SQL.[^POS-17009] For example, `INSERT INTO … ${query}` writes the rows that a query of the builder finds. Its parameters come along, in their place.[^POS-87795] Only a query that returns rows can be put into a raw statement, so an `UPDATE` can be if it has a `RETURNING`.[^POS-17009] The outer statement declares its own result, because it can rename, combine or leave out the columns of the inner one.[^POS-82413] No parentheses are added, because some places in SQL need them and others forbid them: the author writes them.[^POS-89587]

[^POS-17009]: **POS-17009.** A raw SQL statement may contain a whole query, from the query builder or in raw SQL. *Applies to:* Every query that returns rows, on SQL databases. An `UPDATE`, for example, can be put in only if it has a `RETURNING`. *Why:* [Queries](../queries.md#raw-sql-is-for-statements-that-are-clearest-in-sql-or-that-the-builder-cant-express)
[^POS-87795]: **POS-87795.** The parameters of a query that is put into a raw SQL statement must come along, in their place. *Applies to:* Every query from the query builder or in raw SQL that is put into a raw statement.
[^POS-82413]: **POS-82413.** A raw SQL statement that contains another query must declare its own result. *Applies to:* Every raw statement with another query in it. What the inner query returns isn't taken over, because the outer one can rename, combine or leave out its columns. The author can reuse the declaration of a column of an inner raw query, as in `inner.returns.postCount`.
[^POS-89587]: **POS-89587.** Prisma ORM must add no parentheses around a query that is put into a raw SQL statement. *Applies to:* Every query from the query builder or in raw SQL that is put into a raw statement. The author writes them where SQL needs them.

## Raw SQL sends a backslash that JavaScript would drop

The text of a raw statement is a template of JavaScript, and JavaScript drops a backslash that it doesn't know. A regular expression such as `'\s+'` would then reach the database as `'s+'`, and remove the letter "s" instead of spaces. So Prisma ORM sends such a backslash as it is written.[^POS-31722] What JavaScript knows, such as `\n`, keeps its meaning.[^POS-31722] `\b` and `\x41` are refused, because in SQL they nearly always mean something else than in JavaScript, and the wrong text would be stored without an error.[^POS-62704] There is one case in which a backslash is still dropped without an error: `\$` is sent as `$`, because `\${` is the usual way to write `${` in a template.[^POS-31722] A regular expression that looks for a dollar sign therefore needs `\\$` ([ADR 247](../../../architecture%20docs/adrs/ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md)).

[^POS-31722]: **POS-31722.** Prisma ORM must send a backslash in raw SQL as it is written if JavaScript doesn't know it and would drop it, such as in `\s`. *Applies to:* Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript. The exception is `\$`, which is sent as `$`, so a regular expression that looks for a dollar sign needs `\\$`. What JavaScript knows, such as `\n`, keeps its meaning, and `\b` and `\x41` are refused.
[^POS-62704]: **POS-62704.** Prisma ORM must refuse `\b` and `\x41` in raw SQL. *Applies to:* Raw SQL statements, and pieces of raw SQL in the query builder and the ORM client. Their text is a template of JavaScript. `\x41` stands for `\x` with any two hexadecimal digits.
