---
type: Research
title: "Open MongoDB tickets, checked against main"
description: "Every open ticket checked against the code, and which can be closed."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T06:50:00Z" }
stale_after: "2027-01-07"
---

# Open MongoDB tickets, checked against main

Checked on 24 December 2026 against main at a992a9c81c. Sources: Linear (title contains "mongo", all pages; then description contains "mongo", created since 1 March 2026) and open GitHub issues in prisma/orm. Nothing was closed or changed.

**How it was checked.** By reading the code, its tests and the git history. Dependencies are not installed in this workspace, so no test, type check or command was run. "Confirmed" means the code on main still does what the ticket says. It does not mean the failure was reproduced against a server. "Fixed" means the code that caused it is gone or replaced. "Not verified" means reading did not settle it.

**Paths.** `F` is `packages/2-mongo-family`, `T` is `packages/3-targets/mongo`, `M` is `packages/3-targets/mongo/1-target/src/core/migrations`, `CLI` is `packages/1-framework/3-tooling/cli/src`.

**Columns.** "Breaking" asks whether the fix, made after GA, would break user code, generated files or a database. "Size" is one pull request (1 PR), several, or needs a design. Both are my estimates.

## Counts

| Group | Number |
| --- | --- |
| Open Linear tickets with "mongo" in the title | 126 |
| Left out: automatic "Review PR #..." docs tickets (DR-10090, DR-10087, DR-9693, DR-9678) | 4 |
| Left out: only about Prisma 6 or earlier, or the cancelled Prisma 7 work (TML-495, 714, 721, 722, 746, 747, 748, 750, 752, 753, 754, 755, 756, 1063) | 14 |
| Left out: marketing and content (DR-8529, DR-8521, DR-8425) | 3 |
| Left out: about SQL, MongoDB is only the comparison (TML-2261, TML-2491) | 2 |
| **Title tickets checked below** | **103** |
| Of those: ready to close (fixed, done or duplicate) | 25 |
| Of those: still open, in full or in part | 75 |
| Of those: not verified | 3 (TML-3573, TML-2633, TML-2665) |
| Open Linear tickets with "mongo" only in the description, since March 2026 | 157, of which 44 affect MongoDB users or MongoDB code and are listed below |
| Open GitHub issues about MongoDB in Prisma 8 | 21, of which 8 look fixed |
| GitHub issues found by the MongoDB searches numbered below 30000 (Prisma 6 and earlier, not checked) | 272. The search matches words, so not all are MongoDB issues. 120 open issues carry the label "topic: mongodb". |

No open issue in prisma/prisma-cli, prisma/web or prisma/composer matched "mongo".

## Read these first: wrong data, or data left behind, with no error

| Item | What a user sees | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-4241 | `db.query` sends a comparison with `undefined` as `null`, which also matches documents that lack the field. An update or delete then changes more documents than meant. The ORM client refuses this; the query builder does not. | Confirmed. `F/5-query-builders/query-builder/src/field-accessor.ts`, `buildExpression`: every operator passes the operand through unchecked. | Yes: a call accepted today is refused. | 1 PR |
| TML-3788, GitHub #30782 (same defect) | `db.query` sends values as written. `f.accountId.eq('64b7...')` on an `ObjectId` field, or `f.shipBy.eq('2024-02-29')` on a `Date` field, finds nothing. In an insert or update, the wrong BSON type is sent and the collection validator refuses it, if there is one. | Confirmed. Same file; operands are typed `MongoValue \| BsonScalar`, not by the field's codec. | Yes: operand types change, and some calls return different documents. | Several |
| TML-4104 | After `$group`, `$unwind` or `$replaceRoot`, values such as ObjectId, Date and Decimal128 come back as the driver's objects, while the TypeScript type says they are decoded. | Confirmed. `F/5-query-builders/query-builder/src/pipeline-result-shape.ts`: only `$project`, `$addFields` and six stages that keep the shape are known; any other stage makes the whole result "unknown". | Yes: run-time values change type. | Several |
| GitHub #30471 | Reading a polymorphic collection without `.variant(...)` returns the variants' own fields undecoded: an ObjectId object where the type says `string`. | Confirmed. `F/5-query-builders/orm/src/collection.ts`, `#modelResultShape`, uses variant fields only when a variant is selected; `F/7-runtime/src/codecs/decoding.ts` copies unknown fields unchanged. | Yes: run-time values change type. | 1 PR |
| TML-3384 | A field typed `String` returns a number when the document holds one. The string, int32, bool, date and vector codecs return the driver's value without checking its type. | Confirmed. `T/1-target/src/core/codecs.ts`: `fromWire: (wire) => wire`. | Yes: a read that works today would fail or change. | Needs a design |
| TML-4140 | A hand-written migration that selects documents by ObjectId is written to `ops.json` with the id as a plain string. At apply it matches nothing and the migration is reported as applied. | Confirmed by reading, not run. `M/mongo-ops-serializer.ts` ends in `JSON.stringify(ops)`, and reading back does not convert. The only ObjectId test in `mongo-ops-serializer.dml.test.ts` covers the in-memory path. The same loss applies to dates, decimals and longs. | Yes: the stored `ops.json` format changes, and with it migration hashes. | Several |
| TML-4126 | A model that moves out of a shared collection starts empty. Its documents stay behind, read by the other model, and the plan asks nothing. Later rewrites of the staying model change them too. | Confirmed for the case with no statement. `collectionDrops` in `M/mongo-planner.ts` asks only when a collection is dropped. #31192 added move routes, but only as advice when a stated rename is refused. | Yes: a plan accepted today would stop. | Needs a design; may touch the framework |
| TML-3641 | On a collection without a validator (control policy `tolerated`, for example), changing a field's `@map` plans nothing. Old values become unreachable. | Confirmed by reading. `F/1-foundation/mongo-contract/src/build-mongo-storage.ts` hashes collections, value sets and value objects, not stored field names. | Yes, if stored names enter the hash: every contract's hash changes. Docs only otherwise. | Needs a decision |
| TML-3339 | Prisma 6 ran `onDelete: Cascade` itself; Prisma 8 runs no referential action on MongoDB. The Prisma 6 schema reader refuses the argument, so a user who deletes it to get past the error loses the cascade, and related documents stay behind. **This affects ordinary upgrades.** | Confirmed. `contract-prisma6/src/interpreter.ts` line 1325 is the only place that knows the argument; the message says what removing it does. | No, if added later as an opt-in | Needs a decision, then several |
| TML-3243 | `include()` of a required relation whose document does not exist returns a row with no property for it, though the type says it is there. | Confirmed by reading: `rowOfStoredDocument` in `orm/src/model-stored-names.ts` sets the relation only when the key is in the document. Same decision as TML-3384. | Yes | Needs a design |
| TML-4125 (shared with SQL) | Two models that swap identically shaped collections: `migration plan` writes nothing, and each model then reads the other's documents. | Same cause as TML-3641. Not checked separately. | Yes | Needs a design |
| TML-4120 (shared with SQL) | A new model that takes the collection of a model removed in the same change inherits its documents with no question. | Confirmed. `destinationModelOf` in `M/mongo-statement-planning.ts` still pairs "the only new model stored the same way". | Yes: a new question can stop a plan. | Several |
| GitHub #30459 | A `Binary` value loses its BSON subtype when read and written back, so a UUID (subtype 4) becomes subtype 0. | Confirmed, and documented as intended in `docs/reference/scalar-types.md` line 83. `binaryEncode` in `T/1-target/src/core/bson-scalar-helpers.ts`. | Depends: refusing such a value is breaking, a new codec is not. | 1 PR |
| GitHub #30516 | An upsert treats an existing document that holds only the filter's fields as an insert. | Confirmed; the limit is stated in `F/5-query-builders/orm/src/upsert-pipeline.ts`. Open pull request #31443 documents it. | No | 1 PR (docs, open) |
| GitHub #30517 | With `forceServerObjectId`, `create()` returns `_id` as null. | Confirmed by reading: nothing in the packages handles the option, and `T/3-driver/src/mongo-driver.ts` line 134 uses the client's `insertedId`. | Slightly: refusing the option would break its users. | 1 PR |

## Fix before GA because the fix breaks something

Besides the rows above marked "Yes":

- **TML-4003**: storage hash. Two contracts that mean the same can hash differently.
- **TML-4155**: the validator, and so the storage hash, of every collection with several root models.
- **TML-4138**: the after-check of every `collMod`, and so migration hashes.
- **TML-4142**: refuses `@map("o.d")`, `@map("$x")` and `@@map("system.x")`, which are accepted today.
- **TML-3930**: refuses a wildcard projection on `__proto__`.
- **TML-3821**: tightens validators with patterns, so hashes and migrations change and documents can fail.
- **TML-3597**: any rewrite of deep validators changes hashes.
- **TML-3470**: enums of long, date, decimal and ObjectId need a new stored validator form. Allowing them later only adds, if today's contracts keep their form.
- **TML-3793 and TML-2442**: refuse a vector of the wrong length.
- **TML-3635, TML-3235, TML-3245, TML-2951**: tighter types, so some code stops compiling.
- **TML-4180**: `db sign` refuses servers it accepts today.
- **TML-3734, TML-4006**: refuse a `contract.json` that loads today.
- **TML-4288**: refuses a variant field named like a relation of its base.
- **TML-3427 and PRS-153**: change the type of `Collection`.
- **TML-2961**: adds a section to the stored contract.
- **TML-3392**: removes re-exports from published entry points.
- **TML-4265**: accepting driver 8 beside 7 is additive. Dropping 7 is breaking.
- **TML-3828 and TML-3825** (shared): `Date`, `Time`, `Duration` and `Decimal` read as other types than today.

## Queries and ORM

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-4241, TML-3788, TML-4104 | See the first table. | Confirmed | Yes | |
| TML-4216 | The cache middleware, or any middleware that uses the content hash, throws a `TypeError` on a query that filters on an ObjectId. | Confirmed. `F/7-runtime/src/content-hash.ts` calls `canonicalStringify`, which refuses class instances. No test covers ObjectId. | No | 1 PR |
| TML-4214 | `where()` cannot filter on `address.city`, except with `MongoFieldFilter.eq('address.city', ...)`. | Confirmed. `where` in `orm/src/collection.ts` takes an object or an expression, no callback. | No | 1 PR |
| TML-4213 | The cache middleware registers on MongoDB but caches nothing, because no read can opt in. | Confirmed. No `configure` or `annotate` in the MongoDB packages. | No | Several |
| TML-4186 | No nested `create`, `connect` or `disconnect`. | Confirmed. Nothing in `F/5-query-builders/orm/src`. | No | Needs a design |
| TML-4100 | No `whereUnique`. | Confirmed. No mention in `F` or `T`. | No | 1 PR |
| TML-3732 | `variant()` sends the discriminator value without the field's codec. Harmless today, because the only text codec changes nothing. | Confirmed. `collection.ts` line 495: `ormParam(value, field)` with no codec. | No | 1 PR |
| TML-3427, PRS-153 | Custom collection classes, and a `collections` option on `mongo()`, do not exist. The SQL clients have both. Two tickets for one gap. | Confirmed. PRS-153's pull request (prisma-next #936) was closed without merging on 24 August, though the ticket says "In Progress". | Yes | Several |
| TML-3835 | A bad `offset` in a prepared read is reported as "skip"; `first()` after `limit(placeholder)` gives an unclear error. | Confirmed. `F/7-runtime/src/prepared/paging-values.ts`. | No | 1 PR |
| TML-2964 | Aggregation helpers `fn` and `acc` are free imports, and computed fields carry no codec. | Confirmed. | Yes, if the imports go away | Needs a design |
| TML-2407 | A `lookup()` result can be forged, and a field overwritten by `addFields` keeps its old type. | Confirmed. `lookup-builder.ts` lines 66 and 270; `ResolveRow` in `types.ts` lets the model's type win. | Yes: some row types change | 1 PR |
| TML-2249 | `rawCommand` results are typed `unknown`. | Confirmed, but smaller now: `db.raw.<collection>.aggregate<Row>()` exists (`orm/src/raw-collection.ts` line 63). | No | 1 PR |
| TML-2449 | No typed `$search` stage for Atlas Search. | Confirmed. `$vectorSearch` exists. | No | Several |
| GitHub #30783 | `db.query` cannot reach a variant's fields with types; `rawPath` is the way round it. | Confirmed. No variant selection in the query builder. | No | Several |
| GitHub #30781 | `create()` on the base collection with a variant's fields fails. | Confirmed in a new form: it now throws `ORM.FIELD_UNKNOWN` instead of sending the value unencoded, according to a comment on the issue and `#modelFields` in `collection.ts`. The fix, #30786, was closed. | No | 1 PR |
| TML-2444, TML-2445 | Filter values were not encoded; 1:N `include()` was untested. | Fixed, see the last section. | | |

## Value encoding and decoding

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-3384, GitHub #30459, GitHub #30471 | See the first table. | Confirmed | | |
| TML-3793, TML-2442 | A vector of the wrong length is accepted. MongoDB builds one codec per codec id, without the field's parameters. TML-2442 is the symptom, TML-3793 the cause. | Confirmed. `F/1-foundation/mongo-codec/src/codec-registry.ts` line 65: `descriptor.factory(undefined)`; `vectorEncode` checks only that the items are numbers. | Yes | Several |
| TML-4182 | No `@default(false)`, `@default("USER")`, `uuid()` or other generated value on create. The Prisma 6 schema reader refuses such a schema, so the user must first remove the defaults. **This blocks an ordinary upgrade from Prisma 6.** | Confirmed. `T/1-target/src/core/descriptor-meta.ts` registers only `now`; `contract-prisma6/src/interpreter.ts` line 957 refuses the rest. | No | Several |
| TML-3778 | A `Date`, `undefined` or `NaN` inside a `Json` field is refused, where PostgreSQL stores what `JSON.stringify` gives. | Confirmed. `T/1-target/src/core/json-codec-helpers.ts`. | No: accepts more | 1 PR |
| TML-3821 | A malformed `Time` or `Duration` written outside Prisma is stored, and fails when read. | Confirmed. No `pattern` in the derived validator. | Yes | 1 PR |
| TML-3733 | No test writes every MongoDB codec's values to a real server and reads them back. | Confirmed. `T` has no `4-codec-testkit`; PostgreSQL has one. This bears on the "passes the full test suite" part of the GA bar. | No | Several |
| TML-3734 | A bad enum value in a hand-edited `contract.json` loads without an error. | Confirmed. `mongo-contract-serializer-base.ts` never reads enum members. | Yes | 1 PR |
| GitHub #30461 | A Decimal128 with an extreme exponent reads as thousands of digits. | Confirmed, and accepted as intended when written. | Yes, if changed | 1 PR |

## Contract authoring

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-4142 | Names MongoDB rejects are accepted in the schema and fail later. | Confirmed. `unsupportedStoredNameReason` in `mongo-contract/src/stored-names.ts` refuses only `__proto__`. | Yes | 1 PR |
| TML-4003 | Order of variants, or a missing optional `kind`, changes the storage hash. | Confirmed. `contract-schema.ts` has eleven `'kind?'` entries; `derive-json-schema.ts` writes `oneOf` in contract order. | Yes | Several |
| TML-3930 | The TypeScript builder accepts a wildcard projection on `__proto__`; the Prisma schema refuses it. | Confirmed. `indexShapeProblem` in `contract-ts/src/build-collections.ts`. | Yes, in theory | 1 PR |
| TML-3736 | A Prisma schema cannot state a control policy, a time-series or capped collection, or a default collation. TypeScript can. | Confirmed. `contract-psl/src/mongo-attribute-specs.ts` has none of them. | No | Several |
| TML-3735 | `contract infer` and `contract print` do not work for MongoDB. | Confirmed. Nothing in `T/1-target/src`. | No | Several |
| TML-2250 | No `@@owner` in a Prisma schema for embedded models. | Confirmed. The TypeScript definition has `owner`; the schema reader does not. | No | Needs a design |
| TML-3597 | A chain of value objects that each hold two of the next doubles the validator per layer, up to MongoDB's 16 MB limit. | Confirmed. `derive-json-schema.ts` writes each object out in full, with no size check. | Yes | Several |
| TML-3470 | An enum of `Int64`, date, decimal, binary or ObjectId is refused. | Confirmed, with a clear refusal and documented in the skill (`contract.md`, "Mongo enums"). | No, if only accepted later | Several |
| TML-2961 | The contract does not describe a collection's fields outside its validator. | Confirmed. An internal design wish. | Yes | Needs a design |
| TML-3739, TML-3380, TML-2822, TML-2448, TML-3229, TML-3315, PRS-154 | | Fixed, see the last section. | | |

## Migrations and verification

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-4140, TML-4126, TML-3641 | See the first table. | Confirmed | Yes | |
| TML-2506 | A migration written with the typed query builder (`.updateMany(...)`) cannot be applied; only the `Raw...Command` classes work. | Confirmed. The builder makes `kind: 'updateMany'`; `mongo-ops-serializer.ts` reads only the `raw...` kinds and `aggregate`. The skill teaches the raw classes. Same file as TML-4140, so plan them together. | No | 1 PR |
| TML-4131 | A time-series collection cannot be created from a contract, because the plan gives it a validator. | Confirmed by reading. `deriveCollectionValidators` does not skip time-series; `schemaCollectionToCreateCollectionOptions` in `M/op-factory-call.ts` sends both. | No: it fails today | 1 PR |
| TML-3542 | `db update` drops the index MongoDB makes for a time-series collection. | Confirmed by reading. No code treats that index as the server's; `M/mongo-collection-plan.ts` line 284 drops any index the contract lacks. | No | 1 PR |
| TML-4138 | A hand-added validator rule stays in place and is not reported, and refuses writes the contract allows. | Confirmed. `validatorBodyFilter` in `M/migration-factories.ts` compares only `$jsonSchema`. | Yes | 1 PR |
| TML-3795 | Removing a collation setting from an index is not seen by `db update` or `db verify`. | Confirmed. `stripUnspecifiedFields` in `canonicalize-introspection.ts` drops the live settings the contract does not write. | Mild: verify starts failing | 1 PR |
| TML-3612 | An index on a collection with a default collation always fails verification. | Confirmed by reading. With no contract collation the live one is kept, so it counts as a difference. | No | 1 PR |
| TML-3779 | A schema command that MongoDB refuses is reported as `CLI.UNEXPECTED`. | Partly fixed. A unique index that meets duplicates now has its own error (`indexBuildFailure`, `M/mongo-runner.ts` line 2275). Other commands are still rethrown as they are, line 2103. | No | 1 PR |
| TML-4155 | With several root models in one collection, plans and advice can name the wrong model. | Confirmed. No title or name in the validator's branches. | Yes | 1 PR |
| TML-4180 | `db sign` does not check the server's version or whether it is a replica set. | Confirmed. Only `init` reads `buildInfo` (`T/9-facade/src/init/probe.ts`). | Yes | Several |
| TML-4135 | `--backfill Bug.severity` is refused for a new variant whose documents exist. | Confirmed. `CLI/control-api/statements/resolve-statements.ts` line 1808. | No | Several |
| TML-4134 | Removing a discriminator and its variants stops at the document check, with no flag that helps. | Confirmed by reading. The only test, in `mongo-planner.variants.storage.test.ts`, checks that nothing is deleted. | No | Needs a decision |
| TML-4154 | After `--delete Bug`, the CLI still asks about each of Bug's fields. | Confirmed. `plan-questions.ts` handles a removed namespace, not a variant. | No | 1 PR |
| TML-3749, TML-4001 | `db migrate` on an empty database fails for `examples/mongo-demo` and `examples/retail-store`. Two tickets, one defect. | Confirmed for mongo-demo: its contract has a `summary` index and a `posts` validator, and no `ops.json` creates either. Not verified for retail-store. No test runs either chain. | No | 1 PR |
| TML-3610, TML-3929, TML-3809, TML-2830, TML-2447, TML-3803 | | Fixed, see the last section. | | |

## Polymorphism

The polymorphism tickets are in the sections above, because each belongs to one area: TML-3732, #30471, #30781 and #30783 (queries), TML-4134, TML-4135, TML-4154 and TML-4126 (migrations), TML-3235 (types), and TML-4288 (below: a variant field named like a relation of its base).

## Transactions and sessions

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-2875, GitHub #30765 (same request) | No `db.transaction(...)`. | Confirmed. No use of `ClientSession` or `startSession` in the packages. The design is open. | No: new API | Needs a design, then several |
| TML-2282 | A data migration cannot run in a transaction, so a failure can leave it half done. | Confirmed. No sessions in the runner. Depends on TML-2875. | No | Several |
| TML-2313 | No replica set for development, so transactions could not work locally. | Mostly done. The `init` readme gives a `db:up` script that starts an in-memory replica set. I did not find which code writes that script. The quick reference still links to this ticket for the missing transaction API. | No | 1 PR |
| TML-2975 | The upgrade skill must change when transactions land. | Open, waits for TML-2875. | No | 1 PR |

## Types

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-3635 | `_id` is optional in `create()` even when it is a string the user must supply. | Confirmed. `OptionalOnCreate` in `orm/src/types.ts` always includes the `_id` field. | Yes | 1 PR |
| TML-3235 | After `.variant('bug')` the row type is still every variant. An included polymorphic relation is typed as its base. | Partly fixed: `select()` and variant updates were typed by #31469. `variant()` still does not narrow rows (`SelectedRow` takes no variant), and `IncludeRelationRowType` uses the base row. | Yes | 1 PR |
| TML-2951 | A contract typed as plain `MongoContract` gives rows of `unknown` instead of an error. | Confirmed. `contract-types.ts` line 205. | Yes | 1 PR |
| TML-2400 | Contract types widen root names to `string` in some callbacks. | Confirmed. `roots: Record<string, CrossReference>` in the framework contract type. Emitted contracts have literal names. | Framework change | Needs a design |
| TML-3573 | A model with no fields accepts any key in `create()` when the contract is not emitted. | Not verified. Updates are closed (`ClosedWhenEmpty`); creates need a type check to settle. | Yes | 1 PR |
| TML-2633 | `defineContract` from the main package loses model types for inline models. | Not verified. The function was rewritten (`T/9-facade/src/contract/define-contract.ts`), but two integration test files still carry the workaround. | No | Try the two files first |
| TML-3245 | An optional embedded document (`profile Profile?`) is typed as always present. | Confirmed. `EmbedRelationSchema` in `contract-schema.ts` has no `nullable`. | Yes: types and the stored contract change | 1 PR |
| TML-2443, TML-2937 | | Fixed, see the last section. | | |

## Tooling, errors, tests and docs

| Ticket | What a user sees or lacks | State and evidence | Breaking | Size |
| --- | --- | --- | --- | --- |
| TML-4284 | `orm init` in a Prisma 6 project prints four false warnings. | Confirmed. `CLI/orm/init-required-peers.ts` line 225 still asks the registry for a range. | No | 1 PR |
| TML-4265 | `@prisma/orm-mongo` refuses the `mongodb` 8 driver, now npm's `latest`. | Confirmed. Peer `^7.0.0`. #31562 makes `init` install version 7. | See above | Several |
| TML-4018 | Tests never run MongoDB 8.0, the oldest version we say we support. | Confirmed. Still stated in the version support decision record, which says it must be settled before GA. | Raising the minimum is breaking after GA | 1 PR |
| TML-3887 | Some errors speak of internal functions. | Confirmed for MongoDB: `typescriptContractFromPath: ...` in `contract-ts/src/config-types.ts`, "Mongo binding not configured" in the facade. | No | 1 PR |
| TML-4243 | The skill does not say that `await` runs `updateAll` and `deleteAll`, or that `first()` can return null. | Confirmed. `skills/prisma-8/references/queries-mongo.md`. | No | 1 PR |
| TML-3392 | Package-level entries bundle migration code into apps. | Not settled: the list in `packages/0-shared/publish-surface/src/shells.ts` changed since, and I did not trace the MongoDB entries. Counted as open. | Yes | 1 PR |
| TML-3342 | Parallel tests fight over the MongoDB download. | First failure fixed by #30891 (one download per job). The second failure in the ticket, "Port already in use", is not addressed. | No | 1 PR |
| TML-3634 | About 59 ported tests are marked not portable for a reason that no longer holds. | Confirmed. Nine notes under `test/integration/test/ports/engines/non-ported` still match. | No | Several |
| TML-2665 | Migration examples in the skill differ between databases. | Not verified. The skill has been rewritten since. | No | |
| PRS-1572 | Studio's error names the scheme "mongodb+srv:", not MongoDB. Code is in prisma/prisma-cli. | Not checked in that repository. Counted as open. | No | 1 PR |
| TML-2821, TML-2973 | A skill for moving from Prisma 6. | Done, see the last section. | | |
| TML-3576, TML-3410 | | Fixed, see the last section. | | |

## Internal clean-up

No user sees these. All are confirmed in code unless noted.

| Ticket | What it is | Note |
| --- | --- | --- |
| TML-4102 | The driver interface does not name its value types, and `mongodb` is imported by nine source files outside the driver. | Part of the public types, so cheaper before GA. |
| TML-3898 | The deprecated type name check exists twice. | Needs a framework change. |
| TML-3836 | `prepare()` types are copied from SQL. | Needs a decision. |
| TML-3822 | The TypeScript builder keeps a copy of the codec types. | `contract-builder.ts` line 118. |
| TML-3820 | Date and time wrappers are repeated in each target. | |
| TML-3665 | `db sign` logic is written twice. | |
| TML-2234 | Query commands have no visitor. | |
| TML-2287 | A test file is over the size limit: 852 lines, was 740. | |
| TML-2254 | Rename the target folders. | Done, see the last section. |

## GitHub issues

| Issue | State | Linear twin, or where it is covered |
| --- | --- | --- |
| #30310 empty variant fails at run time | Fixed by reading, not run | None |
| #30459, #30471, #30516, #30517 | Confirmed, first table | None |
| #30461 Decimal128 text | Confirmed, accepted | None |
| #30460 unknown codec | Fixed | None |
| #30464 different hashes from the two sources | Fixed | None (work was TML-3553 and TML-3616) |
| #30465 two copies of storage building | Fixed | None (TML-3616) |
| #30466 `field.temporal.timestamp` types | Superseded | None (TML-3607) |
| #30467 say which update operators count as "set explicitly" | Confirmed: the subsystem doc, line 301, still does not list them | None |
| #30468 `nativeType` holds codec names | Superseded: the field is gone from these packages | None |
| #30472 variant field named like a base field | Fixed: `restatedBaseFieldDiffers` | None |
| #30513 `where()` typed `undefined` | Fixed | TML-2937 |
| #30514 `where()` refuses null and lists | Fixed by #30769 (TML-3618) | None |
| #30765 transactions | Confirmed | TML-2875 |
| #30781, #30783 | Confirmed | None |
| #30782 string ids in `.match()` | Confirmed | TML-3788 |
| #30784 misleading `deleteAll()` message | Fixed by #31524 | None |
| #30994 `where({})` counts as a filter | Fixed for MongoDB at run time by #31524. Written mainly about SQL (#31517). | None |

Shared issues that also touch MongoDB, not counted above: #30157 (schemas in several files), #30447 (enum discriminators, twin of TML-3315 and fixed for MongoDB), #30458 (nothing stops a target importing its adapter; the MongoDB test for it was not found), #30497 and #30499 (CLI text and imports, both found with MongoDB), #31381 (`updateFirstOrThrow`), #31597 (error in middleware, Linear TML-4296).

## Tickets that mention MongoDB only in the description

157 matched. I kept those where MongoDB users or MongoDB code are affected. Most of the others mention MongoDB only to say it is out of scope, or are launch content. I checked these less deeply: "read" means I looked at the code named, "ticket only" means I did not.

| Theme | Ticket | What it is | State |
| --- | --- | --- | --- |
| Queries | TML-4240 | `where(or(and()))` passes the "has a condition" check, so a bulk write runs on every document. | Ticket only |
| Queries | TML-4296 | Middleware cannot see the error of a failed query. | Ticket only |
| Queries | TML-3812 | Prepared statements refuse the client itself. | Ticket only |
| Queries | TML-2508 | No `beforeCompile` hook on MongoDB. The other half, changing parameters, exists now. | Read, partly fixed |
| Queries | TML-3169 | `updateAndCount` counts changed documents, not matched ones; undocumented. | Ticket only |
| Queries | TML-2213 | One shared Collection class for SQL and MongoDB. | Ticket only |
| Queries | TML-3899 | Refuse `db` inside a transaction. Waits for TML-2875. | Ticket only |
| Values | TML-3828, TML-3825 | Dates and decimals read as strings by default. Breaking. | Ticket only |
| Values | TML-3826 | Dates from another JavaScript realm. The MongoDB codec now uses `dateOfThisRealm`. | Read, looks fixed for MongoDB |
| Values | TML-2329 | Errors can print a secret value. | Read, confirmed: `decoding.ts` puts a preview in every error |
| Authoring | TML-4288 | A variant field with the name of a base relation is accepted. Breaking. | Read, confirmed |
| Authoring | TML-3832 | A boolean enum with a `false` member fails to emit. | Not verified; the parser was rewritten |
| Authoring | TML-3754 | No "Did you mean" for unknown types on MongoDB. | Read, confirmed |
| Authoring | TML-4006 | The client loads type parameters the CLI refuses. | Read, confirmed |
| Authoring | TML-3331 | `__proto__` as a name. | Read, partly fixed |
| Authoring | TML-2815 | Enums do not work on MongoDB. | Read, fixed for MongoDB |
| Migrations | TML-4120, TML-4125 | See the first table. | |
| Migrations | TML-4143 | Only the first wrong flag is reported. | Ticket only |
| Migrations | TML-4117 | Messages use internal words. | Read, confirmed |
| Migrations | TML-4096 | The re-run text for a data migration does not ask for a repeatable update in both branches. | Read, confirmed |
| Migrations | TML-4089 | Two `db migrate` runs at once can run a data migration twice. | Read: with no origin the MongoDB runner checks nothing |
| Migrations | TML-4095 | A release that changes hashes stops every deploy until someone signs. | Ticket only. The reason to change hashes before GA. |
| Migrations | TML-4065 | Anyone who can write Prisma's collections can change the policies. | Ticket only |
| Migrations | TML-4030 | Three gaps in the advice after a stop. | Read, confirmed for `dirName` |
| Migrations | TML-4037 | Unclear messages when upgrading from an old release. | Ticket only |
| Migrations | TML-3984, TML-3837 | Order can depend on the machine's language. Duplicates of each other. | Read, confirmed: `localeCompare` in five MongoDB files |
| Migrations | TML-4012 | Gaps in the stored-file tests. | Ticket only |
| Types | TML-2372 | A list field is typed as one value after some stages. | Read, partly fixed: `ModelToDocShape` still ignores `many`, plain reads are right |
| Types | TML-2259 | `inc()` compiles on a string field in `db.query`. Breaking. | Read, partly fixed: the ORM checks now |
| Types | TML-3242 | Hover shows long row types. | Ticket only |
| Tooling | TML-4294, TML-4270 | `init` suggests the wrong flags, or moves a package to a new major version. | Ticket only |
| Tooling | TML-3805 | `formatter` was ignored in `defineConfig`. | Read, fixed by #30960 |
| Tooling | TML-3804 | The scaffold's `db.ts` import fails under `nodenext`. | Read, still imports `./contract.d.js` |
| Tooling | TML-2320 | No warning for an old server at first connect. | Read, confirmed |
| Tooling | TML-3738 | App bundles carry schema-reading code. | Ticket only |
| Tooling | TML-4112 | Port the Prisma 6 tests, including `engines-mongo-schema`. | Ticket only |
| Clean-up | TML-2559 | Remove `canonicalVersion`. | Read, fixed: no use left |
| Clean-up | TML-2752, TML-2840, TML-2820 | Driver and middleware interfaces. | Ticket only |

## Linear projects that hold MongoDB work

There is no open project for MongoDB GA. Most open MongoDB tickets are in no project.

| Project | State | Open MongoDB work |
| --- | --- | --- |
| SQLite & MongoDB transactions (P-TML-1042) | In Progress, not touched since June 2026 | TML-2875, TML-2975 |
| [PN] May WS4: Multi-target test harness (P-TML-989) | In Progress, no open tickets | None |
| Agent-Native Prisma ORM (P-TML-1072) | In Progress | TML-2973, done |
| Prisma 8 packages: maturity level in the version (P-TML-1178) | In Progress | The rules for moving a package to GA |
| [PN] Gotchas (P-TML-967) | In Progress | TML-2506 |
| Destructive changes need stated intent (P-TML-1150) | Planned | MongoDB part delivered (TML-3538, TML-3840) |
| Language Tools Support Prisma Next PSL (P-TML-920) | Planned | TML-3229, done |
| Contract-free migration planning (P-TML-1082) | Planned | MongoDB is a separate follow-up, no ticket |
| Contract print and Prisma 7 source follow-ups (P-TML-1146) | Backlog | TML-3331, TML-3338 |
| Prisma 8 RC1 (P-TML-1034) | In Progress | TML-3169 |
| Model and result types (P-TML-1126) | Completed, with TML-3235 and TML-3242 still open | Both |
| Data types own column types (P-TML-1145) | Completed, with TML-3470 and TML-3380 still open | TML-3470 |
| Finished: WS4 MongoDB & Cross-Family Architecture (P-TML-931), [PN] June: Mongo (P-TML-983), Mongo authoring follows the Postgres structure (P-TML-1162), Marker/ledger via typed query AST (P-TML-1035) | Completed | None |
| Cancelled: Query Compiler Preview for MongoDB (P-TML-333), Web-Compatible CLI Preview (P-TML-335) | Canceled | 12 Prisma 6 and 7 tickets are still open in them |

## Duplicates

- TML-3929 and TML-3610: a re-run stops at `createCollection`. Both fixed.
- TML-3749 and TML-4001: example migrations fail on an empty database.
- TML-3788 and GitHub #30782: the query builder sends values as written.
- TML-2875 and GitHub #30765: transactions.
- TML-2937 and GitHub #30513: `where()` on a TypeScript contract. Both fixed.
- TML-3427 and PRS-153: custom collection classes.
- TML-2821 and TML-2973: the upgrade skill. Both done.
- TML-3793 and TML-2442: cause and symptom.
- TML-3984 and TML-3837: order depends on language.
- TML-3243 and TML-3384: what to do when a document does not match the contract.
- TML-3803 and GitHub #30470: the label in `db schema`. Fixed.
- TML-4296 and GitHub #31597: the error in middleware.

## Ready to close

All by reading. The ones marked "try first" deserve one quick run before closing.

### Linear, "mongo" in the title (25)

| Ticket | Evidence |
| --- | --- |
| TML-3929, TML-3610 | `createCollection` has an after-check that compares the options (`M/migration-factories.ts` line 1398), added by #31192. Migrations written before it get their own message. |
| TML-3576 | `mongo()` takes `log` (`T/9-facade/src/runtime/mongo.ts`), and the default now prints to the console (#31244). |
| TML-3410 | `mongo()` closes through the runtime (same file, `close()`; test `mongo-runtime.close.test.ts`). `sqlite.ts` line 314 passes `closeRefusal: 'at-once'`. |
| TML-3739 | The facade's `defineContract` takes `extensions`; test `define-contract.extensions.test.ts` (#30943). |
| TML-3380 | The ObjectId type writes its value in lower case (`spellObjectIdJson`), and equal members are refused (#30711). ObjectId enums are also refused in managed collections. Try first. |
| TML-3803 | Pull request #30476 merged on 12 November. |
| TML-3809 | The upgrade guide in prisma/web, lines 653 to 655, covers the check, the query and `checkDocuments: false`. |
| TML-3229 | Merged as #30160: "register the Mongo attribute namespace and diagnose unknown attributes". |
| PRS-154 | `defineConfig` passes the enum inference codecs (`T/9-facade/src/config/define-config.ts` line 45). |
| TML-3315 | A discriminator may now be a text enum, and each variant's value must be a member (`discriminator-rule.ts` lines 45 to 80), for Prisma schemas and TypeScript alike. |
| TML-2937 | Type tests and integration tests call `where({ ... })` on contracts built in TypeScript, for example `prepare.types.test-d.ts` and `stored-names.e2e.test.ts` (#30769). |
| TML-2830 | Prisma's records are in `prisma_signatures`, `prisma_config` and `prisma_ledger` (`T/1-target/src/contract.prisma`, #31429). |
| TML-2822 | `temporal.CreatedAt`, `temporal.UpdatedAt`, `@onCreate(now())`, and `.mongo({ field })` for names. `@default(now())` is refused with a hint, no longer ignored. The rest of defaults is TML-4182. |
| TML-2448 | `Float` gives `double`; `examples/retail-store/src/contract.json` has it on price fields. |
| TML-2447 | The retail-store migrations create seven collections and none for a variant; variants are `oneOf` branches with the base fields. |
| TML-2445 | `include-names.e2e.test.ts` line 127 loads `users.include('posts')`. |
| TML-2444 | Merged as #30519: filter values go through the field's codec. |
| TML-2443 | String, ObjectId and number codecs have plain JavaScript types (`T/1-target/src/exports/codec-types.ts`). |
| TML-2254 | Folders are now `packages/3-targets/mongo/1-target`, `2-adapter` and `3-driver` (#30829). |
| TML-2973, TML-2821 | `prisma-mongodb-upgrade` is in prisma/skills (pull request 20, merged 10 July). |
| TML-4001 | Duplicate of TML-3749, which has the detail. |
| PRS-153 | Duplicate of TML-3427; its pull request was closed. |
| TML-2442 | Duplicate of TML-3793, which has the cause. |

### Linear, "mongo" in the description

- TML-3805: merged as #30960; MongoDB's `defineConfig` passes `formatter` on (line 80).
- TML-2559: no `canonicalVersion` left in the packages.
- TML-2956: closed out by #30149, "accept ADR 231 and close project workspace".

### GitHub (8)

| Issue | Evidence |
| --- | --- |
| #30784 | The error now says the filter has no condition and to write `where(all())` (`collection.ts` line 1785, #31524). |
| #30514 | `WhereScalarValue` in `orm/src/types.ts` accepts null and lists; tests in `where-list-fields.test-d.ts` (#30769). |
| #30513 | As TML-2937. |
| #30472 | `restatedBaseFieldDiffers`, with the parity case `refused-variant-restated-field-differs`. |
| #30464, #30465 | Both sources build through `buildMongoStorage`; cases in `test/integration/test/authoring/mongo-parity` (#30773, #30846). |
| #30460 | A field whose codec has no MongoDB type is refused at authoring (`fieldBsonType`, #30773). |
| #30466 | The helper was removed; phases are now separate `.onCreate(...)` and `.onUpdate(...)` calls (#30845). |

Two more look fixed but need a check first. #30468: `nativeType` is gone from the MongoDB target and schema reader, except `nativeTypeCodecIds`. #30310: contract output no longer leaves out empty objects (`canonicalization.ts`: "No value is left out"), but the prisma/web upgrade guide, line 708, still says a variant must declare at least one field. Run the issue's example, then fix the guide or keep the issue.
