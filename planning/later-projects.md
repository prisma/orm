---
type: Guide
title: "Notes for the projects that have not started"
description: "What a brief needs for each project that has not started: evidence, design records and limits."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:11:34Z" }
---

# Notes for the projects that have not started

What a brief for each needs beyond its Linear project: where the evidence is, which records to read, and where it stops. Check the evidence against the code first; the running projects will have changed it. "Findings" sections are in [research/inventory/](research/inventory/).

Will knows that these projects exist and agreed the bar. He has not seen a design for any of them.

| Project | Evidence | Design records | Where it stops |
| --- | --- | --- | --- |
| 1.3 Pipeline builder | `queries.md`, findings 1.2, 1.3 and 1.7; `ga-bar.md`, 2.3 | Pipeline-only reads (ADR 183), state-machine builders (201), field accessor (180), prepared statements (318) | The builder's name and how a plan runs belong to 1.4. Must encode `Uuid` text as well as `ObjectId` text: both match nothing today. When it encodes by field, `dataTransform` must resolve those values when `migration.ts` runs (spec of 1.2). Reads stored fields from the format 1.1 settles. Also owns TML-4557 (an update pipeline doesn't type-check) and TML-4558 (`eq` with a regular expression), and an id given as text in a data transform, which matches nothing and still reports success (prisma/orm#31657) |
| 1.5 Polymorphic models | `queries.md`, finding 1.6, 1.10 and all of section 4; `tickets.md` for TML-3732, 4134, 4135, 4154, 4288; GitHub #30471, #30781, #30783 | Polymorphism (173), variants as narrowed collections (353), value objects and discriminators (309) | The collection type and how variants appear on `db.orm` follow 1.4. Damaged variant documents: this project refuses creates and discriminator changes through the base (SQL refuses such a create as a type error, `projects/nested-mutations`; today `create({ kind: 'article', title })` stores a document without the variant's required `summary`, which `variant('article')` then refuses to read) (an id that only a variant declares is refused by the builder, in the first slice of 2.1, because all variants share one `_id`), 1.10 does nothing about them. A variant's field may have the name of an embed relation of its base when their stored names differ, so a row has one name for two things (read, like TML-4288): refuse it before GA. Must settle whether `db.mql.from()` offers a variant's fields on a polymorphic collection: ADR 361 says it can't be added after GA. A relation declared on a variant can't be included: type error, and "Unknown relation" when forced (run in the QA of prisma/orm#31619; TML-3235 is near it). An embedded model declared by a variant is refused by prisma/orm#31628 until the relations slice of 1.6 makes reading and creating it work |
| 1.7 Published names | `ga-bar.md`, all of section 2; TML-3392 | Growing sets of values (341), added names (342), `docs/Public API Compatibility.md` | Removes and opens; designs no new API. Consider `mongoFillsDocumentId` in `@prisma/orm-family-mongo/contract` for removal: only the family's own ORM uses it. The same for `deriveCollectionValidators`, and check that the script of 1.6 really uses `deriveContractValidators`. Also unpublish `compileMongoQuery`, `contractModelToMongoResultShape`, `contractFieldToMongoFieldShape` and `MongoShapeSource`, which build the ORM's result shape. Decide whether `MongoMigrationRunner` stays published: used by itself, it doesn't check the server's version. It also requires `readDatabaseVersionText` without using it. Review `modelsOfShapes` and `unaddressableKeyReason` from prisma/orm#31652, public only because of the packages. Decide whether `otherModelsReached` stays public (prisma/orm#31647). Review `bsonScalarKey`, `typescriptScalarText` and `mongoshText` from prisma/orm#31624, which are public only because of how the packages are split. The same for `schemaIndexFilter` and `indexFilterValues` (prisma/orm#31650), `validatorDocumentOf` (prisma/orm#31660) and the new exports of `./lowering` (prisma/orm#31657). Review the record of finished operations from prisma/orm#31696 (`UnfinishedMigration` and about ten names beside it), public only because of the packages. Decide whether `MongoIndexOptions` is public: only tests construct it |
| 1.9 Nothing ignored | `contract-and-upgrade.md`, W4, C1, C2, C4 and F5; TML-4142, 3930, 4131, 3542, 3734, 4126, 4120, 4125 | Control policy (224), index-type registry (210) | Also refuses the cache middleware on MongoDB, which is accepted today and caches nothing, and corrects its README. TML-4511 is built by ceres-98 already. Also owns a relation with empty lists, `{ from: [], to: [] }`, which is accepted and joins nothing. Also owns TML-4543: `db init` drops a removed collation setting without a word; the reported fix is in `packages/1-framework`, so tell Will before building it. Also owns TML-3795: `db verify` doesn't see a collation setting removed from the contract. Fixing it after GA would reject databases accepted before. A time-series collection must be creatable as managed. 1.1 creates it without a validator and records its fields; using it afterwards is this project's; the closed pull request prisma/orm#31278 has the rest |
| 2.2 `contract print` | `contract-and-upgrade.md`, A1; TML-3735, 3736 | An earlier schema as a source (252), one definition and one builder (306) | Repeats the warning about referential actions, because the new schema loses the only record of them. Must include control policies in a Prisma schema, which GA needs. Decides how to print a stored field without a model field, which a Prisma 6 `@ignore` field becomes (spec of 1.1). The first plan after it must be empty: it prints `index: false` on a relation whose key has no index, and `nullsDistinct: false` on an optional unique field, with a comment that says what it does, and lists where it did (spec of 1.11). Prints a comment, not a relation, where the reader left out one between text and an `ObjectId`. Not `contract infer`, which is undecided |
| 2.3 Real upgrade | `contract-and-upgrade.md`, section 2 | The published upgrade guide in prisma/web | Finds problems; the project that owns each fixes it |
| 3.2 Typed filters, includes | `queries.md`, section 3; TML-4214 | Shared Collection interface (175), field accessor (180) | Relation filters, cursors and `whereUnique` are undecided. Must settle before GA how a filter compares a whole embedded document: today exactly, so member order counts and a missing member is not equal to null (member order run by 2.1: `{ city, street }` finds nothing when `{ street, city }` is stored, with no error; Prisma 6 does the same; PostgreSQL's `jsonb` should ignore the order, not run). One option is to write and compare in the contract's field order, which leaves documents already stored in another order unfound. Text given to `contains` and `startsWith` must be escaped. A filter on a list of embedded documents sends `$elemMatch`, not `$expr`, which can't use its index. A missing field needs a typed filter apart from `null`. On a `BigInt` or `Bytes` field only equality compiles: `in`, `gt` and `db.query`'s `match` need a cast, though they return the right rows (run by 2.1). The Prisma 6 reader lets such ids in, so if typed filters don't replace `MongoFieldFilter`, add both types to `LiteralValue`. |
| 4.1 Docs | `ga-bar.md`, section 6 and 7; TML-2313, 4243, 4284, 3749 | `apps/docs/AGENTS.md` in prisma/web: docs never work around our own defects | Show in the first `db.raw` example that an id must be an `ObjectId` and a date a `Date`. The published pages set up a standalone server, where a user's first transaction fails: they need a replica set of one member. The error reference has the steps, also for a server with a password. On any host or port but `localhost:27017` the connection string needs `directConnection=true`; without it the client can silently write to another project's server (reported by 3.1). |
| 5.1 Proof | `ga-bar.md`, sections 1.3, 3 and 5; TML-3733, 4112, 3634 | `docs/Supported Versions.md` | Proposes which deployments we claim; Will decides Compare with Mongoose too. Check with `explain` that reads by id, by `in` and through `include` use an index. Those tests go in `test/integration/test/mongo/*.index-use.test.ts`, which CI also runs on 8.0 (1.8). TML-4530: on a sharded cluster `db update` tries to drop the shard key's index, and an index left on one shard goes unnoticed; decide which of it our claim covers. Try a small Atlas cluster, which refuses pipelines of more than 50 stages. Try `$collStats` there too: since prisma/orm#31648 every command that reads the schema needs it, and it was measured on self-run servers only. Don't claim Cosmos DB or DocumentDB. Run transactions on Atlas, on a sharded cluster and during a change of primary. On a sharded cluster also run the skill's steps that replace `onDelete`, with a post added at the same time: they were measured on a replica set only. Include one in a database called `admin`: it works on replica sets from 7.0 to 9.0 (run), and prisma/orm#7967 reports a failure on DigitalOcean. |

## Work that hasn't started, in groups of one pull request each

A ticket doesn't need a pull request of its own (Will, 2026-12-30). This is the coordinator's first cut, made from the tickets and not from the code. The session of a project may cut it differently, by one rule: what a user meets as one thing and what touches the same code goes together, up to about 50 files.

| Project | Group | Tickets |
| --- | --- | --- |
| 1.1 | A plan asks about each field that gets another name or type | TML-4396, TML-3641 |
| 1.1 | The move from Prisma 6 fills missing lists and asks about `@ignore` fields | TML-4392, TML-4393 |
| 1.1 | The validator in its final form, and the instructions for Early Access projects | TML-3821, TML-3597, TML-4394 |
| 1.2 | What is left about values in migrations | TML-4643, TML-4651, TML-4652 |
| 1.3 | The query builder sends values by the type of the field | TML-3788, TML-4241, TML-4558, TML-4628 |
| 1.3 | It decodes and types what comes back | TML-4104, TML-2372, TML-2407 |
| 1.3 | Its expressions and updates type-check and mean what they say | TML-4630, TML-4557, TML-4461, TML-2964, TML-2259 |
| 1.4 | `create`, `where` and updates take each field's own input type | TML-4519, TML-4629, TML-3573 |
| 1.4 | The collection type and custom collection classes | TML-3427, TML-4518 |
| 1.4 | The client's runtime, and the error for a broken unique index | TML-4517, TML-4635 |
| 1.4 | Writes through a filtered collection stay inside the filter | TML-4475 |
| 1.5 | Variants in the ORM and in authoring | TML-3732, TML-3235, TML-4498, TML-4288 |
| 1.5 | Migrations of variants | TML-4154, TML-4135, TML-4134 |
| 1.6 | Embedded models and types with parameters use their codecs, for reads and writes | TML-4454, TML-3793 |
| 1.6 | Optional embedded documents and relations | TML-3245, TML-4512 |
| 1.6 | Defaults on read, and a report before the move to Prisma 8 | TML-4513, TML-4514 |
| 1.7 | The published names | TML-4639 |
| 1.8 | Version 8 of the `mongodb` driver | TML-4265 |
| 1.8 | Copies in migrations: advice for the typed command, and collations on 9.0 | TML-4536, TML-4497 |
| 1.9 | Time-series collections | TML-4131, TML-3542, TML-4457 |
| 1.9 | Refuse what MongoDB or the contract can't hold | TML-4482, TML-4142, TML-3930, TML-3734 |
| 1.9 | Collations that are removed | TML-3795, TML-4543 |
| 1.9 | The cache middleware on MongoDB | TML-4451, TML-4216 |
| 1.9 | A model that leaves a shared collection | TML-4126 |
| 1.11 | Index filters are checked | TML-4560, TML-4665 |
| 1.11 | Unique indexes for optional fields and one-to-one relations | TML-4460, TML-4385, TML-4463 |
| 2.1 | Literal defaults, and the guide for what the reader accepts | TML-4462, TML-4388 |
| 2.2 | Prisma schemas can write control policies, collection options and qualified types | TML-3736, TML-4654 |
| 2.2 | `contract print` and `contract infer` | TML-3735 |
| 2.3 | A real application upgrades | TML-4640 |
| 3.1 | With the pull request that brings `db.transaction()` | TML-2975 |
| 3.2 | Typed filters and refinable includes | TML-4214 |
| 4.1 | `orm init` in a Prisma 6 project | TML-4284 |
| 4.1 | The skill's pages for MongoDB | TML-4243, TML-2665 |
| 4.1 | A replica set for development, and examples that migrate | TML-2313, TML-3749 |
| 5.1 | Tests that prove indexes, codecs and the ported cases | TML-4465, TML-3733, TML-3634, TML-3342 |
| 5.1 | Sharded clusters | TML-4530 |

TML-4464 is the release itself. That makes 36 pull requests for 82 tickets.
