# The MongoDB client's API agrees with PostgreSQL's

Linear: [MongoDB GA: the client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f)

## Problem

A TypeScript developer who knows Prisma 8 on PostgreSQL, or an agent that has read its docs, writes the same thing for MongoDB and gets something else:

| They write | PostgreSQL | MongoDB on `main` |
| --- | --- | --- |
| `upsert` with `create: { count: 0 }` and an update that adds 1, no document yet | stores 0 | stores 1 |
| `db.orm…updateFirst({ … })` with no filter | does not compile | compiles, throws `ORM.WHERE_MISSING` when run |
| `class UserCollection extends Collection<…>` | works, and keeps its methods through a chain | not possible |
| `db.orm.User`, for a model stored in `users` | the model | `undefined`; it is `db.orm.users` |
| `db.query(plan)` | runs the plan | not a function; `db.query` builds plans |
| `updateAndCount(…)` on a row that already has the new values | 1 | 0 |
| `db.runtime()` | the runtime | a promise of one, which any caller can close |
| `where({ homeAddress: 5 })`, where the field is an embedded document | does not compile | compiles |

An application that moves from Prisma 6 meets the first row with its data: Prisma 6 stores `create` too.

Each is a published name, type or behaviour. `@prisma/orm-mongo` is in Early Access. Once it is GA, none can change before Prisma 9. The evidence is in the inventory on the branch `planning/mongodb-ga` (`queries.md` sections 1.4 and 2, `ga-bar.md` section 2.2). The `upsert`, missing filter and `runtime()` rows were run again for this spec.

## Outcome

For everything this project covers, what a developer learned about the client on PostgreSQL holds on MongoDB, or the `prisma-8` skill says how and why MongoDB differs. Features MongoDB does not have yet are listed under non-goals.

## Design

PostgreSQL's client is the reference. Where MongoDB differs, the reason comes from how MongoDB works, and is given here. Section 1 is recorded in ADR 359. Sections 3 and 4 rest on this spec's reasons, because no decision record covers them. The others apply a record, named in each.

### 1. `upsert` inserts what `create` says

| | Stored |
| --- | --- |
| No document matches | the `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing from `update` |
| A document matches | the document with `update` and the generated update values applied. Nothing from `create` |

Give a field that the `where` names the same value in `create`, or leave it out: with another value the stored document is one the filter does not find, and for `_id` MongoDB refuses it. Refusing such a `create` is a slice of its own, for all four methods that can contradict a filter.

Prisma 6 and our SQL client also store `create` and not `update`, and the parameter is called `create`. Storing the values of the `where` is MongoDB's own addition, and stays. A `where` on a dot path, such as `address.city`, therefore starts an embedded document with one member if `create` leaves that field out; the documentation says to give the field in `create`. `upsert` finds its document by `where` and not by a unique key, because a MongoDB filter can both find the document and supply its values, and a collection need not have a unique index.

**The command.** MongoDB's update operators cannot leave a field out on insert: `$set: { lastLoginAt }` writes it either way. So `upsert` sends an update pipeline, which chooses per field, whenever `update` holds a field or an operation. An empty `update` keeps `$setOnInsert`, and gets no generated update values, as an empty update gets none elsewhere. `upsert-pipeline.ts` does this today for generated fields only.

**Knowing that it is an insert.** While MongoDB inserts, the document has no `_id` yet, unless the filter supplied one. So:

- If the filter does not name `_id`, a missing `_id` means insert.
- If it does, `upsert` adds a condition that a reserved field is null. MongoDB copies that null into the document only when it inserts. The pipeline reads it and removes it, so it is never stored.  

The reserved field has a name under our own prefix that explains itself in a log. A contract that stores a field under it is refused.

**A second attempt.** When two upserts insert the same key at once, one gets a duplicate-key error (11000). MongoDB retries that itself only if the filter is nothing but equality on the unique key. The reserved field, `variant(...)` and any further condition all switch that off. So `upsert` sends its command once more when the server refuses it with 11000, whatever the filter: the same command, with the same generated values. A refused command stored nothing. An 11000 that middleware throws is not such a refusal: the document may be stored by then, so that error reaches the caller. A second 11000, and any other error, reaches the caller. Middleware sees two statements.

This fixes [#30516](https://github.com/prisma/orm/issues/30516). Measured on MongoDB 8.2.6, four upserts at a time on 200 new keys:

| Filter | Calls that failed, of 800 | Counts right |
| --- | --- | --- |
| A field with a unique index | 0 | yes |
| `_id`, reserved field, no second attempt | 586 | no |
| `_id`, reserved field, one more attempt | 0 | yes |

The project's intent rules out hidden extra round trips. This one happens only after a refused insert, and the alternative is worse: today's comparison of field names needs no second attempt, but treats a stored document that holds only its `_id` as new, and overwrites it with `create`. Inside a transaction a second attempt cannot work, because the error ends the transaction. Transactions do not exist yet; their project lets the error through there, because the runtime records no driver error inside a transaction and `upsert` sends again only after a recorded one.

Without a unique index on the filter's fields, two simultaneous upserts can both insert. That is MongoDB's behaviour and does not change. The method's documentation says it.

**Field operations.** On a match, each gives what `updateFirst` gives. `pull` with a match document is refused by the pipeline form today. It has to be translated, because `create` must set every required list, so nearly every such `upsert` would be refused. If tests show a shape the pipeline cannot match as `$pull` does, such as `null` against an absent member or a value against a member that is a list, only that shape is refused. Where the stored value is `null`, `inc`, `mul`, `push`, `addToSet`, `pull` and `pop` fail, as they do in `updateFirst`. Reading `null` as 0 or as an empty list could never be taken back after GA, while a failure can be loosened later, for both methods together. An integer past the 64-bit range must fail, as it does with `$inc`, and never be rounded. Dot paths stay refused as not supported yet; the message names the two ways out, which are to set the whole field or to use `updateFirst`.

Rejected: two commands, which are not atomic; and documenting today's behaviour, because the names say otherwise.

### 2. A client owns its runtime

`db.runtime()` returns a `MongoClientRuntime` at once, and `db.connect()` resolves to one. It has `query` and `execute`, and no `close` or `prepare`, in its type or its value: `db.close()` and `db.prepare()` do those. The type is defined beside `MongoRuntime` and published where SQL publishes `ClientRuntime`: `@prisma/orm-mongo/family-runtime`, from the family package's `/runtime`. SQL's type leaves those methods out too, though its value still has them. SQL's also keeps `connection()`, so that code which receives only a runtime can open a transaction. MongoDB holds no connections; the transactions project adds `transaction(fn)` to this type for the same purpose. `MongoRuntime` extends it. The removed project `orm-api-ga-questions` recorded that both changes should land before MongoDB is GA.

`db.runtime()` does not connect. A statement first checks that the client is open, then connects if needed, and only then starts, so middleware never sees a failed connection, as today. Statements that start together share one attempt.

| Situation | Where the error appears |
| --- | --- |
| The server cannot be reached | The first `query` or `execute` rejects, or the first iteration throws. The next call tries again, as today |
| The same, when the application wants to fail at start-up | `await db.connect()` rejects, also when the application passed its own `mongoClient`. Today that case never contacts the server |
| No connection settings | The first `query` or `execute`, with `RUNTIME.BINDING_MISSING` |
| The runtime cannot be built, such as middleware for another database | `db.runtime()` throws |
| `db.runtime()` after `db.close()` | It throws `DRIVER.NOT_CONNECTED` |
| A runtime obtained before `db.close()` and used after | `query` or `execute` rejects with `DRIVER.NOT_CONNECTED` and opens no connection, also when middleware would have answered |
| `db.close()` while the first statement is connecting | The statement rejects with `DRIVER.NOT_CONNECTED`. `close()` waits for the connection attempt, as today, and leaves nothing open |

Prepared handles accept this runtime as their target.

### 3. One way to give a URL

`uri` is removed from `mongo()` and `db.connect()`. `url` takes the same strings, and `dbName` beside it overrides the database in the path. The options of `mongo()` accept at most one of `url`, `mongoClient` with `dbName`, or `binding`; none is allowed, because `db.connect(...)` can supply it later. `db.connect(...)` with options takes exactly one, as today. `dbName` alone does not compile. For JavaScript, `uri` is refused with a message that says to use `url`.

### 4. Our client type is not called `MongoClient`

The driver's class has that name, our own `/bson` entry exports that class, and an application that passes its own driver client needs both in one file. Ours becomes `PrismaMongoClient`, and `MongoOptions`, also a driver type, becomes `PrismaMongoOptions`. This leaves the pattern of `PostgresClient`, because `pg` has no class of that name and `mongodb` does. `MongoDbClient` was rejected as too easy to misread. The old names are removed: an alias would freeze the clash at GA.

### 5. The collection follows "A collection keeps its class through the chain"

ADR 175 promises one collection interface, and ADR 265 says how SQL provides it and that MongoDB follows later.

- **A write needs a filter.** `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll`, `deleteAndCount` and `upsert` do not compile until `where` was called. The run-time check stays, for a filter that came out empty.
- **The compiler's advice is right for each method.** It prints the constraint's name. For the four bulk writes that is `CallWhereFirstOrPassAllToWhereForEveryDocument`. For the other three it is `CallWhereWithAConditionFirst`, because `where(all())` is refused for them when it runs.
- **`Collection` is a class an application extends.** `where`, `orderBy`, `limit`, `offset` and `include` keep the receiver's class; `select` and `variant` return the base type. `Filtered` and `HasWhere` have SQL's names. `Ordered` is left out: nothing on MongoDB needs an order, and adding it later breaks nobody.
- **`mongo({ collections: { User: UserCollection } })`** registers classes by model name, with the checks SQL makes. A class for a model `db.orm` cannot reach is refused.
- **The row** is carried as ADR 265 carries it, so an included relation's type can be refined later. `MongoIncludeSpec`, whose values can only be `true`, is removed.
- **The names match SQL's.** The `/orm` entry becomes `/orm-client`, in `@prisma/orm-mongo` and `@prisma/orm-family-mongo`, with all its names; which of them stay public is for the project that reduces the API. The ORM's `MongoCollection` type becomes `Collection`. The contract type `MongoCollection` is something else and stays. Every type name that declaration output of a custom class needs is exported. The driver has a `Collection` class too, but a file that extends ours has no need of it, while section 4's two names meet in the file that creates the client.

Nothing moves into the framework. TML-2213 proposes a shared base class there; the rule against changing the framework domain excludes that, and matching types do not need it.

### 6. Values are typed as the caller gives them

- **Filters.** In the object form of `where`, a field that holds an embedded document or a union takes the field's own type, not `unknown`. A list of embedded documents takes the whole list or one element, as a list of scalars does. `null` is accepted where the field is nullable.
- **An embedded document is matched whole, as today.** MongoDB compares the entire object, so a partial one does not compile, except that a nullable member may be left out as in `create`. Two traps are documented with the dot-path filter as the way out: the order of members counts, and a member that was left out is not equal to one stored as `null`. Changing how such a filter matches belongs to typed filters, which must settle it before GA.
- **Writes.** Updates and creates through a variant take a field's input type, as `create` does. Today they take its output type (a TODO in the ORM's `types.ts` says so, under the number of a finished SQL ticket), so a field whose two types differ cannot be written with the value `create` accepts.

- **A model with no fields** takes no key in `where`. Today it takes any key there, though its rows and writes already refuse one (TML-3573).

A contract loaded without naming its type gives rows whose values are `unknown`. PostgreSQL does the same, and `unknown` cannot be misused, so it stays (TML-2951).

The user promise calls querying type-safe, and narrowing any of these after GA would break code. Operators and callback filters belong to the project on typed filters.

### 7. A count is the documents that matched

```ts
const count = await db.orm.User.where({ id }).updateAndCount({ status: 'active' });
if (count === 0) throw new NotFound();
```

Today this throws for a user who exists and is already active, because MongoDB's client counts the documents it changed. PostgreSQL counts the rows that matched, our MySQL driver asks for the same, and Prisma 6 counted matched documents on MongoDB (read in its source). MongoDB reports both numbers, so how it works is no reason to differ, and the difference is silent.

So `updateAndCount`, `db.execute(plan)`, `runtime.execute(plan)` and `execute` on a prepared handle count the documents that matched. An update with `upsert: true` that inserts a document counts it as one, as PostgreSQL counts an inserted row; the number is `matchedCount` plus `upsertedCount`. Deletes are unchanged. `db.query(plan)` still returns every number MongoDB gives, `modifiedCount` included, for those who want to know what changed. The migration runner keeps its own reading of changed documents, because its question is whether an operation did anything.

This reverses what TML-3169 and the MongoDB Family and Runtime & Middleware Framework documents say, that each engine's own number is documented and not reconciled.

**One difference stays:** update callbacks return operations such as `inc` and `push` (ADR 180).

### 8. Names mean what they mean on PostgreSQL

A model `User` stored in the collection `users`:

```ts
await db.orm.User.where({ email }).first();              // the ORM, by model name
const plan = db.mql.from('users').match((f) => f.age.gte(18)).build(); // the builder, by collection name
await db.query(plan);                                    // runs a plan
```

We looked for a reason in how MongoDB works to differ, and found none. Mongoose also queries through the model and derives the collection's name from it. Collection names belong to the driver, and the builder keeps them.

- **`db.orm` holds one entry per root model, under the model's name.** A contract gets them from its models, where it used to get them from its collections. Changing `@@map` no longer changes application code, and two models in one collection are both reachable (TML-4377). **An author can no longer set `roots`** in `defineContract`, which only a TypeScript contract could. PostgreSQL has no such option, and nothing is left that it is for: it gave plural names, and it was the only way to reach two models in one collection. It gave one model another name in each project, and a root that named a variant got a collection without the variant's filter, so deleting everything in it deleted the whole base. After GA it could not be removed; adding it back breaks nobody. A contract that still sets it is refused, by the compiler and when it is built, with the model name to use for each root. Where a root's model has no collection, the message also says which collection holds its documents: 8.0.1 stored them in one with the model's name, or with the root's name when they were written through the query builder. `roots` stays in `contract.json`, worked out from the models, so the contract still says which models are entry points, as ADR 174 wants. One use gets no replacement: leaving a model out of `db.orm`. An old `contract.json` with any names loads and `db.orm` serves them, except that `mongo()` refuses a root that names a variant. ADR 174 and the MongoDB Family document say all this with the reason. Both families write `roots`, but SQL keys it by table name and no SQL client reads it; ADR 174, the glossary and the Data Contract document say so too.
- **`db.mql` builds a plan,** also on `mongoStatic(...)`, and takes the place of `db.query` there. It stands beside `db.sql`: both name the database's language. The function `mongoQuery` keeps its name, because migration files, which nobody rewrites, call it.
- **`from()` takes a collection name,** in `db.mql.from(...)` and inside `lookup(...)`, where it is what `$lookup` itself takes. `db.raw.collection(...)` does too, and accepts every collection of the contract. None of them reads `roots` any more. For a contract without its own `roots`, no such call changes, except on a collection that stores several root models. It also fits TML-2961, which wants the builder to read a collection's fields from storage.
- **`from()` on a collection that stores several root models is refused,** by the compiler and when it runs. Today it silently takes the last model's fields. Nothing in the documents tells the models apart, so an argument that names one would give the others' documents the wrong type. The type error carries the models' names, and the run-time error is `ORM.OPERATION_UNSUPPORTED` with the names in its message. It points to the ORM and `db.raw`, to `rawCommand` where only `mongoQuery` is at hand, and to `.pipe(stage)` for a `lookup`. Accepting such a collection later breaks nobody. A variant is not a root model, so `from()` on a polymorphic collection gives the base model's fields, as today; if TML-2961 wants more there, it has to change it before GA. For a contract typed as plain `MongoContract`, `from()` takes any string, as today, and checks it when it runs.
- **`db.query(plan)` and `db.execute(plan)` run a plan,** with the types and results of the runtime's methods, and connect as section 2 says. A prepared handle still runs on `db.runtime()`, as on PostgreSQL: ADR 318 keeps the client from being a target in every family. Its stated reason, that the client has no `query(plan)`, goes; the other one stands. Passing `db` now compiles, as it does on PostgreSQL, and the error when it runs says to pass `db.runtime()`.

`roots` is in no hash, and a file with the old names still loads. An application that emits its contract meets the new names in `db.orm` when it next emits; one that passes a contract written in TypeScript to `mongo()` meets them when it upgrades the package. Usually `db.orm.users` then stops compiling. The upgrade instructions say what holds between the upgrade and the next emit: `db.mql`, `from()`, `db.raw`, `db.query` and `db.execute` change at once, while an emitted `contract.json` still loads and keeps the old names in `db.orm`. They put first the cases that still compile and mean something else:

- A model has the name of another model's collection, such as a model `users` beside a model `Person` stored in `users`. `db.orm.users` is then the other model. So it is with two models in one collection when one of them has the collection's name: with `Event`, and `Log` stored in `Event`, `db.orm.Event` was `Log` and is now `Event`.
- A contract names its own `roots`. With `roots: { Customer: 'Admin' }` beside a model `Customer`, `db.orm.Customer` was `Admin` and is then the customers. Where one of the names is another model's collection, `db.raw.collection(...)`, `mongoQuery(...).from(...)` and `from(...)` inside `lookup` then use that collection, also to update and delete. Where the root named a variant under its base's collection name, the collection stays the same and the fields become the base's.
- Code reads the keys of `contract.roots` or `db.orm` as collection names.
- An update count is used as a claim, such as `updateAndCount({ claimed: true }) === 1`: two callers now both get 1.

They also say that running an old `migration.ts` again throws where it uses an author's root name or a collection with several root models, and that `from()` no longer reaches a variant through a root. Applying a migration uses its recorded operations, which do not change.

Rejected: collection names in the ORM with a separate fix for TML-4377, because application code would still depend on `@@map`; `db.orm` built from the models with `roots` left as it is, because an old file does not show whether the author named its `roots`, so those names could not be kept; letting an author keep naming `roots`, for the reasons above; and keeping `db.query` as the builder, because one name would then mean "build" on one database and "run" on the others.

## Non-goals

| Left out | Where it belongs |
| --- | --- |
| Callback filters, operator names (`neq` and `ne`, `nin` and `notIn`), refined includes | The GA project on typed filters and refinable includes |
| Transactions | "SQLite & MongoDB transactions" (TML-2875), planned for GA |
| Encoding values in the pipeline builder | "The pipeline builder encodes what it sends and decodes what it reads" |
| An entry in `db.orm` for each variant, as SQL has (ADR 353) | Polymorphism. Adding one breaks nobody |
| Writes on polymorphic models through the base | Polymorphism, listed in the inventory's section 4 |
| Removing other published names | The project that reduces the public API |
| `whereUnique`, aggregates, `optionalFilters`, callback `orderBy`, dot paths in `upsert` | Can be added later without breaking anyone |

## Acceptance criteria

1. On a real server, with and without a collection validator, `upsert` stores what the table in section 1 says, for a plain update and each field operation. A match gives what `updateFirst` gives, also where it fails, such as on a stored `null`. `pull` is tested with a match document whose value is `null`, whose member is absent and whose member is a list. This includes an `update` field that `create` does not set.
2. A stored document that holds only the filter's fields is updated, not treated as new, whether or not the filter names `_id`. The reserved field is never stored or returned.
3. Four simultaneous upserts on one new key, by `_id`, by a uniquely indexed field, and by that field through `variant(...)`, all succeed and leave one document with the right count.
4. `db.runtime()` is not a promise, its type and value have no `close` or `prepare`, and each row of the error table has a test.
5. Type tests: `uri`, two connection settings at once, `dbName` alone and `mongoClient` without `dbName` do not compile; `mongo({ contract })` followed by `db.connect({ url })` does.
6. Type tests for ADR 265: a custom class keeps its methods after each keeping method; the declarations of a library with such a class compile in a consumer; a conditional between a filtered and an unfiltered collection refuses `deleteAll`; each of the seven writes is refused without `where`.
7. A registered custom class works at run time from `db.orm` and through a chain. A class for an unknown or unreachable model is refused.
8. `where({ homeAddress: 5 })` and a partial address do not compile. On a real server the value given to `create` finds the document it stored.
9. The upgrade instructions put first the changes that still compile: `upsert` stores different data, update counts include documents that did not change, and `await db.runtime()` no longer checks the connection, and the three cases section 8 lists. They say how to find the calls, and that documents stored earlier are not corrected.
10. Every break has an upgrade instruction and an API record. Middleware authors are told that most upserts are now a pipeline. The skill, the user promise, the package README and the examples use the new forms.
11. Two models in one collection are both reachable from `db.orm`, and each writes and reads its own fields. `db.mql.from` on that collection does not compile, with both names in the type error, and throws with both in the message; so do `from` inside `lookup` and `mongoQuery(...).from`. `defineContract` refuses `roots` in both forms, by the compiler and at run time, and names the model name for each. `mongo()` refuses an old `contract.json` whose root names a variant. With a contract typed as plain `MongoContract`, `from()` accepts any string and checks it when it runs.
12. `db.query(plan)` returns rows and `db.execute(plan)` statistics, as the first statement of a client that has not connected. A prepared handle given `db` fails with an error that names `db.runtime()`.
13. A `contract.json` with the old root names loads, and `db.orm` serves those names. The same contract built with old and with new root names has the same storage, profile and execution hashes. A migration emitted earlier applies unchanged.
14. An update that matches documents and changes none returns their number from `updateAndCount`, `db.execute(plan)`, and `execute` on a prepared handle, for typed and raw commands. An update with `upsert: true` returns 1 when it inserts. `db.query(plan)` returns both numbers.

## Constraints

- No change in `packages/1-framework`.
- Each slice updates the documents it makes out of date: the MongoDB Family document, the Runtime & Middleware Framework document, the glossary, and ADRs 174, 175, 201, 219, 238, 265, 318, 330 and 351.

## Assumptions

- **Riskiest: ADR 265's types work on MongoDB's contract types without slowing the type checker.** The collection slice starts with a trial that measures it on `examples/mongo-demo`.
- The pipeline can reproduce each update operator. A plain value and an increment were tried. The upsert slice tests the rest first.
