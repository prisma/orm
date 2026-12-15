# Slice 5, MongoDB: plan

Part of [the slice spec](spec.md) and [the plan](../../plan.md). This plan says how MongoDB gets the Prisma space, the contract space for the records Prisma keeps for itself in a database. It was written on 2026-12-14 from `main` at `b640589093`, after reading the design, the amendments, the slice spec, ADRs 021, 190, 320, 338 and 339, the Migration System and MongoDB Family subsystem docs, the glossary, MySQL's implementation (the most recent target to do this) and MongoDB's current code. Like the design, it is our best effort: its purpose is fixed, its mechanism is open to challenge on evidence.

Today MongoDB keeps everything in one collection, `_prisma_migrations`: one contract signature document per contract space (`_id` and `space` both the space id), the database's policies under the application signature's `meta.policies`, and the ledger documents (`type: 'ledger'`). The collection is created by the first insert, so there is no bootstrap code to delete, only implicit creation to stop. The document shapes have not changed since `8.0.0-rc.1` (checked against the tags `v8.0.0-rc.1`, `rc.10`, `rc.20` and `main`); `meta.policies` appeared with ADR 320 in a later release candidate.

## Where the spec is wrong or silent for MongoDB

- **The client's check on first use does not exist on MongoDB.** The MongoDB runtime never reads a contract signature (nothing under `packages/2-mongo-family` or `packages/3-targets/mongo` reads one outside the control plane). So the reading commands on MongoDB are `db verify`, `migration status`, `migration log`, `db migrate --show` and dry runs. Adding a runtime check is outside this project.
- **The fields are not `space`, `core_hash`, `profile_hash`.** MongoDB keys a document by `_id`, and its documents already use camelCase names that ADR 190 documents. Section 1 proposes the fields; the naming choice is open question 2.
- **"The runner's check that the policies did not change under it"** cannot work on MongoDB as it does today once the policies leave the signature document. MongoDB has no lock, and today the guard is part of the application signature's compare-and-swap. Section 6 moves the guard to the config document and stops guarding the signature write with the policies. That reverses one sentence of ADR 320 ("writes the application space's signature only while the signature still records them"); open question 4.
- **"Columns" and "tables" in the first migration's checks** become collection options (validators) and documents, since a collection has no columns. Section 3.
- **The docs list** misses ADR 198, the error reference, the doc comment in the MongoDB query builder that uses `_prisma_migrations` as its example, the MongoDB demo's README and the skill's quickstart. `scripts/lint-marker-word.mjs` needs no change for MongoDB: none of its names contain "marker".
- **"No framework change is expected"** holds for the mechanism. One framework doc comment becomes wrong (section 9).

## 1. The Prisma space on MongoDB

### The three collections

All three sit in the application's database, beside its own collections, as on MySQL.

| Collection | One document per | Fields |
| --- | --- | --- |
| `prisma_signatures` | contract space | `_id` (the space id, a string), `storageHash`, `profileHash`, `invariants` (array of strings), `updatedAt` (date) |
| `prisma_config` | database | `_id` (always `1`), `policies` (the policies in the stored form the framework parses, any BSON value) |
| `prisma_ledger` | applied migration | `_id` (an ObjectId, so the natural order is the apply order), `space`, `from`, `to`, `migrationName`, `migrationHash`, `operations` (array), `appliedAt` (date) |

What changes from `_prisma_migrations`: the signature loses `space` (it repeated `_id`), `contractJson`, `canonicalVersion`, `appTag` and `meta` (amendments section 3: nothing reads them; `meta` held only the policies, which move to `prisma_config`). The ledger loses `type` (it only told ledger documents from signatures in a shared collection) and `edgeId` (always `from->to`; nothing reads it). The fields a later release must keep forever, because every release reads the Prisma space's own document through them before it knows the collections' form, are `_id`, `storageHash`, `profileHash` and `invariants` of `prisma_signatures`; the adapter reads that document with a projection of those four, as MySQL selects four columns.

**Indexes.** None beyond `_id`, as today. The ledger is read by `space` and sorted by `_id`; it holds one document per applied migration, so a scan is cheap. A later release may add an index; that is an addition.

**Validators.** Each collection gets the `$jsonSchema` validator its model derives, as every managed MongoDB collection does (closed: `additionalProperties: false`, `validationLevel: strict`, `validationAction: error`). `policies` and `operations` use the `Bson` type, which the validator does not constrain, so a release candidate's malformed policies are moved as they are and read as unreadable, as on the SQL targets. `prisma_config`'s validator also allows only `_id: 1` (`enum: [1]`), the MongoDB form of MySQL's `prisma_config_single_row` check; the contract cannot declare it, so, as on SQLite and MySQL, its hash does not cover it. Reasons for validators: they are MongoDB's idiomatic form of a column type; they make "is this collection Prisma's?" one comparison (section 3); and the contract would otherwise describe validators the database does not have. Open question 3.

### The contract and how it is authored

The contract is PSL, like the SQL targets':

```prisma
// use prisma-8

model Signature {
  space       String   @id @map("_id")
  storageHash String
  profileHash String
  invariants  String[]
  updatedAt   DateTime

  @@map("prisma_signatures")
}

model Config {
  id       Int  @id @map("_id")
  policies Bson

  @@map("prisma_config")
}

model Ledger {
  id            ObjectId @id @map("_id")
  space         String
  from          String
  to            String
  migrationName String
  migrationHash String
  operations    Bson
  appliedAt     DateTime

  @@map("prisma_ledger")
}
```

To confirm in the first step of building: that MongoDB's PSL accepts `String[]` and `Bson` here and that `DateTime` stores a BSON date, so the derived validators match what the runner writes today.

### Where the files live

In `packages/3-targets/mongo/1-target`, laid out as MySQL's:

- `src/contract.prisma`, the emitted `src/contract.json` and `src/contract.d.ts`, and `src/contract-types.ts`.
- `migrations/<timestamp>_create_prisma_collections/` with `migration.ts`, `migration.json` and `ops.json`; `migrations/refs/head.json`; `migrations/snapshots/<hash>/`.
- `src/core/prisma-collections.ts`: the three names, the four fields every release reads, the release candidates' `_prisma_migrations`, `isReservedCollectionName`, and the phrases messages use for where the records are kept and where the release candidates kept them.
- `src/core/migrations/control-target.ts`: `mongoTargetDescriptor` gains `contractSpace: contractSpaceFromJson<MongoContract>({ spaceId: PRISMA_SPACE_ID, contractJson, migrations, headRef })`. `MongoControlTargetDescriptor` already extends the framework's target descriptor, which has the optional `contractSpace`, so the client's phase picks it up with no framework change.

The emit config sits in the adapter package, because a config names an adapter and the adapter depends on the target: `packages/3-targets/mongo/2-adapter/prisma-collections.config.ts`, with the script `emit:prisma-collections`, mirroring `packages/3-targets/mysql/1-mysql/2-adapter/prisma-tables.config.ts`. The first migration is written by hand, because the planner cannot produce the checks or the moves, and its `ops.json` and `migration.json` are emitted by running its `migration.ts` with that config. Its names and validators are written out in the file, not taken from shared constants, so a later change to those cannot change this migration. A unit test checks that the validators it creates equal those the contract derives, plus the `_id` enum.

This is the first contract space a MongoDB package carries (today only tests build MongoDB contract spaces), so the first step of building is a small spike: emit the contract into the target package, load it with `contractSpaceFromJson`, deserialize it through the MongoDB family, and serialize and deserialize the hand-built operations below (operations with an empty `execute` or `run`, a `$merge` pipeline, a drop with a postcheck).

## 2. The first migration, and how it moves a release candidate's documents

MongoDB has its own operations: a DDL operation runs `execute` commands and checks with `listCollections` and `listIndexes`; a data operation runs query plans and checks with queries. A data operation cannot carry DDL and the other way round, so each step is its own operation. The operation ids begin `_prisma.`, as MySQL's do. In order:

1. **Check the release candidates' collection's documents** (data operation, precheck only). When `_prisma_migrations` exists, every document in it is either a signature document (string `_id` equal to its `space`, string `storageHash` and `profileHash`, `invariants` absent or an array of strings, `updatedAt` absent or a date) or a ledger document (`type: 'ledger'`, string `space`, `from`, `to`, `migrationName`, `migrationHash`, array `operations`, date `appliedAt`). Anything else stops the command before anything changes, because the collection is dropped at the end and that document would be lost. The message names the collection and says how to keep the document.
2. **Check the release candidates' collection itself** (DDL operation, precheck only): `_prisma_migrations`, if present, is a collection and not a view, and no view reads from it (`options.viewOn`), since the view would be left reading nothing.
3. **Check that collections of Prisma's names are Prisma's** (DDL operation, precheck only). Section 3.
4. **Create** `prisma_signatures`, `prisma_config` and `prisma_ledger`, one DDL operation each, with its validator. No precheck; postcheck "the collection exists", so the runner skips it when it does. These are written by hand, not with the `createCollection` factory, because that factory's postcheck compares the collection's options exactly and would refuse a `prisma_signatures` a later release has changed.
5. **Move the ledger documents** (data operation): an aggregation on `_prisma_migrations` that matches `type: 'ledger'`, keeps the fields above with their `_id`, and ends in `$merge` into `prisma_ledger` on `_id` with `whenMatched: 'keepExisting'` and `whenNotMatched: 'insert'`. Postcheck: no ledger document in `_prisma_migrations` lacks a document of its `_id` in `prisma_ledger` (a `$lookup`).
6. **Move the signature documents** (data operation): the same for every signature document except one of the space `_prisma`, whose document only the runner writes. `invariants` defaults to `[]` and `updatedAt` to the time of the move when absent.
7. **Move the policies** (data operation): the application's signature document (`_id: 'app'`) when it has `meta.policies`, projected to `{ _id: 1, policies: <meta.policies as stored> }` and merged into `prisma_config` with `keepExisting`. Policies stored as `null` are moved as stored and read as unreadable, as on PostgreSQL. Postcheck: no such document while `prisma_config` is empty.
8. **Drop `_prisma_migrations`** (DDL operation, class `destructive`): postcheck "the collection does not exist". MongoDB 8.0, the minimum this target supports, drops a missing collection without an error.

Then the runner writes the `_prisma` signature document and the ledger document of this migration, as for any space.

**Each step is skipped when its result holds.** The checks change nothing. A create is skipped when the collection exists. A move is skipped when every document has its copy; when it runs, `$merge` with `keepExisting` copies only the documents an earlier run did not, keyed by `_id`, so nothing is copied twice and the ledger keeps its order. On a fresh database `_prisma_migrations` does not exist, so the checks pass, the moves find nothing and the drop is skipped.

**When it stops part way.** MongoDB commits each command as it runs (no transactional DDL, and `$merge` cannot run in a transaction), so ADR 190's model holds: no step is undone, and the next command that changes the database runs the first migration again and finishes it. The order makes the stop visible: the copies come before the drop, and the drop comes before the runner writes the `_prisma` document. So the move has finished exactly when `prisma_signatures` holds the `_prisma` document, as on MySQL. A run that stops after the drop and before that write leaves every record moved; readers read them, `db verify` reports the Prisma space's row as missing, and the next command writes it.

**How readers detect an unfinished move.** As MySQL's `readPrismaTablesState`, in a new `packages/3-targets/mongo/2-adapter/src/core/prisma-collections-state.ts`. Before any read outside the Prisma space, the adapter lists the collections named `prisma_signatures` and `_prisma_migrations` (one `listCollections` with a name filter) and, if `prisma_signatures` is there, looks for its `_prisma` document:

- The `_prisma` document exists: read the new collections; a `_prisma_migrations` seen now was created again by a release candidate's tool (it creates the collection on its first write) and is ignored.
- No `_prisma` document and `_prisma_migrations` exists: the read throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` (named `CONTRACT.PRISMA_SPACE_BEHIND` when this plan was written), with `spaceId` as its only payload, whether the space's migration has not run or stopped part way.
- Otherwise read the new collections; a missing one reads as empty.

Reads of the Prisma space's own document and ledger skip this, so the phase can find that the first migration has not run.

MongoDB needs no "cannot tell" case like MySQL's. On MySQL that case serves a role granted the release candidates' tables by name. MongoDB's `listCollections` without `authorizedCollections` either lists every collection or is refused; a refusal fails the read with `CONTRACT.SIGNATURE_READ_FAILED` (or `CONTRACT.DATABASE_POLICIES_READ_FAILED` for the config read), never reads as "missing". The common MongoDB roles (`read`, `readWrite`, `dbOwner`, Atlas's built-in roles) can list collections.

**Two commands at once.** MongoDB has no lock. Two first commands both run the first migration: the creates and copies are idempotent, but two concurrent `$merge` stages may collide on an `_id`, and the later `initSignature` of `_prisma` fails on the duplicate `_id`. Today a duplicate key on `initSignature` is not recognised as a concurrent change, for any space: the driver's error goes through the runner's generic handling of thrown errors. The runner catches it and returns `MIGRATION.CONCURRENT_CHANGE`, as it does for a lost compare-and-swap. The framework's phase retries only on `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`, so the second command then fails with a clean error, and running it again finds the space at its head. The records are correct either way. Open question 5 has the alternative.

**A release candidate's tool during the move.** A document a release candidate writes into `_prisma_migrations` after its copy and before the drop is lost, as on MySQL. The upgrade instructions already say every service and pipeline that changes the database moves to `8.0.0` together.

## 3. What the first migration checks before adopting a collection of these names

Operation 3 above, one precheck per condition, each with a message that names the collection and says what to do (rename it with `db.<name>.renameCollection(...)`, change the contract and every other place that names it, run the command again):

- None of the three names is a view (MongoDB gives views and collections names from one set).
- `prisma_signatures`, when it exists, has a validator that declares `_id`, `storageHash`, `profileHash` (strings) and `invariants` (array). That is how a later release's form of the collection is still taken as Prisma's: within Prisma 8, a later migration of the space may add indexes and optional validator properties (an earlier release still writes documents without them), and nothing else.
- `prisma_config` and `prisma_ledger`, when they exist, have exactly the validator the first migration creates (including `validationLevel` and `validationAction`). As ADR 339 says for MySQL, no collection vouches for another: a run that stopped once it created `prisma_signatures` must not take a project's own `prisma_config` as Prisma's. The same consequence follows as on MySQL: before a later release changes `prisma_config`'s or `prisma_ledger`'s validator, the MongoDB runner must write the Prisma space's document after each migration of the space, and a unit test of the space fails while any migration after the first names either collection.

A project's own `prisma_config` with no validator, or another validator, or any documents under another validator, stops the command here with nothing changed. An empty collection with exactly Prisma's validator is adopted; that cannot happen by accident.

## 4. Commands that only read

`db verify`, `migration status`, `migration log`, `db migrate --show` and dry runs read through the family instance: `readSignature`, `readAllSignatures`, `readLedger` and `readDatabaseConfig`. On a release candidate's database each of these throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` (named `CONTRACT.PRISMA_SPACE_BEHIND` when this plan was written) from the adapter (section 2), built by the MongoDB family's `errorPrismaCollectionsFromEarlierRelease` from the target's locations, as MySQL's adapter does with the SQL family's error. None of them runs the phase, and none plans from an empty database, because the read fails before any plan is made. `db verify` on a database whose collections are in place but whose `_prisma` document is missing or older reports the finding the framework already builds, the same code, with no MongoDB code.

As built, the code is `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` and its payload carries only `spaceId`, in both cases: `situation` was removed, and neither the payload nor the `why` tells a migration that has not run from one that stopped part way, as for any other contract space.

## 5. How the runner and introspection treat Prisma's collections

- **Introspection** (`packages/3-targets/mongo/2-adapter/src/core/introspect-schema.ts`) leaves out `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations` (the last because a release candidate's tool can create it again), by `isReservedCollectionName`. So no project's schema check sees them, and `db update` never plans to drop them.
- **The runner** verifies the schema of every space it applies, because on MongoDB a space's signature is the point at which it counts as applied (ADR 212's resumable model). It skips that check for the Prisma space alone, as MySQL's does: introspection hides the space's own collections, so its contract could never match, and its first migration checks them itself. This keeps the per-space model and is one `isPrismaSpace(space)` test in `mongo-runner.ts`.
- **The runner refuses to write into missing collections.** MongoDB creates a collection on its first insert, so without a check a runner or `db sign` called without the phase would create `prisma_signatures` with no validator, which the first migration would later refuse as a project's own. Before applying a space other than the Prisma space, the runner checks that the three collections exist and otherwise fails with `MIGRATION.PRISMA_TABLES_MISSING`, worded for collections. The family's `signSpaces` does the same before it writes. The code's name says "tables" and is already public; open question 6.
- **Reserved names.** The planner refuses, and the runner refuses before any space runs, a contract of any space but the Prisma space that declares a collection of one of the four names, with `MIGRATION.CONTRACT_SPACE_VIOLATION`, as MySQL's `reserved-tables.ts` and `ensureNoSpaceDeclaresReservedTable` do.

## 6. Policies: read and written through the family's channel

- `databaseConfigLocation` becomes "`prisma_config`", and `signatureLocation` "`prisma_signatures`".
- `readDatabaseConfig` reads the one document of `prisma_config` and returns its `policies`, or `undefined` when there is no document. It no longer reads the application signature, so deleting that signature no longer resets the policies, and a corrupt application signature no longer blocks the policy read (both gaps the handover lists). A refused read fails closed with `CONTRACT.DATABASE_POLICIES_READ_FAILED`.
- The MongoDB control adapter gains `recordDatabasePolicies(driver, policies, checked)`, named after the SQL family's method of that job. It is MongoDB-family code, not framework. It writes with a compare-and-swap on the config document: `findOneAndUpdate` on `{ _id: 1 }` whose filter holds while the stored policies read as `checked` (the existing `policiesHoldExpr`, moved from the path `meta.policies` to `policies`), and `insertOne` when there is no document, where a duplicate key means another process wrote first. A lost swap returns `MIGRATION.CONCURRENT_CHANGE` with `reason: 'databasePolicies'`, as today.
- **The runner's concurrency check under ADR 190.** Unchanged: before the first space, the runner compares the policies the command checked with `prisma_config`, and stops with `MIGRATION.CONCURRENT_CHANGE` if they differ. Changed: the policies are written by `recordDatabasePolicies` after the application space's signature, and only while the config still holds the checked policies; the application signature's own compare-and-swap no longer looks at the policies. A run that changes only the policies writes the config and no signature, as MySQL's `#recordPoliciesOnly` does.

  Why this is sound without a lock: a run that does not write policies, and that finishes after another process changed them, has the same outcome as if it had run first and the change had come after, which is what a lock would have produced. A run that writes policies must not override a change it did not see, and the compare-and-swap on the config document prevents that. Writing the policies after the signature means a failed run never leaves loosened policies without the change that needed them (ADR 320's reason for writing them at the end). If the config swap loses after the signature was written, the signature is true (MongoDB's operations had already run) and the other process's policies stand.
- `signSpaces` (`db sign`) keeps its check of the policies before it writes, and no longer passes the policies to the application signature's swap.
- `ContractSignatureSwapFailure` and `signatureSwapFailure` in the MongoDB family lose the kinds `policiesMoved` and `policiesUnreadable`, and `updateSignature` loses its `checkedPolicies` parameter, on both `MongoControlAdapter` and `ContractSignatureOperations`.

## 7. Code removed, public API changes and docs

**Removed.** `_prisma_migrations` as the collection Prisma writes: `signature-ledger-collection.ts` (`ContractSignatureLedgerDocShape`, `SIGNATURE_LEDGER_COLLECTION`) is replaced by one document shape per collection; `COLLECTION`, `MONGO_SIGNATURE_COLLECTION` and `MONGO_LEDGER_COLLECTION` in `signature-ledger.ts`; the constant in `introspect-schema.ts`; the signature write's `meta`, `contractJson`, `canonicalVersion` and `appTag`; the parser's acceptance of those fields; the use of `DATABASE_POLICIES_META_KEY` and the policy guard on the signature swap. The implicit creation of the collection on first write is replaced by the first migration and the runner's refusal (section 5).

**Public API changes**, each recorded in the package's `api-breaks.json` with its reason, and in upgrade instructions under `upgrade-instructions/pending/mongo-prisma-collections/` (`app/` and `extension/`):

- `@prisma/orm-target-mongo`: `MongoControlAdapterImpl`'s `signatureLocation` and `databaseConfigLocation` values; `updateSignature` without `checkedPolicies`; the new `recordDatabasePolicies`; the descriptor gains `contractSpace`; the new exports of `prisma-collections.ts` that the adapter needs. Any value set it adds (such as a closed union of collection names) is declared in `packages/9-public/value-sets.json`.
- `@prisma/orm-family-mongo`: `ContractSignatureSwapFailure` loses two kinds; `signatureSwapFailure` loses a parameter; `MongoControlAdapter` and `ContractSignatureOperations` lose `checkedPolicies` on `updateSignature` and gain the config write.
- `@prisma/orm-mongo` and any other package that re-exports these: whatever `pnpm api:compat --only` reports.

The app upgrade instructions say: the first command of the new release that changes the database moves the records out of `_prisma_migrations` and drops it; every service and pipeline that changes the database moves to the new release together; anything outside Prisma that reads `_prisma_migrations` (a script, a dashboard) reads the three new collections; a role needs `listCollections` and read and write access to the three collections, which `readWrite` on the database gives. The extension instructions cover code that calls the adapter's `updateSignature` with policies or reads the swap failure's removed kinds.

**Docs to update**, in the same pull request:

- ADR 190, rewritten in place: the three collections and their documents; the compare-and-swap on the signature, unchanged; the policies' compare-and-swap on `prisma_config`; the first migration, its order and how a stopped move is finished; the alternative "separate collections" moves from rejected to chosen, with the reason the design gives (a document per space, PostgreSQL's several tables, and no setup cost now that a migration creates them).
- ADR 021: the status line and the MongoDB bullet.
- ADR 320: the table of where the policies live, "MongoDB has no transaction around a run, so it writes the policies with the application space's contract signature", "MongoDB has no lock: it compares them … and writes the application space's signature only while the signature still records them", "On MongoDB the policies are in the application space's signature, so a database with no such signature records none", and the two consequences about MongoDB's signature write (`meta` keys, the guarded write).
- ADR 338: the table and the sentence saying MongoDB moves later.
- ADR 339: "Where this stands" loses MongoDB; a MongoDB subsection like MySQL's says what differs (no transactional DDL and no lock, collections created on first write and so the runner's refusal, validators instead of columns, the duplicate-key race).
- ADR 198, which names `_prisma_migrations`.
- Subsystem 7 (Migration System): "MongoDB still creates its collection on first use", and the MongoDB section under Database Schema.
- Subsystem 10 (MongoDB Family): the control adapter SPI list and "Contract spaces".
- The glossary: Prisma space, contract signature, database config, change policy.
- `docs/reference/error-reference.md` wherever it names where MongoDB keeps its records (`CONTRACT.PRISMA_SPACE_BEHIND`, `MIGRATION.PRISMA_TABLES_MISSING`, `MIGRATION.PRECHECK_FAILED`, the policy codes).
- `skills/prisma-8/references/migrations.md` and `quickstart.md`; `examples/mongo-demo/README.md`; the MongoDB target's and adapter's READMEs; the doc comment in `packages/2-mongo-family/5-query-builders/query-builder/src/contract-free/collection.ts`.
- The plan's slice 5 row, and the handover's known gaps that this closes.

## 8. Tests

Every MongoDB test runs against mongodb-memory-server, so all of them can run locally, one file at a time, through the machine's lock (`lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm test <file>` inside the package). CI runs the whole suites. Each new test is seen to fail with the behaviour it covers broken.

- **The space, unit** (`packages/3-targets/mongo/1-target/test/prisma-collections-space.test.ts`): the descriptor carries the space; the head ref, the contract and the migration hash agree; the validators the first migration creates equal those the contract derives, plus the `_id` enum; the guard that fails while a migration after the first names `prisma_config` or `prisma_ledger`; the reserved names.
- **Upgrade from a release candidate's database** (adapter or target package, memory server): a fixture with the documents a release candidate writes (an application signature with `meta.policies`, an extension signature such as `cipherstash`, ledger documents of both spaces). After applying the space: every document is in its new collection with the kept fields, the policies are in `prisma_config`, `_prisma_migrations` is gone, the `_prisma` document and its ledger document exist. A second run changes nothing.
- **A fresh database**: the three collections with their validators, the `_prisma` document, no `_prisma_migrations`.
- **A migration of the space that stopped part way**: the database as it is after each step (built by running the first N operations), read by every reading method as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` with only `spaceId`; then applying the space finishes it with no document copied twice. The state after the drop and before the `_prisma` document reads normally. A `_prisma_migrations` created again after the migration is ignored.
- **The first migration's checks**: a project's own `prisma_config` (no validator; another validator; documents) stops the command naming it, and nothing changes; a view named `prisma_config`; a `prisma_signatures` in a later release's form is accepted; a foreign document in `_prisma_migrations` stops it; a view on `_prisma_migrations` stops it; policies stored as `null` are moved and read as unreadable.
- **Policies**: a round trip (`db migrate --to <ref> --permit-policy-change` writes `prisma_config`, `db update` is then refused, deleting the application signature does not reset them); the runner's check before the first space; the config compare-and-swap losing to a concurrent change; a policies-only run writes no signature. The existing `mongo-runner.database-policies.test.ts` and `signature-policies.test.ts` are rewritten for the new collection.
- **The runner**: it skips the schema check for the Prisma space only; it reports the space's signature read's error before it looks for missing collections, so a database at the space's earlier contract reads as behind; it refuses a space when the collections are missing; a duplicate key on `initSignature` returns `MIGRATION.CONCURRENT_CHANGE`.
- **Introspection**: all four names hidden (`introspect-schema.test.ts`).
- **Reading commands**, through the control client (`test/integration/test/mongo/`): `db verify`, `migration status` and `migration log` on a release candidate's database report `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` and change nothing; `db migrate` then upgrades it and obeys the moved policies. One command-line journey (`test/integration/test/cli-journeys/*.mongo.e2e.test.ts`) of the upgrade.
- **Existing tests that name `_prisma_migrations`** (about fifteen files under `packages/3-targets/mongo`, `test/integration/test/mongo` and `test/integration/test/cli-journeys`) move to the new names.
- **Manual QA**: databases made by the published `@prisma/orm-mongo` at two release candidates (one before `meta.policies` existed, and `rc.28`), upgraded with this branch, including a move stopped by hand. As for SQLite and MySQL, those releases hash contracts differently (prisma/orm#31203), so the QA sets the application document's hashes to this branch's.

## 9. Framework changes

None is needed for the mechanism: the target descriptor already has `contractSpace`, the client already runs `applyInstalledContractSpace` for any target that has one, and `db verify` already classifies the Prisma space's row. Three things touch `packages/1-framework` and are for Will to decide:

- **One doc comment becomes wrong.** `ContractSignatureDestination.databasePolicies` in `framework-components/src/control/signature-destination.ts` says the policies are "written with the application space's signature, in the same write where the database has no transaction around it". After this change no target does that. Recommended: correct the comment in this pull request. The alternative that avoids touching the framework is to leave it wrong, which I do not recommend.
- **Optional: the phase retrying on MongoDB's lost race.** `applyInstalledContractSpace` retries once on `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`, which the lock-based runners return. MongoDB returns `MIGRATION.CONCURRENT_CHANGE`. Widening the retry is a framework change; the alternative, recommended, is to accept that the second of two simultaneous first commands on a MongoDB database fails cleanly and succeeds when run again (open question 5).
- **Optional cleanup, before `8.0.0`, in its own change:** once MongoDB has moved, no target writes `contractJson`, `canonicalVersion`, `appTag` or `meta` on `ContractSignatureRecord`, and nothing uses the exported `DATABASE_POLICIES_META_KEY`. Removing them changes framework types that are published and freeze at `8.0.0`. Not needed for this slice; recommended as a ticket raised with Will.

## 10. Open questions, each with a recommendation

**Decided on 2026-12-14 with the coordinator:** recommendations 2 to 8 are taken, for the reasons given under each, and stay open to challenge on evidence found while building. Question 1 stays as it is: the code uses `releaseCandidateSchema`, in one place that is easy to find. The one-line correction of the framework doc comment in section 9 is made; the phase's retry and the cleanup of unused signature fields are not changed here.

1. **The `situation` value** of `CONTRACT.PRISMA_SPACE_BEHIND`. Decided later: `situation` is removed and the code is renamed `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, with `spaceId` as its only payload; section 4 says so.
2. **Field names.** Keep MongoDB's current names (`storageHash`, `updatedAt`, ledger `from`, `to`, `appliedAt`), dropping only the fields listed in section 1; or match the SQL columns in camelCase (`coreHash`, `signedAt`, and the ledger's origin and destination hashes). Recommended: keep the current names. They are what ADR 190 and the framework's record type (`storageHash`) call these values, the move becomes a projection with no renames, and the SQL ledger's profile-hash columns have no source in a release candidate's MongoDB ledger. Both are fixed for Prisma 8 once shipped, so decide before merging.
3. **Validators on Prisma's collections.** Recommended: yes, as section 1 says. The cost is that a later release that adds a field adds it to the validator in the same migration, which is an addition and allowed. Without validators, the adoption check would have to read documents, an empty project collection of these names would be adopted, and the contract would describe validators the database lacks.
4. **The policy guard moves from the application signature to the config document**, and a run that does not write policies no longer has its signature write guarded by them (section 6). This reverses a sentence of ADR 320. Recommended: do it; the reasoning is in section 6, and ADR 320 and ADR 190 are updated in place to say so.
5. **Two simultaneous first commands on MongoDB.** Recommended: catch the duplicate key and return `MIGRATION.CONCURRENT_CHANGE`; the second command fails cleanly and succeeds when run again. The alternative, the phase retrying on that code too, is a framework change for a rare case.
6. **`MIGRATION.PRISMA_TABLES_MISSING` on MongoDB**, whose name says tables. Recommended: reuse it with a message that names the collections. The code is already public and means the same thing; a second code for the same failure would split one meaning in two.
7. **Before `8.0.0` or after.** Recommended: before. If `8.0.0` ships with `_prisma_migrations` on MongoDB, it ships a name it promises to keep for all of Prisma 8, and MongoDB's Early Access status does not change what a published name commits us to. If it cannot be finished in time, it gets a ticket that stands alone, per the spec.
8. **`ContractSignatureOperations` now holds the config write and the ledger writes too** (the handover's note). Recommended: keep the name in this slice, since every method on it is about Prisma's own records and only runner authors see it; record a rename for the framework cleanup in section 9 if Will wants one.

## Order of work

One pull request from `origin/main`, built in this order, each step with its tests first:

1. The spike of section 1: contract, emit config, a hand-built operation of each kind through the serializer.
2. The contract, the first migration and the descriptor's `contractSpace`.
3. The adapter: the three collections, the state read and `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` (then `CONTRACT.PRISMA_SPACE_BEHIND`), `readDatabaseConfig` and `recordDatabasePolicies`, the refusal for missing collections.
4. The runner and the family: the skipped schema check, the refusal, reserved names, the policies' compare-and-swap, the duplicate key, `signSpaces`.
5. Introspection and the planner's reserved names.
6. Removals, API break records, upgrade instructions.
7. Docs, the plan row and the handover's gaps.
8. `/drive-code-review`, fixes, manual QA.

## What building changed

Built on 2026-12-14. The plan held; these are the places the code differs from it, and why.

- **Every check of the first migration is a DDL operation**, the document check included, with a query as its source. The runner reports a failed data operation's precheck without the check's description, so a data operation could not name the collection that stopped it; a DDL operation's precheck failure carries the description.
- **The ledger write takes no `edgeId`**, not only the stored document: nothing read it. `initSignature` takes no policies and returns whether it wrote, so the runner and `db sign` can report a signature another process inserted first as a concurrent change.
- **`PrismaCollectionName` is not exported.** Nothing outside the target needs the type, and an exported union of names would have to be declared as a value set.
- **Code that runs the MongoDB runner or signs directly** now has to apply the Prisma space first, as on the SQL targets. The examples' tests do it through the published `applyInstalledContractSpace`; the integration tests create the three collections as the first migration does. The app and extension upgrade instructions say so.
- **Introspection hides the four names exactly**, since MongoDB compares collection names by case.

## What the first review changed

Reviewed on 2026-12-14 (`wip/review-code/branch-mongo-prisma-space/`). What changed, and why:

- **Crossing writes are reported.** Without a lock, a run that wrote a signature and a run that wrote only policies could both succeed, a result no serial order gives. Each side now reads the other's document again after its own write and reports `MIGRATION.CONCURRENT_CHANGE`; `db sign`, which runs no operations, puts back the signatures it moved. On MongoDB a race is reported, not prevented, and ADRs 190 and 320 say so.
- **What a later migration may change** is pinned by the space's test, which judges a migration by the change to the space's contract and the commands it runs: indexes and optional validator properties may be added, nothing else. MongoDB's planner classes a validator change as widening, so the operations' classes cannot be the test.
- **A failed attempt at the move.** An error thrown by the Prisma space's own migration says to run the command again, and one a concurrent first command causes is a concurrent change. The signatures and policies are copied again when their copy differs from its source, so a release candidate's tool that runs between two attempts loses nothing; this is safe because, until the Prisma space has its signature, no command of this release writes those documents (ADR 190 names the one case left, which needs a caller outside the commands and a rollback).
- **The first migration's check** also requires a ledger entry's `_id` to be an ObjectId, which `prisma_ledger` requires.
- **The missing-collections error** is built as the SQL family builds its own, from the target's locations, and the adapter refuses a first signature while the collections are missing.
- **Not done, waiting on a permission:** the renames of `ContractSignatureOperations` to `PrismaCollectionOperations` (with the runner field `prismaCollectionOps`) and of `MongoLedgerEntryWrite` to `LedgerEntryInsert`, and making the planner's `spaceId` required. Each is a mechanical edit across many files, which the session's permission rules refused.

## What the second review changed

- After a run records the policies, it compares every contract space's signature with what it read before its first space, and reports `MIGRATION.CONCURRENT_CHANGE` for a space it did not apply that moved, since the policies govern every space.
- Spaces after the one that recorded new policies are checked against those policies, so the order of the spaces does not matter.
- A collection not found during the Prisma space's migration is a concurrent change only when `_prisma_migrations` is gone; otherwise it is reported as it is.
- `PRISMA_COLLECTIONS_LOCATIONS` is typed as the family's `PrismaCollectionsLocations`.
- The guides: a table or collection no model maps to is renamed by hand; MySQL renames a mapped table through `migration new` and a hand-written rename, since its planner does not plan renames; a ref that requires invariants keeps the old path, so the guides say to stop and tell the user; the extension guide has its own steps.

## What the third review and manual QA changed

- The check after a policy-writing run no longer skips the spaces in the run: each is compared with where the run left it, its plan's destination, so a space whose plan was empty and that another run moved is reported. The Prisma space is left out.
- A collection not found is a concurrent change only when `_prisma_migrations` existed when the Prisma space's run began and is gone after the failure, so a fresh database reports the error as it is.
- A failure of the Prisma space's migration carries MongoDB's error in its `why`, which the command prints; the command's own summary replaces the runner's message.
- A failure says the database is unchanged when the server refused the first command of the operation that failed and nothing ran before it.
- The refusals of a project's own collection of one of Prisma's names say the database is unchanged, and rename by hand only a collection no model maps to; a mapped one is renamed through a migration with the release the project used before.
- The guides: MySQL's rename starts from `migration plan`'s advice and takes the `--from` hash from `migration status`; the extension's baseline has its command and the invariants caveat.
