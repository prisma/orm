---
type: Research
title: "Contract, existing databases and migrations"
description: "Defects and gaps in the contract, the upgrade from Prisma 6, migrations and stored formats."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T06:50:00Z" }
stale_after: "2027-01-07"
---

# MongoDB GA inventory: contract, existing databases and migrations

Checked at main a992a9c81c on 2026-12-24. "Ran" means I ran it: the CLI and client built from main in another workspace (it is main plus changes to the CLI's `migrate` and `status` advice, and nothing in the MongoDB packages), against MongoDB 8.3.18 and 7.0.50 in containers, and the real Prisma 6.19.3 CLI and client writing to the same server. The scratch projects are in `wip/drive/mongodb-ga/scratch-contract/`. "Read" means settled by reading the code. Paths are short: `family/` is `packages/2-mongo-family/`, `target/` is `packages/3-targets/mongo/1-target/src/core/`, `prisma6/` is `family/2-authoring/contract-prisma6/src/`.

States: **confirmed**, **already fixed**, **not verified**. "New" means I found no ticket for it.

## Summary

- The adoption path works end to end for a schema that stays inside what the reader accepts: emit, sign, verify, hand-port to Prisma 8, plan, apply. A failed apply can be finished by running it again. This part is solid.
- The reader refuses constructs that ordinary Prisma 6 schemas use: any literal, `uuid()` or `cuid()` default, any id that is not an ObjectId, any relation with `onDelete`, any self-relation, any many-to-many relation. Against the bar "an existing database can be signed", this is the largest gap.
- Seven defects give wrong data or drop something silently (W1 to W7). Four of them have no ticket (W1, W2, W4, W6).
- The storage hash of a MongoDB contract covers a collection's fields only through its validator. This is the root of three defects and the main format decision to make before GA (F1).

## 1. Silent wrong data or lost settings

### W1. A list field that Prisma 6 left out reads as `undefined`, although its type is an array
- **User sees:** with `tags String[]` in a Prisma 6 schema, `prisma.doc.create()` without `tags` stores no `tags` key. Prisma 6 reads it as `[]`. Prisma 8 returns `tags: undefined` while the type says `string[]`, so `row.tags.map(...)` compiles and crashes. `where({ tags: [] })` does not find the document either. An optional scalar left out does read as `null`, so only lists (and other missing required fields) are affected.
- **Evidence:** confirmed, ran, with a document the real Prisma 6 client wrote. New; TML-3243 is the general question of documents that differ from the contract.
- **At cutover** the same documents stop the migration: the validator lists `tags` under `required`, so `db migrate` stops with `MIGRATION.PRECHECK_FAILED` ("has no \"list\""). Every application that ever omitted a list on create meets this. The published upgrade guide does not mention it.
- **Breaking after GA?** Yes if fixed in the type or the validator (dropping lists from `required` changes the storage hash of nearly every contract). Reading a missing list as `[]` changes behaviour only for rows that are wrong today.
- **Size:** needs a small design (read as `[]`, how filters treat it, whether the validator requires it), then one pull request.

### W2. A collection's own validator is replaced without a question when it is not a `$jsonSchema`
- **User sees:** a collection created with `validator: { qty: { $gte: 0 } }`. `db schema` and `db verify` do not show that validator. `db update` prints "Add validator on Item", asks nothing, and the rule is gone.
- **Evidence:** confirmed, ran. `parseValidator` returns nothing unless the validator has a `$jsonSchema` key (`packages/3-targets/mongo/2-adapter/src/core/introspect-schema.ts`). New.
- **Breaking after GA?** Reporting it in verify, or asking before replacing it, refuses something accepted today. **Size:** one pull request.

### W3. `db verify --strict` passes when a validator has an extra condition
- **User sees:** the live validator is the contract's `$jsonSchema` plus `$expr: {...}`. Writes the contract allows are refused, and strict verify says the database matches. A `collMod` in a migration is also skipped as done.
- **Evidence:** the verify half confirmed, ran. The skip half read, not run (`validatorBodyFilter` in `target/migrations/migration-factories.ts`). TML-4138.
- **Breaking after GA?** Yes. The check is written into `ops.json`, so changing it changes migration hashes for newly written migrations. Already committed files stay readable. **Size:** one pull request.

### W4. The TypeScript builder accepts index and collection options and drops them
- **User sees:** `collectionOptions: { expireAfterSeconds: 3600 }` on a time-series collection: the collection is created with no expiry, documents are kept for ever, and `db verify` passes. On an ordinary collection `db verify --strict` passes too. The same for:
  - collection options kept in the contract and its hash but never applied: `expireAfterSeconds`, `storageEngine`, `indexOptionDefaults`, and `bucketMaxSpanSeconds` and `bucketRoundingSeconds` of a time series;
  - index options that do not even reach the contract: `hidden`, `bits`, `min`, `max`, `bucketSize`, `textIndexVersion`, `2dsphereIndexVersion`. An index written `hidden: true` is created visible. A `2d` index loses its bounds.
- **Evidence:** confirmed. Ran for `expireAfterSeconds`, `storageEngine`, the bucket options, `hidden`, `bits`, `min` and `max`; the rest read. `convertOptions` in `family/9-family/src/core/contract-to-schema.ts`, `MongoIndex` constructor in `family/1-foundation/mongo-contract/src/ir/mongo-index.ts`, `parseIndex` and `parseCollectionOptions` in `introspect-schema.ts`. New.
- **Breaking after GA?** Yes, both ways. Refusing the options breaks a contract accepted today. Applying them makes databases that verify today report drift, and adding index options to the contract changes the hash for anyone who wrote them. **Size:** refusing all of them before GA is one pull request and leaves each free to be added later. Supporting them is several.

### W5. Changing a field's stored name or type is invisible when the collection has no validator
- **User sees:** on a `tolerated`, `external` or `observed` collection, and on **every** collection of a Prisma 6 schema, changing `title` to `title @map("t")`, or `n Int` to `n String`, gives the same storage hash. `db verify` passes, `db update` plans nothing, and existing documents read as missing the field.
- **Evidence:** confirmed, ran for both a Prisma 6 schema and a `tolerated` collection. TML-3641 describes the second and not the first.
- **Breaking after GA?** Yes: putting fields into the hash changes every MongoDB storage hash. See F1. **Size:** needs a design.

### W6. After a Prisma 6 schema change, the saved contract copy is stale and the cutover plan is computed from it
- **User sees:** sign with `title`, `n`; later the Prisma 6 schema has `headline` instead; emit and sign again. Both contracts have one hash, so `migrations/snapshots/<hash>/` keeps the first. At cutover, `migration plan` stops and asks whether to rename or delete `Doc.n` and `Doc.title`, fields the schema dropped long ago. The advice offers `--rename Doc.n:Doc.headline`, which is wrong. I did not follow that advice to its end.
- **Evidence:** confirmed, ran. A snapshot is never rewritten when its folder exists ("Contract snapshots live in a content-addressed store" explains why that is thought safe). New. It hits the documented path: the guide tells users to emit and sign after every Prisma 6 schema change.
- **Breaking after GA?** Fixed by F1 (hash changes), or by replacing the snapshot when a Prisma 6 source signs (no break). **Size:** one pull request for the second.

### W7. A binary value loses its BSON subtype when read and written back
- **User sees:** a UUID stored by another driver as binary subtype 4 is written back as subtype 0, and then no longer equals other subtype 4 values.
- **Evidence:** confirmed, read only: `binaryDecode` and `binaryEncode` in `target/bson-scalar-helpers.ts`. GitHub #30459. **Breaking after GA?** Yes if fixed by refusing other subtypes on read. **Size:** one pull request.

## 2. Upgrading from Prisma 6

### What the reader does with each schema feature

| Prisma 6 feature | Reader |
| --- | --- |
| `String`, `Boolean`, `Float`, `DateTime`, `BigInt`, `Bytes`, `Json`, and lists of them | Read. The codec matches what Prisma 6 stores; checked against documents Prisma 6 wrote |
| `Int` | Read as a BSON long presented as a `number`. In a Prisma 8 schema `Int` means a BSON int, so a hand port must write `Int64Number` or `BigInt(as: number)` |
| `@db.String`, `@db.ObjectId`, `@db.Bool`, `@db.Int`, `@db.Long`, `@db.Double`, `@db.Date`, `@db.BinData`, `@db.Json` | Read. `Bytes @db.ObjectId` becomes a hex string |
| `@db.Timestamp` | Refused (U9) |
| Composite types | Read, except `@map` (U7) and `@default` (U1) on their fields |
| Enums, `@map` on members | Read. Application code sees the stored value `'admin'`, not the member name `ADMIN` |
| `@default(auto())` on the id, `@default(now())`, `@updatedAt` on a required field | Read |
| Any other `@default`, on a model or composite field | Refused (U1) |
| `@default(now())` or `@updatedAt` on an optional field | Refused (U3) |
| `@id` that is not an ObjectId in `_id` | Refused (U2) |
| `@relation(fields, references)`, one-to-many, one-to-one | Read |
| `onDelete`, `onUpdate`, even at their default value | Refused (U4) |
| Self-relation | Cannot be read at all (U5) |
| Many-to-many by id lists | Refused (U6) |
| `@unique`, `@@unique`, `@@index` with `sort`, `@@fulltext`, `map`, `name` | Read, under the names Prisma 6 gives |
| Index on a composite field, `@@index([address.city])` | Refused (U8) |
| `@ignore`, `@@ignore` | Read; left out of the contract |
| `Unsupported("...")`, `view` | Refused (U9) |

Every refusal is a diagnostic at the line, says what the edit does to the running Prisma 6 application, and nothing is approximated. `prisma6/interpreter.ts`; all of the refusals above except `view` were run.

### U1. Every default except `now()` is refused
- **User sees:** `active Boolean @default(false)`, `role Role @default(USER)`, `id2 String @default(uuid())` stop `contract emit`. The user must remove the default from the schema the live Prisma 6 application uses and pass the value in every create.
- **Evidence:** confirmed, ran for `false`, `0`, `"x"`, an enum member, `[]`, `uuid()`, `cuid()`, `dbgenerated()`, `auto()` off the id, and a composite field. The cause is that Prisma 8 on MongoDB can fill only `now()`: `@onCreate(false)`, `uuid()`, `uuid(7)`, `cuid(2)`, `ulid()`, `nanoid()` and `auto()` are all refused in Prisma 8 PSL too. TML-4182, and the still open TML-2822, whose three gaps are all fixed.
- **Breaking after GA?** Accepting them later is additive. The `execution` section already has the shape. **Size:** several: generators, literals, reader.

### U2. A model whose id is not an ObjectId is refused
- **User sees:** `id String @id @default(uuid()) @map("_id")`, legal in Prisma 6, stops the emit. The guide's remedy is to rewrite every id, every reference and every id stored elsewhere.
- **Evidence:** confirmed, ran. The refusal is only in the reader. Prisma 8 PSL accepts `id String @id @map("_id")`, and Prisma's own `prisma_signatures` uses it. So the message "Prisma 8 identifies a MongoDB document by an ObjectId" is false. New as a ticket.
- **Breaking after GA?** No. **Size:** one pull request for ids with no default; `uuid()` and `cuid()` ids also need U1.

### U3. An optional field with `now()` or `@updatedAt` is refused
- **Evidence:** confirmed, ran. The message says Prisma 8 "cannot express [it] on an optional field yet". Prisma 8 PSL accepts `up DateTime? @onCreate(now()) @onUpdate(now())`; ran. The refusal is out of date. New.
- **Breaking after GA?** No. **Size:** a small part of one pull request.

### U4. Referential actions are refused
- **User sees:** `onDelete: Cascade` must be removed, which changes the running Prisma 6 application, and Prisma 8 enforces nothing. Even an action equal to Prisma 6's default is refused, although the message says removing it changes nothing.
- **Evidence:** confirmed, ran. TML-3339. **Breaking after GA?** If actions are added later and are stored on relations, additive as long as they are opt-in. Turning on Prisma 6's defaults later (`Restrict` on a required relation) would break. **Size:** needs a decision, then several.

### U5. A schema with a self-relation cannot be read
- **User sees:** Prisma 6 refuses a self-relation without `onDelete: NoAction, onUpdate: NoAction`; Prisma 8 refuses it with them. The only way out is to delete the relation fields from the Prisma 6 schema and rewrite the Prisma 6 code that uses them.
- **Evidence:** confirmed, ran both sides (Prisma 6.19.3 `validate` error P1012). The upgrade guide says so. Prisma 8 PSL accepts the self-relation itself. No separate ticket.
- **Breaking after GA?** No. **Size:** one small pull request: accept `NoAction`, which Prisma 8 already does.

### U6. Many-to-many relations by id lists are refused
- **Evidence:** confirmed, ran in the reader and in Prisma 8 PSL. The contract has no many-to-many cardinality for MongoDB (`contract-schema.ts`). I found no ticket. **Breaking after GA?** Additive in the contract; a new relation shape needs a later format version. **Size:** needs a design (contract, `include`, writes).

### U7. `@map` on a field of a composite type is refused
- **Evidence:** confirmed, ran, in the reader and in PSL. Value objects have no place for a stored name. The workaround renames the field in the Prisma 6 application. **Breaking after GA?** Additive if the default is left out of the hash. **Size:** needs a small design; it touches the validator, ORM, pipeline builder and planner.

### U8. An index on a field inside a composite type is refused everywhere
- **Evidence:** confirmed, ran: the reader, PSL (`PSL_INVALID_INDEX`), and TypeScript (`index({ 'v.city': 1 })` gives `CONTRACT.FIELD_UNKNOWN`). So Prisma 8 cannot describe the index at all, and for this common MongoDB pattern the user must drop it or live with a strict verify failure, and `db update` would drop it. No ticket found. **Breaking after GA?** No. **Size:** one pull request.

### U9. `@db.Timestamp`, `Unsupported`, `view`
- **Evidence:** confirmed; the first two run, `view` read. `Unsupported` could be read as `Bson`, which takes any value. **Breaking after GA?** No. **Size:** one pull request each, low use.

### U10. Signing, taking over, and documents that do not fit
- **Signing works** on a database laid out by Prisma 6, and strict verify reports nothing; ran, and tested in `test/integration/test/cli-journeys/prisma6-source.e2e.test.ts`. The test creates the layout by hand; no test runs Prisma 6 itself.
- **Signing looks at no documents.** I signed a database holding a value outside the enum and a string in a `DateTime`. Nothing said so. This matches PostgreSQL's meaning of "signed" but not what a user may assume. TML-3243.
- **Taking over works.** The plan is a baseline plus one "Add validator" per collection. Before each one, `db migrate` checks the documents. It stops with the count, one `_id`, what is wrong with it and the query that finds the rest.
- **Reads after signing:** an Int holding a fraction, or a Json field holding a BSON-only value, fails with `RUNTIME.DECODE_FAILED`. Read, and stated in the guide.
- **Not verified:** time taken by the document check on a large collection; it is an unindexed scan.

### U11. Taking over means closed, strict validators, with no way out in PSL
- **User sees:** after cutover, any write with a field the contract does not name fails, whichever program makes it. `additionalProperties: false`, `validationLevel: strict` and `validationAction: error` are fixed. A collection shared with a Python job or Mongoose must be fully described. Only TypeScript can opt out, through a control policy, which also gives up planned index and option changes.
- **Evidence:** confirmed, ran and read (`validatorOf` in `family/1-foundation/mongo-contract/src/derive-json-schema.ts`). `moderate` and `warn` exist in the contract format, but no source can write them. No ticket for the setting; TML-3736 covers control policy in PSL.
- **Breaking after GA?** An opt-in setting is additive. Changing the default is not. **Size:** one pull request after a decision.

### U12. Server versions
- Prisma 8 states MongoDB 8.0 as the minimum. Prisma 6 documents 4.2 (its documentation, not checked). MongoDB 7.0 is still widely used.
- **Nothing refuses an older server.** On 7.0.50, `db init`, writes, reads and `db verify` all ran without a word. Only `orm init --probe-db` compares the version, and only warns. The SQL targets check at signing. TML-4180, TML-2320.
- **The minimum is not tested:** CI runs 8.2. TML-4018, whose text says it must close before MongoDB GA.
- **Breaking after GA?** Yes: refusing an old server later stops working applications. **Size:** one pull request.

### U13. The MongoDB package README is out of date
- `packages/3-targets/mongo/9-facade/README.md` says the id is the field `_id` (it keeps its name `id`), that indexes are matched without their names (the name is compared), and that an unset optional field may read as absent (it reads `null`). Confirmed, ran. `contract-prisma6/README.md` repeats the first and third. `contract-psl/README.md` says PSL has no collation, partial filter or wildcard projection; it has all three attributes. **Size:** one pull request.

## 3. A database with no schema

### A1. `contract infer` and `contract print` do not exist for MongoDB
- **User sees:** `CONTRACT.INFER_UNSUPPORTED` and `CONTRACT.PRINT_UNSUPPORTED`. An existing database with no Prisma 6 schema needs a contract written by hand, and the cutover in section 2 needs the Prisma 6 schema ported by hand, including every index name. PostgreSQL has both commands.
- **Evidence:** confirmed, ran. TML-3735. Prisma 6's `db pull` samples documents; reading only collections, indexes and validators, as the ticket proposes, gives an empty model for a collection with no validator.
- **Breaking after GA?** No. **Size:** print is one or two pull requests and would remove the hand port. Infer by sampling needs a design.

## 4. Contract authoring

| | PSL | TypeScript |
| --- | --- | --- |
| Models, value objects, enums, references, variants | Yes | Yes |
| Collection options (capped, collation, clustered, change stream images, time series) | No | Yes, but see W4, C1, M1 |
| Control policy | No | Yes |
| Embedded models with their own identity (`owner`) | No (TML-2250, not read) | Yes |
| Index kinds: single, compound, text, `2dsphere`, `2d`, hashed, wildcard, TTL, sparse, partial, collation | Yes, with one `type` per index | Yes, a kind per field |
| Index inside a value object | No | No |
| Generated values | `now()` only | `now()` only |
| Literal default | No | No |
| Many-to-many, stored name in a value object | No | No |
| Validation level or action, unions | No | No |

A parity test compares the two for what both can write (`test/integration/test/authoring/mongo-parity.test.ts`). The first two gaps in PSL are TML-3736. Additive, not breaking. One or two pull requests.

### C1. A time-series collection cannot be created
- **User sees:** `db init` fails with `CLI.UNEXPECTED` and "'timeseries' is not allowed with 'validator'". It works only with `controlPolicy: 'tolerated'`. Then verify warns about the index MongoDB creates, and `db update` can plan to drop that index (TML-3542; I saw the planned drop only for a collection that was being removed).
- **Evidence:** confirmed, ran on 8.3.18. TML-4131. **Breaking after GA?** The fix changes the hash of such contracts, but none can have been applied as managed. **Size:** one pull request for both tickets.

### C2. Names MongoDB rejects are accepted
- `@map("o.d")`, `@map("$x")` and `@@map("system.x")` emit without complaint and fail at insert or apply. Confirmed, ran the emit. TML-4142. **Breaking after GA?** Yes, by the letter of the policy: a contract one release accepts, every later release accepts. **Size:** one pull request.

### C3. An embedded model cannot be marked optional
- The contract has no `nullable` on an embed relation, so its type says present when it may not be. Confirmed by reading `EmbedRelationSchema`. TML-3245; its example in PSL does not apply, because PSL has no embedded models. **Breaking after GA?** Yes: a result type changes. **Size:** one pull request.

### C4. Smaller limits
- Enums over long, date, decimal, binary or ObjectId are refused, because the stored validator can hold only JSON values. Not run. TML-3470. Lifting it changes how a validator is stored (F5).
- A validator doubles at each layer of nested value objects with two fields of the next. Read, not run. TML-3597. The fix changes hashes.

## 5. Migrations

### What works
- Planning offline from two contracts: collections, indexes, validators, renames of collections, fields, nested keys and enum values, removals, type conversions, filling new required fields, variants. Every loss is asked about. Covered by some 25 end-to-end files, `test/integration/test/cli-journeys/*.mongo.e2e.test.ts`.
- **Running again after a failure.** Ran: a failed unique index after two `createCollection` operations; the rerun skipped what was done and finished. TML-3610 and TML-3929 (still open) are **already fixed**. So is TML-3779: a duplicate-key failure is now `MIGRATION.EXECUTION_FAILED` with clear advice.
- **Leaving a partly applied migration.** Ran: emit the old contract, run `db update`, and it removed the validator that had been added and signed. Between the two, the old application's writes to that collection can fail. No message says that this is the way back.

### Compared with PostgreSQL at GA

| | PostgreSQL | MongoDB |
| --- | --- | --- |
| Failure | The whole run rolls back | Operations before it stay; run again |
| Concurrent runs | A lock | Detected at the end, by comparing the signature |
| Data transform that fails half way | Rolls back | Stays half done unless its check finds the rest. TML-2282 |
| Checks the server provides what the contract needs | Yes | No. TML-4180 |
| Stores each migration's contract in the database | Yes | No. Studio reads PostgreSQL's copy to show history |
| Infer and print | Yes | No |

The first two follow from MongoDB and are recorded decisions.

### M1. A collection with a default collation and any index cannot be migrated
- **User sees:** `collectionOptions: { collation: { locale: 'en', strength: 2 } }` with one index. `db init` creates both, then fails with `MIGRATION.POSTCHECK_FAILED` ("index t_1 exists on m"), and the database is never signed. Running again cannot help.
- **Evidence:** confirmed, ran. TML-3612 describes only the verifier; it also blocks the apply. **Workaround (not run):** write the collation on every index. **Breaking after GA?** The check is stored in `ops.json`, so files written before the fix keep failing. **Size:** one pull request.

### M2. A data transform that names an ObjectId or a Date cannot be applied
- **User sees:** `rawUpdateMany('A', { _id: new ObjectId('...') }, ...)` or a `new Date(...)` in `migration.ts`. Running the file succeeds. `db migrate` then refuses with `MIGRATION.CONTRACT_SPACE_VIOLATION`: the stored hash does not match. It says to run the file again, which gives the same error for ever.
- **Evidence:** confirmed, ran for each alone. `ops.json` holds the hex string and the ISO text, and the hash was taken before that conversion. TML-4140 suspected a silent no-op; what happens is this loud dead end. If only the hash were fixed, the silent no-op would appear. A user who writes the hex string directly still gets the silent no-op (not run).
- **Breaking after GA?** Yes: `ops.json` needs a way to hold BSON values, a new shape in a stored format. **Size:** needs a small design, one or two pull requests. See F4.

### M3. A data transform written with the typed query builder cannot be applied
- **User sees:** `run: () => q.from('A').match(...).updateMany(...)` type-checks and writes `ops.json`. `db migrate` refuses with `MIGRATION.INVALID_OPERATION_ENTRY`, "Unknown DML command kind: updateMany", and asks the user to report a bug in Prisma. The architecture page for MongoDB says migrations are written with this builder.
- **Evidence:** confirmed, ran. TML-2506. **Breaking after GA?** New operation kinds need a later format version. **Size:** one pull request.

### M4. Smaller gaps
- `db verify` and `db update` miss a collation setting removed from the contract. Read, not run. TML-3795.
- Two cases of adding or removing variants have only by-hand routes. Not verified. TML-4134, TML-4135.
- A collection storing several root models pairs them by position when comparing validators, which can give wrong advice. Read; no loss, because documents are checked first. TML-4155. The fix changes hashes.

## 6. Stored formats and hashes: what cannot change after GA

The rules that turn `storage` into a hash are already frozen by 8.0.0 for the whole major, for MongoDB too (the record "A hash covers what a contract means, by rules that do not change within a major"). What stays open until MongoDB GA is what a release writes into `storage`. After GA, "you do not have to generate them again" and "none to its database" apply. So everything that changes a validator, or adds something to `storage` for an unchanged schema, belongs before GA.

### F1. `storage` does not describe a collection's fields, except inside the validator
- A collection with no validator has no field names or types in `storage`. That causes W5 and W6, and makes a Prisma 6 contract's hash cover only collection names and indexes. TML-2961 proposes a field map per collection.
- **Breaking after GA?** Yes: every MongoDB storage hash changes. Every signature, migration, ref and snapshot must move. **State:** confirmed, ran. **Size:** needs a design, then several.

### F2. What the derived validator says
Each of these is in the hash of every managed collection, so each default is final at GA:
- closed objects, strict level, error action (U11);
- a required list must be present (W1);
- one exact numeric type: `long` refuses an int, `double` refuses a long. A number written from `mongosh` or another driver is often an int or a double, so a document check at cutover will meet these. Ran for int in a long field;
- several root models are not named in it (TML-4155), and nesting repeats (TML-3597);
- time series get one (C1).
- **Size:** one design pass over all of them, then one or two pull requests.

### F3. Two contracts that mean the same have different hashes
- Swapping two variants in the schema changes the hash and plans a validator change. Confirmed, ran. A contract without the optional `kind` keys also hashes differently (read). TML-4003.
- **Breaking after GA?** Yes. If `oneOf` is sorted in the hash rules, it is forbidden within the major already, for every family, unless MongoDB is allowed an exception while it is Early Access; sorting where the validator is derived is not a rule change. That makes the second route the open one. **Size:** one pull request.

### F4. `ops.json` cannot hold a BSON value
- See M2. The same limit applies to partial filters and enum values in a validator (C4). A format for BSON values, such as Extended JSON, must be chosen before users commit migrations. Readers are strict, so 8.0 readers will refuse whatever is added later.
- Postchecks are part of `ops.json` and the migration hash. W3 and M1 each fix one, so both belong before GA.

### F5. Options in the format that do nothing
- `expireAfterSeconds`, `storageEngine`, `indexOptionDefaults`, `bucketMaxSpanSeconds` and `bucketRoundingSeconds` are in the contract and its hash without effect; `clusteredIndex` keeps only its name. See W4.

### F6. Places reserved for later that look safe
Read only. These can be added after GA, with a later format version, without changing what an existing contract hashes to: many-to-many relations, a stored name in a value object, `nullable` on embed relations (C3 changes the type), control policy and collection options in PSL, more generators, capabilities (MongoDB lists none, so every contract has the same profile hash).

### F7. Prisma's own collections
- `prisma_signatures`, `prisma_config` and `prisma_ledger` have closed validators of their own and a migration history in the `_prisma` contract space, so a new field or a contract store can arrive as a migration. Their hashes are pinned in `prisma-collections-hashes.test.ts`. Read, and seen in a live database. I found nothing here that must change before GA.
- The ledger stores a migration's operations in one document, so MongoDB's 16 MB document limit applies to one migration's operations. Read; not run.

## Not verified

- The silent half of TML-4138 (a skipped `collMod`), TML-3470, TML-3597, TML-3795, TML-4134, TML-4135, and a hand-written hex string filter matching nothing.
- Following the wrong rename advice in W6 to its end.
- MongoDB 8.0 itself, versions below 7.0, sharded clusters, Atlas, and MongoDB-compatible services.
- Whether Prisma 6 `db push` keeps working after Prisma 8 signs; the package README says the team ran it.
- Large collections: document check time, index build time.
- Two people running `db migrate` at once.
