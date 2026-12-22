# @internal/sql-orm-client

ORM client for Prisma 8 — fluent, type-safe model collections.

This package provides a high-level ORM client surface on top of the runtime. Reads with includes load the related rows in one of two ways, chosen from the contract's capabilities (see [How includes load](#how-includes-load)), and use the supplied runtime without acquiring an additional connection scope. Caller-owned connections and transactions remain caller-owned; nested mutations orchestrate several statements inside one scope.

## Responsibilities

- Expose typed `Collection` primitives for model-level data access
- Build filter/order/include state from fluent APIs (`where`, `include`, `orderBy`, `limit`, `offset`)
- Accept lane-agnostic `WhereArg` filter inputs (`WhereExpr` or `ToWhereExpr`) and normalize bound payloads inside ORM while preserving bound params/descriptors for runtime encoding and adapter lowering
- Compile collection state into SQL AST query plans (`SqlQueryPlan`) without rendering SQL in ORM
- Buffer SELECT include results: read embedded include payloads, or attach the rows of one query per relation to their parents
- Orchestrate multi-statement mutations, such as nested creates
- Run each terminal method as one `orm-call` activity that carries the user's annotations
- Map storage-column rows back to model-field row shapes
- Expose an `orm()` client with typed collection keys (for example `db.Post`)

## How includes load

```ts
const posts = await db.Post
  .include('author')
  .include('comments', (comments) => comments.orderBy((comment) => comment.createdAt.desc()).limit(3))
  .all();
```

- **The one-query include.** Where the contract requires `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`, each include is a correlated subquery in the parent's `SELECT` that aggregates the related rows into JSON, so the read above is one statement.
- **One query per relation.** Where any of the three is missing, the client reads the parent rows, then for each include one statement that reads the related rows of all those parents by the parents' identity, and attaches each related row to its parent. The read above is three statements. `limit`, `offset`, `distinct`, `distinctOn` and aggregates still run in SQL, per parent. The key lists are split into statements of at most 10 000 bound parameters and an estimated 1 MiB of key values. A read of several statements opens no transaction; a write that returns rows with includes reads them inside its own transaction. Every parent table needs a primary key or a unique key whose columns are all `NOT NULL`, or the read fails with `ORM.ROW_IDENTITY_MISSING`, and a prepared read with includes fails with `ORM.CAPABILITY_MISSING`, because a prepared read is one statement.

There is no switch between the two: the contract's required capabilities decide ([ADR 164](../../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md), [ADR 296](../../../docs/architecture%20docs/adrs/ADR%20296%20-%20Prisma%208%20has%20no%20relationLoadStrategy.md)).

## Dependency Boundaries

This package depends on:

- `@internal/sql-contract` for contract shape and mappings
- `@internal/contract` for the contract shape and `PlanMeta`
- `@internal/framework-components` for `AsyncIterableResult`
- `@internal/sql-relational-core` for SQL AST, plan types, the `RuntimeScope` interface, and the function surface and index references it shares with the SQL query builder

This package should not depend on target adapters or drivers directly; execution is delegated to the runtime queryable interface.

## Runtime surface

`RuntimeQueryable` is the SQL-domain wrapper this client uses to talk to a runtime. It extends `RuntimeScope` from `@internal/sql-relational-core` and adds the optional primitives the ORM needs for nested-mutation orchestration:

- `query<Row>(plan)` — streams rows; `execute(plan)` — returns statement stats. Both come from `RuntimeScope` and accept AST-level `SqlQueryPlan` and pre-lowered `SqlExecutionPlan`.
- `connection?()` — opt-in connection acquisition for grouped multi-statement work.
- `[activitySource]` — the SQL runtime's activity source, through which the client starts an `orm-call` activity for each terminal method (see [Calls are activities](#calls-are-activities)). The runtime's queryables, connections, transactions and activity handles carry it. The type marks it optional only because the public runtime types do not show it; a runtime passed to `orm()` must carry it. A hand-built `{ query, execute }` object does not, and every terminal method on it fails with `ORM.ACTIVITY_SOURCE_MISSING`.

An ORM call's activity handle also has `transaction(fn, options?)`, typed on `CollectionQueryable`: it runs `fn` in one transaction through the SQL runtime's `withTransaction`, and the client runs a write of several statements in it, with resolved `SqlTransactionOptions`. A handle opened inside a transaction has none.

`connection()` and `transaction()` are SQL-specific orchestration capabilities and are intentionally absent from the cross-family `RuntimeExecutor` contract. Runtimes that don't expose them are still used for single-statement execution.

`orm({ context, runtime, implicitTransactionOptions })` optionally configures isolation for transactions the ORM opens itself. The configuration is retained across namespace collections, activity rebinding, nested mutations and multi-statement graphs. Omission leaves database/session defaults unchanged. An existing transaction remains authoritative: the ORM neither starts another transaction nor resets its isolation. The MySQL facade supplies ReadCommitted here independently of its callback transaction defaults; drivers receive only the resolved isolation level. See [transaction isolation](../../../docs/reference/transaction-options.md).

## Architecture

```mermaid
flowchart LR
  A[Collection API] --> B[CollectionState]
  B --> C[ORM Query Planner]
  C --> D[SqlQueryPlan (AST + params + meta)]
  D --> E[RuntimeQueryable.execute]
  E --> F[Rows by storage column]
  F --> G[Row mapping + include stitching]
  G --> H[Model-field result rows]
```

## Calls are activities

Every terminal method (`all`, `first`, `firstOrThrow`, `aggregate`, `groupBy().aggregate`, `create`, `createAll`, `createAndCount`, `upsert`, `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll`, `deleteAndCount`, and each execution of a prepared collection) runs as one `orm-call` activity, started with `startActivityOn` on the queryable the client holds:

```ts
const audit: SqlMiddleware = {
  name: 'audit',
  familyId: 'sql',
  async activityStarted(activity) {
    if (activity.kind === 'orm-call') console.log(activity.annotations);
  },
};

await db.orm.public.User.first({ id: 1 }, (meta) => meta.annotate(cacheAnnotation({ key: 'user-1' })));
```

- **Statements go through the call.** Reads and the statements of a statement graph, including those of nested-relation mutations, are the call's children. The client's own transaction is `handle.transaction(fn)`, which reports a failed `COMMIT` or `ROLLBACK` with `withTransaction`'s codes; inside `db.transaction(fn)` the call is a child of that transaction, and a write of more than one statement runs in a savepoint that `handle.transaction(fn)` opens there, without the implicit transaction options.
- **Annotations live on the call.** The annotations the `configure` callback records are the call's, including for writes with relation callbacks. The statements the call sends carry only the reserved keys the client sets itself, so a middleware that reads annotations from `plan.meta.annotations` sees none from an ORM call.
- **The call ends with the value the method returns:** the model rows, the row or `null`, the aggregate object or the count. A failed call ends `failed`. A streaming terminal such as `all()` starts its call when the caller first reads it and ends it when the caller reads to the end (`succeeded`), stops early (`stopped`) or the stream fails (`failed`); it keeps the rows for the call's result only when the call carries annotations. Read a streaming terminal with `for await` or `await`, or call `return()` on its iterator when you stop early: an iterator dropped after `next()` leaves its call open, and `close()` then waits for it for ever.
- **Middleware can answer the call.** When an `intercept.onActivity` handler supplies a result, the client returns it without sending any statement. A value of the wrong shape for the method rejects with `ORM.INTERCEPTED_RESULT_INVALID`.
- **Content hash.** The call's `activity.contentHash()` is computed only when a middleware asks: for a read, a digest of `orm-call`, the method and the content hash of the statement it sends first, or, for a read whose includes load with one query per relation, the content hashes of its statements before any parent keys are added and a description of the include tree (for a prepared collection, the statement with that execution's parameters); for a write, of `orm-call`, the method and the model.
- **A call that resolves to one value starts in the same turn as the method,** so a runtime closed after the method returns waits for it.
- **The queryable must carry an activity source.** The SQL runtime's runtimes, connections, transactions and activity handles do. A terminal method on a queryable without one, such as a custom object or a wrapper that copies only `query` and `execute`, fails with `ORM.ACTIVITY_SOURCE_MISSING`: a streaming terminal such as `all()` throws when called, and the others reject, so a call's annotations are never dropped silently. A wrapper that replaces `query` and `execute` must also wrap `[activitySource]`, because the call sends its statements through the handle the source opens.

## Basic Usage

An application reaches the ORM through its client, `postgres()`, `postgresServerless()`'s connections, `sqlite()` or `supabase()`'s role-bound clients:

```ts
const db = postgres({ contract, url }).orm.public;

const posts = await db.Post
  .where((post) => post.userId.eq(userId))
  .limit(10)
  .all();
```

## Functions and indexes in callbacks

A `where` or `orderBy` callback receives a second argument, `{ fns, indexes }`. So do the filter of `first` and `firstOrThrow`, these callbacks inside an include refinement, a fragment body and a relation filter (`some`, `every`, `none`, `count`), and the callback of a collection's `updateFirst`, `updateAll` and `updateAndCount` and of a relation's nested `updateFirst` and `updateAll` (see [Updating with expressions](#updating-with-expressions)).

```ts
const q = websearchToTsquery(input.search);

db.Post
  .where((p, { fns, indexes }) => fns.fullTextMatches(indexes.post_search, q))
  .orderBy((p, { fns, indexes }) => fns.fullTextRank(indexes.post_search, q).desc())
  .limit(20)
  .all();
```

- `fns` is the SQL query builder's function surface for the contract: `eq`, `and`, `or`, `in`, `exists`, `raw` and every query operation the target and extensions register. It accepts ORM fields as expressions, as in `fns.eq(p.title, 'x')`. For conditions:
  - Conditions combine in both directions. The package's `and`, `or` and `not` take ORM conditions such as `p.title.ilike('%x%')` and conditions from `fns`. `fns.and` and `fns.or` take both too, as in `fns.or(p.title.ilike('%x%'), fns.eq(p.id, 1))`. `fns` has no `not`; use the package's `not`.
  - A comparison on a field, such as `p.views.gt(100)`, and a condition from `fns` (`fns.eq` and the other comparisons, `fns.exists`, `fns.notExists`, `fns.and`, `fns.or`, and an operation called through `fns` whose result has the boolean codec) are Boolean fields: `CodecField<Contract, B, N>`, the type of a field of the contract's boolean codec `B` (`pg/bool@1` on Postgres, `mysql/boolean@1` on MySQL and MariaDB, `sqlite/boolean@1` on SQLite), nullable when `N` is `true`. A comparison is nullable when the field or its operand is nullable, and `isNull()`, `isNotNull()`, `eq(null)` and `neq(null)` never are; a condition from `fns` is nullable when an operand is, except `fns.eq` and `fns.ne` with `null`, `fns.exists` and `fns.notExists`, which never are.
  - A predicate operation that the target or an extension registers, such as `p.title.ilike('%x%')`, returns the field of the boolean codec the operation declares. It is nullable when the field can be null, or when the operation's signature says so for the arguments given: an operation that is null for a null operand is nullable when an argument can be null.
  - A relation filter such as `p.posts.some()` returns a syntax-tree node (`AnyExpression`), whose nullability is not known, so it counts as a nullable operand of `fns.and` or `fns.or`.
  - A Boolean field has the comparison methods the boolean codec's traits give and the operations registered for that codec, so a condition can be compared again: `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` are sent as written, as in `WHERE ("posts"."views" > $1) IS NULL`. `pg/bool@1` has no `order` trait, so on Postgres a condition has `eq`, `neq`, `in`, `notIn`, `isNull` and `isNotNull` and no `asc()` or `desc()`. `fns.raw` with the boolean codec as its declared result is a Boolean field that also has `asc()` and `desc()`.
  - What the package's `and`, `or` and `not` return depends on the types TypeScript gives their operands where they are called:
    - Each operand written as its own argument and typed as an expression, as in `and(p.views.gt(1), p.id.eq(2))`: an expression of the operands' codec, nullable when an operand is. `not(x)` has the codec and nullability of `x`. The expression has no methods besides `buildAst()`, so `not(p.views.gt(10)).isNull()` and `and(a, b).eq(false)` do not compile; `fns.and(a, b)` and `fns.or(a, b)` return Boolean fields, which have them.
    - An operand typed as a node, as in `and(p.posts.some(), p.id.eq(2))`, or no operand: a node (`AndExpr`, `OrExpr`, or `AnyExpression` for `not`).
    - Otherwise, a spread of an array variable of comparisons or conditions with no typed operand before it, as in `and(...conditions)`, or operands typed `Condition<Contract>`, with no operand typed as a node: a node or an expression, since either can be the value. A method of a node is not available on it: write `not(and(...conditions))`, not `and(...conditions).not()`.
  - A `where` callback and the filter of `first` and `firstOrThrow`, typed to return a `WhereCallbackResult<Contract>`, and the predicate of a relation filter, typed to return a `Condition<Contract>`, return a node or an expression of the contract's boolean codec. Both types take the contract and are exported by `@prisma/orm-family-sql/orm-client` and by the `orm-client` path of `@prisma/orm-postgres`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-sqlite`. Such an expression is, for example, a comparison, a condition from `fns` or a boolean field (`where((p) => p.published)`). An expression of another codec, such as `where((p) => p.title)`, is a compile error. A reusable condition is typed the same way: `(p: ModelAccessor<Contract, 'Post'>): Condition<Contract> => p.views.gt(100)`.

  For `orderBy`, a value that a query operation called through `fns` returns and that is not a condition has `asc()` and `desc()`, beside the methods it already has. Every result of `fns.raw` has them too.

  A query operation called on a field that does not return a condition, such as `p.title.fullTextRank(q)`, returns a field of the operation's return codec, typed as a `CodecField`, when the contract has that codec: it has the comparison methods, `asc()` and `desc()` that the codec's traits give, and the operations registered for the codec, so `p.title.fullTextHeadline(q).ilike('%<b>%')` works. It is nullable on the same terms as a predicate result. Its comparisons are conditions, as a field's are: `p.title.fullTextRank(q).gt(0.1)` is a Boolean field, nullable when the result or the argument is.

  `fns.raw` renders an interpolated field as its column and binds an interpolated plain value through the adapter's codec inferer, which the execution context carries when it is built from an execution stack, as a database client's `db.context` is. Without one, interpolating a bare value throws `ORM.ARGUMENT_INVALID`; wrap the value with `param(value, { codecId })` instead.
- `indexes` holds the indexes of the model's table, keyed by the name the contract source gave each, as the SQL query builder's `table.indexes` gives them. Each index's columns are bound to the table reference the query uses, so inside an include refinement or a relation filter they follow the alias the ORM gives the related table. A name that more than one index shares is left out of the type; at run time it is a key whose getter throws `ORM.ARGUMENT_INVALID` when read. On a collection narrowed to a variant with its own table, `indexes` holds the indexes of both tables, and the variant's wins on a shared name. The body of a fragment for any model receives an `indexes` with no members, since it does not know its model.

A reusable condition types its second parameter as `ModelCallbackTools<Contract, 'Post'>`, beside `ModelAccessor<Contract, 'Post'>` for the first. `OrmFunctions<Contract>` and `ModelIndexReferences<Contract, 'Post'>` name its two members.

Naming the index makes the query search the document the index was built over, so Postgres uses the index. See [ADR 270](../../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md).

## Updating with expressions

`updateFirst`, `updateAll` and `updateAndCount` take either an object of values or a callback that returns one. The callback receives the same two arguments as a `where` callback, the model's fields and `{ fns, indexes }`. It runs at most once per call, not once per row (`updateFirst` does not call it when a middleware answers the call), and the values it returns go into one `UPDATE`, or one for each table on a [variant stored in its own table](#updating-rows-of-a-variant); the other statements the call sends are the same as for the object form. The callback runs before any statement is sent. `updateAll` and `updateAndCount` call it when the method is called, so an error thrown inside it is thrown by the `updateAll` call itself and rejects the promise `updateAndCount` returns. `updateFirst` calls it inside its [call](#calls-are-activities), and an error thrown inside it rejects the promise `updateFirst` returns. When it returns no values, no `UPDATE` is sent: `updateAll` returns the matching rows unchanged and `updateAndCount` returns 0. `upsert` takes the object form only.

```ts
await db.Post.where({ published: false }).updateAll((p, { fns }) => ({
  slug: p.title,
  title: 'Draft',
  views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
}));
```

The example is written for Postgres; on another database only the codec id passed to `.returns(...)` changes (codec ids are explained below).

`updateFirst` returns what its object form returns: the updated row, or `null` when no row matches. The object its callback returns may also hold relation callbacks beside the values, as the object form may; they run after the callback has returned, and the nested writes inside them take the same forms as in the object form. When the callback returns no values and no relation callback, `updateFirst` behaves as `updateFirst({})`: it sends no `UPDATE` and returns the matching row unchanged.

```ts
await db.User.where({ id: 1 }).updateFirst((u) => ({
  name: u.email,
  posts: (posts) => posts.create([{ id: 10, title: 'First', views: 0 }]),
}));
```

The assignments are sent in the order the callback returns them, followed by the model's update defaults. In `updateFirst`, a `connect` or `create` on a relation the record holds the key for (a many-to-one relation, or the side of a one-to-one relation that holds the key) adds the foreign key it sets to the same `UPDATE`, after the update defaults; a `disconnect()` without criteria on such a relation adds its `null` before them; and a `disconnect` with criteria sets the foreign key in a separate `UPDATE`, after the record's own `UPDATE` when one is sent. An update default is a value the contract generates for a field on update, such as a field declared with `@onUpdate(now())` in PSL, or `.onUpdate(gen.now())` in a TypeScript contract; it is generated only for the fields the update does not set. How the assignments are evaluated is up to the database.

The model's fields, the results of operations called on them and the results of `fns` are expressions. A returned expression becomes SQL; every other value is bound as a parameter. The object form of `updateFirst`, `updateAll` and `updateAndCount`, and of a relation's nested `updateFirst` and `updateAll`, takes the same values as the callback, expressions too, with the same checks on the values; the object form refuses an unknown key only when the object is written as a literal in the call or has no field of the model. `upsert` and a relation's nested `create` take plain values only. A value in the returned object can be:

- a plain value, such as `'Draft'`;
- another field of the model with the same codec, such as `p.title`;
- the result of an `fns` function whose result has the field's codec, such as `fns.fullTextHeadline(p.title, q)` for a field whose codec is `pg/text@1`;
- the result of an operation called on a field, when that result has the codec of the field being set, such as `p.title.fullTextHeadline(q)`; it is nullable when the field can be null, or when the operation's signature says so for the arguments given: an operation that is null for a null operand is nullable when an argument can be null;
- for a Boolean field, a comparison on a field, such as `{ published: p.views.gt(100) }`, a predicate operation called on a field, such as `p.title.ilike('%x%')`, which is nullable on the terms of the previous item, or a combination of these and Boolean fields with `and`, `or` and `not`. A comparison is nullable when its field, its argument or an element of the list that `in` or `notIn` takes is nullable, except `isNull()`, `isNotNull()`, `eq(null)` and `neq(null)`, which never are; a combination is nullable when one of its operands is; and a nullable one is a type error for a field that is not nullable;
- `fns.raw` with `.returns(codecId)` naming the field's codec. Without `.returns(...)` the value is a type error. `.returns('pg/int4@1')` types the value as not nullable; `.returns({ codecId: 'pg/int4@1', nullable: true })` declares a nullable one. A field interpolated into `fns.raw`, such as `${p.views}`, is rendered as its column, and an interpolated plain value is bound. The ORM has no arithmetic functions, so an increment is written with `fns.raw`, as in the example.

A field's codec id is the `codecId` of its column in the emitted `contract.d.ts` and `contract.json`. It differs per target: an `Int` field is `pg/int4@1` on Postgres, `sqlite/integer@1` on SQLite and `mysql/int@1` on MySQL and MariaDB.

These are type errors:

- an expression of another codec, such as `{ title: p.views }`;
- an expression that may be null assigned to a field that is not nullable, such as `{ title: p.subtitle }` when `subtitle` is nullable;
- another field of the model whose input type is not assignable to the input type of the field it sets. The input type is the type of the values the contract lets a field accept, from its `FieldInputTypes` (see [Codec Roundtrip](#codec-roundtrip)); for an enum field, it is the union of its members. With two enum fields that share a codec id, `{ status: p.role }` is refused when a member of `role` is not a member of `status`. The check compares the members' values, not the enums: an enum whose members are all members of the enum of the field it sets is accepted, and two enums with the same members are not told apart;
- a property that is neither a scalar field nor a relation of the model, such as a misspelled field;
- in `updateAll` and `updateAndCount`, a relation, whatever its value;
- in `updateFirst`, a relation set to a value that is not a callback, such as `{ comments: 1 }`;
- an expression whose type marks it as a list (`many: true`) for a field that is not a list;
- a relation's `count()`, such as `{ views: p.comments.count() }`, which is [an ordering value for `orderBy`](#ordering-by-a-relation), not an expression;
- the discriminator, the field whose value names a polymorphic model's variant. It is also refused at run time with `ORM.FIELD_IMMUTABLE`, as in the object form.

These are not checked:

- the values of an expression that has no input type, such as `fns.raw`, the result of an `fns` function or the result of an operation called on a field: only its codec and nullability are checked;
- the parameters of a column type, such as a length, a precision or a vector dimension, are not compared; the database's own assignment rules apply;
- `.returns(...)` declares a codec, and the declared codec is not compared with whether the field is a list, so an `fns.raw` that declares the element codec of a list field is accepted for that field; Postgres, the only target with list fields, then decides whether the value the SQL produces fits the column;
- a comparison, or a combination of comparisons and Boolean fields with `and`, `or` and `not`, is accepted for a list field of the boolean codec, such as a `Boolean[]` field, as for a Boolean field; Postgres then decides whether the single boolean fits the column.

When the contract does not require `db.returning`, as on MySQL and MariaDB, `updateFirst` and `updateAll` refuse a call that sets a key column by an expression, in the callback or the object form, including a copy of another field, with `ORM.CAPABILITY_MISSING`, and send no statement. They read the rows back by their key values, and they know a key value they bind as a parameter but not one the database computes from an expression. A key column here is a column of the key the rows are read back by: the primary key, or for a table without one, the first unique constraint whose columns are all `NOT NULL`, in the order the contract lists the constraints. `updateAndCount` reads no rows back and accepts it. See [Writes without `RETURNING`](#writes-without-returning).

After `variant(...)`, which narrows a collection of a polymorphic model to one variant, the callback's first argument also has the variant's fields, and the returned object may set the base model's fields and the variant's own fields. On a variant stored in its own table, a value may read only fields of the table it is written to (see [Updating rows of a variant](#updating-rows-of-a-variant)).

In a relation callback of `updateFirst()` (see [Nested writes](#nested-writes)), a relation's `updateAll` and `updateFirst` also take a callback that returns the data, as a collection's `updateAll` does, and in either form a scalar field takes a plain value or an expression; [Updating and deleting related rows](#updating-and-deleting-related-rows) has an example.

- It receives the related model's fields and the related model's `{ fns, indexes }`. A nested write cannot read the record being updated. The first argument of an enclosing `updateFirst` callback is in scope inside its relation callbacks, but a field of it is not supported in a nested write's filter or values, and nothing refuses it: when the related rows are in another table, the database refuses the statement; on a relation of a model to itself, the statement runs and reads the related row's own column.
- On a one-to-many and a one-to-one relation, the fields that link the related rows to the record cannot be set, by the data in either form or by an update default: setting them in the data is a type error, and either is refused at run time with `ORM.ARGUMENT_INVALID` (`problem: 'parent-link-column'`).
- It runs once, while `updateFirst()` prepares its statements and before any is sent, so an error thrown inside it rejects the promise `updateFirst()` returns and no statement is sent. When it returns no values, no `UPDATE` is sent for the relation and its update defaults do not apply.
- A nested write reads no rows back after it writes, so it accepts a key column of the related model set by an expression even when the contract does not require `db.returning`.
- After `variant(...)`, and after `variant(...).where(...)`, its first argument has the variant's fields, and the object it returns sets the base model's fields and the variant's own fields, with the same rule for a variant stored in its own table.

## Collection methods packages contribute

A package can contribute collection methods. For each model, it reads the model's definition in the contract and returns the methods it offers, under names it chooses. Every collection offers them under `using`. With `db` from `postgres({ contract })`:

```ts
const q = websearchToTsquery(input.search);

await db.orm.public.Post.using.post_search(q).limit(10).all();
await db.orm.public.Post.where({ userId }).using.embedding_nearest(vector, 0.5).limit(5).all();
await db.orm.public.User.include('posts', (posts) => posts.using.post_search(q).limit(3)).all();
```

- The Postgres target contributes one method for each full-text index, named after the index, so `postgres()` and the serverless client both offer it. It filters with `fns.fullTextMatches` and orders by `fns.fullTextRank`, descending, both naming the index. A name two indexes of one table share gets no method.
- The pgvector package contributes `<field>_nearest(vector, maxDistanceOrOptions?)` for each vector field. It orders by distance to `vector`, nearest first, and keeps only the rows within `maxDistance` when one is given. The second argument is a maximum cosine distance, or `{ distance, maxDistance, precision }`, where `distance` is `'cosine'` (the default), `'l2'`, `'innerProduct'` or `'l1'`, and `precision: 'half'` compares at half precision; the pgvector README has the details. Without `maxDistance` it only orders. Rows whose field is null come back last, but only when Postgres does not use a vector index: pgvector does not index null vectors, so a search through the index leaves those rows out. The vector's length is typed from the field. It declares no filter, because it filters only when `maxDistance` is given, so `updateAll` and `deleteAll` do not compile after it.
- A method returns the collection it was called on, with `Filtered` and `Ordered` added as the method declares: a custom class stays the class. It works on a root collection, after other methods, inside an include refinement, inside `with` and a fragment for one model, and on `this` in a custom class. In the body of a fragment for any model (`db.fragment(fields, body)`), the collection's type has no `using` member, and at run time its `using` is an empty object.
- Its order is an ordinary order, added where it is called: an `orderBy` before it comes first, and one after it comes after.
- A model that no contribution serves has a `using` with no members. A collection narrowed to a variant has the methods contributed for the base model and for the variant, and the variant's win on a shared name.
- `using` is a member of every collection: a custom class cannot declare its own `using`, and an aggregate operation named `using` is refused.

A contribution has two halves with the same id, both typed in `@internal/sql-relational-core/collection-methods` (published as `@prisma/orm-family-sql/relational-core/collection-methods`):

- **The type half** is an interface extending `CollectionMethodContributionType`. The ORM fills its `model` with one model's `CollectionMethodModelType` (target, name, fields, relations, and storage table with columns and indexes), and reads back `methods`: for each method name, a `ContributedMethodSignature` with its `parameters` and whether it `filters` and `orders`. The package registers the interface in `CollectionMethodRegistry` by declaration merging, and type-exports it from each entry point that should load it: a value import alone is dropped from declaration output. The emitted `contract.d.ts` must not load it. A package outside this repository augments the published module name.
- **The run-time half**, a `CollectionMethodContribution` whose `id` satisfies `CollectionMethodContributionId`, goes on a target or extension descriptor as `collectionMethods`. Its `methodsFor(model)` receives a `CollectionMethodModel` and returns one model's methods by name; each method receives the collection and the caller's arguments and returns the collection with a `where`, an `orderBy` or both added.
- A contribution produces methods only from contract data its own package introduces (its codecs, its index types) or that every contract of its target has, because the registry is global to a program.

`orm()` asks each contribution for each model's methods once per execution context. It refuses, with `ORM.ARGUMENT_INVALID`, two contributions with the same id, two contributions that give one model a method with the same name, a contribution that throws (naming it and the model, with its error as the cause), and a method that is not a function. In the types, a name two contributions give is a `CollectionMethodNameClash`, which cannot be called.

The registry is global to a program: if anything in the program imports a package, every client in it shows that package's methods. See the [declaration-merging registries](../../../docs/architecture%20docs/patterns/declaration-merging-registries.md) pattern and [ADR 272](../../../docs/architecture%20docs/adrs/ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md).

## Custom collections

An application extends `Collection` with its own query methods and passes the class to its database client with the `collections` option:

```ts
import { Collection } from '@prisma/orm-postgres/orm-client';
import postgres from '@prisma/orm-postgres/runtime';

class PostCollection extends Collection<Contract, 'Post'> {
  withTitle(term: string) { return this.where((p) => p.title.ilike(`%${term}%`)); }
  newestFirst()           { return this.orderBy((p) => p.createdAt.desc()); }
}

const client = postgres({ contract, url, collections: { Post: PostCollection } });
const db = client.orm.public;

db.Post.where({ userId }).withTitle('orm').newestFirst().limit(10).all();
db.Post.include('user').withTitle('orm');
```

Every SQL client takes the option: `postgres()`, `postgresServerless()` (every connection), `sqlite()` and `supabase()` (every role-bound client). The classes reach every ORM the client offers, including `tx.orm` inside `client.transaction(...)`, where `tx` offers the client's query members (`sql`, `orm`, `raw`, `prepare`, `query`, `execute`) with the same types, and the client's type carries them as its second type parameter, such as `PostgresClient<Contract, { Post: typeof PostCollection }>`. The clients are built on `orm({ runtime, context, collections })`, which takes the same classes; an application has no reason to call it.

Register a class only for a model that is not a variant. A variant model, one declared with `@@base`, takes no class of its own: `collections: { Bug: BugCollection }` is a type error, and creating the client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Register the class for the base model, such as `collections: { Task: TaskCollection }`, and call its methods before `variant('bug')`, because they are gone after it, as below. Only methods that use the base model's fields fit on that class. A query that uses the variant's own fields, such as `severity` on `Bug`, is a fragment made from the variant's collection (see [Query fragments](#query-fragments)): `const critical = db.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }))`, applied as `db.Bug.with(critical)`.

`where`, `orderBy`, `limit`, `offset`, `distinct`, `distinctOn`, `cursor` and `include` return the collection they were called on, so the class's methods stay available. What a chain has established is added to the type as a fact: `where` gives `Filtered<Self>`, `orderBy` gives `Ordered<Self>`, and `include` gives `Including<Self, ...>`, whose rows also have the included relation. Write a filtered collection's type as `Filtered<C>`; it is `C & HasWhere`. `select` changes the row and `variant` changes the collection's type argument, so both return the base `Collection` type and the class's methods are gone after them.

Inside an include refinement, the related collection is typed as the base `Collection`, so the registered class's methods are not available there in the types ([ADR 265](../../../docs/architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md), "Later decisions"). Write the shared part as a fragment for the model and apply it with `with`: `db.User.include('posts', (posts) => posts.with(search).limit(3))`.

Inside a class body, a class method called on the result of another call loses what that call established, and so does `.prepared` after `.include(...)`: in `latest() { return this.withTitle('orm').newestFirst(); }` the result is known to be ordered but not filtered, for every caller of `latest()` (TML-3434). Inside the class, follow a class method with built-in methods (`this.withTitle('orm').orderBy(...)`), or chain the class methods from outside the class, where they keep every fact.

`with(fn)` calls `fn` with the collection and returns its result. `fn` is a query fragment, described in [Query fragments](#query-fragments) below, of type `QueryFragment<In, Out>`: `db.Post.with((posts) => posts.withTitle('orm'))` has the same type as `db.Post.withTitle('orm')`. When `fn` returns `undefined`, `null`, `false` or `''`, `with` returns the collection unchanged: see [Optional filters](#optional-filters).

The type state holds the flags `hasWhere` and `hasOrderBy`. A flag that has not been established is `boolean`; a method that establishes it sets it to `true`. `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll` and `deleteAndCount` need `hasWhere: true`, which a filter sets, also `where(all())`, but not `variant(...)`, which names a kind of row and is not a filter; `cursor` and `distinctOn` need `hasOrderBy: true`. Because `true` is a subtype of `boolean`, a filtered collection is a subtype of an unfiltered one: `search ? db.Post.withTitle(search) : db.Post` is a `PostCollection` that may have no filter, and `deleteAll()` on it does not compile. Each fact has three names: the flag `hasWhere` is set to `true` by the interface `HasWhere`, which is what `Filtered<C>` adds; `hasOrderBy`, `HasOrderBy` and `Ordered<C>` are the same for an order. A write on a collection that may have no filter is refused with an error that names `CallWhereFirstOrPassAllToWhereForEveryRow`. `variant` needs a collection with no variant selected: the type-state field `variantValue` must be `undefined`, which error messages print as `HasNoVariant`. Read a collection's type state and row with `CollectionTypeStateOf<C>` and `CollectionRowOf<C>`. The row includes the relations and values `include` adds. See [ADR 265](../../../docs/architecture%20docs/adrs/ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md).

`examples/prisma-8-demo/test/declaration-emit.test.ts` checks that a library exporting collection classes emits declarations with these names and that a consumer can use them. It runs in the demo's `pnpm test`, not in `pnpm test:packages`.

## Optional filters

Equality filters that apply only when there is a value go to `optionalFilters`, inside `with`. It adds `where({ field: value })` for each value that is not `undefined`, and nothing for those that are; `null`, `0`, `false` and `''` are values to filter by.

Keep a required filter in `where`, which refuses it when it is missing: `optionalFilters({ tenantId })` would drop it. Name the fields you allow, as in `const { status, published } = input; optionalFilters({ status, published })`. Never pass a request object such as `req.query`: the caller would choose the keys, and so could filter on any field of the model, including ones the endpoint does not expose. The types refuse an object typed `any` or with an index signature for this reason.

When every value is `undefined`, the function returns `undefined`, so `with` returns the collection unchanged. The types refuse a field the model does not have, a value of the wrong type, and a field that cannot be compared for equality. Inside a method of a custom collection class, where the collection is `this`, they cannot check the fields. At run time, before it filters, the function `optionalFilters` returns checks every key against the model, set or `undefined`, and throws `ORM.FIELD_UNKNOWN` for one the model does not have. Passed to `where`, `first` or a relation filter in place of `with`, it throws `ORM.ARGUMENT_INVALID` (`problem: 'not-a-collection'`). `optionalFilters` itself throws `ORM.ARGUMENT_INVALID` (`problem: 'not-a-filter'`) for anything but one object.

Any other optional filter is a test inside `with`. `with` leaves the collection unchanged when the function returns `undefined`, `null`, `false` or `''`:

```ts
import { optionalFilters } from '@prisma/orm-postgres/orm-client';

const { status, stock, since, search } = input; // each may be undefined

await db.Article
  .where({ tenantId })
  .with(optionalFilters({ status, stock }))
  .with((q) => since && q.where((a) => a.createdAt.gte(since)))
  .with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))
  .all();
```

- `value !== undefined && …` is always right. It keeps `null`, `''`, `0` and `false` as values to filter by.
- `value && …` is the short form for text, dates and objects where a blank means "no filter", such as a search box. Use the long form for identifiers: an empty `id` would drop the filter.
- The compiler refuses the short form for a number, whose `0` would drop the filter, and for an optional boolean, whose `false` would. An optional flag that decides whether to add some other filter is refused too; write `onlyMine === true && q.where({ authorId: me })`. At run time `with` throws `ORM.ARGUMENT_INVALID` for a function that returns `0`, `NaN`, `true`, or any other value that is not an object and not one of the four.
- A skipped filter is not recorded in the type, so `db.Article.with((q) => status && q.where({ status })).deleteAll()` does not compile, and neither does `db.Article.with(optionalFilters({ status })).deleteAll()`.
- Destructure the input first. TypeScript forgets a check on a property, also a `readonly` one, inside a nested function, so `input.since && q.where((a) => a.createdAt.gte(input.since))` does not compile. `input.status && q.where({ status: input.status })` does.

**A filter object may not have a field whose value is `undefined`.** Leaving the field out would match rows the filter does not name. A value that may be `undefined` is a compile error in `where`, `first`, `firstOrThrow` and their `prepared` forms, `whereUnique`, the relation filters (`some`, `every`, `none`, `count`), `cursor`, the relation mutator's `where`, and the criteria of `connect` and `disconnect`. An optional property is accepted by the types, because the key may be missing, and the value is checked when the call runs: it throws `ORM.ARGUMENT_INVALID` with `problem: 'undefined-filter-value'`, or `ORM.CURSOR_VALUE_MISSING` for `cursor`, before any statement is sent. The fix depends on what was meant:

- The value is required: check it before the query. `where({ tenantId, id }).deleteAll()` with an optional `id` needs a check, not `with`, which would delete everything the tenant has.
- The filter is optional: use `with`, with `optionalFilters` for equality.
- Rows that have no value are meant: pass `null`.

`first()` reads the first row, and so does `first(undefined, configure)`. `first(filter)` with a `filter` that is `undefined` is refused. `some()`, `none()` and `count()` without an argument mean any related row, and `some(undefined)` is refused. A promise, a `Map`, a `Set` or a `Date` is refused too; await a filter that an async function builds. A value whose type is a type parameter is checked only when the call runs.

**A comparison, a callback and a contributed method refuse `undefined` too**, with `ORM.ARGUMENT_INVALID`, before any statement is sent:

- A comparison given `undefined`: `a.status.eq(undefined)` and the other comparisons on a field, `fns.eq(a.status, undefined)` and the other comparisons in `fns`, an operation an extension registers such as `a.title.ilike(undefined)`, a comparison in `having`, and an `undefined` item of an `in` or `notIn` list (`problem: 'undefined-comparison-value'`). Pass `null` to `eq` or `neq` to compare with no value.
- A callback given to `where`, `first`, `firstOrThrow`, `having`, a relation filter or a nested write's `where` that returns no condition, as `(a) => status && a.status.eq(status)` does when `status` is `undefined` (`problem: 'not-a-condition'`). So does a part of `and`, `or` or `not` that is not a condition. Put an optional filter inside `with` and return a condition from the callback.
- A method called through `using` that is given an argument as `undefined`, such as pgvector's `using.<field>_nearest(vector, undefined)` and PostgreSQL's full-text `using.<index>(undefined)` (`problem: 'undefined-argument'`). The client checks every contributed method this way. Leaving `maxDistance` out stays allowed and orders without a limit.

A prepared statement's parameter given as `undefined` when it runs throws `RUNTIME.PREPARE_MISSING_PARAM` with `meta.problem: 'undefined-param-value'`, from the SQL runtime, so the query builder's prepared statements refuse it too. It used to be sent as `NULL`: for a value to write, pass `null`.

**A write to every row** says so with `where(all())`, using `all` from the ORM client, which a later filter narrows:

```ts
await db.Session.where(all()).deleteAll();
await db.Article.where(all())
  .with((q) => status !== undefined && q.where({ status }))
  .updateAll({ archived: true });
```

After a filter or `variant()`, `where(all())` narrows nothing further. An empty `and()` and `where({})` do not say that every row is meant. Do not return `all()` as the fallback of a condition, as in `where(filter ?? all())`: when the fallback is taken, it says every row. For an optional filter, use `with`.

**A write needs a condition when it runs.** `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` throw `ORM.WHERE_MISSING` before any statement is sent when the collection holds no condition and `where(all())` was not called. The types already refuse a write with no `where`; this covers what they cannot see: `where({})`, a filter object built from data that came out empty, and a callback that returns `and()` of an empty list. An `and()` whose parts are all empty counts as no condition. `where({ tenantId }).where({})` still runs, because the collection holds the first condition. A `variant(...)` condition does not count: a variant names a kind of row, not a filter, so `db.Task.variant('bug').deleteAll()` does not compile and is refused at run time, and `db.Task.variant('bug').where(all()).deleteAll()` deletes every bug. `deleteAll` and `updateAll` throw when called; the others return a promise that rejects. `updateFirst` and `deleteFirst` after `where(all())` choose from every row, in the collection's order.

## Query fragments

A piece of a query shared between places is a function. A **row fragment** is a function of the model accessor, and `where` and `orderBy` take it. A **query fragment**, or **fragment** for short, is a function from a collection to a collection, and `with` runs it. A **scope** is a fragment that only imposes conditions on the query, such as `notDeleted` below, and is also run with `with`. When the condition is a function of one row and needs no declared fields, pass a row fragment to `where`. When the same condition should apply to every model that has some fields, write a scope: it declares the fields, checks them at run time, and returns the receiver with the `Filtered` fact. `with` also runs what `where` cannot express, such as a shared `select` and `include`, an order, a limit or offset, or a variant. Three helpers make the fragments TypeScript cannot type on its own. See [ADR 259](../../../docs/architecture%20docs/adrs/ADR%20259%20-%20Query%20fragments%20are%20functions.md).

**A fragment for any model with given fields.** The `fragment(fields, body)` member of a client (`db.fragment` and `tx.fragment` on the Postgres, SQLite and MySQL clients, and on a client with no driver from the static entry) declares the fields the fragment needs and returns a fragment for every model that has them. It needs no database connection. The client `orm()` returns holds only the contract's namespaces or models, so a namespace or model may be named `fragment`; code that calls `orm()` itself gets the member from `fragmentMember<Contract>()`:

```ts
import { field, type } from '@prisma/orm-postgres/contract-builder';

const notDeleted = db.fragment(
  { deletedAt: field.column(type.TimestamptzTemporal()).optional() },
  (rows) => rows.where((r) => r.deletedAt.isNull()),
);

db.orm.public.Post.with(notDeleted);   // Filtered<typeof db.orm.public.Post>
db.orm.public.Comment.with(notDeleted);
db.orm.public.Tag.with(notDeleted);    // error: Tag has no deletedAt
```

Declare each field with the builders the schema uses: the facade's `contract-builder` entry exports `field` and `type`, the same builders and type constructors the `defineContract` callback receives (`field.column(type.String())`, `field.column(type.TimestamptzTemporal())`, `field.column(type.Char(36))`, …), and `field.column(columnType)` with a column type from `adapter/column-types` is the explicit form. A package that offers a fragment and has no facade to import from declares a field as `{ codecId: 'pg/timestamptz-temporal@1', nullable: true }`. A list field is declared as the contract records it: a `String[]` with `.many()` on the builder or `many: { elementNullable: false }` in the object, and a `String?[]`, whose elements may be null, with `.many({ elementsNullable: true })` or `many: { elementNullable: true }`. A declaration without it does not match a list field, and one with it matches only a list field whose elements have the declared nullability. A list of value objects, such as `Address[]`, is a list field although it is stored as one `jsonb` value: declare it as `field.column(jsonbColumn).many()`. The codec must be one of the contract's codecs. A builder that names no column type, such as `field.namedType(...)`, throws `ORM.ARGUMENT_INVALID`. The body sees only the declared fields, each typed as a `CodecField` (for a list, a `CodecListField`, whose value is a list of the codec's values, with `null` among them when the elements may be null), and may call `where`, `orderBy`, `limit` and `offset`; `select` and `include` are not available. The fragment accepts a collection of any model whose fields include the declared ones with the same codec and nullability: a root collection, a custom class, a chained or narrowed collection, an include refinement, `this` in a class. It returns the receiver's own type plus what the body established, `Filtered<C>` after a `where` and `Ordered<C>` after an `orderBy`, so `updateFirst` is allowed after a fragment that filters. A write refuses what it would ignore. `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` change every row that matches the filter, so they throw `ORM.ARGUMENT_INVALID` on a collection with a `limit`, an `offset`, a `cursor`, `distinct` or `distinctOn`, which their statement cannot apply; this includes a limit a fragment added. `updateFirst` and `deleteFirst` change one row, the one `first()` returns, so the order, the offset, the cursor, `distinct` and `distinctOn` choose it; after `limit(0)` they change nothing and return `null`, and they refuse a limit that a read refuses, such as `limit(-1)`. Of `updateFirst` and `deleteFirst`, only `updateFirst` with a relation callback, which finds its row by the filter alone, throws on a collection with an order, a limit, an offset, a cursor, `distinct` or `distinctOn`. A model that lacks a field, or has it with another codec or nullability, is a compile error that names the field. When the model cannot be read from the receiver's type, as for `fragment.call(undefined, collection)` or a `Collection<Contract, string>`, the error says that instead. `with` accepts a union of two fragments only when both establish the same filter and order. A field matches on its codec and nullability; type parameters of the column type are not compared, so `field.column(type.Char(36))`, a `char(36)` column, matches a field of any `char(n)`. The field is matched by its name in the model, not its column name, and a relation does not match. A field that only a variant has matches on a collection narrowed by `variant(...)` to that variant, and on no other. Its nullability is the field's, not its column's: a required field of a variant that shares its base table is stored in a column other variants leave null, and is declared without `.optional()`, because the variant declares it required: the client requires it on every create of the variant, and on PostgreSQL the database also keeps it non-null for the variant's rows. A collection whose type carries no namespace, such as a custom collection class, is matched against the model of that name in every namespace at compile time; in a contract with the same model name in several namespaces it is checked against its real namespace only at run time. What the body established is part of the type of the collection it works on, so a body that may or may not filter, such as one that reassigns a `let`, gives a fragment that is not known to filter. At run time the fragment checks the fields before the body runs and throws `ORM.FIELD_UNKNOWN` for a model that does not match, and checks that the body returned a collection of the receiver's model, namespace, variant and class, throwing `ORM.ARGUMENT_INVALID` otherwise. A fragment that needs a value is a function that returns a fragment: `const forTenant = (id: string) => db.fragment({ tenantId: field.column(type.Char(36)) }, (rows) => rows.where((r) => r.tenantId.eq(id)))`.

**A filter for every model with a field, as a row fragment.** `CodecField<Contract, CodecId, Nullable>` is the model accessor's type for any field with that codec and nullability. A row fragment whose parameter asks for that one field fits every model that has it:

```ts
type DeletedAt = CodecField<Contract, 'pg/timestamptz-temporal@1', true>;
const notDeleted = (row: { deletedAt: DeletedAt }) => row.deletedAt.isNull();

db.Post.where(notDeleted);
db.Comment.where((c) => and(notDeleted(c), c.postId.eq(postId)));
db.Tag.where(notDeleted); // error: Property 'deletedAt' is missing in type 'ModelAccessor<Contract, "Tag", ...>'
```

It has the same set of comparison methods as the field on the model accessor, chosen by the codec's traits, and the operations registered for the codec, such as `fullTextMatches` on a text field. A model without the field, a field of another codec and a field of another nullability are compile errors. The codec id must be one of the contract's codecs.

A `CodecField` checks values against the codec's input type, not against the field's own type. Where a field refines its codec's value, such as a PSL enum stored as text, the fragment accepts values the field does not: `(row: { kind: CodecField<Contract, 'pg/text@1'> }) => row.kind.eq('superuser')` compiles, while `user.kind.eq('superuser')` written on the model is refused. One fragment serves many models, so it can only know the codec.

**A fragment for one model, such as a shared `select` and `include`.** `collection.fragment(body)` types the body once, against the plain collection of the receiver's model, and returns a fragment:

```ts
const summary = db.Post.fragment((posts) => posts.select('id', 'title').include('user'));
type PostSummary = CollectionRowOf<ReturnType<typeof summary>>;

db.Post.where({ userId }).with(summary);
db.User.include('posts', (posts) => posts.with(summary));
db.Post.select('id').with(summary); // error: the rows no longer have every Post field
```

Define a fragment on the model's root collection, such as `db.Post`, or on a variant's collection, `db.Task.variant('bug')` or `db.Bug`, which makes a fragment for that variant. The fragment is built from the model alone, so other calls chained before `.fragment(...)` would be ignored: on a collection with such chained calls, such as `db.Post.where(...)`, `fragment` throws `ORM.ARGUMENT_INVALID`. The type check catches part of this. A collection whose type records a filter, an order or an include is a compile error, and so is a collection typed by a type parameter, such as `this` in a class method or `C` in a generic function, because it may be chained. The type check does not see `limit`, `offset`, `select`, `cursor`, `distinct` or a lock, a union with a root collection, or a value typed as the plain collection; the run-time check does. Inside a class method, chain on `this` directly instead of defining a fragment from it.

The body receives the plain collection of the model, in the namespace of the collection `fragment` is called on, even when that is a custom class, so the class's methods are not available in it. A fragment can be applied, with `with`, to a root, filtered, ordered or included collection of the model, a custom class, an include refinement, or `this` in a custom class: `this.with(summary)` works, while `this.fragment(...)` does not compile. A fragment made from a collection in one namespace refuses a collection of the same model name in another. It refuses a collection of another model, and one narrowed by `select`, whose rows lack fields the body's result would claim. A fragment made from the model refuses a collection narrowed by `variant`, and one made from `variant('bug')` is typed against the bugs' collection and applies to collections of bugs only. Its result is always the body's result on the plain collection, even when the body keeps the row: a custom class's methods and a filter or order applied before it are not in the result's type, although they still run. So `updateFirst` and `cursor` are refused after it unless the body itself calls `where` or `orderBy`, which the result records. Use a class method or a fragment for any model for a filter on one model. At run time the fragment refuses a collection of another model or namespace with `ORM.ARGUMENT_INVALID`. A custom collection class carries no namespace in its type, so with the same model name in several namespaces it is checked only at run time.

**A field to order by, from a request.** `orderByField(collection, name, direction, allowed)` returns an `orderBy` selector:

```ts
db.Post.orderBy(orderByField(db.Post, input.orderBy, input.direction, ['title', 'createdAt']));
```

`direction` is the request's string, `'asc'` or `'desc'`; `undefined` means `'asc'`. `allowed` is required and names at least one field; it takes only fields whose codec has the `order` trait (`OrderableFieldNames<Contract, Model>`). It is required because request text that may order by any field can order rows by a secret one and learn its value from the order of the results. `orderByField` throws `ORM.ARGUMENT_INVALID`, before any query runs, for a `name` that is not a field of the model, is a relation, has a codec without the `order` trait or is not in `allowed`, and for any other direction, including a name or direction that is not a string, such as a missing query parameter. An `allowed` that is not a list of names, from a JavaScript caller, throws `ORM.ARGUMENT_INVALID`; an empty one refuses every name. The error quotes the name and cuts it to 64 characters; `meta` has it in full. The trait is read with the same run-time lookup the model accessor uses. On a collection narrowed by `variant`, the variant's own fields can be named too; a field of another variant is refused. The selector fits any collection of a model with the allowed fields, and `orderBy` records the order, so `cursor` is allowed after it.

## Reading or writing one record by its key

`whereUnique(criterion)` filters a collection to at most one record. The criterion is an object that gives a value for every field of the model's primary key, or for every field of one of its unique constraints:

```ts
const post = await db.Post.whereUnique({ id }).first();
const membership = await db.Membership.whereUnique({ tenantId, userId }).first();

const renamed = await db.Post.whereUnique({ id }).where({ userId }).updateFirst({ title });
const removed = await db.User.whereUnique({ email }).deleteFirst();
```

It applies the same filter as `where` with the same object, and returns the collection it was called on, so a custom collection class keeps its methods. `first()`, `updateFirst()` and `deleteFirst()` return the record or `null`; `firstOrThrow()` returns the record, or rejects with `RUNTIME.NO_ROWS` when no record has the key. A following `where` narrows further: `whereUnique({ id }).where({ userId })` is the record with that `id` if it also has that `userId`.

The argument is checked at compile time. These are refused:

- a field that is not a primary key or a unique constraint: `whereUnique({ title })`;
- part of a compound key: `whereUnique({ tenantId })` when the key is `(tenantId, userId)`;
- `null`, or a value whose type includes `null`, for a nullable unique column, because any number of rows can have no value there; use `where({ handle: null })` for those rows;
- a callback. Only the object form exists.

The same rule is checked again when the call runs, for code that gets past the types, such as plain JavaScript or a value cast to the key's type. A criterion that does not give a value for every field of the primary key or of one unique constraint throws `ORM.ARGUMENT_INVALID`. A field whose value is `undefined` is refused, in the key or beside it (`problem: 'undefined-filter-value'`). A field whose value is `null` counts as not given. A query expression is not accepted as a key value either: a key field given as an expression, such as another column, counts as not given.

On a polymorphic model, the accepted keys are those of the base model's table. On a collection narrowed to a variant stored in its own table, a unique constraint of that table is accepted too.

The criteria of a relation's `connect` and `disconnect` have the same type, so the compiler refuses the same criteria, as long as the client's contract type names the model's keys, as an emitted `Contract` does. A client typed `Contract<SqlStorage>` accepts any object. When the call runs, nothing checks that a criterion names a whole key. It is checked as an object filter is: an empty one, an unknown field, a value that is `undefined` and a field that cannot be compared for equality are refused, and `null` matches rows with no value. So in plain JavaScript, after a cast or with such a client, a criterion such as `{ published: false }` can match several rows:

- On a relation the related rows hold the key for, `connect` links every matching row to the record, also rows of other records, and `disconnect` unlinks every matching row of the record.
- On a relation the record holds the key for, `connect` links one of the matching rows, and which one is unspecified. `disconnect` unlinks the record when the row it is linked to matches.
- On a many-to-many relation, `connect` and `disconnect` each use one of the matching rows, and which one is unspecified.

`conflictOn` in `upsert`, `createAll`, `createAndCount` and a nested `create` is not a criterion: it is the list of the field names of one conflict target, in any order, such as `['email']` or `['roleId', 'userId']`. The row is found by the `create` values of those fields, so the list holds no values.

- **What it can name.** The primary key, a unique constraint, or a unique index the contract declares over plain columns with no `where` condition. A partial or expression unique index cannot be named, because the database needs its condition or expression to match it. So `conflictOn` accepts a unique index that `whereUnique` does not. On a polymorphic model, and after `variant(...)`, the targets are those of the base model's table.
- **The check when the call runs.** A list that is not exactly one target, such as part of a compound key, a field that is not unique, two keys, a field named twice or an empty list, is refused with `ORM.ARGUMENT_INVALID`, which names the model's targets. So is a value that is not a list of field names. A name that is not a field of the model is refused first, with `ORM.FIELD_UNKNOWN`.
- **Leaving it out.** `upsert` then resolves conflicts on the primary key, and `createAll` and `createAndCount` skip on any unique key.
- **What the type refuses.** Where the client's contract type names the model's keys, as the emitted `Contract` from `contract.d.ts` and a contract built with `defineContract` do, the type refuses every such list except one that names a field twice. Where it does not, such as a client typed `Contract<SqlStorage>`, any field names compile and only the check when the call runs refuses them.

After `whereUnique`:

| Calls | |
| --- | --- |
| `where`, `variant`, `include`, `select`, `with`, `first`, `firstOrThrow`, `updateFirst`, `deleteFirst`, `prepared.first`, `prepared.firstOrThrow`, `forUpdate`, `forNoKeyUpdate`, `forShare`, `forKeyShare` | available |
| `create`, `createAll`, `createAndCount`, `upsert` | available; the rows they write must be inside the filter (see [Creating through a filtered collection](#creating-through-a-filtered-collection)) |
| `orderBy`, `limit`, `offset`, `cursor`, `distinct`, `distinctOn`, `all`, `aggregate`, `groupBy`, `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `prepared.all`, `prepared.aggregate` | compile error |

The refused methods still appear in editor completion; calling one is the error. The error message names `HasNoUniqueFilter`.

A row lock keeps the unique filter and the collection's class: after `whereUnique({ id }).forUpdate()` the same calls are available and the same calls are compile errors.

`whereUnique` is not available inside an `include` refinement. The refinement collection does not have the method, and a call that reaches it another way, such as through a fragment made by `collection.fragment`, throws `ORM.INCLUDE_INVALID`.

A helper that takes or returns such a collection writes its type as `UniquelyFiltered<C>`, which is `C & HasWhere & HasUniqueFilter`. Constrained as below, it accepts a custom collection class and the plain collection of the model, with or without an `include`, and its result keeps the class's methods:

```ts
function ownedBy<C extends Collection<Contract, 'Post', unknown, CollectionTypeState>>(
  post: UniquelyFiltered<C>,
  userId: string,
) {
  return post.where({ userId });
}
```

These cases are not refused:

- A method of a custom collection class is callable on a uniquely filtered collection whatever its body does, and so is a fragment made by the client's `fragment` method or by `collection.fragment`, run with `with`. One that adds an order or a limit is accepted; the query still matches at most one record. A function passed to `with` directly is checked: `db.Post.whereUnique({ id }).with((posts) => posts.limit(1))` is refused.
- The result of `with(fragment)` for a fragment made by `collection.fragment` is the fragment's own result type and no longer records the unique filter, so the many-record methods compile on it.
- Inside a method of a custom collection class, two results no longer record the unique filter: the result of another method of the class called after `this.whereUnique(...)`, and `.prepared` after `this.whereUnique(...)`, as `.prepared` after `.include(...)` loses what `include` established (see [Custom collections](#custom-collections)). `this.whereUnique({ id }).withTitle('orm').all()` and `this.whereUnique({ id }).prepared.all()` compile there, while the same calls from outside the class are refused. Every other many-record call after `this.whereUnique(...)` is refused inside the class as it is outside.
- A conditional that mixes a uniquely filtered collection with another one, such as `flag ? db.Post.whereUnique({ id }) : db.Post.where({ userId })`, has the many-record methods.

## Creating through a filtered collection

A filtered collection is a set of rows, so `create`, `createAll`, `createAndCount` and `upsert` through it write only rows inside its filter. They do not fill in the values the filter fixes: give every value, as without the filter.

```ts
const tenant = db.orm.public.Project.where({ tenantId: 7 });
await tenant.create({ name: 'Roadmap', tenantId: 7 }); // written
await tenant.create({ name: 'Roadmap', tenantId: 9 }); // throws ORM.ARGUMENT_INVALID, writes nothing
```

- **How it is checked.** After the write, the client reads the rows it wrote back by their keys with the filter, in the same transaction. When one is outside the filter it throws `ORM.ARGUMENT_INVALID` (`problem: 'row-outside-filter'`) and the transaction rolls the write back, so the call writes every row or none. Any filter works, on the row's own fields, on its relations (`some`, `none`, `every`) or on the fields of a variant stored in its own table, and the check sees the row as stored, with its database defaults. It runs after the call's nested writes, so a relation filter is checked against the related rows the call wrote.
- **`upsert`.** It also reads the row its conflict values match before it writes, and that row again with the filter, locking both reads where the contract requires `db.forUpdate`, and refuses to update one outside the filter (`problem: 'existing-row-outside-filter'`). The row it inserted or updated is then checked like a created one, by the key the upsert returns where the contract requires `db.returning` and otherwise by its conflict values, so an update cannot move a row out of the filter either. Without `db.returning`, a filtered upsert whose conflict value is null is refused (`ORM.OPERATION_UNSUPPORTED`), because no row matches a null by `=`.
- **The race in `upsert`.** A row another transaction inserts between that first read and the upsert is not locked by the read, and the upsert can update it, but only when its update moves the row into the filter, since the check after the write still runs. The transaction the client opens itself runs at read committed on MySQL and MariaDB, and at the session's default isolation on PostgreSQL, read committed unless the database is configured otherwise; there the gap is open. Inside `db.transaction()` at repeatable read or serializable it is closed when the contract requires `db.forUpdate`: MySQL and MariaDB then lock the gap the missing row would go in, and PostgreSQL fails the upsert with a serialization error. Without `db.forUpdate`, at repeatable read the first read is a plain read of the transaction's snapshot, which does not see or lock a row committed after it, so the gap stays open; at serializable, MySQL and MariaDB take a shared lock for a plain read, which closes it there too. On SQLite there is no gap: a transaction that has read cannot then write over a row another connection committed since, and the upsert fails as busy instead.
- **Cost.** A filtered write always runs in a transaction, a savepoint inside `db.transaction(fn)`, and adds reads: a create adds one read after the write, or one per 500 keys for a large batch, except on a variant stored in its own table, where each row is inserted and checked on its own, one read per row; an upsert adds one read before the write, two when a row has its conflict values, and one after, or two after on a variant stored in its own table: the check that the row is of the variant, then the filter. A row written and then rolled back because it is outside the filter fires its triggers and uses a sequence or auto-increment value; an upsert refused by its read before the write writes nothing. This is the ORM's statement graph running several statements in one transaction, which ADR 003 allows outside a single query plan. Writes through an unfiltered collection, and through `variant()` alone, are unchanged.
- **Refused.** A filtered write on a contract that does not require `conn.interactiveTransactions` (`ORM.CAPABILITY_MISSING`), since the write and its check run in one interactive transaction. On a table with no primary key, and no unique constraint whose columns are all NOT NULL, whose rows cannot be read back (`ORM.ROW_IDENTITY_MISSING`). On a queryable built by hand without `transaction` (`ORM.OPERATION_UNSUPPORTED`). Without `db.returning`, as on MySQL and MariaDB, a filtered `createAndCount()` of several rows whose keys the database generates, and a filtered write that skips conflicting rows (`ORM.OPERATION_UNSUPPORTED`): the client cannot learn which rows it wrote. Give each row its key, or `create()` each row. A limit, an offset, a cursor, `distinct` or `distinctOn` before any of these writes, filtered or not, with `ORM.ARGUMENT_INVALID`: they say nothing about which row to write. An order, `select` and `include` are accepted.

## Skipping rows that collide with a unique constraint

`createAll` and `createAndCount` take an options object in second position that asks the database to skip rows colliding with a unique constraint instead of failing the whole statement.

```ts
// Skip on any unique constraint of the table.
const inserted = await db.User.createAll(rows, { onConflict: 'skip' });

// Skip only on the constraint over `email`.
const added = await db.User.createAndCount(rows, {
  onConflict: 'skip',
  conflictOn: ['email'],
});
```

`createAll` yields only the rows the database inserted; `createAndCount` returns its count. A collision on a constraint other than the one `conflictOn` names is not skipped — it surfaces as a unique violation.

The option needs the contract to require `db.insertOnConflictSkip`, and also `db.insertOnConflictTarget` when `conflictOn` is given or `db.insertOnConflictWithoutTarget` when it is omitted. The client goes by the contract's required capabilities only: what the adapter or the driver provides is not added to them. Without `db.returning`, `createAll` refuses the option, because it reads the inserted rows back by key and would also find the existing row a skipped one collided with; `createAndCount` takes it. A collection narrowed to a variant stored in its own table refuses the option with `ORM.OPERATION_UNSUPPORTED`. `create()` does not take it.

The optional `configure` callback may still be passed in second position when there are no options.

### In a nested create

A nested `create` takes `onConflict` in `create()` and `updateFirst()`: `'skip'` on a one-to-many relation, `'connect'` on every relation.

```ts
await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) => posts.create(rows, { onConflict: 'skip', conflictOn: ['slug'] }),
});
```

With `'skip'`, a row that collides is left unchanged and is not linked to the parent, and the one-to-many and many-to-many writes inside it are not made. Rows without relation callbacks are inserted in one statement; a row with relation callbacks is inserted on its own, and without `returning` such a row is refused. The capability checks are those of `createAll`. A to-one or many-to-many relation refuses `'skip'` with `ORM.OPERATION_UNSUPPORTED`.

`onConflict: 'connect'` creates the row or links the existing one on every relation, with its other fields unchanged; the conflict columns are the `conflictOn` fields, or the primary key. Each row is inserted on its own and read back by its conflict columns, and the relation callbacks inside it run under the row it gives, created or existing. On a one-to-many or child-held one-to-one relation, the insert sets the foreign key of an existing row, so a row of another parent moves to this one, as with `connect`. On a parent-held or many-to-many relation, the insert assigns the first conflict column the value the existing row already holds, which is an update: update triggers fire, the row is locked until the transaction ends, the caller needs UPDATE privilege on the table, and the call fails if that column is generated. The parent's foreign key or a junction row then links it. When the junction table has a key over exactly its link columns, a target already linked gets no second junction row; otherwise the junction insert is a plain insert, so a target already linked gets a second junction row, or the call fails with the database's unique violation when another unique constraint of the junction covers it. Without `insertOnConflictTarget`, a row that can also collide on another key is refused, as for `upsert`.

A row with either option refuses a callback on a relation whose foreign key is on the row (a many-to-one relation, or the side of a one-to-one relation that holds the foreign key) with `ORM.OPERATION_UNSUPPORTED`, because the callback would write before the database decides whether the row conflicts. Callbacks on relations whose foreign key is on the other row or in a junction table are accepted.

These rules hold for a nested `create` with either option, and the row rules for `createAll` and `createAndCount` too:

- **Polymorphic targets.** `variant(value).create(rows, options)` takes either option; a variant stored in its own table, reached through `variant()` or as the target of the relation, refuses both with `ORM.OPERATION_UNSUPPORTED`. With `'connect'` through `variant()`, a colliding row of another variant fails the call with `ORM.RELATION_ROW_MISSING` before it is linked or moved, as `connect` through `variant()` does.
- **Rows that cannot conflict.** A row that gives no non-null value for every column of at least one conflict key (the `conflictOn` fields, or every primary key, unique constraint and unique index of the table) is refused before any statement runs.
- **Expression indexes.** A unique index over an expression counts as a key any row can conflict on, because the ORM cannot tell which columns the expression reads, so a table that has one refuses no row of a skip without `conflictOn`. For example, on a table whose only keys are an `id` the database fills in and `` @@index(expression: sql`lower(email)`, unique: true, name: "users_email_lower") ``, `createAll([{ email: 'ada@example.com' }], { onConflict: 'skip' })` is accepted: the row gives no value for `id`, but it can still collide on the expression index.
- **What gives a key value.** A value the row gives, a create default the ORM fills in, or, in a nested create, the parent's key in the child's foreign key counts; a column the database fills in does not.

## Writes without `RETURNING`

A write that returns rows is built the same way on every database: the write, then a `SELECT` that reads the written rows back by their key. When the contract requires `db.returning`, the ORM merges that `SELECT` into the write, so the write is one statement with `RETURNING`. These calls still read their rows with a separate `SELECT` on such a database, before or after the write:

- `create()`, `createAll()`, `upsert()`, `updateFirst()` and `updateAll()` whose rows load includes or the variant tables of a polymorphic base model, and `upsert()`, `updateFirst()` and `updateAll()` on a variant stored in its own table, write with `RETURNING` of the columns they read the rows back by (the key, or for `upsert()` on a table with no key, the conflict columns), then read the rows back by them, because the write cannot return those rows. For `updateFirst()` and `updateAll()` the rows are the rows the `UPDATE` changed, with their new values. On a variant stored in its own table, see [Updating rows of a variant](#updating-rows-of-a-variant) for how the rows are found and locked.
- `updateFirst()` whose filter names no unique key, or that has an `offset` or a `cursor`, first selects the key of the row `first()` returns with `LIMIT 1`, then updates the row with that key alone. Except when it writes [a variant's own table](#updating-rows-of-a-variant), it takes no row lock, so a row another transaction changed between the two statements so that it no longer matches the filter is still updated and returned. `updateFirst()` with `distinct` or `distinctOn` whose filter names a unique key, and that has no `offset` or `cursor`, also selects the key first, then updates the row with that key and the caller's filter, so such a row is not updated.
- `deleteFirst()` whose filter names no unique key, or that has an `offset`, a `cursor`, `distinct` or `distinctOn`, and `deleteFirst()` and `deleteAll()` whose rows load includes or the variant tables of a polymorphic model, read their rows with a `SELECT` first: `deleteFirst()` to choose its row, and both because a `DELETE` cannot return included rows or the columns of another table. The `DELETE` is limited to the keys it read and the caller's filter (`deleteFirst()` that chose its row with `LIMIT 1` deletes by that key alone), and returns the rows it removed. The call returns only the rows it read that the `DELETE` removed, with the values the `DELETE` returned for the model's own table, so `deleteFirst()` returns `null` when another transaction deleted its row first. On a table with no primary key, and no unique constraint whose columns are all `NOT NULL`, `deleteAll()` deletes by the caller's filter alone and returns the rows it read.

When the contract does not require `db.returning`, as on MySQL and MariaDB, the write runs without `RETURNING` inside a transaction, and the ORM reads the rows back by their key with a `SELECT`. The rows come back in no particular order. A write the ORM cannot read back is refused before any statement runs, as a rejection of the call:

```ts
const user = await db.User.create({ email: 'a@example.com', role: 'USER' });
// INSERT INTO `User` (`email`, `role`) VALUES (?, ?)
// SELECT … FROM `User` WHERE `User`.`id` IN (?)
```

- **`create`, `createAll`, nested creates another write reads:** the key is the values the client writes, from the call or a client-side default. A key column the client leaves out must be the auto-increment column: its value is the `insertId` the driver reports for a one-row insert, decoded with the column's codec. `create` is refused with `ORM.CAPABILITY_MISSING` when a key column the client leaves out has another database default, such as a UUID function, because the database does not report that value. `createAll` of several rows whose keys the database generates is refused the same way, because the database reports a generated value only for a one-row insert; `createAndCount` takes them. `createAll` with `onConflict: 'skip'` is refused, because reading back by key would find a skipped row's existing match; `createAndCount` takes it. A nested create of child rows that no other write reads is inserted whatever fills its key. When the driver reports no `insertId` where one is needed, for example because a middleware answered the insert, the call fails with `ORM.MUTATION_ROW_MISSING` (`phase: 'insert-id'`) and the transaction rolls back.
- **`updateFirst`:** finds the row's key, updates it, and reads it back by the key, or by the new key when the update sets a key column. A call that sets a key column by an [expression](#updating-with-expressions), in the callback or the object form, is refused with `ORM.CAPABILITY_MISSING`.
- **`updateAll`:** selects the keys of the rows the filter matches, updates the rows that have those keys and still match the caller's filter, and reads the rows back by the selected keys, or by the new key when the update sets a key column. It takes no row lock, so a row another transaction changed between the two statements may be returned as it now is. A call that sets a key column by an [expression](#updating-with-expressions), in the callback or the object form, is refused with `ORM.CAPABILITY_MISSING`.
- **`deleteFirst`, `deleteAll`:** select the rows, then delete them: `deleteAll` by the caller's filter and the selected keys, `deleteFirst` by the key of the row it selected, and by the caller's filter too when the filter names a unique key and the call has no `offset` or `cursor`. They return the selected rows and take no row lock. A row another transaction deleted between the two statements is returned without being deleted by this call. A row another transaction changed so that it no longer matches the filter is returned without being deleted when the `DELETE` has the caller's filter, and is still deleted and returned when `deleteFirst` deletes by the key alone. On a table with no primary key, and no unique constraint whose columns are all `NOT NULL`, `deleteAll` deletes by the caller's filter alone, so a row can also be deleted without being returned.
- **`upsert`:** without `insertOnConflictTarget`, the database's conflict clause fires on any unique key. The ORM then allows `upsert` only when the contract shows the named columns are the only unique key the create values can collide on: every other primary key, unique constraint and unique index over columns, partial ones included, contains an auto-increment column the create values leave out, and the table has no unique index over an expression, whose values the ORM cannot tell. Otherwise it refuses with `ORM.CAPABILITY_MISSING`. It sends no conflict columns and reads the row back by the create's values for the conflict columns, so it also refuses an upsert whose update sets a conflict column or whose create leaves one out. This is correct only when the contract lists every unique index of the table. When the insert collides on an index the contract does not list and no row has the conflict values, the read-back finds no row, the call fails with `ORM.MUTATION_ROW_MISSING` and the transaction rolls back. When a row with the conflict values also exists, the database can update the row the unlisted index matched, and the call returns the conflict values' row unchanged, with no error. `db verify --strict` reports unique indexes the contract does not list.

The count variants (`createAndCount`, `updateAndCount`, `deleteAndCount`) send one statement either way (`updateAndCount` with nothing to set sends none), except `updateAndCount` on a variant stored in its own table when the update writes that table, which finds the rows and then writes each table that has a value to set (see [Updating rows of a variant](#updating-rows-of-a-variant)). Creating or upserting rows of a variant stored in its own table still needs `returning`.

## Polymorphic models

A polymorphic model has a base model and variants. The examples below use this schema, with its relations to other models left out. `Bug` has no `@@map`, so it is stored in the base table, `tasks`. `Feature` is stored in its own table, `features`, joined to `tasks` by the primary key.

```prisma
model Task {
  id    Int    @id @default(autoincrement())
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  severity String

  @@base(Task, "bug")
}

model Feature {
  priority Int

  @@base(Task, "feature")
  @@map("features")
}
```

`db.Task` reads every task, typed as the union of the variants. (`db` is short for the namespace's collections, `db.orm.public` in an application.) An update on it takes only the base's fields, and a delete removes a feature's row in `features` too, through that table's cascading foreign key. `db.Task.variant('bug')` narrows it to one variant, named by its discriminator value.

### Variant collections

A variant model, one declared with `@@base`, has a collection of its own, and it is the base model's collection narrowed to the variant: `db.Bug` is `db.Task.variant('bug')` ([ADR 353](../../../docs/architecture%20docs/adrs/ADR%20353%20-%20A%20variant%20model's%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)).

```typescript
await db.Bug.where({ title: 'Crash', severity: 'high' }).all(); // only bugs, with Task's fields and Bug's
await db.Bug.create({ title: 'Freeze', severity: 'low' });      // sets the discriminator
await db.Feature.where({ id: 1 }).deleteAll();                  // the base row and the row in `features`
```

- It has every field and relation of the base model and of the variant, and its rows are `Scalars<Models.public_Bug>`.
- The variant's own fields work wherever a field does: in update data, an object `where`, `select`, `groupBy` and `having`, `distinct`, `distinctOn`, `cursor`, aggregates and include reducers, `orderByField`, `optionalFilters`, and the declared fields of a fragment for any model. `updateFirst` also takes the variant's own relations.
- `select` and `include` before `variant()` keep their effect, in the rows and in the result type.
- `variant()` on it is a type error and throws `ORM.OPERATION_UNSUPPORTED`, because the variant is already selected.
- A variant is not a filter, so a bulk write on it needs a `where`. To write every row of the variant, use `where(all())`.
- To name its type, for a function parameter for example, write `VariantCollection<Contract, 'Bug', 'public'>`; `Collection<Contract, 'Bug'>` is not its type. An object filter is `ShorthandWhereFilter<Contract, 'public', 'Task', 'bug'>`, with the variant's value as the fourth argument. `CreateInput<Contract, 'Bug'>` and `ModelAccessor<Contract, 'Bug'>` have only the variant's own fields, and the full ones have no named type yet: write the object or the callback inline, where it is inferred.

A relation whose target is a variant reaches the same collection. With `features Feature[]` on `Person`, `include('features')` returns full feature rows, and its refinement, relation filters and counts take inherited fields and the variant's own. Nested writes act only on rows of the variant. The mutator of such a relation has no `variant()`.

### Creating rows of a polymorphic model

Every row of a polymorphic model is a row of one of its variants, so rows are created only through `variant(value)` or the variant's collection, which sets the discriminator and writes the variant's own table when it has one:

```ts
await db.Task.variant('bug').create({ title: 'Crash on login', severity: 'high' });
```

`create`, `createAll`, `createAndCount` and `upsert` on the base model without `variant()`, and a nested `r.create(...)` on a relation whose target is the base model, are type errors, and throw `ORM.VARIANT_REQUIRED` at run time before anything is written. A default on the discriminator does not choose a variant. Data typed `any` hides the mistake from the compiler, so only the run-time check refuses it.

A field the variant declares required must be given, unless it has a default or a generator, or it is a foreign key that a relation callback in the row or the parent of a nested create supplies. The type of the row requires it, and a create without it, or with `null`, throws `ORM.FIELD_REQUIRED` before anything is written. The row given to `upsert`'s `create` is checked the same way, whether or not the row exists. This holds for a variant that shares the base model's table too, although its column is nullable there, because the rows of other variants leave it null. A missing required field of the base model, such as `title`, is a type error too, but `ORM.FIELD_REQUIRED` does not cover it: at run time the database refuses the row, as for any other model.

The data of a variant's row takes relation callbacks for the base model's relations and the variant's own, in `create()` on the variant's collection and in a nested `r.variant(value).create(data)`, whether the variant is stored in the base table or in its own:

```ts
await db.Task.variant('feature').create({
  title: 'Dark mode',
  priority: 1,
  project: (project) => project.connect({ id: 1 }),
  comments: (comments) => comments.create({ body: 'Seen it' }),
});
```

A variant stored in its own table is written with two inserts for each row, the base row and then the variant row with the base row's key, and the nested operations are applied around the row that holds the relation's key: the base row for a relation of the base model, and the variant row for one of the variant. `create()` and `createAll()` on such a variant return the two inserted rows joined. After `select` or `include` they read the rows back by key instead, and `createAll()` then returns them in no particular order. `create()` also reads its row back when it has relation callbacks, which may change the row after it is inserted; `createAll()` takes scalar rows only.

Two calls are not available on a variant stored in its own table, and throw `ORM.OPERATION_UNSUPPORTED` (`reason: 'mti-variant'`): `createAndCount()`, for which `createAll()` is the replacement, and any create with the `onConflict` option. On a contract that does not require `db.returning`, `create()`, `createAll()` and nested creates of such a variant throw `ORM.CAPABILITY_MISSING`, because the variant row is written under the key the insert of the base row returns. Prisma does not provide that capability on MySQL and MariaDB. There, insert both rows with the SQL query builder in one transaction, as the error reference describes under [`ORM.CAPABILITY_MISSING`](../../../docs/reference/error-reference.md#ormcapability_missing).

### Updating rows of a variant

```ts
await db.Task.variant('feature')
  .where({ priority: 3 })
  .updateAll({ title: 'Later', priority: 4 });
```

This update writes both tables, in one transaction. In general an update that sets at least one field or foreign key writes each table that has a value to set or an update default; `updateAll({})` writes neither. One that writes only `tasks` is an ordinary update of `tasks`. One that writes `features` works like this:

- **Finding the rows.** It finds the rows first, locked with `FOR UPDATE OF tasks` where the contract has `db.forUpdate`. `updateFirst` after `distinct` or `distinctOn`, which cannot carry the lock, finds its row again by its key with the filter, locked, before either write.
- **Writing `tasks`.** `updateAll` and `updateAndCount` keep the filter on this `UPDATE`. `updateFirst` updates the row it found by its key.
- **Writing `features`.** It is written for the rows the `UPDATE` of `tasks` changed, or for the rows found when only `features` changes.
- **Without `db.forUpdate`.** The rows are not locked, and `updateAndCount` may find them inside the `UPDATE` of `tasks` instead of in a statement of its own. So another transaction can change a row after it is found. `updateAll` and `updateAndCount` check the filter again on the `UPDATE` of `tasks`. `updateFirst` does not check it again, and neither does an update that writes only `features`.

A row of such a variant is one row in two tables, which decides what an update may read and which defaults it applies:

- **Update defaults.** An update that sets a field or a foreign key of either table applies the update defaults of both, such as a `temporal.UpdatedAt` field in each. An `updateFirst` whose callbacks only write related rows applies none, because it does not write the row.
- **The exception.** Two nested operations clear a foreign key the record holds in a statement of their own, after the rest of the update, and only when they find a matching row: `r.disconnect(criteria)` and `r.deleteFirst()`. That statement applies the update defaults of the key's table only. So `updateFirst({ project: (project) => project.deleteFirst() })` on a feature that has a project, which sets nothing else, gives `tasks` a new `updatedAt` and not `features`.
- **Values that read a field.** Each table is written by its own statement, so a value may read only fields of the table it is written to, such as `priority: f.priority`. One that reads the other table, such as `priority: f.id` or `title: f.priority`, is refused with `ORM.OPERATION_UNSUPPORTED` before any statement is sent.

An update cannot change which variant a row is: data that sets the discriminator is a type error and throws `ORM.FIELD_IMMUTABLE`. Delete the row and create it through the other variant, or change it with raw SQL in one transaction.

When the discriminator is also a foreign key, to a table of types for example, no relation write may give a row another variant. A `create` or `connect` that would do so throws `ORM.FIELD_IMMUTABLE`, and the write is rolled back. This holds for a callback on that relation in a create or an update, and for a write from the other side, such as creating or connecting events in an update of their event type. Through `variant(value)`, a row whose key is the variant's own value is accepted. Without `variant()`, every such write is refused, because the client does not know which variant the row is. The client does not check a change of the key in the row it points to: when the foreign key has `onUpdate: Cascade`, renaming an event type makes the database give its events the new discriminator.

### Upserting a row of a variant

`upsert()` after `variant(value)` creates or updates a row of that variant. `create` and `update` take the base model's fields and the variant's own:

```ts
await db.Task.variant('feature').upsert({
  create: { id: 7, title: 'Dark mode', priority: 1 },
  update: { priority: 2 },
});
```

The call is the same for a variant that shares the base table and for one stored in its own table, as `Feature` is here.

**What `conflictOn` can name.** Without it, the row is found by the primary key. The row is found in the base table, so `conflictOn` takes only unique keys of the base model; a unique field of the variant is a type error there. When a create or an update collides on such a field, the call fails with the database's unique violation and does not update the row that holds the value.

**A key another variant holds.** All variants of a model share its key, so the conflict values can be held by a row of another variant. The call then rejects with `ORM.VARIANT_KEY_CONFLICT`, and leaves that row unchanged. To find out, it checks with a `SELECT`, in a transaction, that its row is a row of the variant, and rolls back when it is not. With `where()` or `whereUnique()`, the upsert first reads the row that holds its conflict values, and rejects with the same code before it writes. The check after the upsert still runs, for a row another transaction inserts in between. Without a filter there is no such read, so `create` values that break a constraint of the base table fail with the database's error first, also when another variant holds the key.

**With nothing to update in the base table**, the upsert assigns the discriminator its stored value there, so that the row is locked and returned. That is an update: update triggers fire. On a variant stored in its own table, the variant row's key is assigned its own value in the same way when nothing in that table is updated, so its update triggers fire too.

#### On a variant stored in its own table

Without `where()`, the call sends four statements in one transaction: it upserts the base row, checks that the row is a row of the variant, upserts the variant row under the base row's key, and reads the row back from both tables. When any of these fails, both tables are left unchanged. `where()` adds the reads described under [Creating through a filtered collection](#creating-through-a-filtered-collection); its filter is checked after both tables are written, so it may name the variant's own fields.

- `create` must be a complete row, also when the row exists.
- An update of a field of either table applies the update defaults of both, as for [other updates](#updating-rows-of-a-variant).
- Without `where()`, when the base row exists but its variant row is missing, which an earlier release or raw SQL can leave behind, the base row takes the `update` values and the variant row is created from the `create` values. With `where()`, that row is outside the collection, and the upsert is refused with `ORM.ARGUMENT_INVALID` before it writes.

When two transactions upsert the same key, the second waits for the first to end. On PostgreSQL at read committed:

- the second of two upserts of a new key updates the row the first created;
- an upsert that waited for a create of another variant with its key rejects with `ORM.VARIANT_KEY_CONFLICT`;
- a create of another variant that waited for the upsert fails on the primary key.

#### When it is refused before it writes

- On a contract that does not require `conn.interactiveTransactions`: `ORM.CAPABILITY_MISSING`.
- On a queryable that cannot open a transaction: `ORM.OPERATION_UNSUPPORTED` (`reason: 'no-transaction'`).
- On a variant that shares the base table, on a contract without `db.returning`, when a conflict value is null, because the row cannot be read back by a null: `ORM.OPERATION_UNSUPPORTED` (`reason: 'null-conflict-value'`).
- On a variant stored in its own table, on a contract without `db.returning`, which gives the key the variant row is written under: `ORM.CAPABILITY_MISSING`.

`meta.variant` is the variant's discriminator value. With a filter, the first three are the filtered collection's refusals, without `meta.variant`.

## Nested writes

A relation field in `create()` or `updateFirst()` data takes a callback. The callback receives a mutator for that relation and returns the operation to apply to it.

```ts
await db.User.where({ id: 1 }).updateFirst({
  name: 'Alice',
  posts: (posts) => posts.create({ title: 'Hello' }),
});
```

| Operation | Available in | Relations |
| --- | --- | --- |
| `r.create(data)` | `create()`, `updateFirst()` | all; on a polymorphic target, `r.variant(value).create(data)` |
| `r.connect(criteria)` | `create()`, `updateFirst()` | all |
| `r.disconnect(criteria?)` | `updateFirst()` | all |
| `r.where(w).updateAll(data)`, `r.updateAll(data)` | `updateFirst()` | to-many |
| `r.where(w).deleteAll()`, `r.deleteAll()` | `updateFirst()` | to-many |
| `r.where(w).updateFirst(data)`, `r.where(w).deleteFirst()` | `updateFirst()` | all |
| `r.updateFirst(data)`, `r.deleteFirst()` | `updateFirst()` | to-one |

An operation used where the table does not list it is refused with `ORM.OPERATION_UNSUPPORTED`; with an emitted `contract.d.ts` it is also a type error. The exception is `updateFirst` and `deleteFirst` on a to-many relation without a `where` that filters, which is refused with `ORM.WHERE_MISSING`.

`r.disconnect()` sets the foreign key of the relation to null: on a relation the record holds the key for, the record's key; on a relation the related rows hold the key for, theirs. When that key is required, `disconnect` is refused with `ORM.OPERATION_UNSUPPORTED` (`reason: 'required-foreign-key'`, with the model and fields of the key in `model` and `fields`) before any statement runs, and is a type error, also when it would have changed no row. When `model` is the model being updated, the record holds the key (a many-to-one relation, such as `Post.author`): link it to another row with `connect`, or delete the record. Otherwise the related rows hold the key (one-to-many, or one-to-one from the side without the key): connect them to another record, or delete them. Or make the key optional.

On a relation the record holds the key for, `r.disconnect(criteria)` unlinks the record only when the row it is linked to matches one of the criteria; otherwise it changes nothing and raises no error. `r.disconnect()` without criteria unlinks it whatever row it is linked to. An argument that is `undefined` or not a list is refused with `ORM.ARGUMENT_INVALID`, because it would unlink as no argument does.

On a many-to-many relation, `r.disconnect()` without criteria is refused with `ORM.ARGUMENT_INVALID` and is a type error; pass the criteria of the rows to unlink. `r.create` and `r.connect` are refused with `ORM.OPERATION_UNSUPPORTED`, and are type errors, when the junction table has a column other than its link columns that is not nullable and has no default; `r.disconnect(criteria)` stays available.

On a runtime that provides transactions, a write that takes more than one statement, such as a parent write with nested operations, runs in one transaction, so either all of it is applied or none of it is.

### Required keys in `create()`

A `create()` row gives each required key field, or the callback of a relation whose foreign key uses the field. A row that leaves out both is a type error, because nothing would supply the key and the database would refuse the row. With a required `Post.authorId`:

```ts
await db.Post.create({ title: 'Hello', authorId: 1 });
await db.Post.create({ title: 'Hello', author: (author) => author.connect({ id: 1 }) });

// Type error: `authorId` is missing, and `comments` does not supply it
await db.Post.create({ title: 'Hello', comments: (comments) => comments.create([{ body: 'Hi' }]) });
```

- When two relations use the same field, the callback of either supplies it. When a relation uses several fields, its callback supplies all of them.
- On a variant, the callback of a base model's relation supplies the base model's key, and the callback of the variant's own relation supplies the variant's own key. Neither supplies the other's. `variant(value)` sets the discriminator, also when it is a foreign key.
- A field that other models' relations point to, such as an `id` without a default, is always required: a callback on such a relation copies the value from this row, and never supplies it.

**Reading the error.** Read the last message the compiler prints. It names the keys that nothing in the row supplies, on a variant too. TypeScript 5.9 prints another message before it, whose list also has the keys a callback supplies. A list that ends in "and 2 more" leaves out the rest, and a row without any key or callback may get only its first missing key, so compile again after each fix.

**What the types do not check.** `create()` refuses a row only when its type certainly lacks a key. In these cases the row compiles, and the database refuses it when a key is missing:

- The row has a relation callback, and the key or its own callback may be there: it is optional or may be `undefined`, it is typed `any`, or only one form of a union of rows has it.
- The row has a relation callback, and its type is `Parameters<typeof db.Post.create>[0]`, or contains a type parameter, as in `{ title, comments, ...rest }` with a generic `rest`.
- A callback returns an empty array, as in `author: (author) => (id ? author.connect({ id }) : [])`.
- A row in a nested `create()` leaves out a field that a relation in the contract points to.

**A key the database fills.** When a trigger fills the key, or a default that the contract does not declare, the types cannot know it. Declare the default in the contract. For a trigger, put the row in a variable of the type `Parameters<typeof db.Post.create>[0]`, which checks the other fields and not the keys of a row with a callback:

```ts
// A trigger fills `authorId`
const row: Parameters<typeof db.Post.create>[0] = {
  title: 'Hello',
  comments: (comments) => comments.create([{ body: 'Hi' }]),
};
await db.Post.create(row);
```

**A function that takes the row.** Give its parameter the type `Parameters<typeof db.Post.create>[0]`, or a type parameter that extends it. `create()` accepts either.

### Several operations on one relation

A callback may return an array of operations. They are applied in array order, each after the previous one has been written. An empty array applies no operation.

```ts
await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) => [
    posts.where({ published: false }).deleteAll(),
    posts.create({ title: 'Fresh start' }),
    posts.updateAll({ featured: false }),
  ],
});
```

A to-one relation takes at most one operation: an array of two or more is refused with `ORM.OPERATION_UNSUPPORTED` (`reason: 'to-one-relation'`). An array that holds another array or a value that is not an operation is refused with `ORM.ARGUMENT_INVALID`, with the position in `index`.

### Nested writes on a polymorphic model

On a relation whose target is a polymorphic base model, the mutator has `variant(value)`, which takes a discriminator value the model declares. `r.variant(value)` has `create`, `connect`, `disconnect`, `where`, `updateAll`, `deleteAll`, `updateFirst` and `deleteFirst`, available where the same operation is available on `r`, and each acts only on rows of that variant: for a variant stored in the base table, the rows whose discriminator is the variant's value; for a variant stored in its own table, the base rows with that discriminator value that have a row in the variant table.

#### Creating rows

`r.variant(value).create(data)` creates rows of that variant, in `create()` and `updateFirst()`, with one row or an array. The data is the base model's fields and the variant's own fields, without the discriminator, which the ORM sets.

```ts
await db.Project.where({ id: 1 }).updateFirst({
  tasks: (tasks) => [
    tasks.variant('bug').create({ title: 'Crash on login', severity: 'high' }),
    tasks.variant('feature').create([{ title: 'Dark mode', priority: 1 }]),
  ],
});
```

`r.create(data)` without `variant()` is refused with `ORM.VARIANT_REQUIRED`, as [a collection's `create()` is](#creating-rows-of-a-polymorphic-model).

#### Connecting and disconnecting rows

`r.variant(value).connect(criteria)` and `r.variant(value).disconnect(criteria?)` find only rows of the variant. A row of another variant is treated as a row that does not exist: `connect` on a relation the record holds the key for, and `connect` and `disconnect` on a many-to-many relation, refuse it with `ORM.RELATION_ROW_MISSING`; on a relation the related rows hold the key for, `connect` links nothing and `disconnect` unlinks nothing, with no error. When that key is the discriminator, `connect` through a variant other than the record's own key is refused with `ORM.FIELD_IMMUTABLE` even if no row matches. So is a `create` through another variant with `onConflict: 'skip'`, even if the row exists and would be skipped. On a relation the record holds the key for, `disconnect` unlinks the record only when the row it is linked to is of the variant, and matches one of the criteria when they are given; otherwise it changes nothing, with no error.

```ts
await db.Project.where({ id: 1 }).updateFirst({
  tasks: (tasks) => [tasks.variant('bug').connect({ id: 7 }), tasks.variant('feature').disconnect()],
});
```

#### Updating and deleting rows of a variant

`r.variant(value).where(w).updateAll(data)`, `.deleteAll()`, and both without `where`, change only the related rows of the variant, on a one-to-many and a many-to-many relation, in `updateFirst()`. The data of `updateAll` and `updateFirst`, as an object or from a callback, takes the base model's fields and the variant's own, and follows [the rules of an update on the variant's collection](#updating-rows-of-a-variant). A field of another variant is a type error and is refused with `ORM.FIELD_UNKNOWN`. Update data on a polymorphic model never takes the discriminator: setting it is a type error and is refused with `ORM.FIELD_IMMUTABLE`.

```ts
await db.Project.where({ id: 1 }).updateFirst({
  tasks: (tasks) => [
    tasks.variant('bug').where((bug) => bug.severity.eq('low')).updateAll({ title: 'Later' }),
    tasks.variant('feature').where((feature) => feature.priority.gt(3)).deleteAll(),
  ],
});
```

`deleteAll` on a variant stored in its own table deletes the base rows; the variant rows are removed by the variant table's foreign key to the base table, which the PSL contract declares with a cascading delete.

### Updating and deleting related rows

`updateAll` and `deleteAll` change or delete only rows related to the record being updated. On a one-to-many relation, a row is related when its foreign key holds that record's key. On a many-to-many relation, a row is related when the junction table has a row that links it to that record. A row that matches the filter but is related only to another record is not changed; a row related to this record and to other records is.

```ts
await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) => posts.where({ published: false }).updateAll({ published: true }),
});

await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) => posts.where((post) => post.title.like('Draft%')).deleteAll(),
});
```

`where` takes every input a collection's `where` takes for the related model: a callback over the related model, a field/value object, or an expression. Chained `where` calls combine with AND.

Unlike a collection's `updateAll` and `deleteAll`, which need a preceding `where`, the nested forms do not: without `where` they apply to every row related to the record. With a `where` that has no conditions, such as `where({})` or a filter built from data that came out empty, they throw `ORM.WHERE_MISSING` before any statement is sent; to change every related row, leave the `where` out. After `variant(...)` the same holds: the variant's condition does not count once `where` was called.

```ts
await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) => posts.deleteAll(),
});
```

`updateAll` data is the related model's fields, each a plain value or an expression, and the related model's update defaults apply as they do for a collection's `updateAll`. On a one-to-many relation neither the data nor an update default may set the fields that link the related rows to the record; that is refused with `ORM.ARGUMENT_INVALID` (`problem: 'parent-link-column'`, with the fields in `fields`), and setting them in the data is a type error. `updateAll` with no fields to set changes no rows. Neither operation is an error when no row matches.

`updateAll` also takes a callback that returns the data, with the related model's fields and `{ fns, indexes }` as its arguments (see [Updating with expressions](#updating-with-expressions)). For Postgres:

```ts
await db.User.where({ id: 1 }).updateFirst({
  posts: (posts) =>
    posts.where({ title: 'Draft' }).updateAll((post, { fns }) => ({
      title: 'Published',
      views: fns.raw`${post.views} + 1`.returns('pg/int4@1'),
    })),
});
```

`updateAll` and `deleteAll` are available only in `updateFirst()` and only on a to-many relation. Inside `create()`, or on a to-one relation, they are refused with `ORM.OPERATION_UNSUPPORTED` and are type errors.

On a many-to-many relation, `deleteAll` deletes the related rows and does not delete or change junction rows itself. What happens to the junction rows that link them is decided by the foreign-key action in your schema: with a cascading foreign key they are removed, and with a restricting one the database refuses the delete and the whole `updateFirst()` is rolled back. When the junction table has no foreign key to the related table, the junction rows remain and hold keys of rows that no longer exist; declare a foreign key with a cascading delete on the junction table to remove them with the rows they refer to.

### Updating or deleting one related row

`r.where(w).updateFirst(data)` and `r.where(w).deleteFirst()` change or delete the first related row the filter matches; on a to-one relation, `r.updateFirst(data)` and `r.deleteFirst()` change or delete the linked row, and `where` narrows it. Which row among several matching rows is first is unspecified, as for a collection's `updateFirst` and `deleteFirst` without `orderBy`. The `UPDATE` or `DELETE` re-checks that the row is still related to the record, so a row that another transaction linked to a different record in the meantime is left unchanged. A row is related as for `updateAll` and `deleteAll`; on a relation the record holds the key for, the related row is the one its foreign key points at after the record's own update, and when that update matches no row, for example because another transaction deleted the record, nothing changes.

```ts
await db.User.where({ id: 1 }).updateFirst({
  profile: (profile) => profile.updateFirst({ bio: 'New' }),
  posts: (posts) => [
    posts.where({ id: 3 }).updateFirst({ title: 'Renamed' }),
    posts.where({ published: false }).deleteFirst(),
  ],
});
```

- When no related row matches, or a to-one relation links no row, nothing changes and no error is raised.
- On a to-many relation, `updateFirst` and `deleteFirst` need a `where` that filters. Without `where()` they are a type error. An empty filter, `where({})`, type-checks but is refused at run time, and so are `where(all())` and a `variant(...)` with no `where`: a nested write has no order, so only a condition can choose the row. All are refused with `ORM.WHERE_MISSING`. A collection's own `where({}).updateFirst()` is refused the same way.
- `updateFirst` data is the related model's fields, each a plain value or an expression, with its update defaults, and on a one-to-many and one-to-one relation the same `parent-link-column` refusal as `updateAll`. `updateFirst` also takes a callback that returns the data, as `updateAll` does (see [Updating with expressions](#updating-with-expressions)).
- `updateFirst()` data that sets a field of the foreign key the record holds for a relation and also has a callback on that relation, such as `{ authorId: 2, author: (author) => author.updateFirst({ name: 'Ada' }) }`, is refused with `ORM.ARGUMENT_INVALID` (`problem: 'foreign-key-with-relation-mutation'`, with the relation in `relation` and the fields in `fields`) before any statement runs, whatever operation the callback returns. The key and the callback name different rows; set the key or use the callback. It is not a type error.
- On a relation the record holds the key for, `deleteFirst` sets the record's foreign key to null and then deletes the row it pointed at; when that key is required, `deleteFirst` is a type error and is refused with `ORM.OPERATION_UNSUPPORTED` (`reason: 'required-foreign-key'`).
- On a many-to-many relation, `deleteFirst` deletes the related row and leaves the junction rows that link it to the database's foreign-key action, as `deleteAll` does.
- `r.variant(value).where(w).updateFirst(data)` and `.deleteFirst()` act only on a row of the variant. For a variant stored in its own table, `deleteFirst` deletes the base row and leaves the variant row to the database's foreign-key action.

## Prepared row descriptions

Built-in collection chains expose terminal-only `.prepared.all(configure?)`, `.prepared.first(filter?, configure?)` and `.prepared.firstOrThrow(filter?, configure?)` views. They synchronously return a `Preparable<DbRow, Result>` without executing it: a description containing a SQL `plan` and a required `consume` function. The description is not itself a `SqlQueryPlan`. Filters, projection, includes, variants and first-row limit replacement use the ordinary row pipeline. Read annotations go on the `orm-call` activity of each execution, not on the plan.

`createPreparedRowQuery(description, statement)` is the composition seam for client integrations: prepare `description.plan` through SQL runtime, then wrap that SQL row statement with the description. SQL runtime remains plan-only; the ORM consumer owns model mapping and include decoding.

```ts
import { createPreparedRowQuery } from '@internal/sql-orm-client';

const description = posts.select('title').prepared.all();
const statement = await runtime.prepare({}, () => description.plan);
const prepared = createPreparedRowQuery(description, statement);
const rows = prepared.query(runtime, {});
for await (const row of rows) {
  console.log(row.title);
}
```

`query(target, params, options?)` requires an explicit compatible runtime, connection or transaction, independent of the authoring collection. A prepared statement runs on what it is given: `ps.query(tx, params)` inside `db.transaction(async (tx) => ...)` runs inside the transaction. It returns the terminal result directly: a thenable `AsyncIterableResult<Row>` for `all`, `Promise<Row | null>` for `first`, or `Promise<Row>` for `firstOrThrow`, which rejects with `RUNTIME.NO_ROWS` when no row matches. Each call creates independent consumption state. Include paths retain their existing buffering; database value decoding and execution lifecycle remain SQL runtime responsibilities.

The [Postgres](../../3-targets/postgres/9-facade/README.md#prepared-sql-and-orm-rows) and [SQLite](../../3-targets/sqlite/9-facade/README.md#prepared-sql-and-orm-rows) facades compose this surface through `db.prepare({}, () => db.orm.public.Post.select('title').prepared.all())` (SQLite uses `db.orm.Post`). SQL callbacks capture `db.sql` and receive only params. Non-nullable scalar placeholders work in shorthand filters, callback comparisons, relation/include predicates, `prepared.first` filters and fixed lists such as `user.id.in([params.first, 42, params.second])`. Repeated placeholders retain their bind identity; each target keeps its stable slot layout across invocations. Comparisons retain codec identity, existing literal types and field trait requirements.

On PostgreSQL, `in` and `notIn` on a scalar field also take one list parameter in place of a fixed list, so one statement serves every list length. The contract must require `db.scalarList` (every list from `postgres15` to `postgres18` includes it); without it `prepare` throws `ORM.CAPABILITY_MISSING`. The [PostgreSQL client README](../../3-targets/postgres/9-facade/README.md#prepared-sql-and-orm-rows) gives the rules for both lanes:

```ts
const byIds = await db.prepare(
  { ids: { codecId: 'pg/int4@1', many: { elementNullable: false } } },
  (params) => db.orm.public.User.where((user) => user.id.in(params.ids)).select('id').prepared.all(),
);
```

- The list parameter must have the field's codec. The types check this; nothing checks it at run time.
- Neither the list nor its elements may be null: a `null` element makes `notIn` exclude every row, and a `null` list makes the filter match nothing.
- A list field does not take one, because its `in` compares whole lists. No comparison other than `in` and `notIn` takes one, and neither does an item of a fixed list (`user.id.in([params.ids])`).
- The types refuse all of these. At run time the comparison refuses each of them except a codec mismatch with `ORM.FILTER_UNSUPPORTED`.
- The values passed to `query` are checked at run time only for being an array: a value that is neither an array nor `null` fails when the statement runs, with `RUNTIME.ENCODE_FAILED`. `null` is not checked at run time, as for a single-value parameter: it binds SQL `NULL` and the filter matches no row.
- The list parameter also works in relation filters such as `user.posts.some((post) => post.id.in(params.ids))`.

ORM equality and inequality accept nullable prepared parameters: two nulls compare equal, and null differs from every non-null value. Declaration nullability selects the null-safe operator when the ORM callback or shorthand comparison is created, so the SQL stays fixed across invocations. Ordering, pattern and list comparisons still reject nullable prepared operands with `ORM.FILTER_UNSUPPORTED`. Ordering comparisons accept a nullable column of the same codec as the operand, such as `user.id.gt(user.invitedById)`; they render plain SQL `>`/`<`/`>=`/`<=`, so a row where either side is NULL does not match. A nullable column can still be compared to a non-nullable parameter; literal-null filters retain their existing null checks. Raw SQL remains opaque, including its interpolations: ORM does not parse, rewrite or reject raw SQL based on parameter nullability. Hand-authored structured ASTs and SQL-builder comparisons retain their explicit operators; ORM does not rewrite them.

Root and nested `.limit(params.take).offset(params.skip)` accept SQL's non-nullable numeric expression operands, including paginated row/scalar/combine include refinements and distinct wrappers. Prepared executions keep SQL and binding slots fixed while pagination values change. `prepared.first()` replaces an earlier limit with `1`; a placeholder used only by that replaced limit remains subject to unused-declaration validation.

Ungrouped collections also expose `.prepared.aggregate(selector, configure?)`. For example, `db.prepare({}, () => db.orm.public.Post.prepared.aggregate((agg) => ({ total: agg.count() })))` returns a query whose `query(target, {})` produces `Promise<{ total: number }>`. Preparation invokes the selector and annotation callback once and retains alias, empty-result descriptor and codec metadata. Executions return fresh objects; projected values are already decoded by SQL runtime, while contributed empty-result conversion runs separately whenever a fallback is needed. WHERE parameters and pre-aggregate pagination use the same collection chain as ordinary aggregates.

Grouped collections expose the same `.prepared.aggregate(selector, configure?)` terminal and return `Promise<Array<GroupKeys & AggregateResult<Spec>>>`. Group keys retain model names and decoded values; empty input produces `[]`. The prepared consumer captures the storage-to-model mapper and aggregate aliases once, then allocates fresh arrays and objects for each execution.

Prepared HAVING comparands must use the selected aggregate's output codec (for example, Postgres `count()` uses `pg/int8number@1`, not the counted column's codec). Equality and inequality select null-safe operators for nullable prepared parameters at construction; ordered comparisons reject nullable parameters. Literal HAVING comparisons retain their existing numeric types. Projection-only aggregate operations remain unavailable in HAVING. After grouping, `.limit(params.take).offset(params.skip)` requires a prior group-key `.orderBy(...)` and accepts non-nullable numeric expressions. Pre-group pagination limits input rows; post-group pagination limits groups.

Mutation preparation and custom helper preparation are not supported.

## Pagination

`.orderBy(...)` accepts model-accessor callbacks that return `OrderByItem`s via the column's `.asc()` / `.desc()` helpers:

```ts
// Newest first.
const posts = await db.Post
  .orderBy((post) => post.createdAt.desc())
  .limit(10)
  .all();
```

Every `.asc()` / `.desc()` takes an optional `{ nulls: 'first' | 'last' }`, rendered as `NULLS FIRST` / `NULLS LAST` after the direction. Without it, the database's default null placement applies.

### Ordering by a relation

Inside `.orderBy(...)`, a relation offers more than `some` / `every` / `none`:

- A to-one relation (`1:1`, `N:1`) exposes each orderable scalar field of the related model, with `.asc()` / `.desc()` and nothing else. A row whose related row is missing (a null foreign key) orders as `NULL`.
- A to-many relation (`1:N`, `N:M`) exposes `count(predicate?)`, the number of related rows, optionally only those matching a predicate on the related model. An `N:M` count goes through the junction table.

```ts
// Posts by their author's name, then by id.
const posts = await db.Post
  .orderBy([(post) => post.author.name.asc(), (post) => post.id.asc()])
  .all();

// Users with the most posts first.
const users = await db.User
  .orderBy((user) => user.posts.count().desc())
  .all();

// Count only the posts with more than 10 views.
const byPopularPosts = await db.User
  .orderBy((user) => user.posts.count((post) => post.views.gt(10)).desc())
  .all();

// N:M: count tags through the junction table.
const byTagCount = await db.User
  .orderBy((user) => user.tags.count().desc())
  .all();

// Users with no inviter last, in either direction.
const byInviter = await db.User
  .orderBy((user) => user.invitedBy.name.desc({ nulls: 'last' }))
  .all();
```

Each relation order is a correlated scalar subquery built from the same join the relation filters use, so the main query gains no join and its rows never multiply:

```sql
SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY (SELECT COUNT(*) AS "count" FROM "public"."posts" WHERE "posts"."user_id" = "users"."id") DESC
```

The reach is one hop: the related model's own relations are not exposed. A to-one relation has no `count`, and a to-many relation exposes no fields. If a related field is named `some`, `every`, `none` or `count`, the relation method wins and that field cannot be ordered through the relation.

`cursor()` builds its keyset from plain columns only. It throws `ORM.ARGUMENT_INVALID`, naming the `orderBy` position, when an active order is a relation column, a relation count, an extension-operation result, or sets `nulls`. `distinctOn()` throws the same error when one of its leading orders (as many as there are `distinctOn` columns) is not a plain column, because Postgres needs those orders to match the `DISTINCT ON` columns; a relation order after them is accepted. Paginate such orders with `.limit(...)` / `.offset(...)`. `cursor({})` changes nothing. A field whose value is `undefined` throws `ORM.CURSOR_VALUE_MISSING`: without it a pagination loop would return the first page forever.

## Tables in collection state

`CollectionState.tables` holds a table scope and the aliased root table and multi-table-inheritance variant tables of the collection. Build it with `createCollectionTables(contract, namespaceId, modelName)` and pass it to `emptyState(tables)` and `createModelAccessor(context, namespaceId, modelName, tables)`.

Every table a collection chain puts in a statement gets its alias from that scope. Relation filters, relation orders and includes at any depth take theirs from the scope of the collection they are called on. `createCollectionTables` starts a new scope, so build an include whose table already appears in the parent chain through `collection.include(...)` and read `collection.state`, not by hand.

`IncludeExpr.alias` is the name an include's value has in a storage row. It is the relation's name, shortened to 63 bytes when it is longer. When a column of the table, the label of a column of a variant's own table (`<variant table alias>__<column>`) or another include of the collection has that name in any case, it is numbered, as in `author_2`, so a column named `author` and a relation named `author` both reach the caller. Rows returned to the caller have the value under `relationName`.

## Codec Roundtrip

Included JSON payloads are read with each column's `codec.fromWire`, the method that reads an ordinary row, including nested relations and scalar/combine branches; each column's JSON projection writes the value a row of it carries ([ADR 254](../../../docs/architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#reading-and-writing-a-stored-value)). An aggregate over no rows answers with its descriptor's `emptyResultWire`, read with the same `fromWire`. Prepared descriptions precompute nested codec bindings and row mappers. Fixed non-polymorphic child selections are read directly into model-field names, without an intermediate storage object. Polymorphic or unexpected row shapes retain generic reading and mapping. Envelope snapshots remain intact.

The runtime always awaits codec query-time methods, but rows yielded to user code carry **plain field values** — no `Promise`-typed fields ever reach `.first()` / `.all()` / streaming consumers, regardless of whether a column's codec is sync or async. This is true for both one-shot and streaming usage:

```ts
// Even if `secretCodec.fromWire` is async, `posts[0].secret` is a plain string here.
const posts = await db.Post.where((p) => p.userId.eq(userId)).all();
posts[0].secret.length;

// Same for streaming via AsyncIterableResult.
for await (const post of db.Post.where(...).all()) {
  post.secret.length;
}
```

Reads take each field's type from the contract's `FieldOutputTypes` map. Where filters, unique criteria and create and update inputs take it from `FieldInputTypes`, and fall back to the read type for a field that map does not list. `MutationUpdateInput`, `CreateInput`, `UniqueConstraintCriterion`, and `ShorthandWhereFilter` accept plain `T` regardless of how the corresponding codec was authored.

See [ADR 204 — Single-Path Async Codec Runtime](../../../docs/architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md).

## Related Docs

- [Architecture Overview](../../../docs/Architecture%20Overview.md)
- [ADR 164 - Repository Layer](../../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)
- [ADR 204 - Single-Path Async Codec Runtime](../../../docs/architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)
- [Query Lanes Subsystem](../../../docs/architecture%20docs/subsystems/3.%20Query%20Lanes.md)
- [Naming model and result types](../../../docs/reference/model-and-result-types.md)
