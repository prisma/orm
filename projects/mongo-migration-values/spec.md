# MongoDB migration files hold every BSON value, and every transform applies

Linear: [MongoDB GA: migration files hold every BSON value](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b). Tickets: TML-4140, TML-4477, TML-2506, TML-4138, TML-4478.

## Problem

A person who changes data in a MongoDB migration writes it in `migration.ts`, runs that file, which writes `ops.json`, and applies it with `prisma db migrate`. Four things go wrong today. The first three leave a migration that can never be applied, or one that does something else than it says.

1. **Values JSON cannot hold are lost.** `ops.json` is written with `JSON.stringify`, so each BSON value becomes whatever that makes of it:

   | Written in `migration.ts` | Stored in `ops.json` | At `db migrate` |
   | --- | --- | --- |
   | `new ObjectId('64b0…')`, `new Date(…)` | a string | Refused for ever: the migration hash was taken from the value, not from the string |
   | `/^a/` | `{}` | Applied. The filter `{ name: {} }` matches nothing |
   | `new Long(5)` | `{ "low": 5, "high": 0, "unsigned": false }` | Applied. That object is stored in place of the number |
   | `{ _id: undefined }` | `{}` | Applied to every document in the collection |

   The first row was run on 2026-12-24 for the MongoDB GA inventory. The others were read from the code, and the first slice runs them.
2. **A transform written with the typed query builder cannot be applied.** `q.from('A').match(…).updateMany(…)` compiles and writes `ops.json`. `db migrate` answers "Unknown DML command kind: updateMany". The architecture docs show this builder in migrations. A typed read, as a check uses, works with seven of the pipeline stages and no others.
3. **A validator with an extra condition passes for ours.** The database holds our `$jsonSchema` and an `$expr` someone added. Writes the contract allows are refused, `db verify --strict` reports a match, and a migration that sets the validator is skipped as done. When the validator has no `$jsonSchema` at all, `db verify` does not show it, and `db update` replaces it without saying so.
4. **When the second of two migrations stops, running again can stop at the first for ever.** One `db migrate` applies two migrations. The second fills a field and changes the validator, and then a later operation of it fails. The next run starts at the first migration again. The database holds the second one's validator, so the first one's `collMod` is not skipped, and its document check stops on the field the second one filled. Every later run stops there too (run with 8.0.1-ea.0). A validator is only one case. By the same cause, a data transform of the first migration without a check runs again, and one that fills a missing `status` fills it again after the second migration renamed `status` (both follow from how the checks work; not run).

These come before MongoDB is Generally Available because they change what `ops.json` holds, and from then on every 8.x release has to read what an earlier one wrote.

## Outcome

- Any BSON value written in a migration reaches the database with its type, and a reviewer can read it in `ops.json`.
- Every query the typed builder can make can be the `run` or the check of a data transform.
- Verify, `db update` and the after-check see the whole validator.
- A `db migrate` that stopped goes on at the migration that stopped, and never runs a finished one again.
- A migration file 8.0.1 wrote still reads, hashes and applies as it did.

## Design

### 1. BSON values in `ops.json`

A value JSON holds exactly is written as JSON, as today. Any other BSON value is written as MongoDB Extended JSON v2:

```json
"values": "extendedJson",
"filter": { "_id": { "$oid": "64b000000000000000000001" } },
"update": { "$set": { "at": { "$date": "2020-01-01T00:00:00Z" }, "n": { "$numberLong": "5" }, "tries": 3 } }
```

- **Numbers.** A JavaScript number stays a JSON number, because the MongoDB driver chooses the same BSON type for it before and after. `NaN`, the infinities and `-0`, which JSON loses, are written as `$numberDouble`. `Long` and `Decimal128` instances and `bigint` are written with their type. An `Int32` or `Double` is written as the plain number when the driver stores that number as the same BSON type, and with its type otherwise: `new Int32(5)` is `5`, `new Double(1.5)` is `1.5`, and `new Double(5)` is `{ "$numberDouble": "5.0" }`.
- **One value has one form.** The text is hashed, here and in the index filters of `contract.json`, which use this converter too, so two forms would give one index two hashes. The reader refuses the other forms, and what it reads has the same BSON type as what was written.
- **Dates** use the readable form Extended JSON has for the years 1970 to 9999, and `{ "$date": { "$numberLong": "…" } }` outside them. ADR 192 wants a reviewer to see in `ops.json` what will happen, and milliseconds since 1970 don't show that.
- **Every other type** has its canonical form: `$oid`, `$binary` (a `Uint8Array` too), `$timestamp`, `$regularExpression` (a JavaScript `RegExp` too), `$code` with `$scope`, `$symbol`, `$minKey`, `$maxKey`.
- **This is not the form `mongo/bson@1` has in `contract.json`,** which is canonical for every value, numbers and dates too. Here plain numbers keep existing hashes, and a person reviews the file. Both are valid Extended JSON.

**The marker.** An operation that holds such a value has the field `"values": "extendedJson"`. An operation without it means what it means today: its documents go to MongoDB as they are, also when one has a `$date` key. 8.0.1 refuses an operation with a field it does not know, instead of storing `{ "$date": … }` as a subdocument, which MongoDB accepts in a `$set` (run on 8.3.18).

**What is refused** when `migration.ts` runs, with `MIGRATION.INVALID_OPERATION_ENTRY`, the operation, the path of the value and what to write instead:

- `undefined`, a function, a symbol, a circular reference, a sparse array, an invalid date, and a `bigint` outside 64 bits;
- a class instance that is not a BSON value; the message names the import to use, `@prisma/orm-mongo/bson`, which gains the classes it lacks today (`Int32`, `Double`, `BSONRegExp`, `Code`, `BSONSymbol`, `MinKey`, `MaxKey`);
- a JavaScript regular expression with a flag other than `i`, `m` and `s`, which MongoDB has no option for;
- a `DBRef`, with the advice to write `{ $ref, $id }`;
- a plain object with one of the keys `$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, or `$uuid`, a short form MongoDB's tools also read. People copy this form from Compass or `mongoexport`, and MongoDB would store it as a subdocument. The message says to write `new Date(…)` and so on. None of these keys is a MongoDB operator: 8.3.18 refuses each in a query and in an expression (run for all but `$uuid`, which slice 1 checks). So no working migration needs one.

`$regex` with `$options`, and `$ref` with `$id`, are ordinary keys, written and read as they are. The reader accepts only the form the writer writes. We walk the documents ourselves in both directions, because the `bson` library turns `{ $regex }` into a regular expression and `{ $ref, $id }` into a `DBRef`, and reads `{ "$numberInt": "abc" }` as 0. A stored regular expression with the option `s` is read as a `BSONRegExp`, because the driver drops JavaScript's `s` flag.

**Where it happens.** A factory (`dataTransform`, `deleteDocuments`, `createIndex`, `collMod` and the others) converts the documents it is given first, and builds the operation, its id, its label and its descriptions from the result. So the operation still holds instances of our command classes, but the documents inside are in stored form. The framework then hashes and writes what it is given, unchanged. The places that hold documents are: the filter, update, document and pipeline of a raw command, `partialFilterExpression`, `validator`, the value of a field filter in a check, and `meta.rewrite.filter` and `.value`. The runner reads every operation through one deserializer, from a file or straight from the planner, and that turns the values back.

- An operation that comes from another package's `OpFactoryCall` is converted in `renderOps`.
- An operation assembled by hand, or changed after a factory made it, is checked by `MongoMigration`. It is refused when it holds an unconverted value, or a reserved key without the marker, which is what copying only some of an operation's fields leaves. The message names the exported function that converts an operation; that function leaves alone what is already in stored form. The check has to cover entries that are promises and must not read the operations twice, because the first read's promises would have no one to handle a refusal. The framework's hook `beginOperationsRead` allows this without a framework change: it reads the operations once, checks each entry or chains the check to its promise, and puts the checked list in the place of the getter.
- The converter, the reader, the key list and a printer for mongosh are one module in the family's foundation package `mongo-value`, because the target, the family's previews and later `contract.json` need them. Writing a value, and checking that a stored one has the form the writer writes, load no BSON library: they know a BSON value by its type tag and check the text itself. So both work where a contract is read or written without a driver, and with values from any major version of `bson`. Only turning stored values back builds BSON classes, in an entry point of its own, for the runner and what prepares its commands. Project 1.8 later hands that part the driver's classes.

**Comparing.** A check compares BSON values by value, and numbers by their numeric value, because the driver reads a `long` back as a JavaScript number.

**What we print.** Statement previews, and the queries the runner tells a user to run in mongosh, print these values as mongosh takes them: `ObjectId("…")`, `ISODate("…")`, `UUID("…")`.

### 2. Transforms from the typed builder

`dataTransform` turns a typed command into the MongoDB command it stands for, when `migration.ts` runs, and `ops.json` stores that as the raw commands it already has: `updateMany` becomes `rawUpdateMany` with a plain filter and update, and a typed pipeline becomes `rawAggregate`.

- This is what ADR 192 asks for: `ops.json` carries the form after lowering, and applying it compiles nothing.
- It covers every stage and expression the builder has or gets later, without a new shape in the format.
- The raw update commands gain an optional `upsert`, since the typed ones have it. 8.0.1 refuses that field too.
- The code that turns the syntax tree into documents needs no codec and moves from the adapter to the family's `mongo-lowering` package, with the mapping of each command. The adapter uses it from there.
- The stored plan keeps its collection, command and `meta`, and drops `resultShape`, which nothing reads.
- The reader keeps the typed `aggregate` command, because 8.0.1 wrote it. Nothing writes it any more.
- A value that still waits for its field's codec (`MongoParamRef`) is refused when the file runs. The builder makes none today. Project 1.3, which makes it encode values by field, adds that step between lowering and converting. Encoding is asynchronous (ADR 204), so `dataTransform` returns a promise from this project on, as PostgreSQL's does, and users see one change. The framework already awaits operations, so a normal `migration.ts` keeps compiling; one that changes the result by hand writes `dataTransform(…).then((op) => …)`. A refusal or an unfilled placeholder now rejects, and must still print as one error.

### 3. The whole validator

- Introspection keeps everything in a validator: the `$jsonSchema`, now optional, and the remaining conditions in a second field, so that the compiler lists every reader.
- A condition the contract does not have is something only the database has, like an extra index. `db verify --strict` fails on it and `db verify` warns, as for those. That holds beside our `$jsonSchema`, and for a validator with no `$jsonSchema` on a collection whose contract has none.
- `db update` plans the validator change, and says in its label that it removes a condition the contract does not have. It does that today with a `$jsonSchema` the contract does not have. Its output holds everything it removes, in full and as text one can paste into `mongosh`, before anything is applied, and in `--json` output too. The people who added the condition by hand may have no other copy, and this is what lets them put it back, so `db update` need not ask first. Someone who wants to keep a rule of their own gives the collection another control policy than `managed`; a contract cannot hold the rule. Then Prisma no longer sets our validator on that collection either, and the contract's storage hash changes; the upgrade instructions say so.
- The after-check of `collMod` compares the whole validator, as ADR 188 says the one of `createCollection` does. A `collMod` that 8.0.1 wrote keeps its own check.

### 4. Each migration is recorded when it has finished

The runner of MongoDB joins the migrations of a contract space into one list of operations. It moves the signature once, after the last operation and `db verify`. "The operations that already ran are skipped" then has to hold across migrations. It can't: a check describes the database right after its own operation, and a later migration may change that on purpose. Only within one migration does the planner refuse operations that disturb each other (ADR 188).

So the runner applies one migration at a time and records each when it has finished:

1. Compare the signature with the contract the migration starts from, and stop when it is another. For the first migration that is the contract the command planned from (`migrationEdges[0].from`), also when that was "no signature". Today such a plan is not compared at all. Then a run that starts late would run the first migration again on a database that is further on, and could move the signature back.
2. Run the migration's operations. Read the signature again before each, and stop when another run has moved it.
3. For the last migration only: verify the schema against the end contract.
4. Write the ledger entry, with the contract this migration started from, not the run. Then move the signature from the migration's `from` to its `to`, with a compare-and-swap.
5. Read the database's policies again, and stop when another command has changed them. ADR 190 promises that one side of that race reports it.

A run that stops leaves the signature at the last migration that finished. The next `db migrate` finds its path from there, as it does today, so it starts at the migration that stopped. `migration status` and `migration log` show the finished ones as applied, as users of Prisma 6, Flyway and Rails know it.

This is what ADR 001 says of an edge ("update signature to `toHash`, write ledger entry"). ADR 339 requires it of this runner before Prisma's own collections can get a second migration.

**What the signature claims in between.** The operations of the migrations up to there ran, or were found done, each with its after-check. Nobody compared the whole schema with that contract: the framework gives the runner those contracts only for a family that stores them, and a project may have deleted the snapshots. `db verify` still compares, and the next run verifies the end contract. The profile hash is the end contract's, because the runner doesn't know the other one. It is reliable only at the contract a run was asked to reach, and `db sign` corrects it.

**A database without a signature** gets its first one only when a migration of the run changed something. If every operation was found done, the database may already be ahead, because someone runs `db migrate` where `db sign` is meant. Then it keeps no signature until an operation runs, and the command goes on advising `db sign`, as today. The migrations found done are recorded together with the first one that ran something. The cost: a process that dies between the first migration's last operation and its signature leaves the old behaviour for that one migration.

**What a failure says**, in the `why` the runner writes:

- which migrations are recorded, and that the next run starts at the one that stopped;
- how to repair, in this order: fix the migration that stopped and keep its end contract, because staging may already have passed it; only if that can't work, plan another with `--from` and the last recorded migration, since the `db` ref moves only when a command succeeds. Never edit a recorded one;
- how many operations of the stopped migration an earlier run had already done, when this run skipped some;
- the collections whose validator the recorded migrations changed;
- when another run moved the signature: this run may have undone part of the other's work, so run `db verify` when that one has ended. Without a lock this can't be prevented. Today the losing run goes on to the end and usually repairs it by accident;
- advice about running a copy or a transform again is only about the migration that stopped.

"The failed apply changed nothing" stays as it is, since it is the framework's text and true of the run that prints it. The count of operations done before corrects the impression that the database is untouched.

**The old version of the application after a stop.** It keeps running, because the MongoDB client never compares the signature, and it keeps writing the old shape. A new validator may refuse those writes. And this design has a cost there: a recorded transform never runs again, so documents that the old version writes afterwards stay unconverted, where today a transform with a check would catch them on the next run. So the skill says: finish forward, because deploying the old version again undoes nothing, and look for such documents once it has stopped.

**A database that 8.0.1 stopped** in its second migration still has the signature from before the first, so this change doesn't free it. The upgrade instructions give its way out, tried on a real database.

No file format, collection or framework package changes. The invariants of a migration come from its operations, which carry them.

### 5. Each finished operation of a running migration is recorded

Closes TML-4578, TML-4579, TML-4580 and TML-4591. A check describes the database right after its own operation, and a later operation of the same migration may change that on purpose. After "copy, drop, rename" the database looks as it did before the first run. #31646 met this between migrations and recorded each one. Within a migration ADR 190 still relies on the checks, and the four tickets show where that fails.

But for most operations the check is better than a record, because it also sees what was written after the stop. Take a planned migration that fills a new field and then sets a validator that requires it. The fill finishes, the old application adds a document without the field, and the validator stops the run. Today the next run fills the late document and finishes. A record that said "the fill is done" would stop there every time.

**When the record is used.** **The record decides** whether an operation has run when it is:
- a drop, a rename or a create of a collection;
- a transform without a check, and every `$out`;
- any operation on a name that a later finished operation has dropped, renamed or made anew.

**Today's checks decide** about everything else, also when it is recorded.

**Indexes:** the checks come first, because dropping or building an index loses no document. A create that is recorded runs again when the index is missing, for example because somebody dropped it. A drop that is recorded runs again when its before-check holds, for example because somebody built the old index again by hand while the new one couldn't be built; if the before-check fails, the record says that the drop has finished, and it is skipped. When the collection was renamed or replaced in between, the name means another collection, and the record decides.

**One exception, for a finished copy (`$out`, `$merge`) whose source will still lose documents.** The old application may have written to the source after the stop, and a later removal would lose those documents. So before anything changes, the run asks one question for every finished copy: **will an operation that this run executes still remove documents of its source, or values in them?** Such an operation is a drop, a `$out` into it, a delete, or an update that removes or overwrites a value, such as the `unsetField` after embedded data was copied into its own collection. A fill of a field that is missing doesn't count. The run looks through all pending migrations and not only the one that stopped, follows the source through renames that are still to come, and counts a finished delete whose check would make it run again. It counts only documents that the copy selects, when its pipeline begins with a `$match`, and leaves out a finished operation that stands before the copy. It asks the database whether that operation would remove anything now, and answers yes when it can't tell, for example because another pending operation changes the source first. A source that a finished operation has dropped, renamed or replaced is no longer asked about: its name means another collection now.

- **No:** the copy is skipped by the record. A `$merge` with a check follows its check, but it runs again only under the conditions below, and otherwise the run stops.
- **Yes, and it is a `$merge` that may run again:** it is made again. It may when it keeps each document's `_id`, lets the source's values win and writes into the collection it wrote to before (same name, same uuid; such a move often writes into one that existed already), and no finished operation has changed that collection's documents since, apart from other such `$merge` copies into it that this run makes again too, or copied them on into another collection. That adds what is missing and doubles nothing. Every document move whose calls `migration plan` prints when it refuses a change, for the user to put into `migration.ts`, has this form and no check (ADR 188), so it goes on after a stop as before. One case stops now: a later operation has rewritten documents in the target, and the old application has written to the source since.
- **Yes, and anything else: the run stops** and names the copy, the removal and the collection that holds the copy now.

**A finished `$out` is never made again,** with a check or without, because it replaces a target that may hold the only copy. An earlier version of this design repeated it when that seemed safe. The reviews found more than ten sequences in which it wasn't: a delete that was interrupted or edited out, a source written again under its old name, a check that finds one late document. The price is that a migration with a hand-written `$out` stops for its user when it is interrupted between the copy and the removal of the source, where it ran again by itself before.

**A `$out` whose source is missing or empty** into a collection that holds documents is refused, with a record or without: it would only empty the target, for example after somebody renamed a collection back. A source that holds only a few late documents passes when there is no record; the runner can't tell that from a first run.

**The way on is the same in every case.** Stop the writes to the source, and make a backup. Compare the source with the collection that holds the copy, and copy by hand what is missing or newer. Then do by hand what the pending operation would do to the source: drop it, delete the documents or remove the values. The message tells the user to keep the collection when a pending operation still renames or reads it. Run the command again: it finds nothing left to remove and goes on. For a pending update without a check the database can't tell that the user has made the change, so the message prints a statement that adds this one operation to the finished ones in the record. The next run skips it, and `migration.ts` stays as it is for the other databases. A trial showed that a filter or a mark in the documents does harm here: prices were multiplied twice, or the contract's validator refused the marked documents. When the pending operation is in a later migration of the application, nothing is done to the source by hand: the message says to bring the copy up to date, to finish the migration that stopped with `db migrate --to <its contract>`, and then to run `db migrate`, with the writes stopped until that has succeeded. This needs no new command or flag. The database is asked on every run, so if the application writes again, the run stops again. Where the copy is a summary and not a copy of documents, the message says to decide whether the summary has to be made again before the source goes. It doesn't advise a check, because the record decides about a `$out`.

**Before it uses the record,** the run compares two things, and stops before it changes anything when one differs:
1. The finished operations for which the record decides, every `$out` among them, are still in the migration, in the same order. Their commands are compared, not their texts or checks. All others may be changed, moved or planned again, but no new operation may stand before a finished one that took over the name it works on.
2. Each collection that such an operation wrote or left still has its uuid. MongoDB keeps the uuid through renames, `collMod`, index changes and writes, and gives a new one after a drop, `$out` and `mongorestore --drop` (tried on MongoDB 8). So it shows that somebody renamed, replaced or restored a collection. It says nothing about the documents in it. Three kinds are left out: collections that were only read, collections where only checks decide, because there a restored collection does no harm, and those that the interrupted operation itself drops, renames or replaces. When somebody replaced a collection on purpose, the message gives a way on for that, too.

**The order the skill recommends** for rebuilding a collection: make the new one with its indexes and validator first, and fill it with `$merge`. A duplicate then stops the copy itself, which hasn't finished and simply runs again.

**What this does not protect.** ADR 190 and the skill say so. Wherever the skill or the error reference shows a copy and the drop of its source in two migrations, it says there to stop the old application's writes from the copy until the source is gone.
- A copy whose migration is recorded is never looked at again. If the run then stops in the next migration, before that one drops the source, documents written in between go with it. That follows from recording each migration on its own.
- If the process dies between a drop and its record, and the old application makes the collection again before the next run, the drop runs again and removes what was written. That is left only for a collection that no finished copy has read: otherwise the drop counts as pending, and the question above stops the run or makes the `$merge` again first.
- If the connection drops during a `$out`, MongoDB may finish it later than the one that the next run makes, and put the older copy in its place. That is so today.
- A finished `$out` with a check is skipped even when its check finds late documents and the source stays. Nothing is lost, but the target lacks them, and nobody is told.

**The record.** An optional field `unfinishedMigration` in the space's document in `prisma_signatures`: a number for its form, the id of the run, the `updatedAt` the signature had, the name of the migration's directory (only to explain, it decides nothing), the finished operations, and the name and uuid of the collections they left. Of an operation it holds what it is, the names it works on and a hash of its command, and no documents or values. Any new field in it means a new form number.

- It is written after each operation, and only while the signature and the run's id are as this run left them. It doesn't change `updatedAt`.
- The update that moves the signature removes it, so a migration is never recorded with its progress left over. That update also requires the run's id.
- A record whose `updatedAt` isn't the document's is ignored: a release that doesn't know the field has written the signature since.
- `db update` and `db init` write none, so nothing of theirs blocks a later run. While one is there, they refuse (below).

**What changes for users**

- **Renaming a collection back by hand,** which the skill and an error advise today, now stops the run, and the message says to undo it. Those texts change, and then hold only for a database without a record.
- **Editing a migration after a stop** works as today, except for a drop, rename or unchecked transform that has already run. Such an operation has to stay in the migration.
- **Going back to the start by hand:** to run the migration from its start again, the user removes the field in `mongosh`; the message gives the statement.
- **`db sign` after a stop:** today it succeeds on a database whose data transform never finished, and only a sentence in an error warns of it. With the record it knows, and refuses.
- **A backup:** restored together with Prisma's collections from before the stop, all is of one moment. Restored without them, or taken during a stop, the uuids differ and the run stops, where today it would drop or copy again. Documents restored into the same collection keep its uuid, so a finished transform is then not repeated for them.
- **Two runs at once:** the second takes over the id, and the first stops with `MIGRATION.CONCURRENT_CHANGE` at its next write, and not only at the end of a migration as today.
- **Extensions** have their own signature document. The migrations of Prisma's own space are left out.
- **8.0.1 on such a database** reads and writes the document as before, and leaves the field alone (read in its code). It has today's faults.

**A database without a signature.** Its first migration has no document to write into, and an application that had its database before Prisma starts there. So the runner writes the document at the empty contract, once an operation has changed the database. It is a place for the record and no signature: the Mongo family reads it as none, and `db sign` replaces it. Tried on real servers with the preview and with `8.0.1`: every command took the same path and gave the same exit code as without it. `8.0.1` shows it as a signature at contract `empty`, which is misleading but loses nothing.

**`db sign`, `db update` and `db init` while a migration is unfinished** refuse with `MIGRATION.UNFINISHED`, an error of the Mongo family, so no framework type changes. They look at every contract space before they change any, `db sign` before it compares the schema, and `db update` before it asks about lost data if the Mongo side can do that alone. In a trial, `db update` after a stop asked for consent, dropped the good copy, set every amount to 0 and succeeded, without a word about the migration. The message says what giving up means: the changes to documents that haven't run never will, and a copy the migration made may be the only good one. The ways on are `db migrate`, or, when the database already has what the migration would make, doing its remaining changes to documents by hand and removing the record with the statement the message prints. There is no flag for it: people would come to pass it by habit.

**A sharded cluster:** through `mongos` the uuids behave as on a replica set, for sharded and other collections (tried with one shard). Resharding gives a new uuid, so a run would stop without need.

It reaches users with the release after #31624, #31646, #31648 and #31686, or with the same one if it is ready. It doesn't hold them up.

### What a user has to know

Files that are not written again keep their content and their hash. Running an unchanged `migration.ts` again gives another hash in two cases: a `collMod` with a `$jsonSchema`, and a check from the typed builder. ADR 331 tells people to repair a lost `migration.json` that way, so it gets this exception. The upgrade instructions say:

- upgrade the whole team and the deploy first: 8.0.1 refuses the new files with "this is a bug in Prisma: please report it", and running `migration.ts` with 8.0.1 writes the old form again;
- how to find values the old release lost (`ObjectId`, `Date`, regular expressions, `Long`, `undefined` in a filter), to run the file again when no database has applied it, and what to check in the data when one has;
- do not run the `migration.ts` of an applied migration again.

## Alternatives rejected

- **Skip finished migrations by their ledger entries, and leave the signature.** ADR 208: decisions about what applies "must never depend on the audit log", which users may shorten. ADR 190: the signature alone says where the database is. The command also finds its path from the signature, so `migration status` would go on calling a finished migration pending.
- **Verify each contract between.** It needs the framework to pass those contracts, and it can't work where a snapshot is missing. It would find little that the after-checks and the next verification don't.
- **Make the validator's check allow for later migrations.** It fixes this one operation and not data transforms.
- **Canonical Extended JSON for every value, numbers too.** Every number in every migration would become `{ "$numberInt": "1" }`: hard to review, and another hash for each existing `migration.ts`.
- **Relaxed Extended JSON as MongoDB defines it.** It writes a `Long` as a plain number, so the type is lost.
- **Our own tags, or codec ids beside each value.** Extended JSON is MongoDB's standard, its users know it, and `mongo/bson@1` stores it in `contract.json` already.
- **A reader for each typed command, stage and expression.** It would freeze some 45 classes of our syntax tree in a stored format, and every stage added later would be a format change.
- **Have the framework convert to JSON before it hashes.** It would turn the refusal into a transform that matches nothing.
- **A collection of its own.** 8.0.1 knows Prisma's collections by their exact names, so its `db update` would plan to drop a new one, and its `db verify --strict` would fail. It also couldn't be removed in the write that moves the signature.
- **Skipping every recorded operation.** A fill would not be repeated for documents written after the stop, and a copy that finished before the stop would be followed by the drop of a source that has new documents.
- **Refusing migrations that use a name twice.** Migrations with TML-4578 come from the planner and are on disk already. And TML-4591 after the rename can't be seen in the database at all.

## Non-goals

- BSON values in `contract.json` (a partial filter with a date, enum members of type long or ObjectId, TML-3470). Project 1.1 owns that format.
- Encoding builder operands by field (project 1.3). Here a value is stored as the builder was given it, so a hex string still matches no ObjectId.
- Indexes on a collection with a default collation (TML-3612). The implied indexes project fixes them, because its own indexes would make the defect hit every schema with a relation there.
- A collation setting removed from the contract (TML-3795). The project "no setting is accepted and then ignored" takes it, before GA, because `db verify` will then reject databases it accepts today.
- Transactions for data transforms (TML-2282).
- Statements in `migration show`, which prints none for MongoDB today, and previews of hand-written transforms.

## Acceptance criteria

1. For each BSON type, a transform with that value in its filter and in its update, written with `migration.ts` and applied with `db migrate`, matches and stores a value of that type on a real server. A filter with `$regex`, `$options` and a date works too.
2. Every refusal listed above happens when the file runs, writes no `ops.json`, and names the operation, the path and what to write.
3. A check, a partial index and a validator that hold a date, an ObjectId, a `Long`, a `Decimal128` or a regular expression pass their checks, and a second run skips them. A check for another date does not match.
4. Two `deleteDocuments` that differ only in a regular expression have different ids.
5. A transform whose check and filter select the documents still to change, stopped half way, finishes on the next `db migrate`.
6. Each of the eight typed write commands, and a pipeline with a stage the old reader did not know, applies from `ops.json` with the effect it has when run through the client.
7. Two pending migrations, of which the second stops after it filled a field and changed the validator: once its cause is fixed, `db migrate` finishes. The first migration's operations do not run again, also a data transform without a check. The same with three migrations, with a stop in the schema verification, and in an extension's space. `migration status` and `migration log` show the first as applied after the stop, and the failure names it.
8. A process that dies between a migration's last operation, its ledger entry and its signature is finished by the next run, with one ledger entry for each migration. A run that was planned before another run recorded a migration stops before its first operation. A run whose signature is moved under it stops at its next operation, and says to run `db verify`. A signature never moves back. A policy change during a run that then stops is reported. A database that is ahead and has no signature gets none, and the advice to use `db sign`, on the first run and the second. The invariants of a finished migration are in the signature after a stop. A second run that skips finished operations and stops says how many were done. A failure after a recorded validator change names the collection. A database that 8.0.1 stopped in its second migration is brought to the end by following the upgrade instructions.
9. `db verify` warns and `db verify --strict` fails on a validator with an extra condition, with or without a `$jsonSchema`; `db update` restores the contract's validator, or removes it when the contract has none, and prints the whole of what it removes, so that pasting it into `mongosh` puts back a condition with an ObjectId and a date in it; a new `collMod` is not skipped over such a validator.
10. The stored samples of 8.0.1 and the fixed migrations in `migration-format-1.test.ts` pass unchanged. An operation without the marker keeps its hash and its meaning, also when one of its documents has a `$date` or `$oid` key.
11. The published 8.0.1 packages (`8.0.1-ea.0` for MongoDB) refuse a file with the marker, and one with `upsert`, before they run any operation of the application. Tested on a database already set up and on a new one, where 8.0.1 creates Prisma's own collections first.
12. This release reads the operations of every contract space of a run before it runs the first. Prisma's own collections are applied before, in a run of their own.
13. No file in `packages/1-framework` changes.

## Adapter impact

MongoDB only: `2-adapter` (introspection, lowering moves out, the inspection the runner reads) and `1-target` (factories, serializer, runner). No SQL target changes.

## Decision records and docs

Amend ADR 188 (serialization, checks, DML operations), ADR 192 (what MongoDB's `ops.json` carries) and ADR 331. ADR 331 gets a rule about maturity: what only a family or target below GA writes inside a format becomes final when that family or target is GA, and what the framework or a GA family writes is final since 8.0.0. Until then such a change keeps the format version, but an earlier release must still refuse the file rather than misread it. This follows from the compatibility policy, which covers only what is GA, and from the reason ADR 331 gives for raising a version, that "an earlier reader would not notice the entry". It narrows two sentences of ADR 331: "a release cannot add a field to a format without raising its version" and "From `8.0.0`, a change to a format is a new format version". Raising the version instead would need a new hook between the framework's migration writer and the family, for people whose packages are pinned to one minor release. Update "10. MongoDB Family", which also says why `ops.json` and `contract.json` hold BSON values in two forms, "7. Migration System", the Prisma 8 skill's migration pages and the upgrade instructions, which name the message 8.0.1 gives for the new file ("report a bug") and say to upgrade. Extend the stored samples' `mongo` project.

## Failure state

The writer refuses before `ops.json` is written. The reader refuses before the first operation of any contract space runs, except that Prisma's own collections may have been created on a new database. A run that stops part way leaves its earlier operations applied, as ADR 188 describes, and the next run finishes it.

## Assumptions

- The riskiest: every factory can hand out its operation in stored form without breaking code that reads operations before the runner does (the planner's rewrite checks, the previews, `db update`'s advice). Slice 1 tests it first.
- MongoDB keeps the validator's keys in the order given, so comparing it whole holds once a `collMod` ran. `createCollection` relies on this already.
