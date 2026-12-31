# The MongoDB client's API agrees with PostgreSQL's

Linear: [MongoDB GA: the client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f)

**What this decides now.** The pull request that adds this file builds section 1 only. The other sections are proposals for later pull requests, each of which changes the documents it names. Until then, the existing documents stand.

## Problem

A TypeScript developer who knows Prisma 8 on PostgreSQL, or an agent that has read its docs, writes the same thing for MongoDB and gets something else:

| They write | PostgreSQL | MongoDB in release 8.0.1 |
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

PostgreSQL's client is the reference. Where MongoDB differs, the reason comes from how MongoDB works, and is given here. What section 1 says about simultaneous calls is recorded in ADR 359. Sections 3 and 4 rest on this spec's reasons, because no decision record covers them. The others apply a record, named in each.

### 1. `upsert` inserts what `create` says

| | Stored |
| --- | --- |
| No document matches | the `create` values, the generated create values, and the equality values of the `where`, which MongoDB copies into a document it inserts. Nothing from `update` |
| A document matches | the document with `update` and the generated update values applied. Nothing from `create` |

In `create`, give each field that the `where` names a value that the `where` finds, so that the next call finds the stored document. Leave out only an `_id` that the contract or MongoDB generates, and only when the `where` fixes it: the document then gets that `_id`. MongoDB refuses another. Refusing a `create` that contradicts the filter is a slice of its own, for all four methods that can contradict a filter.

Prisma 6 and our SQL client also store `create` and not `update`, and the parameter is called `create`. Storing the values of the `where` is MongoDB's own addition, and stays. A `where` on a dot path, such as `address.city`, therefore starts an embedded document with one member if `create` leaves that field out; the documentation says to give the field in `create`. `upsert` finds its document by `where` and not by a unique key, because a MongoDB filter can both find the document and supply its values, and a collection need not have a unique index.

**The command.** MongoDB's update operators cannot leave a field out on insert: `$set: { lastLoginAt }` writes it either way. So `upsert` sends an update pipeline, which chooses per field, whenever `update` holds a field or an operation. An empty `update` keeps `$setOnInsert`, and gets no generated update values, as an empty update gets none elsewhere. Before this slice, `upsert-pipeline.ts` did this for generated fields only.

**Knowing that it is an insert.** While MongoDB inserts, the document holds only what MongoDB copies from the filter. `upsert-pipeline.ts` says how the pipeline uses that. A `where` that is one `_id` and nothing else, also as an `$in` with one value, is sent as it is when the model has another required field, because MongoDB settles a race only for a filter that is nothing but the unique key. Other filters that name `_id` get two conditions on a reserved field, whose name is under our own prefix. A contract that stores a field under it is refused, and a stored document that has it never matches, so no stored data can be overwritten.

**Simultaneous calls.** The ORM sends one command and never retries. MongoDB settles a race when the `where` is nothing but equality on the fields of the unique index that clashed, `_id` included, and `update` does not change them. For `_id` and an `update` that is not empty, this also takes a model with another required field, because otherwise the filter gets the reserved field. Every other duplicate-key error reaches the caller, who alone knows whether the document that another call inserted may be updated. The skill shows what an application does that has to look first: it calls `create` and reads the document when that fails.

This fixes [#30516](https://github.com/prisma/orm/issues/30516), except for a document that holds nothing but its `_id` where the model requires more. Such a document counts as new, in every `upsert` by `_id` alone whose `update` is not empty. Before, that happened only where `create` set a field with an update default. It is the price of leaving the filter as it is, so that MongoDB settles the race.

Without a unique index on the filter's fields, two simultaneous upserts can both insert. That is MongoDB's behaviour and does not change. The method's documentation says it.

**Field operations.** On a match, each gives what `updateFirst` gives. Before this slice, the pipeline form refused `pull` with a match document. It has to be translated, because `create` must set every required list, so nearly every such `upsert` would be refused. A shape that the pipeline cannot match as `$pull` does is refused: a value with a key that starts with `$`, a regular expression, a member named by a dot path, and a document in a list of JSON or BSON values, or of a custom codec. The server refuses what a custom codec encodes to a regular expression, and a whole item that it encodes to a document. Where the stored value is `null`, `inc`, `mul`, `push`, `addToSet`, `pull` and `pop` fail, as they do in `updateFirst`. Reading `null` as 0 or as an empty list could never be taken back after GA, while a failure can be loosened later, for both methods together. An integer past the 64-bit range must fail, as it does with `$inc`, and never be rounded. Dot paths stay refused as not supported yet; the message names the two ways out, which are to set the whole field or to use `updateFirst`.

Rejected: two commands, which are not atomic; documenting today's behaviour, because the names say otherwise; and a second attempt by the ORM after a duplicate-key error, which hides a round trip and takes the choice from the application.

### 2. A client owns its runtime

`db.runtime()` returns a `MongoClientRuntime` at once, and `db.connect()` resolves to one. It has `query` and `execute`, and no `close` or `prepare`, in its type or its value: `db.close()` and `db.prepare()` do those. The type is defined beside `MongoRuntime` and published where SQL publishes `ClientRuntime`: `@prisma/orm-mongo/family-runtime`, from the family package's `/runtime`. SQL's type leaves those methods out too, though its value still has them. SQL's also keeps `connection()`, so that code which receives only a runtime can open a transaction. MongoDB holds no connections; the transactions project adds `transaction(fn)` and `inTransaction()` to this type for the same purpose. `MongoRuntime` extends it. The removed project `orm-api-ga-questions` recorded that both changes should land before MongoDB is GA.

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
- **Writes.** Updates and creates through a variant take a field's input type, as `create` does. Today they take its output type (TML-2229), so a field whose two types differ cannot be written with the value `create` accepts.

- **A model with no fields** takes no key in `where`. Today it takes any key there, though its rows and writes already refuse one (TML-3573).

A contract loaded without naming its type gives rows whose values are `unknown`. PostgreSQL does the same, and `unknown` cannot be misused, so it stays (TML-2951).

The user promise calls querying type-safe, and narrowing any of these after GA would break code. Operators and callback filters belong to the project on typed filters.

### 7. A count is the documents that matched

This is a slice of its own, TML-4697. Until it lands, every count on MongoDB is the documents that an update changed, also in `db.execute(plan)`, which section 8 adds to the client.

```ts
const count = await db.orm.User.where({ id }).updateAndCount({ status: 'active' });
if (count === 0) throw new NotFound();
```

Today this throws for a user who exists and is already active, because MongoDB's client counts the documents it changed. PostgreSQL counts the rows that matched, our MySQL driver asks for the same, and Prisma 6 counted matched documents on MongoDB (read in its source). MongoDB reports both numbers, so how it works is no reason to differ, and the difference is silent.

So `updateAndCount`, `db.execute(plan)`, `runtime.execute(plan)` and `execute` on a prepared handle count the documents that matched. An update with `upsert: true` that inserts a document counts it as one, as PostgreSQL counts an inserted row; the number is `matchedCount` plus `upsertedCount`. Deletes are unchanged. `db.query(plan)` still returns every number MongoDB gives, `modifiedCount` included, for those who want to know what changed. The migration runner keeps its own reading of changed documents, because its question is whether an operation did anything.

This would reverse what TML-3169, the design page "Runtime and middleware", and the MongoDB Family and Runtime & Middleware Framework documents say, that each engine's own number is documented and not reconciled.

**One difference stays:** update callbacks return operations such as `inc` and `push` (ADR 180).

### 8. Names mean what they mean on PostgreSQL

A model `User` stored in the collection `users`:

```ts
await db.orm.User.where({ email }).first();              // the ORM, by model name
const plan = db.mql.from('users').match((f) => f.age.gte(18)).build(); // the builder, by collection name
await db.query(plan);                                    // runs a plan
```

Four slices build this section. The first is the names of the builder: `db.mql`, `db.query(plan)`, `db.execute(plan)`, and collection names in `from()` and `db.raw` (TML-4727). It leaves `db.orm` and every contract as they are. The second is `db.orm` by model name (#31633), stacked on the first and meant for the same release, because each breaks callers. The other two are refusing `roots` that an author sets (TML-4698), and the compile error for a shared collection (TML-4699).

We looked for a reason in how MongoDB works to differ, and found none. Mongoose also queries through the model and derives the collection's name from it. Collection names belong to the driver, and the builder keeps them.

- **`db.orm` holds one entry per root model, under the model's name.** A contract that names no `roots` gets them from its models, where it used to get them from its collections. Changing `@@map` no longer changes application code, and two models in one collection are both reachable (TML-4377). ADR 174 is corrected to say this. Both families write `roots`, but SQL keys it by table name and no SQL client reads it; ADR 174, the glossary and the Data Contract document say so too.
- **An author does not name `roots`** (TML-4698). Only a TypeScript contract can. Until then, `db.orm` serves those names. Then `defineContract` refuses the option and says what to use for each name, and `mongo()` refuses a `contract.json` in which a root names a variant, because `db.orm.<root>` covers every document of the base there. PostgreSQL has no such option. After GA it could not be removed, while it can be added back at any time. This reverses the part of ADR 174 that lets the author write the list.
- **`db.mql` builds a plan,** also on `mongoStatic(...)`, and takes the place of `db.query` there. It stands beside `db.sql`: both name the database's language. The function `mongoQuery` keeps its name, because migration files, which nobody rewrites, call it.
- **`from()` takes a collection name,** in `db.mql.from(...)` and inside `lookup(...)`, where it is what `$lookup` itself takes. `db.raw.collection(...)` does too, and accepts every collection of the contract. None of them reads `roots` any more. For a contract without its own `roots`, no such call changes, except on a collection that stores several root models. It also fits TML-2961, which wants the builder to read a collection's fields from storage.
- **`from()` on a collection that stores several root models is refused.** Until the slice of the builder's names, it silently took the fields of the model that `roots` named, which is the last one declared unless the author set `roots`. Nothing in the documents tells the models apart, so an argument that names one would give the others' documents the wrong type. The error is `ORM.OPERATION_UNSUPPORTED` with the names in its message. It points to the ORM and `db.raw`, to `rawAggregate`, `rawUpdateMany`, `deleteDocuments` and `rawCommand` in a migration, and to `.pipe(stage)` for a `lookup`. Accepting such a collection later breaks nobody. The slice of the builder's names refuses it when it runs, and TML-4699 in the compiler, too, with the models' names in the type error. A variant is not a root model, so `from()` on a polymorphic collection gives the base model's fields, as today; if TML-2961 wants more there, it has to change it before GA. For a contract typed as plain `MongoContract`, `from()` takes any string, as today, and checks it when it runs.
- **`db.query(plan)` and `db.execute(plan)` run a plan,** with the types and results of the runtime's methods, and connect as section 2 says. A prepared handle still runs on `db.runtime()`, as on PostgreSQL: ADR 318 keeps the client from being a target in every family. Its stated reason, that the client has no `query(plan)`, goes; the other one stands. Passing `db` now compiles, as it does on PostgreSQL, and the error when it runs says to pass `db.runtime()`.

`roots` is in no hash, and a file with the old names still loads. An application that emits its contract meets the new names in `db.orm` when it next emits; one that passes a contract written in TypeScript to `mongo()` meets them when it upgrades the package. Usually `db.orm.users` then stops compiling. The builder's names have upgrade instructions of their own, and change with the package. Those of `db.orm` say what holds between the upgrade and the next emit: an emitted `contract.json` still loads and keeps the old names in `db.orm`. Both put first the cases that still compile and mean something else:

- A model has the name of another model's collection, such as a model `users` beside a model `Person` stored in `users`. `db.orm.users` is then the other model.
- A contract names its own `roots`, and one of those names is another model's collection. `db.raw.collection(...)`, `mongoQuery(...).from(...)` and `from(...)` inside `lookup` then use that collection, also to update and delete. Where the root named a variant under its base's collection name, the collection stays the same and the fields become the base's.
- Code reads the keys of `contract.roots` or `db.orm` as collection names.

They also say that running an old `migration.ts` again throws where it uses an author's root name or a collection with several root models, and that `from()` no longer reaches a variant through a root. Applying a migration uses its recorded operations, which do not change.

Rejected: collection names in the ORM with a separate fix for TML-4377, because application code would still depend on `@@map`; `db.orm` built from the models with `roots` left as it is, because an old file does not show whether the author named its `roots`, so those names could not be kept; and keeping `db.query` as the builder, because one name would then mean "build" on one database and "run" on the others.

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

1. On a real server, with and without a collection validator, `upsert` stores what the table in section 1 says, for a plain update and each field operation. A match gives what `updateFirst` gives, also where it fails, such as on a stored `null`, or the operation is refused. `pull` is tested with a match document whose value is `null`, whose member is absent and whose member is a list. This includes an `update` field that `create` does not set.
2. A stored document that holds only the filter's fields is updated, not treated as new. The one exception is a document with nothing but its `_id`, for a filter that is one `_id` and nothing else, an `update` that is not empty and a model with another required field. The reserved field is never stored or returned, and a document in which another tool stored it keeps its data.
3. Four simultaneous upserts on one new key, by `_id` of a model with another required field and by a uniquely indexed field, all succeed and leave one document with the right count. With a further condition and through `variant(...)`, a refused call gives its caller error 11000 after one command, and calling again gives the right count.
4. `db.runtime()` is not a promise, its type and value have no `close` or `prepare`, and each row of the error table has a test.
5. Type tests: `uri`, two connection settings at once, `dbName` alone and `mongoClient` without `dbName` do not compile; `mongo({ contract })` followed by `db.connect({ url })` does.
6. Type tests for ADR 265: a custom class keeps its methods after each keeping method; the declarations of a library with such a class compile in a consumer; a conditional between a filtered and an unfiltered collection refuses `deleteAll`; each of the seven writes is refused without `where`.
7. A registered custom class works at run time from `db.orm` and through a chain. A class for an unknown or unreachable model is refused.
8. `where({ homeAddress: 5 })` and a partial address do not compile. On a real server the value given to `create` finds the document it stored.
9. The upgrade instructions of each slice put first the changes that still compile: `upsert` stores different data, the three cases section 8 lists, `await db.runtime()` no longer checks the connection, and, with TML-4697, update counts include documents that did not change. They say how to find the calls, and that documents stored earlier are not corrected.
10. Every break has an upgrade instruction and an API record. Middleware authors are told that most upserts are now a pipeline. The skill, the user promise, the package README and the examples use the new forms.
11. Two models in one collection are both reachable from `db.orm`, and each writes and reads its own fields. `db.mql.from` on that collection throws with both names in the message; so do `from` inside `lookup` and `mongoQuery(...).from`. With TML-4699, it does not compile either, with both names in the type error. A contract with its own `roots` uses collection names in `db.mql`, `lookup` and `db.raw`, and keeps its names in `db.orm` until TML-4698. From then on, `defineContract` refuses `roots`, and `mongo()` a `contract.json` whose root names a variant. With a contract typed as plain `MongoContract`, `from()` accepts any string and checks it when it runs.
12. `db.query(plan)` returns rows and `db.execute(plan)` statistics, as the first statement of a client that has not connected. A prepared handle given `db` fails with an error that names `db.runtime()`.
13. A `contract.json` with the old root names loads, and `db.orm` serves those names. The same contract built with old and with new root names has the same storage, profile and execution hashes. A migration emitted earlier applies unchanged.
14. With TML-4697, an update that matches documents and changes none returns their number from `updateAndCount`, `db.execute(plan)`, and `execute` on a prepared handle, for typed and raw commands. An update with `upsert: true` returns 1 when it inserts. `db.query(plan)` returns both numbers.

## Constraints

- No change in `packages/1-framework`.
- Each slice updates the documents it makes out of date: the MongoDB Family document, the Runtime & Middleware Framework document, the glossary, and ADRs 174, 175, 201, 219, 238, 265, 318, 330 and 351.

## Assumptions

- **Riskiest: ADR 265's types work on MongoDB's contract types without slowing the type checker.** The collection slice starts with a trial that measures it on `examples/mongo-demo`.
- The pipeline can reproduce each update operator. A plain value and an increment were tried. The upsert slice tests the rest first.
