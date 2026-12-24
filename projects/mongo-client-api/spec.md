# The MongoDB client's API agrees with PostgreSQL's

Linear: [MongoDB GA: the client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f)

## Problem

A TypeScript developer who knows Prisma 8 on PostgreSQL, or an agent that has read its docs, writes the same thing for MongoDB and gets something else:

| They write | PostgreSQL | MongoDB on `main` |
| --- | --- | --- |
| `upsert` with `create: { count: 0 }` and an update that adds 1, no document yet | stores 0 | stores 1 |
| `db.orm…updateFirst({ … })` with no filter | does not compile | compiles, throws `ORM.WHERE_MISSING` when run |
| `class UserCollection extends Collection<…>` | works, and keeps its methods through a chain | not possible |
| `db.runtime()` | the runtime | a promise of one, which any caller can close |
| `where({ homeAddress: 5 })`, where the field is an embedded document | does not compile | compiles |

An application that moves from Prisma 6 meets the first row with its data: Prisma 6 stores `create` too.

Each is a published name, type or behaviour. `@prisma/orm-mongo` is in Early Access. Once it is GA, none can change before Prisma 9. The evidence is in the inventory on the branch `planning/mongodb-ga` (`queries.md` sections 1.4 and 2, `ga-bar.md` section 2.2). The `upsert`, missing filter and `runtime()` rows were run again for this spec.

## Outcome

For everything this project covers, what a developer learned about the client on PostgreSQL holds on MongoDB, or the `prisma-8` skill says how and why MongoDB differs. Features MongoDB does not have yet are listed under non-goals.

## Design

Sections 1, 3 and 4 rest on this spec's reasons, because no decision record covers them. The others apply a record, named in each.

### 1. `upsert` inserts what `create` says

| | Stored |
| --- | --- |
| No document matches | the `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing from `update` |
| A document matches | the document with `update` and the generated update values applied. Nothing from `create` |

Prisma 6 and our SQL client behave this way, and the parameter is called `create`. `upsert` finds its document by `where` and not by a unique key, because a MongoDB filter can both find the document and supply its values, and a collection need not have a unique index.

**The command.** MongoDB's update operators cannot leave a field out on insert: `$set: { lastLoginAt }` writes it either way. So `upsert` sends an update pipeline, which chooses per field, whenever `update` changes anything. With an empty `update` it keeps `$setOnInsert`. `upsert-pipeline.ts` does this today for generated fields only.

**Knowing that it is an insert.** While MongoDB inserts, the document has no `_id` yet, unless the filter supplied one. So:

- If the filter does not name `_id`, a missing `_id` means insert.
- If it does, `upsert` adds a condition that a reserved field is null. MongoDB copies that null into the document only when it inserts. The pipeline reads it and removes it, so it is never stored. MongoDB no longer retries simultaneous upserts by itself with that condition, so `upsert` sends the command once more after a duplicate-key error (11000). A second such error reaches the caller.

This fixes [#30516](https://github.com/prisma/orm/issues/30516). Measured on MongoDB 8.2.6, four upserts at a time on 200 new keys:

| Filter | Calls that failed, of 800 | Counts right |
| --- | --- | --- |
| A field with a unique index | 0 | yes |
| `_id`, reserved field, no second attempt | 586 | no |
| `_id`, reserved field, one more attempt | 0 | yes |

Without a unique index on the filter's fields, two simultaneous upserts can both insert. That is MongoDB's behaviour and does not change. The method's documentation says it.

**Field operations.** On a match, each gives what `updateFirst` gives, including `pull` with a match document, which the pipeline form refuses today and which would otherwise affect every model with a required list. One difference stays: where the stored value is `null`, `updateFirst` fails on `inc`, `mul`, `push` and `addToSet`, and `upsert` treats it as absent. Dot paths stay refused, with a reason that is still true: the whole field and a path inside it cannot both be written in one command.

Rejected: two commands, which are not atomic; and documenting today's behaviour, because the names say otherwise.

### 2. A client owns its runtime

`db.runtime()` returns a `MongoClientRuntime` at once, and `db.connect()` resolves to one. It has `query` and `execute`, and no `close` or `prepare`, in its type or its value: `db.close()` and `db.prepare()` do those. The type is defined beside `MongoRuntime` and exported from `@prisma/orm-mongo/runtime`. SQL's `ClientRuntime` follows the same rule; its extra `connection()` has no counterpart here. The removed project `orm-api-ga-questions` recorded that both changes should land before MongoDB is GA.

`db.runtime()` does not connect. The first statement does.

| Situation | Where the error appears |
| --- | --- |
| The server cannot be reached | The first `query` or `execute` rejects, or the first iteration throws. The next call tries again, as today |
| The same, when the application wants to fail at start-up | `await db.connect()` rejects |
| No connection settings | The first `query` or `execute`, with `RUNTIME.BINDING_MISSING` |
| The runtime cannot be built, such as middleware for another database | `db.runtime()` throws |
| `db.runtime()` after `db.close()` | It throws `DRIVER.NOT_CONNECTED` |
| A runtime obtained before `db.close()` and used after | `query` or `execute` rejects with `DRIVER.NOT_CONNECTED` and opens no connection |

Prepared handles accept this runtime as their target.

### 3. One way to give a URL

`uri` is removed from `mongo()` and `db.connect()`. `url` takes the same strings, and `dbName` beside it overrides the database in the path. The options of `mongo()` accept at most one of `url`, `mongoClient` with `dbName`, or `binding`; none is allowed, because `db.connect(...)` can supply it later. `db.connect(...)` with options takes exactly one, as today. `dbName` alone does not compile. For JavaScript, `uri` is refused with a message that says to use `url`.

### 4. Our client type is not called `MongoClient`

The driver's class has that name, our own `/bson` entry exports that class, and an application that passes its own driver client needs both in one file. Ours becomes `PrismaMongoClient`, and `MongoOptions`, also a driver type, becomes `PrismaMongoOptions`. This leaves the pattern of `PostgresClient`, because `pg` has no class of that name and `mongodb` does. `MongoDbClient` was rejected as too easy to misread. The old names are removed: an alias would freeze the clash at GA.

### 5. The collection follows "A collection keeps its class through the chain"

ADR 175 promises one collection interface, and ADR 265 says how SQL provides it and that MongoDB follows later.

- **A write needs a filter.** `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll`, `deleteAndCount` and `upsert` do not compile until `where` was called. The run-time check stays, for a filter that came out empty.
- **The compiler's advice is right for each method.** It prints the constraint's name. The four bulk writes use one that says to call `where`, or pass `all()` to it for every document. The other three use one that says to call `where` with a condition, because `where(all())` is refused for them when it runs.
- **`Collection` is a class an application extends.** `where`, `orderBy`, `limit`, `offset` and `include` keep the receiver's class; `select` and `variant` return the base type. `Filtered` and `HasWhere` have SQL's names. `Ordered` is left out: nothing on MongoDB needs an order, and adding it later breaks nobody.
- **`mongo({ collections: { User: UserCollection } })`** registers classes by model name, with the checks SQL makes. A class for a model `db.orm` cannot reach is refused.
- **The row** is carried as ADR 265 carries it, so an included relation's type can be refined later. `MongoIncludeSpec`, whose values can only be `true`, is removed.
- **The names match SQL's.** `Collection`, `Filtered` and `all` come from `@prisma/orm-mongo/orm-client`, and the `/orm` entry is removed. The ORM's `MongoCollection` type goes with it. The contract type of that name is something else and stays.

Nothing moves into the framework. TML-2213 proposes a shared base class there; the rule against changing the framework domain excludes that, and matching types do not need it.

### 6. Values are typed as the caller gives them

- **Filters.** In the object form of `where`, a field that holds an embedded document or a union takes the field's own type, not `unknown`. A list of embedded documents takes the whole list or one element, as a list of scalars does. `null` is accepted where the field is nullable.
- **An embedded document is matched whole.** MongoDB compares the entire object, so leaving out a required member does not compile. The ORM sends the members in the order `create` stores them, whatever order the caller wrote. A document another tool stored in a different order does not match; the documentation says so and shows the dot-path filter.
- **Writes.** Updates and creates through a variant take a field's input type, as `create` does. Today they take its output type (TML-2229), so a field whose two types differ cannot be written with the value `create` accepts.

The user promise calls querying type-safe, and narrowing any of these after GA would break code. Operators and callback filters belong to the project on typed filters.

### 7. Differences that stay, written down

- **Counts.** `updateAndCount` returns the documents changed; PostgreSQL returns the rows matched. The MongoDB Family document records this as engine semantics, and TML-3169 says to document such differences. The method's documentation and the skill say it, with the consequence: writing the same values again returns 0.
- **Update callbacks** return operations such as `inc` and `push` (ADR 180).

### 8. Names (open)

Whether `db.orm` uses model names, and whether `db.query` runs a plan while the builder gets another name. The two decision records disagree about the first and none covers the second. Will has the question. Nothing above depends on the answer. TML-4377, two models in one collection of which only one is reachable, is fixed with it. All breaks here should reach users in one release, so that they edit their queries once.

## Non-goals

| Left out | Where it belongs |
| --- | --- |
| Callback filters, operator names (`neq` and `ne`, `nin` and `notIn`), refined includes | The GA project on typed filters and refinable includes |
| Transactions | "SQLite & MongoDB transactions" (TML-2875), planned for GA |
| Encoding values in the pipeline builder | "The pipeline builder encodes what it sends and decodes what it reads" |
| Writes on polymorphic models through the base | Polymorphism, listed in the inventory's section 4 |
| Removing other published names | The project that reduces the public API |
| `whereUnique`, aggregates, `optionalFilters`, callback `orderBy`, dot paths in `upsert` | Can be added later without breaking anyone |

## Acceptance criteria

1. On a real server, with and without a collection validator, `upsert` stores what the table in section 1 says, for a plain update and each field operation. A match gives what `updateFirst` gives, apart from the stated `null` difference. This includes an `update` field that `create` does not set.
2. A stored document that holds only the filter's fields is updated, not treated as new, whether or not the filter names `_id`. The reserved field is never stored or returned.
3. Four simultaneous upserts on one new key, by `_id` and by a uniquely indexed field, all succeed and leave one document with the right count.
4. `db.runtime()` is not a promise, its type and value have no `close` or `prepare`, and each row of the error table has a test.
5. Type tests: `uri`, two connection settings at once, `dbName` alone and `mongoClient` without `dbName` do not compile; `mongo({ contract })` followed by `db.connect({ url })` does.
6. Type tests for ADR 265: a custom class keeps its methods after each keeping method; a conditional between a filtered and an unfiltered collection refuses `deleteAll`; each of the seven writes is refused without `where`.
7. A registered custom class works at run time from `db.orm` and through a chain. A class for an unknown or unreachable model is refused.
8. `where({ homeAddress: 5 })` and a partial address do not compile. On a real server a whole address matches the document `create` stored, with the caller's members in another order.
9. The upgrade instructions put first the changes that still compile: `upsert` stores different data, and `await db.runtime()` no longer checks the connection. They say how to find the calls, and that documents stored earlier are not corrected.
10. Every break has an upgrade instruction and an API record. The skill, the user promise, the package README and the examples use the new forms.

## Constraints

- No change in `packages/1-framework`.
- Each slice updates the documents it makes out of date: the MongoDB Family document, the Runtime & Middleware Framework document, the glossary, and ADRs 175, 219, 265 and 318.

## Assumptions

- **Riskiest: ADR 265's types work on MongoDB's contract types without slowing the type checker.** The collection slice starts with a trial that measures it on `examples/mongo-demo`.
- The pipeline can reproduce each update operator. A plain value and an increment were tried. The upsert slice tests the rest first.
