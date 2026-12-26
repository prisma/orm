# ADR 190 — CAS-based concurrency and migration state storage for MongoDB

## At a glance

A developer runs `migrate`. The runner executes the DDL commands (create indexes, drop indexes), and the database is now in a new state. Two questions arise:

1. **Where do we record the new state?** The next migration needs to know the database is now at contract version X, not the version before. Without a record, every subsequent `migrate` would re-run from scratch.

2. **What if two developers run `migrate` at the same time?** On Postgres, the runner acquires an advisory lock (`pg_advisory_lock`) to serialize access. MongoDB has no native advisory lock. If both runners read "database is at version A," both apply the same migration, and both try to record "database is now at version B" — or worse, they apply *different* migrations and the database ends up in an undefined state.

## Decision

We store migration state in three collections, the same records the other targets keep in tables of the same names ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)): a **contract signature** per contract space in `prisma_signatures`, the database's **config** in `prisma_config`, and **ledger entries** in `prisma_ledger`. Concurrency is handled via compare-and-swap (CAS) on single documents, using MongoDB's document-level atomicity.

```
prisma_signatures
├── { _id: "_prisma", storageHash: "h1", profileHash: "p1", invariants: [], updatedAt: ... }
├── { _id: "app", storageHash: "v2", profileHash: "p2", invariants: [], updatedAt: ... }
└── ...
prisma_config
└── { _id: 1, policies: { change: ["migrate"], dataProtection: { ... } } }
prisma_ledger
├── { _id: ObjectId(...), space: "app", from: "", to: "v1", migrationName: "...", migrationHash: "...", operations: [...], appliedAt: ... }
└── ...
```

The collections are the target's Prisma contract space, created and changed by its migrations, which every command that changes a database applies first ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). Each has the `$jsonSchema` validator its model in the space's contract derives; `prisma_config`'s also allows only `_id: 1`, which the contract cannot declare.

### The contract signature

One document per contract space, keyed by the space's id (`_id: "app"` for the application), that records the storage hash and profile hash of the contract the database currently satisfies and the invariants it records. After a run that stopped, the claim is weaker: see [One signature write for each migration](#one-signature-write-for-each-migration). This is the Mongo implementation of the signature described in [ADR 021 (Contract Signature Storage)](ADR%20021%20-%20Contract%20Signature%20Storage.md), mapping directly to the framework's `ContractSignatureRecord` interface. Every release of Prisma 8 reads the Prisma contract space's own document through `_id`, `storageHash`, `profileHash` and `invariants`, so those fields keep their place and form in every later major. Within Prisma 8, a migration of the space may add indexes, and may add properties to a validator, which must stay optional: an earlier release still running during a deploy writes documents without them. Nothing else in these collections changes within a major.

The runner performs three operations on the signature:

- **Read**: `aggregate([{ $match: { _id: space } }])` — check whether a signature exists and what hash the database is at.
- **Initialize**: `insertOne({ _id: space, storageHash, profileHash, ... })` — first migration on a fresh database, unless the record of its [finished operations](#the-operations-that-have-finished) has made the document already. A duplicate `_id` means another process signed the space first, which the runner reports as a concurrent change.
- **Update (CAS)**: the concurrency primitive, explained below.

### Compare-and-swap

The CAS update is the key design element. It uses `findOneAndUpdate` with a filter that includes the expected current hash:

```ts
const result = await db.collection('prisma_signatures').findOneAndUpdate(
  { _id: space, storageHash: expectedFrom },
  {
    $set: {
      storageHash: destination.storageHash,
      profileHash: destination.profileHash,
      updatedAt: new Date(),
    },
  },
  { upsert: false },
);
return result !== null;
```

This works because MongoDB's `findOneAndUpdate` is atomic at the document level — the filter check and the update happen as a single operation. No other process can modify the document between the filter match and the write.

Here's the race scenario:

1. Runner A reads the contract signature: `storageHash = "v1"`
2. Runner B reads the signature: `storageHash = "v1"`
3. Runner A applies its migration, then calls `findOneAndUpdate({ storageHash: "v1" }, { $set: { storageHash: "v2" } })` — **succeeds** (hash was still "v1")
4. Runner B applies its migration, then calls `findOneAndUpdate({ storageHash: "v1" }, { $set: { storageHash: "v3" } })` — **fails** (hash is now "v2", filter doesn't match, returns `null`)

Runner B gets a clean `MIGRATION.CONCURRENT_CHANGE` error, and the signature never moves back.

### One signature write for each migration

A run that applies several migrations writes the ledger entry and the signature of each as soon as its operations have run, before it starts the next. A run that stops leaves the signature at the last migration that finished, and the next one starts at the migration that stopped. It has to be so because MongoDB has no transaction to undo the earlier operations, and a check describes the database right after its own operation, which a later migration may change on purpose. Within a migration, where a later operation can do the same, the runner records the operations that have finished (see "The operations that have finished").

- **What the signature claims.** At the contract a run was asked to reach, the schema was compared with it. At a contract in between, only the operations up to it ran or were found done, each with its own check: the runner has no contract in between to compare with. `db verify` compares. The profile hash in between is the one of the contract the run was to reach, since the runner knows no other, so it is reliable only there. The next run that finishes corrects it.
- **Before the first operation** the runner compares the signature with the contract the first migration starts from, also when the run was planned for a database without a signature. When another run has recorded a migration since, it stops with `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`: starting late, it would run finished migrations again. `db update` and `db init` are compared in the same way. The SQL targets compare a plan without an origin with nothing; MongoDB is stricter because it has no lock that keeps another command out in between. A migration that starts and ends at the same contract doesn't move the storage hash, so it is recognised by its invariants: it is planned only for one that the signature lacks, and when the signature holds all of them, another run has applied it.
- **Before the first operation** it also looks for a drop that would delete documents an earlier run has renamed into place: see [the next section](#a-drop-whose-name-an-earlier-run-has-filled-again).
- **Before each operation** it reads the signature again, and stops with `MIGRATION.CONCURRENT_CHANGE` when another run has moved it, to another contract or by adding an invariant. Two runs can still work at the same time and the one that stops may have undone part of what the other did, such as a validator. Without a lock that can't be prevented, and a data transform without a check may have run twice, which no check of the schema or the records shows. So its message says to run `db verify` when the other has ended, and to look at the data. The run that goes on to the end can't notice it. A migration that starts and ends at the same contract has no swap that could fail, because the storage hash stays the same, so the runner reads the signature once more before it records one, and the later of two runs that were inside the same data transform reports it. Only when both read before either has written does neither notice.
- **A database without a signature** gets one only once an operation of the run has changed the database. While every operation was found done, the database may be one that is already ahead, which `db sign` adopts ([ADR 038](ADR%20038%20-%20Operation%20idempotency%20classification%20&%20enforcement.md)). `db sign` refuses a database that holds the record of an unfinished migration. It can't refuse one on which a run stopped before it recorded anything: when the first operation was interrupted, or with `8.0.1`, which has no such record. `db sign` compares only the schema, so the rest of a data change would then never run. The runner can't tell such a database from one that is ahead, so its message says when to sign and when not to. The migrations found done are recorded as soon as an operation of a later one has changed the database, also when that operation then fails: from then on their checks may not hold any more, and a run that started at them again could never finish. When the record then finds that another command wrote the signature or changed the policies, the stop stays the failure, and its message says that too. A process that dies between that operation and the record leaves the database without a signature, and later runs can stop at the first migration for ever. Recording before the operation would close that gap, but it would also sign a database that is ahead when the server refuses the command. The way out is to write the signature by hand, as the upgrade instructions for a database that `8.0.1` stopped describe. When nothing changed the database, they are recorded at the end of a run that succeeds. The Prisma contract space is left out of this rule, since nobody signs it by hand.

### A drop whose name an earlier run has filled again

Take a migration that drops collection `a`, and a later one that renames `b` to `a` and then stops. `8.0.1` did not record the first, so the next run starts at the drop again, and would delete the documents that were in `b`. One migration written by hand that does both gets there too when nothing records which of its operations have finished, as with `8.0.1`. So the runner looks for this before its first operation, and stops with `MIGRATION.PRECHECK_FAILED`.

- **The certain sign.** A pending rename to a dropped name is bound to fail when its source is missing and no pending operation can make it. That also holds for a chain, in which a further rename takes the name the first one freed. A run stopped for this reason could not have finished.
- **The likely sign.** A source that exists counts as missing when it looks as MongoDB makes a collection for a write, with no option, no validator and no index of its own, while the collection to drop has a validator. After a failed deploy the old application keeps running, and one write to the old name brings `b` back. In a trial with the certain sign alone, the run then finished with exit code 0, and the documents were gone.

The likely sign can be wrong: a migration or a script can fill a collection without a validator on purpose. A team may rebuild a large collection in two deploys, the first copying it with `$out`, the second dropping the original and renaming the copy. That second run is healthy, and is stopped. The message names this case first, and how to tell it apart: such a copy holds about as many documents as the original, and one that MongoDB made for a write only a few recent ones. The ledger can't decide it. Its entry shows that a migration once filled the collection, not that the one there now is still that copy: when a run stopped after the rename, a write to the copy's name leaves the same entry. We accept the wrong stop because the two mistakes don't cost the same. A run stopped by mistake goes on once the collection to drop has an unused name, or, when a pending operation still reads it, once the source has an index. In the first case nothing is lost. In the second the run drops the original, so what was written to it after the copy has to be copied over first, and the error reference says so. A run that is not stopped deletes a collection. The validator keeps the mistake rare, since every collection that a Prisma 8 contract manages gets one.

The runner doesn't see the state when the source has got a validator or an index since, when the source exists again and the collection to drop has no validator, as with a contract read from a Prisma 6 schema, when a pending operation makes the source before the rename, or when a later migration makes the dropped name anew.

### The operations that have finished

A check describes the database right after its own operation, and a later operation of the same migration may change that on purpose. After "copy `a` into `b`, drop `a`, rename `b` to `a`", the database looks as it did before the first run. So the runner writes down which operations of a migration have finished, for as long as the migration has not. The record is the optional field `unfinishedMigration` of the space's document in `prisma_signatures`:

```
{ _id: "app", storageHash: "v1", profileHash: "p1", invariants: [], updatedAt: T,
  unfinishedMigration: {
    form: 1,
    run: "3f0c…",
    signedAt: T,
    migration: { name: "20261225T1100_rebuild", from: "v1", to: "v2" },
    operations: [
      { id: "data_transform.copy", hash: "5d41…", unchecked: true,
        commands: [{ kind: "rawAggregate", collection: "items",
                     copiesInto: { stage: "$out", collection: "items_new" } }] },
      ...],
    collections: [{ name: "items", uuid: "9b1e…" }, ...] } }
```

- **When it is written.** After each operation, once an operation of the run has changed the database. An operation found done counts as finished. If the process dies between an operation and this write, that operation is missing from the record, and its checks decide, as for one that was interrupted. A write that fails stops the run, also after an operation that would have been the last: a run that went on would leave a record that isn't true.
- **What it holds of an operation.** What each command did, the names it works on, and a hash of the whole commands, by which a later run can tell whether the migration still has them. No document and no value of a filter or an update gets into the signature: that is the application's data, and every command reads this document. The names are enough to judge an old record by a better rule.
- **What it holds of the database.** The uuid of each collection the finished operations left, or `null` for one that has to be there and was missing already. MongoDB keeps a collection's uuid through renames, writes, index changes and `collMod`, also behind `mongos`, and gives a new one after a drop, `$out` or `mongorestore --drop`. So the uuid shows that somebody replaced a collection. It says nothing about its documents.
- **Which run owns it.** A run's first write goes through only while there is no record or the run has taken it over. Every later write, and the one that moves the signature, needs the run's own id in it, so a run can't write back a record that somebody has removed. A run that finds a record takes it over just before it changes the database for the first time, so a run that stops before that doesn't disturb another. The run that lost it finds the other id when it reads the signature before its next operation, and stops with `MIGRATION.CONCURRENT_CHANGE`.
- **When it goes away.** The write that moves the signature removes it, so a finished migration never has a record left. No other command removes it: whoever gives a migration up does so with a statement in `mongosh`. A `db migrate` that applies something removes the signatures of extensions the project no longer uses, but keeps one that holds such a record, and reports it in `signaturesNotRemoved`. `db update` and `db init` write one, too, but only for a migration of an extension: they apply those as `db migrate` does, and plan the application's changes from the contract, which is no migration. A release that doesn't know the field leaves it when it writes the signature. So the record names the `updatedAt` it belongs to, and one whose `signedAt` isn't the document's `updatedAt` counts as none. A write of the record doesn't change `updatedAt`.
- **Its form.** `form`, `run` and `signedAt` stay in every later form. So a release that meets a record in a form it doesn't know can still tell whether it is in force and whose it is. `db migrate` then stops and says to finish the migration with the later release. `db sign`, `db update` and `db init` refuse. Any new field in the record means a new number in `form`: a release drops the fields it doesn't know when it reads the record, and would write it again without them.

**Which operations run again.** For most operations the checks say more than the record, because they also see what was written after the stop. Take a planned migration that fills a new field and then sets a validator that requires it. The fill finishes, the old application adds a document without the field, and the validator stops the run. The next run has to fill that document, although the record says that the fill has finished. So the record decides only where the checks can't:

- **By the record,** a finished operation doesn't run again when it drops, renames or creates a collection, when it is a data transform without a check or any `$out`, or when a later finished operation has dropped, renamed or made anew the collection it names. The name then means another collection.
- **By its checks,** every other operation is skipped or runs again, also when it is recorded. A recorded create of an index runs again when somebody dropped the index. A recorded drop of an index runs again when somebody built it, and is skipped when its precheck fails, because there is nothing left to drop.

Before the run changes anything, it compares the record with the migration and with the database, and stops with `MIGRATION.PRECHECK_FAILED` when they don't fit:

- **The migration.** The finished operations about which the record decides must still be in it, in the same order and with the same commands. No new operation may come before one of them that has given its collection's name to another collection: it would change the wrong documents. Everything else in the migration may change, also its texts and checks.
  When they aren't, and the record names another migration than the one the run begins with, the message names that one and how to finish it, and doesn't say to edit a `migration.ts`: a `db migrate --to` probably stopped, and the next command left the `--to` out. The name only explains. It decides nothing, because a stopped migration may be planned again under another name.
- **The database.** Each collection that such an operation has written or left must have its uuid. Left out are collections that were only read, those about which only checks decide, since a restored one does no harm there, and those that the interrupted operation drops, renames or replaces, since it may have done so before it stopped. One that the run would only drop may be gone. When somebody replaced a collection on purpose, the message gives the statement that takes it out of the record.

**A finished copy whose source will still lose documents** is the one case in which skipping can lose something. The old application may have written to the source after the stop. So before anything changes, the run asks one question for every finished copy, a `$out` or a `$merge`: will an operation that this run executes still remove documents that the copy selects from its source, or values in them? That is a drop, a delete, a `$out` into the source, or an update that removes or overwrites a value, such as an `unsetField` after embedded data was copied into its own collection.

An update that only fills a missing field doesn't count, because it leaves every value. These forms decide what is such a fill:

- **An aggregation pipeline that sets a nested field is no fill.** When a document holds `a: 5`, a pipeline that sets `a.b` replaces the 5 with an object.
- **A plain `$set` of a nested field is one.** MongoDB refuses `a.b` there with an error and keeps the 5.
- **An update through the elements of a list is no fill,** such as one of `items.$[].qty`. Its filter can't tell which elements lack the field.
- **A planned fill always is one,** because `fillField` takes no nested field.
- **A planned `renameField`** is no fill, but doesn't count either, since its precheck refuses documents that have the new name.

Which documents of the source count depends on the copy. A `$match` at the start of the pipeline that reads the source tells which ones it selects; without one, all count. When a finished operation has changed a field that this `$match` names, as one that marks the copied documents does, all documents count, and the copy isn't made again: it would no longer select them.

The run looks through all pending migrations, follows the source through renames still to come, and counts a finished delete that its check would make run again. It leaves out:

- a pending operation whose check holds, because it won't run;
- a finished operation before the copy, because it comes first in any run;
- a source that a finished operation has dropped, renamed or replaced, because its name means another collection now.

It asks the database whether the operation would remove anything now. When the database can't tell, because another operation of the run may write to the source first, the answer is yes.

- **No:** the copy is skipped by the record. A `$merge` with a check follows its check, but only under the conditions below. When its check finds documents and the conditions fail, the run stops.
- **Yes, and it is a `$merge` that may run again:** it is made again, and adds what is missing or newer, and doubles nothing. These conditions have to hold:
  - It keeps each document's `_id`, lets the source's values win, and writes into the collection it wrote into before, which has the same name and uuid.
  - No finished operation has changed the documents of that collection since, or copied them on. A later copy into it is no obstacle when it is made again too, in the same order; otherwise the first would write over what it had brought.
  - No finished operation has changed values in the source since, other than by such a fill, because the copy would write them over the older ones it was made to keep.
  - No update of the source is still to come in the same migration, wherever it stands. MongoDB ends an update at the first document that a validator or a unique index refuses, and keeps what it had changed until then. Take "copy `prices` into `prices_before`, multiply every price in `prices` by 100", and a stop at the second price. `prices` then holds 100 and 2, and a copy made again would write 100 over the 1 that `prices_before` was made to keep. Whether an update had begun can't be told from its place, because the user may have put another operation before it since. So a stop before such an update costs a step by hand that may not have been needed. An update in a later migration can't have begun.

  The document moves that Prisma describes have this form, except those into a time-series collection. No plan writes such a move: the error that refuses a `--rename` does, for example when two models share a collection and one of them moves out, and the user adds it to `migration.ts`. Such a move stops, although nothing in it would be lost, when its plan has rewritten other documents of the source since: their filters don't tell in general. The steps of the message lead to the end.

  The source's values have to win until the source is emptied, because the running application writes there. They also win over what a new application, or the user who repairs what stopped the run, has changed in the target since. So when a run stops while such a copy will be made again, the message says to make every repair in both collections. One made only in the target is overwritten, and a deletion made only in the source doesn't reach the target.
- **Yes, and anything else:** the run stops. It names every finished copy of that source, the removal and the collections that hold the copies now. The user stops the writes, makes a backup, copies by hand what is missing or newer, and does by hand what the pending operation would do to the source. It names the finished operations that have changed the source since, whose changes are no newer values. A document that is missing in the source is no reason to delete it from the copy, since a finished operation may have deleted it there. Operations that come before the removal and change the source or still have to copy it are made by hand first. This needs no flag: the database is asked on every run, so when the application writes again, the run stops again.
  - **A removal by hand that nothing shows,** such as an update without a check, is written into the record. The message prints the statement that adds the operation to the finished ones, with the same names and hash as the runner would write, at its place in the order. It asks for the run's id and for the number of finished operations, so it does nothing the second time or when another run has gone on. The next run skips the operation, and `migration.ts` stays as it is for the other databases. The steps are in such an order that a run after any of them stops again or goes on correctly. So the statement for operations that come before the removal stands before the removal: a run in between would make a pending copy again, from a source that has nothing left. We first advised to give the update a filter for what is left. In a trial, one reader multiplied every price twice, and another added a mark that the contract doesn't have, after which the application could update no document.
  - **A removal in a later migration** can't be written there, because the record is about the migration that stopped. For a migration of the application, the message prints a `db migrate --to` that finishes the one that stopped alone. The later one then runs once, as it is written. In between nothing looks at the copy, so the writes stay stopped until the second command has succeeded. A migration that ends at the contract it starts from can't be named by its contract, so the message has the user set a ref that requires its invariants. An extension's migrations have no `--to`: a drop or a delete is made by hand, and an update without a check needs a version of the extension that ends with the migration that stopped.

**A finished `$out` is never made again,** also when it has a check, because it replaces a target that may hold the only copy. We tried to repeat it where that seemed safe, and found more than ten sequences in which it wasn't: a delete that was interrupted, or edited out of the migration since; a source written again under its old name; a check that finds one late document. So a migration with a `$out` written by hand stops for its user when it is interrupted between the copy and the removal of the source.

**A `$out` without a check never replaces documents with nothing.** When the collection it runs on and those that a `$unionWith` adds hold no document, and the one it writes into does, the run stops, with a record or without one. A collection that is only read by a `$lookup` doesn't count, because it brings no document of its own. The state arises when somebody renames a collection back after a stop and removes the record, or when the application makes the dropped source again without a document. A source that an earlier operation of the run fills holds documents by then, and on a new database the target holds nothing.

**What this does not protect.** The way to avoid all of it is to stop the old application's writes from the copy until the source is gone. When a run stops while an operation still to come drops a collection or deletes from it, the message names the collection and says so. It also says to compare the collection with a copy that an earlier migration made.

- A copy whose migration is recorded isn't looked at again. When the run then stops in the next migration, before that one drops the source, documents written in between go with it. That follows from recording each migration on its own.
- Without a record, a `$out` whose source holds only a few late documents replaces the target, which may hold all others. The database can't tell this from a first run.
- When the process dies between a drop and its record, and the old application makes the collection again before the next run, the drop runs again and removes what was written. That is left only for a collection that no finished copy has read.
- When the connection drops during a `$out`, MongoDB may finish it later than the one that the next run makes, and put the older copy in its place.
- A finished `$out` with a check is skipped even when its check finds late documents and the source stays. Nothing is lost, but the target lacks them, and nobody is told.

**`db sign` refuses while a migration is unfinished** in any contract space, with `MIGRATION.UNFINISHED`, before it writes anything. It compares only the schema, so it would record a migration whose changes to documents never finished.

**`db update` and `db init` go on with a migration of an extension that they could have begun themselves,** which means that the command may run every operation of it. A stopped `db update` would otherwise block the next one, and in a project without migrations of its own `db migrate` refuses, too. The record is the same whichever command wrote it, and the runner goes on in the same way, so `db migrate` can finish what `db update` began, and the reverse. A drop still to come is asked about as in a fresh plan. The messages name `db migrate` first for a project with migrations: `db update` would bring the application to its contract without its own pending migrations. The plan for the application leaves alone every collection that the record names, also a time-series collection, which has no uuid: a migration can give a collection a name for the time in between that no contract has.

They refuse with `MIGRATION.UNFINISHED` before they change anything:

- **For a migration of the application.** They plan the application from its contract, so they would record a migration whose changes to documents never finished, and `db update` could drop the only good copy.
- **When the extension is no longer in the project,** also when `db update` itself had stopped. The database may hold the extension's documents under a name for the time in between. The message says to add the extension again and run the same command, and how to give the migration up. After a downgrade the plan has no migration for that space. Then the runner refuses, and the message names the migration that the version to install has.
- **When a finished operation is a copy or has no check,** whatever its class, also when `db update` itself had stopped. After such an operation, documents can be lost or changed twice if the user doesn't look at them, so that stays with `db migrate`. In a project without migrations the message has the user make the first one, so that `db migrate` runs. It has to end at the contract the database is at, which isn't the emitted one when the contract has changed since.
- **When the command may not run an operation of the migration:** a data transform, and for `db init` everything that isn't additive.
- **When the record can't be read.**
The check comes before the comparison of the schema and before the question about lost data, since the answer to either would lead the user the wrong way. For `db update` and `db init` the introspected schema carries what is unfinished to the planner, so a dry run refuses too. Only the runner sees the operations still to come. So for a class of operation that the command may not run, and after a downgrade, it is the runner that refuses, before any space changes, and a dry run doesn't show it. `contract infer` and `db schema` read the same schema and need no right to read `prisma_signatures`: when the server refuses that read, the schema says nothing of unfinished migrations. The commands that change or sign a database read the signature themselves, and fail there. A `db update` that stopped in the application's part leaves no record, so the next one goes on.

The ways on are `db migrate` or, for somebody who gives the migration up, doing the rest by hand and removing the record in `mongosh`. There is no flag for it, because people would come to pass it by habit. When a migration stops at the same operation every time, a new one that starts at the same contract can go past it: it keeps the finished operations at its start, and the run recognizes them by the hash of their commands, whatever the migration is called.

**A database without a signature** has no document to write into. Then the runner inserts one at the empty contract, where the first migration starts, with the record in it. That document is a place for the record and not a signature: the database has reached no contract.

- **In this release** the MongoDB family reports no signature for it. `db sign` replaces it once it holds no record, and reports the signature as created.
- **`8.0.1`** reads it as a signature at contract `empty`. It ignores the record, so its `db migrate` runs the finished operations again, as on a database with a signature. So nobody may run it there until this release has finished the migration.
- **When every operation was found done,** nothing is written, so a database that is ahead is adopted with `db sign` as before.
- **When an extension is removed** from the project while its first migration is unfinished, its document stays, because no command sees a signature there. `db sign`, `db update` and `db init` then refuse until somebody adds the extension again and finishes the migration, or removes the record with the statement of the message, because the migration may have left documents half changed.

The record doesn't have a collection of its own, for two reasons. `8.0.1` knows Prisma's collections by name, so its `db update` would plan to drop a new one, and its `db verify --strict` would fail. And another collection couldn't be changed in the write that moves the signature.

### The database's policies

`prisma_config` holds one document, `_id: 1`, whose `policies` are the database's change policy and data protection policy ([ADR 320](ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)). No document means the defaults.

A run compares the policies its command checked with the config before its first space, as every target does. A run that records new policies writes them after the application space's signature, with a compare-and-swap on the config document whose filter holds only while the stored policies read as the checked ones (`findOneAndUpdate`, or `insertOne` when there is no document and the defaults were checked, where a duplicate `_id` means another process wrote first). A lost swap fails the run with `MIGRATION.CONCURRENT_CHANGE`; the signature written before it stays, since the run's operations have already run, and the other process's policies stand.

Without a lock, the two writes can cross: a run that checked the policies, ran its operations and writes a signature, and a run that writes new policies without moving the signature, because the database is already at the contract its ref names. Each would have stopped the other had they run one after the other. So each side reads the other's document again after its own write. A run reads the config after each signature it writes, unless it writes the policies next, and reports `MIGRATION.CONCURRENT_CHANGE` when the policies no longer read as the ones it checked. A run that wrote policies reads the application signature, and reports the same code when it no longer records the contract the run left it at; after its last space it reads every space's signature again, since the policies govern every space, and reports the same code for one that is not where the run left it: a space the run applied at its destination, any other where the run found it. The Prisma contract space is left out, since the policies do not govern its migrations. Whichever read comes last sees the other's write, so at least one of the two commands reports the race. What is guaranteed is that the race is reported, not that it is prevented: the runner's operations have already run, so the records it wrote stand, and the report says to check the database before running anything else. `db sign`, which runs no operations, puts back each signature it moved, while it still holds what the sign wrote, when it finds the policies changed after its writes; a signature it created has no earlier contract to go back to, and stays.

### The ledger

Append-only documents recording each applied migration as an edge (from → to). The runner writes a space's entries before its signature, so a signature never records a migration whose entry is missing: the Prisma contract space's commands skip the runner once that space's signature is at its head. Each entry's `_id` is derived from the migration, the storage hash the space's signature recorded when the migration began, and the latest ledger entry that reached that hash, so a run retried after its signature write failed, or a second run at the same time, writes an entry only once, while the same migration applied again after the ledger reached its starting point again is recorded again. A run whose signature swap then loses keeps the entries it wrote, since its operations ran: an entry means a run applied the migration, not that the database is at its contract, which only the signature says. Migrations recorded together, as above for a database without a signature, share one starting point. `8.0.1` used the start of the run for every migration of it, so a run of `8.0.1` that died between its entries and its signature, finished by a later release, leaves a second entry for each migration after its first. A self-edge's entry starts where it ends, so it does not count as reaching that point: a self-edge applied again from the same arrival, as by a retry after its signature write failed, is recorded once. A starting point the ledger never recorded reaching, such as no signature or one `db sign` or a hand edit set, records a repeat application of the same migration only once, and so does a starting point whose latest arrival another process recorded with a clock behind this one's, since the latest arrival is found by `appliedAt`: the operations still ran, and the signature says where the database is. Such a database cannot be told apart from one whose run lost its signature write after writing its entries, which must record each migration once:

```ts
await db.collection('prisma_ledger').insertOne({
  _id: ledgerEntryId(space, entryReachingStart, startedFrom, from, to, migrationHash),
  space,
  from: fromHash,
  to: toHash,
  migrationName,
  migrationHash,
  operations,
  appliedAt: new Date(),
});
```

The ledger is for audit and history — which migrations were applied, in what order, and when. The ledger is read in the order of `appliedAt`, which the entries one process writes increase in; two processes writing at once can interleave, so it is not a reliable apply order across them. It is not used for correctness decisions, apart from the Prisma contract space's ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). The contract signature alone is authoritative for "where is the database now?"

### A database a release candidate set up

The release candidates of Prisma 8 kept everything in one collection, `_prisma_migrations`: the signature documents (`_id` and `space` both the space's id, the policies under the application signature's `meta.policies`) and the ledger documents (`type: "ledger"`). The Prisma contract space's first migration copies them into the collections of its current contract and drops `_prisma_migrations`. MongoDB commits each command as it runs, so the move cannot happen all at once:

1. It checks, before anything changes, that `_prisma_migrations` holds only the documents a release candidate wrote and that no view reads from it, and that any collection of the three new names is Prisma's: `prisma_signatures` by the fields every release reads, the other two by their whole validator, so a run that stopped after creating one never takes a project's own collection for Prisma's. Anything else stops the command and is named.
2. It creates the collections that are missing.
3. It copies the ledger documents, the signature documents and the application's `meta.policies` with `$merge` on `_id`. A ledger entry an earlier run copied is kept, since ledger entries never change. A signature or the policies are copied again when their copy no longer matches its source: until the Prisma contract space has its signature, no command of this release writes those documents: while `_prisma_migrations` is there, every read outside that space reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and the commands finish the Prisma contract space before anything else. So a difference can only come from a release candidate's tool that ran between two runs of the migration, and its record is the one to keep. One case is left: a run that stopped after the drop and before the Prisma contract space's signature reads normally, so code that runs the runner or signs directly, without the commands, could then move a signature, and a release candidate's tool that then created `_prisma_migrations` again would have its older copy taken by the next run.
4. It drops `_prisma_migrations`.

Then the runner writes the Prisma contract space's signature. So the migration has finished exactly when that document exists. An error thrown during it says to run the command again, since every step skips what an earlier run did. The release candidates never wrote a signature for the `_prisma` space, so its earlier contract is recognised by where its records are: while `_prisma_migrations` is there and the Prisma contract space's signature is not, the space is at that earlier contract, and every read outside the Prisma contract space reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and the next command that changes the database runs the first migration again and finishes it. A `_prisma_migrations` that a release candidate's tool creates again after the migration is ignored.

## Alternatives considered

### Advisory lock simulation

We could simulate Postgres-style advisory locks with a lock document and a TTL:

```ts
await db.collection('prisma_locks').insertOne({
  _id: 'migration',
  acquiredAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
});
```

This adds significant complexity: lock expiry, stale lock cleanup, retry loops with backoff, and another collection to manage. All of this for a scenario — concurrent `migrate` — that is rare in practice and easily detected. CAS on the contract signature is simpler: one atomic operation, no TTL, no cleanup, no retry loop. The losing runner gets a clean error.

### A single collection

The release candidates kept signatures, policies and ledger entries in one collection, `_prisma_migrations`, as the original form of this decision chose: one collection to create, query and reason about. Replaced before `8.0.0`. The setup cost that argued for one collection is gone, since a migration of the Prisma contract space creates the collections; there is a document per contract space, while the policies belong to the whole database; and the other targets keep the same three records in three tables of the same names, so documents, messages and tools meet one set of names.

### The policies on the application signature

The release candidates kept the policies under the application signature's `meta.policies`, and guarded the signature's compare-and-swap with them. Replaced: the policies describe the database, not one space, and deleting the application's signature reset them.

### Retry on CAS failure

We could automatically retry the migration when CAS fails, on the assumption that the other runner applied the same plan. We chose not to because:

- The plans may be different (two developers applying different migrations).
- Silent retry hides the fact that a race occurred, which is operationally important to know.
- Concurrent applies are rare enough that a clean error with a "retry manually" message is the right UX.

The same holds for the Prisma contract space. Two first commands that start together both run the first migration. Each either finishes it or fails with `MIGRATION.CONCURRENT_CHANGE`, for a document or a collection the other created first, a collection the other dropped while it read it, or the Prisma contract space's signature the other wrote first; both can fail. Running the command again finishes what is left and copies nothing twice.
