---
type: Research
title: "Querying, against Prisma 6 and the PostgreSQL client"
description: "What the MongoDB client offers and gets wrong, polymorphism and transactions."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T06:50:00Z" }
stale_after: "2027-01-07"
---

# MongoDB querying: what the client offers, against Prisma 6 and the PostgreSQL client

Part of the inventory for MongoDB general availability. Written 2026-12-24 against main `a992a9c81c`. It states facts and does not decide scope.

## How this was checked

- **Run** means I ran it on 2026-12-24 against a real MongoDB 8.2.6 replica set with the built packages of the `release-8-ga` workspace (commit `a529f4aa2d`). Between that commit and main the query code differs only in how an include is named inside the pipeline. The scripts are `wip/drive/mongodb-ga/scratch/probe.mjs`, `probe2.mjs` and `types.ts` (type checks); `run.sh` starts the server and needs an empty `db` folder beside it. The contract in the scripts was built in TypeScript, and the collections had no validator unless the text says so.
- **Read** means settled from the source or a test, not run.
- What Prisma 6 offered comes from its own tests, as listed in `test/integration/test/ports/`, and from my knowledge of Prisma 6. I did not run Prisma 6.
- "Breaking" means that fixing it after GA would break code that compiles, or change documented behaviour. `docs/oss/versioning.md` allows a bug fix within 8.x, but a new refusal, a narrower type or changed documented behaviour is not safe to count as one.
- Short paths: `orm/` is `packages/2-mongo-family/5-query-builders/orm/src/`, `builder/` is `packages/2-mongo-family/5-query-builders/query-builder/src/`, `runtime/` is `packages/2-mongo-family/7-runtime/src/`, `facade/` is `packages/3-targets/mongo/9-facade/src/`.

## Summary

- Silent wrong data or lost data: 10 items. Nine were run; one follows from the source.
- Public API shapes to settle before GA because changing them later breaks users: 12 items.
- Most missing features, transactions included, can be added later without breaking anyone (section 3).
- Polymorphism is not at the level PostgreSQL reached: of the ten behaviours in section 4, only delete works as it does there with no exception.
- There is no transaction support. A written design exists and an open ticket holds it. The five cancelled tickets were automatic duplicates, and no reason was recorded.
- Ported Prisma tests: 85 pass and 2 are marked failing. None is skipped in code. 117 MongoDB-only query and write tests have not been looked at.

## 1. Silent wrong data or lost data

### 1.1 Two operations of the same kind on one field: only the last is sent

`updateFirst((u) => [u.tags.push('a'), u.tags.push('b')])` stores only `b`, and `[u.n.inc(1), u.n.inc(2)]` adds 2, not 3. No error. Different operators on one field (`push` and `pull`) do fail, with the server's conflict error 40.

- State: confirmed, run. `compileFieldOperations` in `orm/field-accessor.ts` overwrites the earlier entry. The pipeline builder already refuses the same thing (`foldUpdateOps` in `builder/update-ops.ts`, "Update spec collision").
- `docs/reference/mongodb-user-promise.md` says one update takes one operation per field, in a code comment. The skill does not say it. I found no ticket.
- Breaking: yes, if the fix is a refusal. Combining pushes into `$each` and adding increments would not break.
- Size: one pull request.

### 1.2 The pipeline builder does not encode values, so an `ObjectId` given as text never matches

The ORM reads and accepts an `ObjectId` as a hex string. The builder sends the string as it is. With `const x = await db.orm.docs.create(...)`:

- `.match((f) => f._id.eq(x._id))` returns nothing.
- `.match((f) => f._id.ne(x._id)).updateMany(...)` changed every document, including the one it was meant to leave out. The same filter with `deleteMany` would delete it.
- `.insertOne({ taskId: hexString })` stores a string where the contract says `ObjectId`. A collection validator would refuse it; a contract read from a Prisma 6 schema has no validator.

- State: confirmed, run. `operandValue` in `builder/field-accessor.ts` passes the value through, and `insertOne` takes `Record<string, MongoValue>`. The decision record "MongoDB prepared statements" states that the builder never encodes literals, as a fact it left unchanged.
- The skill's own examples write `.match((f) => f.authorId.eq(authorId))` and never say that `authorId` must be an `ObjectId` instance.
- Breaking: yes. Values would be sent differently, and typing the operands by field would refuse code that compiles. Today `eq` accepts any BSON value on any field.
- Related: `MongoFieldFilter.of('taskId', '$not', { $eq: hex })` in the ORM is not encoded either (run: it returned the document it should have excluded). `where` encodes only comparisons and `$in`/`$nin` on scalar fields. `.not()` on a filter is encoded, by reading. TML-2444, which says the ORM's `where()` encodes nothing, is fixed for the normal cases and should be narrowed or closed.
- Size: several pull requests.

### 1.3 The builder treats `undefined` as `null`

`.match((f) => f.taskId.eq(undefined))` matches documents where the field is null or missing, so a lost value widens a read, an update or a delete.

- State: confirmed, run. TML-4241, whose text says it must be done before GA. The ORM already refuses it, by the decision that a filter value that is undefined is refused.
- Breaking: yes, a new refusal.
- Size: one pull request.

### 1.4 `upsert` stores the `update` values when it inserts

`upsert({ create: { severity: 's' }, update: { severity: 'z' } })` with no matching document inserts `z`. PostgreSQL's client and Prisma 6 insert the `create` values. With `update: (u) => [u.count.inc(1)]` and `create: { count: 0 }`, a new document gets 1, by reading.

- State: confirmed, run. It is deliberate and documented on the method (`orm/collection.ts`, doc comment of `upsert`), but not in the skill or the user promise. I found no decision record for it.
- An exception already exists: a field with an update default such as `temporal.UpdatedAt` keeps the `create` value, through an update pipeline (`orm/upsert-pipeline.ts`). That pipeline could carry the ordinary case too.
- Breaking: yes, documented behaviour and stored data.
- Size: one pull request, after a decision.

### 1.5 `upsert` can treat an existing document as new

When `create` sets a field that has an update default, and the matched document holds nothing but the filter's fields, it gets the `create` values instead of the update.

- State: read only. GitHub issue 30516, open; pull request 31443 from a contributor would only document it.
- Breaking: no. Size: one pull request.

### 1.6 A variant's fields come back undecoded through the base model

For a `Bug` variant with `reviewerId ObjectId` and `note String?`, `db.orm.tasks.all()` returns `reviewerId` as an `ObjectId` instance and leaves `note` undefined, while the types say `string` and `string | null`. An include of a relation to `Task` does the same. `variant('bug')` decodes correctly.

- State: confirmed, run. GitHub issue 30471, open, covers the base read. It does not mention includes, which have the same defect (`includeShape` in `orm/compile.ts` uses the base model only).
- Breaking: the returned values change to what the types say. It counts as a bug fix, but code that calls `.toHexString()` through a cast would break, so it is better done before GA.
- Size: one pull request.

### 1.7 Pipeline results are not decoded after most stages

After `group`, `lookup`, `unwind`, `replaceRoot`, `facet` and others, `ObjectId`, dates and decimals come back as raw driver values while the TypeScript type says they are decoded.

- State: confirmed, run for `group` and `lookup`; the rest by reading `builder/pipeline-result-shape.ts`, which knows only `match`, `sort`, `limit`, `skip`, `sample`, `vectorSearch`, `project` and `addFields`. TML-4104, which recommends starting with `$lookup`.
- After a `lookup` even the source document's own `_id` is raw.
- Breaking: yes in practice, since users will have worked around the raw values. Size: several.

### 1.8 A one-to-one `include` can return the same document twice and break `limit`

If two profiles point at one owner, `db.orm.owners.include('profile').all()` returns that owner twice, once with each profile. `limit(2)` then returned the same owner twice and left out the next owner.

- State: confirmed, run. A to-one include compiles to `$lookup` and `$unwind` before `$sort`, `$skip` and `$limit` (`orm/compile.ts`). Nothing in the database prevents two matches unless the foreign field has a unique index, and I found no check that asks for one.
- Breaking: no, a bug fix. Size: one pull request.

### 1.9 `include` joins documents that have no key to each other

An owner with no `email`, included through `pets` on `email` = `ownerEmail`, got every pet that has no `ownerEmail`. MongoDB's `$lookup` treats a missing key as null and matches null with null or missing. In SQL null never matches.

- State: confirmed, run. No condition on null is added in `orm/compile.ts`. It needs a relation whose referenced field may be null, so relations to `_id` are safe.
- Breaking: no, a bug fix. Size: one pull request, together with 1.8.

### 1.10 A contract without validators lets the ORM store damaged variant documents

See section 4. With no validator, `db.orm.tasks.create({ title, type: 'nonsense' })` and an update of the discriminator are stored. With the contract's validator the server refuses both (run, both ways).

- Breaking: yes, the fix is a refusal in the types and at run time.

Not counted above, documented on the methods: `updateAll` and `deleteAll` are two or three commands. `updateAll` reads the ids, updates by the filter, then reads by id, so a document that starts matching in between is changed but not returned. `deleteAll` reads and then deletes, so one can be deleted and not returned. PostgreSQL uses one statement. GitHub issue 30517 (`create()` returns a null `_id` with the driver option `forceServerObjectId`) is also open; not verified by me.

## 2. Public API shapes that differ from PostgreSQL's

The decision record "Shared ORM Collection interface" says both ORMs share one chaining API, and its example for MongoDB uses `where((task) => task.assigneeId.eq('u1'))`, `orderBy([(task) => task.createdAt.desc()])`, a refinable `include` and custom collection classes. None of these exists on MongoDB. So the items marked "not aligned" below are unfinished, not different on purpose. That record leaves open the exact set of shared operators, ordering by relations, and how deep an include may be refined.

| # | Shape | MongoDB today | PostgreSQL | On purpose? | Would changing it after GA break users? |
| --- | --- | --- | --- | --- | --- |
| 1 | Root names | `db.orm.users`: the collection name in an authored contract (`roots` in the contract) | `db.orm.public.User`: the model name | Partly. "Aggregate roots and relation strategies" lets the contract choose the name. "Always-qualified builder surface" says one-namespace databases are flat, but also says MongoDB is keyed by model name, which the code contradicts | Yes: every query, `db.query.from('users')`, `db.raw.collection('users')`, and `roots` in `contract.json` |
| 2 | `db.query` | The pipeline builder: `db.query.from(...)` | Runs a plan: `db.query(plan)`; the builder is `db.sql` | No decision found | Renaming the builder breaks. Making `db.query` also callable with a plan would not |
| 3 | Running a plan | `(await db.runtime()).query(plan)`; the client has no `query(plan)` or `execute(plan)` | `db.query(plan)`, `db.execute(plan)` | No decision found | Adding `db.execute(plan)` is safe |
| 4 | `runtime()` | Returns a promise. The runtime it gives has `prepare` and `close` | Returns the runtime directly, with a type that has no `close` or `prepare` | The promise is explained in code only: it connects first | Yes: code that calls `.then`, `.close()` or `.prepare()` on it |
| 5 | Writes without a filter | Compile, then throw `ORM.WHERE_MISSING` when run | Do not compile | Not aligned. "A collection keeps its class through the chain" says aligning MongoDB is a later decision | Yes: code that compiles would stop compiling |
| 6 | The collection type | `MongoCollection<Contract, Model, Includes, Variant, Selected>`, an interface; each method returns the base type | `Collection`, a class to extend; each method keeps the caller's type | Not aligned. TML-3427 and PRS-153 | Yes for anyone who names the type, or `MongoIncludeSpec`, whose values can only be `true` |
| 7 | Filters on an embedded document or a union | Typed `unknown`: `where({ homeAddress: 5 })` compiles (type check run) | Typed | Not aligned | Yes, narrowing the type |
| 8 | Update callback | Returns a list of operations: `(u) => [u.n.inc(1)]` | Returns values: `(p, { fns }) => ({ ... })` | Yes, "Dot-path field accessor". TML-2261 asked for the MongoDB form on SQL, before PostgreSQL shipped its own | Replacing it breaks; accepting both would not |
| 9 | The count a write returns | Documents modified: setting `n: 1` on two documents where one already has 1 returned 1 (run) | Rows matched | Yes, by the MongoDB Family subsystem doc ("engine semantics"); not in the skill, where a user coming from PostgreSQL would look | Yes, behaviour. It applies to `updateAndCount`, `execute` and prepared statements |
| 10 | `upsert` | Needs a `where`, and `update` wins on insert (1.4) | Takes no `where`; finds the row by a unique key | Not found | Adding the PostgreSQL form is safe; changing which value wins is not |
| 11 | Operator names and where they live | `MongoFieldFilter.neq` and `nin` from `@prisma/orm-mongo/query-ast/execution`; the builder says `ne` and `nin` | `neq` and `notIn`; `all`, `and`, `or`, `not` from `/orm-client`. On MongoDB `all` is in `/orm` | No decision found | Yes once GA: the query syntax tree classes are public because they are the only way to write a rich filter. Adding better names is safe, removing these is not |
| 12 | Polymorphic create and update through the base | Accepted | Refused | See section 4 | Yes |

Differences that are safe to leave or add to: `orderBy({ createdAt: -1 })` (callbacks can be added beside it), `first()` without a filter, `include(name)` (a second argument can be added). The builder names stored names (`_id`) and the ORM names fields (`id`); the skill explains this as deliberate, because the builder works on stored documents. `limit(0)` throws, which "MongoDB prepared statements" explains: MongoDB refuses `$limit: 0`.

The narrower gaps in types: updates and variant creates use a field's output type instead of its input type (a TODO in `orm/types.ts`), so a field whose two types differ is typed wrongly. Read only. GitHub issue 30513 says that with a contract built in TypeScript every field of an object `where` is typed `undefined`; I did not check whether it is fixed.

## 3. Feature by feature

"Later" says whether the feature can be added after GA without breaking anyone.

### 3.1 What the PostgreSQL GA plan required

| Feature | MongoDB | State and evidence | Later | Size |
| --- | --- | --- | --- | --- |
| Transactions with options | Missing | Read. See section 5. Prisma 6 had them on a replica set | Yes | Needs a design, then several |
| Nested transactions | Missing. MongoDB has no savepoints, so the PostgreSQL design cannot be copied | Read. "A nested transaction is a savepoint" lists MongoDB as having no transactions | Yes | Decide only |
| Nested writes (`create`, `connect`, `disconnect`) | Missing | Read. TML-4186. Prisma 6 had them. They need transactions to be atomic | Yes | Needs a design |
| Expressions in updates | Partly: `set`, `unset`, `inc`, `mul`, `push`, `pull`, `addToSet`, `pop` in the ORM. Computing from another field needs the builder's pipeline update (`f.stage.set`) | Read, `orm/field-accessor.ts`. More than Prisma 6 had for lists | Yes | One |
| `whereUnique` | Missing; also no `first({ id })` | Read. TML-4100 has the design. The index names it needs exist | Yes | One |
| Collection classes | Missing: `mongo()` has no `collections` option | Read. PRS-153 is marked in progress, but its pull request (prisma/prisma-next 936) is closed | The option can be added; the type it needs is shape 6 | Several |
| Query fragments | Only `with(fn)`. No `db.fragment`, `.fragment`, `optionalFilters` or `orderByField` | Read. "Query fragments are functions" says MongoDB has none | Yes | One or two |
| Variants | Partly | Section 4 | No | Several |
| Cache middleware | Can be registered, caches nothing | Read. TML-4213: reads take no annotation, and the MongoDB ORM reports no ORM-call activity (no `MetaBuilder` or activity source under `packages/2-mongo-family`). The cache package is GA and its README says it serves both families | Yes | One or two |
| Callback filters | Missing in the ORM, present in the builder | Read. TML-4214. That ticket says a dot path has no supported form, but `MongoFieldFilter.eq('address.city', …)` works and is tested (`orm/test/integration/value-objects.test.ts`) | Yes, beside the object form | Needs a small design for operators |
| Refining an include | Missing: no filter, order, limit, nested include, count or `combine` | Read, `orm/collection.ts` | Yes at the call; see shape 6 for the type | Several |
| Cursor pagination | Missing in the ORM. Workaround: a range filter with `orderBy` | Read | Yes | One |

Others the PostgreSQL client has: `aggregate`, `groupBy`, `having` and `distinct` (missing; use the pipeline builder; "Shared ORM Collection interface" leaves open whether they belong on the shared interface), relation filters `some`, `every`, `none` (missing), ordering by a relation or a count (missing, open question in the same record), `db.toSql` (nothing equivalent to print a pipeline), row locks (not applicable). Prepared statements exist on both.

### 3.2 What Prisma 6 offered MongoDB users

| Prisma 6 | Prisma 8 on MongoDB | Later |
| --- | --- | --- |
| Many-to-many relations stored as id lists (`tagIDs` with `@relation(fields: [tagIDs], …)`) | Refused when the schema is read: `PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED`. The user must remove the relation from the schema and keep the id list. Read, `contract-prisma6/src/interpreter.ts`. Prisma 6 has no other way to write many-to-many on MongoDB without a model in between, so this touches the upgrade bar. The include compiler already treats that cardinality as a list, but the contract cannot hold it. "Aggregate roots and relation strategies" says it is not designed yet | Yes. Needs a design |
| `$transaction`, interactive and as a list | Missing. The list form is not planned on PostgreSQL either | Yes |
| `findRaw`, `aggregateRaw`, `$runCommandRaw` | `db.raw.collection('users')` has `aggregate`, inserts, updates, deletes and find-and-modify. No find with options, no `count`, `distinct` or `bulkWrite`, and no way to send an arbitrary database command. Results are raw driver values. `db.query.rawCommand` cannot declare its row type (TML-2249) | Yes |
| `contains`, `startsWith`, `endsWith`, `mode: 'insensitive'` | No operator. `where(MongoFieldFilter.of('title', '$regex', '^ta'))` works (run) and is undocumented. The user must escape the text | Yes |
| `in`, `notIn`, ranges, `AND`, `OR`, `NOT` | Present through filter classes, documented. Field names are unchecked strings | Yes, better forms can be added |
| `has` | `where({ tags: 'a' })`, documented | – |
| `hasEvery`, `hasSome`, `isEmpty` | `hasSome` is `MongoFieldFilter.in`, `isEmpty` is `where({ tags: [] })`, `hasEvery` is chained `where`. By reading; undocumented | Yes |
| `isSet` | `MongoExistsExpr.exists(...)`, exported, undocumented | Yes |
| Composite filters `is`, `isNot` | A dot path for one field, or whole-document equality, documented | Yes |
| Composite list filters `some`, `every`, `none` | Only by hand with `MongoFieldFilter.of(path, '$elemMatch', …)`, whose values are not encoded (1.2) | Yes |
| Relation filters | Missing. Workaround: `lookup` and `match` in the builder | Yes |
| Comparing two fields | `MongoExprFilter`, translated to stored names; mentioned in the skill without an example | Yes |
| Select inside a composite type or a relation | Missing: `select` takes top-level fields only | Yes |
| Composite writes `set`, `unset`, `push`, partial `update` | Present: `(u) => [u('address.city').set('Paris')]`. The port records say partial update does not exist; that is out of date | – |
| Composite list `updateMany`, `deleteMany` with a filter | `pull` covers deleting by equality. Updating matching elements is missing, no array filters | Yes |
| `increment`, `multiply`; `decrement`, `divide` | `inc`, `mul`; the other two are `inc(-n)` and `mul(1 / n)` | – |
| `count`, `aggregate`, `groupBy`, `distinct` | Builder only, or `(await …all()).length` | Yes |
| Order by a relation or a list's length | Missing | Yes |
| `cursor`, negative `take` | Missing. PostgreSQL has `cursor` and refuses negative limits | Yes |
| Referential actions done by the client | Missing, stated in the user promise. "Prisma 8 has no relationMode prisma" declines the client-side emulation, and tells users to rely on foreign keys, which MongoDB does not have | Yes |
| `$extends`, `$on`, `omit`, fluent relations, `Prisma.skip`, P-codes | Declined on every database, each with its own decision record | – |
| Middleware | Present: `mongo({ middleware })`, with `beforeEncode`, `intercept`, `onRow` and activity events. No `beforeCompile`, so middleware cannot rewrite a query before it is lowered | Yes |

### 3.3 Present but undocumented or wrongly documented

- `db.raw` on MongoDB: one sentence in the user promise, no example anywhere in the skill's MongoDB guide, which mentions it only for prepared statements.
- Builder stages the guide never names: `facet`, `bucket`, `unionWith`, `graphLookup`, `setWindowFields`, `densify`, `fill`, `redact`, `merge`, `out`, `pipe`, `count`, `sortByCount`. `count('n')` is the direct answer to "how do I count".
- Builder and ORM differences a user meets with no warning: 1.2, 1.3, 1.7.
- The skill's gap list has no entry for nested writes, `whereUnique`, collection classes, fragments, relation filters, cursors, `distinct`, the cache, or many-to-many. It lists transactions, aggregates and filter helpers.
- `orm/README.md` still names a `findMany` that does not exist.

### 3.4 Performance, for the record

An include runs its `$lookup` before `$sort`, `$skip` and `$limit`, so `include('author').limit(10)` joins every matching document first unless the server reorders the stages. `orm/test/compile.test.ts` fixes that order in a test. Not measured. Changing it is not breaking.

## 4. Polymorphism as a whole feature

PostgreSQL's was made ready in pull requests 31516, 31520, 31521, 31541, 31552, 31553, 31555 and 31573. TML-4108 asked whether polymorphism is GA and for which databases. MongoDB stores all variants in the base model's collection; a variant with its own collection is refused, so the PostgreSQL work on separate tables does not apply.

| Behaviour | PostgreSQL | MongoDB | State | Breaking to fix |
| --- | --- | --- | --- | --- |
| Create through the base | Refused by types and with `ORM.VARIANT_REQUIRED` | `tasks.create({ title, type: 'bug' })` compiles, with any text as `type`. Without a validator it stores a bug with no severity, or a `type` no variant declares. With the contract's validator the server refuses both, as error 121 with no field named. A variant's own field throws `ORM.FIELD_UNKNOWN` | Run, both ways; types run | Yes |
| Create through `variant()` | Complete, checked at run time (`ORM.FIELD_REQUIRED`) | Works, and the types require the variant's fields. From JavaScript a missing required field is stored unless a validator refuses it. A different `type` in the data is ignored without an error | Run | The run-time check is a new refusal |
| Read through the base | Union of variants, decoded | Union in the types, and checking `type` narrows it. The variant's own fields are undecoded (1.6) | Run | See 1.6 |
| Read through `variant()` | Row narrowed | Correct rows, decoded. The type stays the union, so `bug.severity` does not compile until the code checks `type`. The row `create` returns has the same problem. TML-3235 | Run | Mostly safe: the type becomes narrower |
| Filter, select, order on a variant's own field | Works | Works at run time after `variant()`. Does not compile: `where({ severity })`, `select('severity')` and `orderBy({ severity: 1 })` are type errors. No ticket found | Run | No |
| Update | Own fields work; setting the discriminator is `ORM.FIELD_IMMUTABLE` | Own fields work in the object and callback forms. Setting the discriminator compiles and runs, through the base and through `variant('bug')`. Without a validator, a bug became a feature that kept `severity` in storage and had no `priority`. With one, the server refused it | Run | Yes |
| Delete | Whole row; a variant is not a filter | Whole document; a variant is not a filter, and `.where(all())` after it means every document of the variant | Read, tested in `polymorphism.test.ts` | – |
| Upsert | Through the variant only; a key held by another variant throws `ORM.VARIANT_KEY_CONFLICT` | Works through the variant and through the base. When a feature holds the key, `variant('bug').upsert` either fails with the driver's duplicate-key error 11000, or, with no unique index, inserts a second document with that key | Run, both ways | Yes |
| Include | A variant's own relations work; a relation to a polymorphic model gives the union | A variant's own relations cannot be included after `variant()`: neither the types nor `include` look at the variant. An included polymorphic document has only the base's fields in its type and undecoded variant fields | Undecoded and types run; own relations read | No, apart from 1.6 |
| The variant as a collection | `db.orm.public.Bug` | Does not exist; "A variant model's collection is its base narrowed to the variant" states this applies to SQL only | Read | No, new roots. They must not clash with the names in shape 1 |

Also:

- The contract accepts a variant field with the same name as a base field and a different type (GitHub issue 30472), or the same name as a base relation (TML-4288). Refusing them after GA breaks a contract that was accepted. Not verified by me; the contract agent should confirm.
- `variant('bug')` compares the discriminator as plain text instead of through its codec (TML-3732). Nothing goes wrong today, because the only text type stores the value unchanged. Read.
- An update through the base does not apply the update defaults of the variant's own fields, such as a `temporal.UpdatedAt` that only the variant declares: `#appliedDefaults` in `orm/collection.ts` leaves out defaults of fields the current model does not store. Read, not run.
- The integration tests for variants cast their input with `as never`, so they do not cover the types.

Size: about as many pull requests as the client half on PostgreSQL, without the separate-table work.

## 5. Transactions

### Why the tickets were cancelled, and what exists

- TML-3757, 3758, 3759, 3760 and 3764 were all created by the Prisma Asks system from one GitHub request, issue 30765, which is still open. They hold the same text four times plus a summary. Will moved the first four from Triage to Canceled on 2026-10-27 within four seconds, and the fifth on 2026-10-29. There is no comment and no reason on any of them. They repeat tickets that already existed, which is the likely reason; that is my inference.
- The live ticket is TML-2875, "MongoDB transactions: decide the design and add session support to the driver", in Backlog, assigned to Alexey Orlenko, in the project "SQLite & MongoDB transactions". A comment on it holds the design: requirements, acceptance criteria and four open questions. TML-2313 covers a local replica set for development, and TML-2975 the upgrade skill.
- The design came from `projects/sqlite-mongo-transactions/spec.md`, still readable in commit `0442600050`. The folder was removed before 8.0. The SQLite half shipped as TML-2843.
- No code exists. No session appears in the driver, and I found no branch on GitHub for it. `runtime/mongo-runtime.ts` has a comment where the transaction scope would go. The only comment on the issue is from a contributor, who suggests the driver's own session with a `mongoClient` you pass in; ORM calls then stay outside the transaction.

### What the design has to handle beyond the written spec

PostgreSQL's `db.transaction()` used to resolve although the database had rolled back, when the callback caught the error of a failed statement (pull request 31592). I ran the same case on MongoDB with the plain driver:

- **A caught duplicate-key error ends the transaction, as on PostgreSQL.** The server aborts it at once. The next statement fails with error 251, `NoSuchTransaction`. If there is no next statement, `commitTransaction()` fails with the same error. So an explicit commit already rejects, and the PostgreSQL defect does not repeat, provided the client passes that rejection on. Nothing was stored.
- **The driver's own `withTransaction` is a trap here.** That commit error carries the label `TransientTransactionError`, so `session.withTransaction(...)` runs the callback again. The callback catches the same error again and it repeats; I stopped it after five runs. The driver gives up only after its time limit, 120 seconds by default as far as I know. The spec's default choice, an explicit begin and commit, avoids it. A design that uses `withTransaction`, or adds its own retry, must remember that a statement failed and refuse to retry.
- **The error must say what happened.** PostgreSQL rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED` with the failed statement's error as the inner cause. On MongoDB the server's text is only "Transaction has been aborted", so the runtime must keep the first failure itself.
- **PostgreSQL's advice does not work.** It tells users to put a statement that may fail in a nested transaction. MongoDB has no savepoints. The only answers are to check first, or to use an upsert.
- **Write conflicts are normal on MongoDB.** Two transactions that update one document do not wait: the second fails at once with error 112, `WriteConflict`, labelled `TransientTransactionError` (run). MongoDB expects the whole transaction to be retried. The spec leaves retries out, so the design should at least say how a user recognises such an error. Prisma 6 left the retry to the user as well.
- **An unknown commit result.** A network failure during commit carries the label `UnknownTransactionCommitResult`; the commit may be sent again, the callback may not. Not run.
- **ORM methods that send several commands** (`updateAll`, `deleteAll`) would become atomic inside a transaction with no other change.
- **Standalone server.** The spec already requires a clear error and never running without a transaction. Not run.
- **Parallel statements** on one session worked in a small test, but MongoDB documents them as unsupported in a transaction. The runtime should refuse or queue them.
- **Middleware.** Events that wait for the end of a transaction currently fire right after each statement on MongoDB (`runtime/mongo-middleware.ts`), and the cache must be bypassed inside one.

Adding `db.transaction` later breaks nobody. It is still an upgrade gap, since Prisma 6 users have it, and nested writes depend on it.

## 6. Tests ported from Prisma

Under `test/integration/test/ports/`, 26 test files run on MongoDB.

| | Count | How counted |
| --- | --- | --- |
| Ported and passing | 85 | `it(` and `test(` in the files that use the MongoDB harness: 78 for composite types, 3 for `$` in text, 2 for `aggregateRaw`, 1 for default selection, 1 for malformed ids. Not run by me; CI runs them |
| Marked failing (`it.fails`) | 2 | An enum value the contract does not know is returned instead of refused (`enum_type.test.ts`), and the same subject in `enums.test.ts`, where the validator refuses the test's own setup |
| Skipped in code | 0 | No `skip` or `todo` in these files |

Among the source tests that are for MongoDB only, by the checklists:

| Checklist | Passing | Marked failing | Judged not portable | Not looked at |
| --- | --- | --- | --- | --- |
| Client functional tests | 61 | 22 | 98 | 0 |
| Engine query tests | 0 | 1 | 81 | 29 |
| Engine write tests | 0 | 0 | 0 | 73 |
| Engine regression and raw tests | 0 | 0 | 0 | 14 |
| Legacy client tests | 0 | 0 | 0 | 1 |

- The passing totals differ (61 against 85) because one source test can have several forms in our files, and some shared tests are counted only in the files.
- **The records are out of date.** The checklist marks 22 client tests as failing, and the test files mark none of the composite ones. `prisma/failing.md` still lists two composite `unset` tests that now run as ordinary tests.
- At least three "not portable" reasons no longer hold: partial updates of a composite type work through a dot path; `isSet` can be written with `MongoExistsExpr`; and value objects that contain themselves have their own tests under `test/integration/test/mongo/recursive-value-objects`.
- Another 156 MongoDB-only tests (137 for the schema engine and 19 for `migrate` and the command line, none looked at) belong to the migrations part; they are not in the table.
- Tests that upstream runs on every database were ported to PostgreSQL only, with few exceptions. So no ported test covers ordinary MongoDB reads, writes, filters, ordering or paging. The repository's own tests do, in `packages/2-mongo-family/5-query-builders/orm/test/integration/` and `test/integration/test/mongo/`.
- The PostgreSQL bar includes "passes the full test suite against its database". MongoDB has no equivalent today.

## 7. Not verified

- Prisma 6's behaviour, beyond what its ported tests state. In particular whether its `updateMany` counted matched or modified documents, which matters for shape 9.
- GitHub issues 30472, 30513 and 30517, and the update defaults of a variant's own fields through the base.
- Behaviour on MongoDB versions other than 8.2.6, on a sharded cluster and on a standalone server.
- Whether the server reorders stages enough to make includes with a limit cheap.
