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

What a developer learned about the ORM client on PostgreSQL holds on MongoDB. Where MongoDB differs, it is because the database differs, and the `prisma-8` skill says so.

## Design

### 1. `upsert` inserts what `create` says

With no matching document, `upsert` stores the `create` values and generated create values, and nothing from `update`. With a match, it applies `update` only. It stays one atomic command and still finds its document by `where`.

- When `create` and `update` set no field in common, the command stays as it is: update operators with `$setOnInsert`.
- When they share a field, MongoDB refuses `$set` and `$setOnInsert` on the same path, so `upsert` sends an update pipeline that chooses per field. `upsert-pipeline.ts` already does this for generated fields.
- The pipeline knows it is inserting because the document has no `_id` yet. That replaces the comparison of field names behind [#30516](https://github.com/prisma/orm/issues/30516). When the filter itself mentions `_id`, the server may have copied `_id` into the new document, so the field comparison stays for that case. What remains wrong is an existing document that holds nothing but the filter's fields, matched by `_id`. The method's documentation says so.
- `pull` with a match document on a list that `create` also sets cannot be written in a pipeline as MongoDB evaluates it, and is refused with `ORM.OPERATION_UNSUPPORTED` before anything is sent. This is a new refusal.

Why: Prisma 6 and the SQL client do this, and "Shared ORM Collection interface" (ADR 175) says the same method means the same thing. The parameter is called `create`.

Rejected: two commands (not atomic); documenting today's behaviour (the names say otherwise).

### 2. A client owns its runtime

`db.runtime()` returns the runtime at once, and `db.connect()` resolves to the same type. That type has `query` and `execute`, and no `close` or `prepare`; `db.close()` and `db.prepare()` are the ways to do those. This is what `ClientRuntime` is on SQL.

Where errors surface:

| Situation | Error comes from |
| --- | --- |
| The server cannot be reached | The first `query` or `execute`: the awaited result rejects, or the first iteration throws. The next call tries to connect again, as today |
| The same, but the application wants to fail at start-up | `await db.connect()` rejects |
| No connection settings given | The first `query` or `execute`, with `RUNTIME.BINDING_MISSING` |
| The client is closed | `db.runtime()` throws `DRIVER.NOT_CONNECTED`, as on SQL |

Prepared handles take this runtime as their target.

### 3. One way to give a URL

`uri` is removed from `mongo()` and `db.connect()`. `url` takes the same strings, and `dbName` beside it overrides the database in the path. The options of `mongo()` accept exactly one of `url`, `mongoClient` with `dbName`, or `binding`, checked by the compiler as `db.connect()` already is. The run-time check stays for JavaScript.

### 4. Our client type is not called `MongoClient`

The driver's class has that name, and an application that passes its own driver client needs both in one file. Ours becomes `PrismaMongoClient`. The old name is removed, because a deprecated alias would be frozen at GA with the clash.

### 5. The collection follows "A collection keeps its class through the chain"

ADR 265 is applied to MongoDB, with its names (`Filtered`, `Ordered`, `HasWhere`):

- `Collection` is a class an application extends. `where`, `orderBy`, `limit`, `offset` and `include` keep the receiver's class; `select` and `variant` return the base type.
- `mongo({ collections: { User: UserCollection } })` registers classes by model name, with the checks SQL makes.
- The six filtered writes and `upsert` do not compile until `where` was called. The run-time check stays, because a type cannot see a filter that came out empty. `where(all())` satisfies the type for every one of them; for `updateFirst`, `deleteFirst` and `upsert` the run-time check still refuses it, as today.
- The row is carried as ADR 265 carries it, so a relation's included type can later be refined. The published `MongoIncludeSpec`, whose values can only be `true`, goes away.

Nothing moves into the framework. TML-2213 proposes extracting a shared base class there; the rule against changing the framework domain excludes sharing code that way, and matching types do not need it.

### 6. Filters on embedded documents are typed

In the object form of `where`, a field that holds an embedded document, a list of them or a union takes that field's type instead of `unknown`. Operators and callback filters belong to the later project on typed filters.

### 7. Differences that stay, written down

- An update's count is the number of documents changed; on PostgreSQL it is the number matched. "Terminals" in the MongoDB Family document records this as engine semantics, and TML-3169 says to document such differences, not translate them. The skill gets a sentence.
- Update callbacks return operations such as `inc` and `push` (ADR 180). `upsert` takes `where`, not a unique key (ADR 265).

### 8. Names (open)

Whether `db.orm` uses model names, and whether `db.query` runs a plan while the builder gets another name. The two decision records disagree about the first and none covers the second. Will has the question. Nothing above depends on the answer. TML-4377, two models in one collection of which only one is reachable, is fixed with it.

## Non-goals

Callback filters, refined includes, `whereUnique`, aggregates on the collection, transactions, writes on polymorphic models through the base, value encoding in the pipeline builder, and removing other published names. Other projects or tickets own each.

## Acceptance criteria

1. On a real server, `upsert` with no match stores exactly the `create` values plus generated ones, for `$set` and for each field operation it accepts; with a match it gives the same document as `updateFirst` with that update.
2. A stored document holding only the filter's fields is updated, not treated as new, when the filter does not mention `_id`.
3. `db.runtime()` is not a promise, its type and its value have no `close` or `prepare`, and each row of the error table has a test.
4. Type tests: `uri`, two connection settings at once, and `mongoClient` without `dbName` do not compile.
5. Type tests for ADR 265's points: a custom class keeps its methods after each keeping method; a conditional between a filtered and an unfiltered collection refuses `deleteAll`; each of the seven writes is refused with no `where`.
6. A registered custom class works at run time from `db.orm` and through a chain.
7. `where({ homeAddress: 5 })` does not compile; the right shape does.
8. Every break has an upgrade instruction and an API record, and the skill, the user promise, the package README and the examples use the new forms.

## Constraints

- No change in `packages/1-framework`.
- ADR 265 and the MongoDB Family document are updated in the slice that makes them out of date.

## Assumptions

- **Riskiest: ADR 265's types work on MongoDB's contract types without slowing the type checker.** The slice measures type instantiations before and after on `examples/mongo-demo`.
- The pipeline's operators match the update operators for each case criterion 1 covers. Only a plain value and an increment were tried so far.
