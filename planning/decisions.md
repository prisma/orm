---
type: Decision
title: "Decisions behind the MongoDB GA plan"
description: "What we decided and why, who decided it, and what is still open."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:11:34Z" }
---

# Decisions behind the MongoDB GA plan

Each entry is our best judgment when we made it, with its reason. All of them can be reopened with evidence. Unless it says otherwise, a decision was made with Will on 2026-12-24.

## How we work

- **We reuse the PostgreSQL GA process and quality bar.** We did it once and it worked. The plan for it is on the branch `planning/prisma-8-ga`, and what its coordinator would do differently is in [research/lessons-from-postgres-ga.md](research/lessons-from-postgres-ga.md).
- **Linear holds the work; this branch holds the context.** Linear is good for following tickets, projects and streams, but not for how they are linked or why. The branch must be enough for another agent or a teammate to take over.
- **One session per project.** Each settles its own design, builds it and follows its own pull requests. The coordinator holds the plan and doesn't build.
- **The coordinator is Will's one contact.** Sessions bring their questions to the coordinator, which mediates. See [for-agents.md](for-agents.md).

## Principles

- **PostgreSQL is the reference for the shape of the client.** MongoDB deviates only for a strong reason, such as an idiom that differs, and the spec says which. PostgreSQL decides what a feature looks like, not whether it is in GA; the Must rule decides that.
- **A documented, typed way that MongoDB users consider normal is not a workaround.**
- **Accepting an old schema means its documents read as they did.** Where the old client filled a value on read, Prisma 8 gives the same value or fails. It never returns `undefined` against the type.
- **When we accept something the old client did and we don't,** the command says so, the guide says so, and the skill says so where that code is written.
- **The contract holds only what Prisma 8 honours.** It is a contract. When a feature has no equivalent, we build it on its own merits or lower the bar. We don't accept something and then ignore it.
- **The bar does not justify weakening the framework.** If they conflict, the bar moves.
- **A reader of an old schema translates or refuses.** It turns the old format into the current contract of the database the old version built. An old way of writing something is never a reason to add a concept to the framework. The Prisma 7 reader is the model: it turns an implicit many-to-many into an ordinary join model, and refuses `relationMode = "prisma"`. The decision record is ADR 252. It also calls the refusals "a standing list of Prisma 8 features to build", each "designed on its own terms". So a refusal can lead to a feature, when Prisma 8 users need it. It is not by itself a gap that GA has to close.
- **The framework domain doesn't change for this work** (`.agents/rules/never-change-the-framework-domain.mdc`).
- **Breaking changes come first.** GA is the last chance to make them.

## Scope

| Topic | Decision | Reason |
| --- | --- | --- |
| Transactions | In GA | Prisma 6 had them |
| Typed filters and refinable includes | In GA | Everyday queries need them |
| `contract print` | In GA | Without it users port their schema by hand |
| Referential actions (`onDelete`, `onUpdate`) | Never carried out by Prisma 8. The Prisma 6 reader accepts a schema that has them, stores nothing and warns | [Referential actions](decisions/referential-actions.md), which replaced an earlier decision |

Decided by the coordinator from the principles above, and told to Will, who has not discussed each one:

| Topic | Decision | Reason |
| --- | --- | --- |
| Many-to-many by id lists | The reader translates it to the id list and an ordinary to-many relation, and warns that only the list you write is updated | The current contract holds it, and `include` over a list of ids works on `main` unchanged, in both directions (run by project 2.1 on 2026-12-24). Prisma 8 won't keep the two lists in step, as Prisma 6 did |
| `uuid()`, `cuid()` defaults | Translated to `@onCreate(...)` once MongoDB registers those generators | It is the current form on SQL, and new users with text ids need it |
| `@map` inside a composite type | Refused | The contract has no place for it |
| Fields of every collection are part of `storage` | Yes, with the field shape value objects use. Any change to a stored field changes the storage hash, also where Prisma can change nothing in the database | A change the migration system can't see is worse than a migration with no operations (ADR 309). It amends a sentence in ADR 267. The spec still has to say what verify reports on a collection without a validator |
| Our client type | `PrismaMongoClient`, and the import `/orm` becomes `/orm-client` (1.4) | The driver has a class `MongoClient`, and an application may need both in one file. The import follows PostgreSQL |
| Stored files | MongoDB may change what format version 1 holds until it is GA, if an earlier release refuses the new file and doesn't misread it. ADR 331 gets a sentence saying so (1.2) | The compatibility promise covers only what is GA. Raising the version would need a new hook in the framework |
| BSON values in `ops.json` | An operation that holds them says so with a field of its own, and they are written as Extended JSON | Release `8.0.1` refuses an operation with an unknown field. Without the field it would store a date as a subdocument, with no error |
| UUIDs and other binary subtypes | MongoDB gets a `Uuid` type that reads as a string, as on PostgreSQL. Then `Bytes` refuses to read a value that is not plain binary, and names what to use. Built by 1.10 | Today a UUID another service wrote comes back as plain bytes and is written back as something no longer equal, with no error. Our MongoDB types already refuse a stored value they can't hold (ADR 315) |
| Id generators on MongoDB | The MongoDB target declares its own, beside `now`, with a test that both families resolve the same calls alike. No new framework export. Prisma 6's `cuid()` is read as CUID version 2, as the Prisma 7 reader does | The framework rule says that each family keeps its own when the only gain is shared code. ADR 256 rejects a second registry and apply loop, and this adds neither |
| What a managed collection's validator says | It refuses fields the schema doesn't name and requires every list. A `Float` field also accepts an `int`, and so does a `BigInt` field; `Int` and `Decimal` stay exact. A migration first writes `[]`, and a literal default, where Prisma 6 left them out. These defaults are final at GA | The user promise says that writes which bypass Prisma 8 are checked. A driver stores the number 5 as an `int` and 5.5 as a `double`, so an exact `Float` would refuse some values of a correct program. A team keeps its Prisma 6 schema, which gives no validators, until Prisma 6 has stopped writing (ADR 252) |
| Names on the client | `db.orm.User` by model name, the builder at `db.mql.from('users')` by collection name, `db.query(plan)` and `db.execute(plan)` run a plan | PostgreSQL is the reference unless MongoDB's idioms give a strong reason to differ (agreed with Will on 2026-12-24). They don't: Mongoose queries through models too, and collection names stay in the builder. It also ends the disagreement between ADR 174 and ADR 238 |
| `roots` in a TypeScript contract | An author can no longer set it. It stays in `contract.json`, worked out from the models (1.4, prisma/orm#31633) | PostgreSQL has no such option. It gave plural names and a way to reach two models in one collection, and model names on the client do both. It can be added back later, not removed. Leaving a model out of `db.orm` has no replacement |
| Literal defaults, such as `active = false` on create | In GA, filled by the client, written `@onCreate(false)` (2.1). Agreed with Will on 2026-12-24, the syntax by the coordinator and the product manager. `@default(false)` is refused with the replacement in the message. Not accepted before a read of an old document gives the default too (1.6) | On PostgreSQL the database fills it; MongoDB has no database defaults, and the client already fills `now()`. ADR 275: `@default` is the database's value, `@onCreate` the client's. 81 of 180 public Prisma schemas for MongoDB have one. Prisma 6 also fills it when it reads a document without the field, if the field is required and not a list; missing lists read as `[]` (run by 2.1 with the real client) |
| Indexes on a field inside an embedded document (TML-4397) | In GA (2.1), fields inside lists and unique indexes included | Embedding is MongoDB's main pattern, Prisma 6 had these indexes, and no contract source can state one, while a strict verify tells the user to remove it. It only adds, so it must not hold GA up |
| What a read does when a document doesn't fit | It returns a value the type allows, or fails and names the document and the field. A list that Prisma 6 left out reads as `[]` while Prisma 6 is the source (1.6) | The SQL codecs and Prisma 6 do so. The types would otherwise be untrue with no error |
| A related document that is gone | Including a required relation fails. On MongoDB a schema may say `author User?` over a required `authorId`, and the include is then `User \| null` (1.6). SQL doesn't change | ADR 250 makes nullability what the schema states. Its reason for refusing this is the foreign key, which MongoDB doesn't have. Mongoose returns `null` there |
| `mongodb` driver versions | We accept 7.6 and later 7.x, and 8. Later majors can be added in any 8.x; one we accept is dropped only in Prisma 9 (1.8) | ADR 219 allows one major and calls a new one a breaking release, which the published compatibility policy doesn't allow before Prisma 9. All 890 MongoDB tests pass with driver 8. Mongoose 9 still uses 7 |
| Oldest MongoDB server | 7.0, down from 8.0. Signing and migrating refuse an older one. CI runs 7.0 and 9.0 (1.8) | A Prisma 6 team on 7.0 would otherwise have to upgrade its database first. All 890 tests pass on it. MongoDB supports it until 31 August 2027, after which an 8.x release may drop it (ADR 222) |
| A single embedded model | Typed as `Cover \| null`, in the ORM and in the framework's emitter (1.6) | The contract can't say that it is required, and `create` lets it out. ADR 250 requires both types to agree |
| Indexes for relations | A Prisma 8 schema creates one for each relation, with a way to leave it out, as on PostgreSQL. The Prisma 6 reader adds none (1.11) | Without it an include reads the whole collection for every document. Slow reads are the loudest complaint in the older issues |
| `@unique` on an optional field | It allows any number of documents without a value, as on PostgreSQL. The index gets a filter, `{ "$gte": <lowest value of the type> }`, which MongoDB uses for reads by equality (run on 7.0 and 9.0) (1.11) | Today the second document without a value fails. prisma/orm#3419 and three more |
| How to keep the old unique index, which allows one missing value | `nullsDistinct: false` on `@unique` and `@@unique`, and in TypeScript. PostgreSQL can take the same word later. `nullsNotDistinct` is refused with the replacement (1.11) | A team from Prisma 6 has that index, and without a word for it the first plan replaces it. Other tools are split on the spelling; ours follows `index: false` |
| A to-one relation to a field that isn't unique | Refused, as on PostgreSQL: the referenced fields are the document id or have a unique index (1.11, TML-4463) | Several documents can match, and an include returns one of them without saying so. What Prisma 6 does is still to be run; if it accepts such a schema, the reader leaves the relation out and warns |
| How the contract records fields | `documentShapes` on each collection, one entry for each kind of root document, fields by stored name (ADR 360). Fields no model maps, such as `@ignore` ones, are in it, and the model lists their names in `unmappedFields`, which no hash covers (1.1, prisma/orm#31647) | An entry names no model, so that renaming a model changes no hash. Several models can share a collection, and a plan has to know whose field it is |
| The form of BSON values in an index filter in `contract.json` | The one the converter of 1.2 writes: readable dates, plain numbers. Any other spelling is refused. A value of a field's type keeps the form its data type defines (1.1) | The filter reads the same in the schema, `contract.json` and `ops.json`. Rejected: the canonical form of `mongo/bson@1`, which nobody can read dates in, and which refuses the plain numbers filters hold today |
| BSON values in a contract | Reading or writing a contract builds none, because no driver is loaded there (ADR 274) and the BSON classes come from the application's driver (1.8). So a default or an enum on a `Bson` field stays refused | Each driver refuses values made by the other major's `bson`. Accepting a `Bson` literal later would reopen this: tell whoever owns 1.8's code |
| What an update counts | The documents that matched, in `updateAndCount`, `db.execute(plan)` and prepared statements (1.4) | PostgreSQL counts matched rows, our MySQL driver is set to do so, and Prisma 6 did. With the changed ones, `if (count === 0) throw new NotFound()` fails for a document that already has the value. This reverses "engine semantics" in "10. MongoDB Family" |
| Documents that stop the move | One script finds them all: what a read refuses, what the new validator refuses, and fields the schema doesn't declare (1.6, with checks from 1.1). A stored `null` in a required list or a field with a default is filled like a missing key | Otherwise a migration stops at one document at a time |
| When a migration counts as applied | As soon as it has finished: the runner writes its ledger entry and moves the signature after each migration, not once per run (1.2, TML-4477) | On 8.0.1, when the second of two migrations stops, every later run can stop at the first one. ADR 001 describes this step. The cost: a recorded transform never runs again, so documents an old application writes afterwards stay unconverted |
| A rule somebody added by hand to a managed collection's validator | `db migrate` stops before it applies anything, prints the rule and names the ways out, one of them an option in `migration.ts` that accepts the removal. `db update` prints it (1.2, TML-4138) | They may have no other copy, and advice to run `db verify` first doesn't reach a deploy. Stopping can be loosened after GA, removing in silence can't be tightened |
| A relation between keys of different types | Refused in a Prisma 8 schema and in TypeScript. The Prisma 6 reader leaves the relation out of the contract, on both sides, and warns with a list on every emit (2.1) | `$lookup` never matches text with an ObjectId, so an include finds nothing, with no error. In Prisma 6.19.3 such a relation works (run), and 11 of 180 public schemas have one, 5 of them on a sign-in model. Refusing it there would make a team convert ids in a running application before it can start. The database holds no relation, so the contract stays exact (ADR 252), and `include` doesn't compile |
| Transactions | `db.transaction(fn)` has PostgreSQL's shape, with four differences or choices that are final at GA. There is no transaction inside a transaction. The callback runs once, and the skill shows how to repeat it after a write conflict. A failed statement ends the transaction, also when the callback catches the error. A standalone server is refused by the first statement, not when signing (3.1) | MongoDB has no savepoints, and ADR 326 rejects joining the outer transaction. MongoDB's own advice is to repeat the callback, but that also repeats everything else in it; an option to ask for it can come later. Refusing at signing needs a framework change |
| A migration that stops part way | The runner records the finished operations of the running migration in the signature document (1.2). The record decides only where a check can't: drops, renames and creates of a name, and transforms without a check. It also decides about every finished `$out`, which is never made again. Accepted: documents written to the original can be lost when the copy and the drop are in two migrations and the run stops between them, and a finished `$out` with a check can lack documents written since. The ledger still decides nothing | Four faults, three of which lose data, have this one cause: after a copy, a drop and a rename the database looks as it did before the run. ADR 037 decided on such a record and nobody built it. Refusing each pattern costs more and leaves cases out. An architect showed that skipping every recorded operation would lose what the old application writes after the stop. Repeating a `$out` lost documents in more than ten sequences. The first gap is new with prisma/orm#31646: until then the next run repeated the copy, which could also delete everything. Both accepted gaps also exist in a run that doesn't stop, and the messages say to stop the application's writes |
| `db update` or `db init` while a migration is unfinished | Both refuse with `MIGRATION.UNFINISHED`, as `db sign` does (1.2, prisma/orm#31696 and prisma/orm#31699). The ways on: finish with `db migrate`, or remove the record by hand. What a stopped `db update` left never blocks the next one. So both go on with an extension's unfinished migration when they could have begun it themselves, which means that they may run every operation of it. They refuse when it is the application's, when an operation has the class `data`, when a finished operation is a copy or has no check, and when something can't be read. "Changes documents" would be the wrong line: `db update` may run `fillField` or `deleteDocuments`, and would then block itself. Two exceptions stay: an extension that stored a copy, or an operation without a check, under another class than `data`; and when the extension was removed from the project after the stop, they refuse until somebody adds it again or gives the migration up, because the database may hold its documents under a temporary name | In a trial, `db update` succeeded after a stopped migration and lost data: a reshaped price was 0 in every document, and the good copy was dropped. The refusal can be loosened after GA, but not added |
| `upsert` on insert | Stores the `create` values. Built by 1.4, not 1.10 | PostgreSQL and Prisma 6 do so |

## Considered and rejected

- **Extend the framework's many-to-many relation type to id lists.** That type requires a join table, so this would change what it means.
- **A new definition of GA for MongoDB.** We already have one that worked.

## Later

Decided by the coordinator and the product manager on 2026-12-24. None of these breaks anyone when it is added in an 8.x release.

| Feature | Before GA all the same |
| --- | --- |
| Nested writes (TML-4186) | Transactions ship, because the replacement needs them. The skill lists the gap and shows the replacement |
| Relation filters | Project 3.2 leaves room for relation names in its callback. The builder decodes after `lookup` (1.3). The docs have a recipe |
| Cursors | A recipe in the docs that handles a sort on a field that isn't unique |
| `whereUnique` (TML-4100), query fragments | Nothing |
| Cache support (TML-4213, TML-4216) | MongoDB refuses the cache middleware. Today it accepts it and caches nothing, and the package's README says it works (1.9) |
| An application whose old migrations use a name that an extension declares now (TML-4586) | The error reference documents the way on (prisma/orm#31683). It concerns every database and lies in the framework's order of contract spaces |
| `orm init --from-prisma7-schema` hides the warnings of `contract emit`, and `--json` drops a warning's `data` | A reader's warning names everything in its text, never only in `data`. A Prisma 6 user runs `contract emit` themselves, so they see it |
| `contract infer` | The error stops advising a SQL database and names the page on describing an existing one |
| Pushing several values in one `push`, which Prisma 6 had (`push: ['a', 'b']`); full-text search with `$text`; literal and generated values on a field that only one variant has; bulk writes with different values for each document; relations from inside embedded documents; typed maps and lists of lists; collation, read preference and write concern for one query; updating the matching elements of a list; generated values inside embedded documents; where nulls sort | Nothing. From the older GitHub issues |

## Still open

| Question | Where it stands |
| --- | --- |
| Which deployments we claim: Atlas, sharded, standalone, serverless | Project 5.1 proposes, after trials |
| Which application is the real upgrade | Nobody has proposed one |

## Upsert: one command, no retry (Will, 2026-12-29)

When two calls `upsert` the same new key at once, MongoDB can refuse one with a duplicate-key error. The ORM doesn't send the command again. MongoDB itself settles the race when the filter is exactly the unique key, and any other such error reaches the caller. Will: "If the database can offer this behavior, the ORM should not be doing it implicitly. Mongo themselves say the application should decide whether or not to retry." An application that must look at a document before it changes it uses `create`, and not `upsert`, because `upsert` updates whatever it finds. A retry could be added after GA, but not removed. ADR 359 in prisma/orm#31621 records it.

That a new document gets `create` and nothing from `update` is what `upsert` means in Prisma, and no decision (Will, the same day: "that is the definition of upsert"). It differs from MongoDB's own upsert, which also applies the update operators to a new document. The old behaviour was a bug that our documents described. An architect and a product manager checked this reasoning independently and agree. How `upsert` builds its command doesn't belong in the MongoDB Family page. No policy says that writes use pipelines: ADR 183 covers reads only. `upsert` uses one because update operators can't express "`create` only".

## Decisions of 30 December 2026 (Will)

- **ADR 331 gets a section on what is below GA, and there is no new ADR.** A format may change without a new version number if no release misreads a file.
- **No advice to edit a migration that a database has applied,** also not below GA. The user goes around it with a new migration.
- **The eight helper functions for BSON values are public** (prisma/orm#31624). Project 1.7 looks at them again before GA.
- **prisma/orm#31629 merges before `migration plan` can ask about a change from `Bytes` to `Uuid`.** The question follows as slice A5 (TML-4396), in the same release if possible.
- **ADRs are changed in place** ("just change the adrs in place"). No new ADR for an exception or a corrected detail. The governance page still asks for one; the bot Primer is said to be changing it.
- **A migration runner's failure may carry its own next steps,** and the command line shows them in place of its general advice (TML-4625). It is a small change in `packages/1-framework`, left prisma/orm#31646 on 2026-12-31 and comes with the pull request on what an error says after a stop.
- **PostgreSQL records each migration when it has finished, too,** in the same pull request as MongoDB, prisma/orm#31646 (TML-4668). SQLite comes along, because it has the same design. The run stays one transaction. MySQL and MariaDB, where the fault loses data today, get a pull request of their own right after it, by ceres-98 (TML-4479). That is an exception to "no new pull requests".
- **Prisma adds no collection of its own on MongoDB within 8.x** (2026-12-31). ADR 339 says so already, and prisma/orm#31698 wanted to change it: with a permanent mark on new collections, and with names beginning with `prisma_` reserved, which would have made some users rename a collection. Nothing known needs a further collection, so the pull request was closed. A real need within 8.x would reopen it, and then with the mark alone.
