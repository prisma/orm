# @internal/sql-builder

Type-safe SQL query builder for Prisma 8 with runtime execution.

## Usage

```typescript
import { sql } from '@internal/sql-builder/runtime';

const db = sql({ context, runtime });

// SELECT with WHERE
const user = await db.users
  .select('id', 'email')
  .where((f, fns) => fns.eq(f.id, 1))
  .first();

// Aliased expression select
const rows = await db.users
  .select('id')
  .select('userName', (f) => f.name)
  .all();

// JOIN
const rows = await db.users
  .innerJoin(db.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
  .select('name', 'title')
  .all();

// Self-join via .as()
const rows = await db.users
  .as('invitee')
  .innerJoin(db.users.as('inviter'), (f, fns) =>
    fns.eq(f.invitee.invited_by_id, f.inviter.id),
  )
  .select((f) => ({ invitee: f.invitee.name, inviter: f.inviter.name }))
  .all();

// Subquery as join source
const sub = db.posts.select('user_id', 'title').as('sub');
const rows = await db.users
  .innerJoin(sub, (f, fns) => fns.eq(f.users.id, f.sub.user_id))
  .select('name', 'title')
  .all();

// GROUP BY with aggregate
const counts = await db.posts
  .select('user_id')
  .select('cnt', (_f, fns) => fns.count())
  .groupBy('user_id')
  .having((_f, fns) => fns.gt(fns.count(), 1))
  .all();
```

In a join, a column name that only one joined table has can be written by itself, as `'title'` or `f.title`. A name that two or more joined tables or aliases have must be written with its table, as `f.invitee.name`; written by itself it is a type error, and `select('name')` throws `ORM.COLUMN_AMBIGUOUS`.

A condition built by `fns`, such as `fns.eq` or `fns.and`, is an expression of the contract's boolean codec: `pg/bool@1` on Postgres, `mysql/boolean@1` on MySQL and MariaDB, `sqlite/boolean@1` on SQLite. It is nullable only when one of its operands is: `fns.gt(f.id, 1)` on a non-null column is typed `nullable: false`, and a comparison with a literal `null`, which renders as `IS NULL` or `IS NOT NULL`, is never nullable. `where`, the condition of a join and `having` take a condition or a boolean column, such as `.where((f) => f.active)`, on every target. A condition selected as a column reads as `true` or `false` on every target, or as `null` when one of its operands is nullable and its value is NULL.

### Row locking

`forUpdate()`, `forNoKeyUpdate()`, `forShare()` and `forKeyShare()` render the matching locking clause after `LIMIT`/`OFFSET`. Each exists only when the contract requires its capability, and so does each option. The lock lasts until the enclosing transaction ends, so use it inside a transaction.

```typescript
// FOR NO KEY UPDATE: does not block foreign-key checks on the row
await tx.sql.public.contact.select('id').where((f, fns) => fns.eq(f.id, id)).forNoKeyUpdate().first();

// FOR UPDATE SKIP LOCKED: the work-queue pattern
await tx.sql.public.job
  .select('id')
  .where((f, fns) => fns.eq(f.state, 'queued'))
  .orderBy('id')
  .limit(1)
  .forUpdate({ skipLocked: true })
  .first();

// FOR SHARE OF "c" NOWAIT: lock one table of a join, fail at once if a row is locked
await tx.sql.public.contact
  .as('c')
  .innerJoin(tx.sql.public.identity.as('i'), (f, fns) => fns.eq(f.c.id, f.i.contact_id))
  .select('name')
  .forShare({ of: ['c'], nowait: true })
  .all();

// FOR KEY SHARE: blocks only deletes and key changes
await tx.sql.public.contact.select('id').forKeyShare().all();
```

`nowait` and `skipLocked` exclude each other. `build()` refuses a lock together with `distinct`, `distinctOn`, `groupBy`, `having`, or an aggregate or window function in the projection. A locked select cannot be used as a subquery. `groupBy()` returns a query without the locking methods.

### A table's indexes

A table proxy's `indexes` holds each of its indexes under the name the contract source gave it: the `name:` prefix, or the `map:` name. Each is an `IndexReference`: its columns as expressions over the table's alias, its `type` and its `options`, typed from the contract. A query operation that searches what an index covers takes it in place of the columns, such as Postgres's `fullTextMatches`:

```typescript
const post = db.public.post.as('p');
await post
  .select('id')
  .where((_f, fns) => fns.fullTextMatches(post.indexes.post_search, websearchToTsquery(query)))
  .all();
```

An unnamed index, including a foreign key's derived backing index, appears under its default prefix, such as `post_authorId_idx`. A name that more than one index of the table shares is not a key of the type, and reading it throws `ORM.ARGUMENT_INVALID`.

An index's columns are bound to the alias of the proxy it was read from, so read it from a table the query selects from or joins: `build()` throws `ORM.ARGUMENT_INVALID` for a column of any other alias.

### Views

`db.<namespace>.<name>` also gives each database view of the contract. A view is selected from, joined and aliased like a table, and its `columns` serve a raw row spec. Its `indexes` are empty. `insert`, `update` and `delete` don't compile on it, with an error that says it is a database view, although completion still lists them. `insert([])` compiles, because the types refuse the rows. A write that gets past the types throws `ORM.OPERATION_UNSUPPORTED`, naming the view.

### Numeric functions

The Postgres, SQLite and MySQL targets each add `fns.add`, `fns.subtract`, `fns.multiply` and `fns.divide`, and the SQLite and MySQL targets add `fns.integerDivide`; MariaDB uses MySQL's. A Postgres contract has them in its types without being emitted again, because it imports the Postgres target's operation types. A SQLite, MySQL or MariaDB contract emitted before this release does not have them in its types until it is emitted again. In the examples, `db` is a Prisma 8 client and `db.sql` its query builder. A column's codec is the type that identifies its values, such as `pg/int4@1`.

- The first argument is a numeric column or expression: an integer, decimal or floating-point column, or a `BigInt` field, which is a 64-bit integer column.
- The second argument is an expression of the same codec, or a plain value of the type that codec takes in a write: a `number` for an integer column; for a decimal column, a `BigNumber` when the field is a `Decimal` without `as`, and decimal text such as `'3'` when it is `Decimal(as: string)`.
- `fns.add`, `fns.subtract` and `fns.multiply` return an expression of the first argument's codec, so the row reads the same TypeScript type as that column.
- Every result is nullable when either argument is.
- Each call renders in its own parentheses, so nested calls keep their grouping. Raw SQL passed as an operand of one is wrapped in parentheses too: `` fns.multiply(f.views, fns.raw`1 + 1`.returns('pg/int4@1')) `` renders `("post"."views" * (1 + 1))`.

```typescript
// Postgres tables are under their namespace; SQLite, MySQL and MariaDB tables are not: db.sql.post
await db.query(
  db.sql.public.post
    .update((f, fns) => ({ views: fns.add(f.views, 1) }))
    .where((f, fns) => fns.eq(f.id, id))
    .build(),
);

db.sql.public.post.select('score', (f, fns) => fns.multiply(f.views, 2)); // number
db.sql.public.post.select('total', (f, fns) => fns.add(f.views, f.bonus)); // number | null when bonus is nullable
db.sql.public.post.select('x', (f, fns) => fns.add(f.views, f.price)); // type error: different codecs
```

What division returns depends on the database. On SQLite, MySQL and MariaDB, `fns.divide` returns a fraction and `fns.integerDivide` an integer. On Postgres, `fns.divide` returns the first argument's codec: a fraction for a `numeric` or floating-point column, an integer for an integer column, and a `numeric` for an unbounded integer column.

| Database | `fns.divide` | `fns.integerDivide` |
|---|---|---|
| Postgres | Any numeric column. Returns the first argument's codec, so two integers truncate: 100 / 3 reads 33. A `numeric` or floating-point column gives a fraction. An unbounded integer column (`pg/unboundedint@1`) returns a `numeric` (`pg/numeric@1`, read as a `string`), because Postgres divides it as a `numeric` and the quotient can have a fraction. | Does not exist. |
| SQLite | Integer, `BigInt` and real columns. Casts the first argument to a real and returns a real (`number`): 10 / 3 reads 3.3333333333333335. | Integer and `BigInt` columns. Casts the divisor to an integer, because node:sqlite binds a JavaScript `number` as a real, and returns the first argument's codec: 10 / 3 reads 3. |
| MySQL, MariaDB | Integer, `BigInt`, decimal and double columns. A decimal column's quotient reads as the column does: a `BigNumber` for a `Decimal` without `as`, decimal text for `Decimal(as: string)`. An integer or `BigInt` column's quotient is a decimal read as decimal text (a `string`), and a double column's is a double. | Integer and `BigInt` columns. Uses `DIV` and returns the first argument's codec: 10 DIV 3 reads 3. |

On MySQL and MariaDB the scale of a quotient is the dividend's scale plus the server setting `div_precision_increment`, which is 4 by default. In the examples, `BigNumber` is the class that `@prisma/orm-mysql/runtime` and `@prisma/orm-mariadb/runtime` export. A `BigNumber` keeps no trailing zeros, so its quotient prints without the zeros that pad the decimal text to that scale:

```typescript
fns.divide(f.views, 3); // int column: 10 / 3 reads '3.3333'
fns.divide(f.price, new BigNumber('3')); // Decimal without as, decimal(10,2): 10.00 / 3 reads the BigNumber 3.333333
fns.divide(f.cents, '3'); // Decimal(as: string), decimal(10,2): 10.00 / 3 reads '3.333333'
```

On a `BigInt` field, `fns.divide` keeps every digit of the integer part on MySQL and MariaDB, because the result is a decimal. On SQLite it returns a real, which is inexact above 2^53; `fns.integerDivide` is exact there.

In an update, a column takes only an expression of its own codec. So on SQLite, MySQL and MariaDB, setting an integer column from `fns.divide` is a type error, and setting it from `fns.integerDivide` is not. On Postgres, setting it from `fns.divide` compiles and truncates.

```typescript
db.sql.post.update((f, fns) => ({ views: fns.integerDivide(f.views, 3) })); // SQLite, MySQL, MariaDB
db.sql.post.update((f, fns) => ({ views: fns.divide(f.views, 3) })); // type error on SQLite, MySQL and MariaDB
```

A SQLite `Decimal` field (`sqlite/decimal@1`) is stored as text and is not numeric, so none of these functions accept it.

The functions do not change what the database does when it divides by zero:

- Postgres raises an error.
- SQLite returns `NULL`.
- MySQL and MariaDB, with their default SQL mode, return `NULL` in a read and raise an error in an update.

The result is still typed non-null when both arguments are non-null, so a query that can divide by zero on SQLite, MySQL or MariaDB reads a `null` its type does not show.

## Architecture

- **Domain:** SQL
- **Layer:** Lanes
- **Plane:** Runtime

## Status

The clauses, expressions and functions the builder cannot write yet, such as common table expressions and window functions, are tracked as Linear tickets. Meanwhile `fns.raw` writes a missing expression where an expression goes, with its SQL text unchecked and its result typed by `.returns(codec)`, and a whole statement the builder cannot express, such as one with `WITH` or `UNION`, is written with the raw SQL lane on the database client, such as `db.raw.sql` on the client that `postgres(...)` returns (not the builder `db` above).
