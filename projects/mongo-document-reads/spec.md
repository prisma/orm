# MongoDB reads tell the truth when a document differs from the contract

Linear: [MongoDB GA: reads tell the truth when a document differs from the contract](https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb). Tickets: TML-3243, TML-3384, TML-3245.

**What was decided later, and wins over this text:** ADR 356. The error has no `reason` and no `allowed`. For a related document that is gone it names the two fields of the relation, and not the key's value, because an error has to be safe to pass on. `_id` and a relation's key are not fetched when `select` leaves them out, so the error names the document only if the query fetched its `_id` (this changes criterion 13). For an included document the error names that document.

## Problem

MongoDB does not enforce a schema, so a stored document can differ from the contract. The ORM's types then say something untrue, with no error. All of this was run on `8.0.1-ea.0` ([what the runs showed](prisma8-probe/output.txt)):

| Stored | The type says | The application gets |
| --- | --- | --- |
| No `tags` key, as Prisma 6 leaves it when the list is not set | `string[]` | `undefined`, so `row.tags.map(...)` crashes |
| `null` in a required field or list | `string`, `string[]` | `null` |
| A number in a `String` field, text in a `Boolean`, `Int` or `DateTime` field | the field's type | the stored value |
| Text or a date in a `Float` field | `number` | `NaN`, or the date's milliseconds |
| One document where a list belongs, or a list where a document belongs | the declared shape | what is stored |
| An embedded model, such as `cover: { imageId }` | `{ imageId: string }` | `{ imageId: ObjectId }`: embedded models are never decoded |
| No embedded model | the model | `undefined` |
| `authorId` of a deleted author, with `include('author')` | `Author` | `null` |

## The policy

**A read returns a value the field's type holds, or it fails and names the document and the field.** A type holds the values a write of it stores. The contract says what the application may rely on, and MongoDB does not check it, so the read does. TML-3243 and TML-3384 left three options open: refuse, coerce, or report. We refuse, with two exceptions that change no meaning:

1. **The same value in another form is accepted.** A `Float` reads a stored `int` or `long` that a JavaScript number holds exactly, a `BigInt` reads an `int`. MongoDB compares numbers by value, so a filter finds them too. Text is never read as a number, and an `ObjectId` is never read as a `String`: a filter would not find the document by the value the read showed.
2. **A gap that an earlier Prisma left on purpose is filled.** Next section.

The project intent asks for "no hidden fallbacks", and says that reading an old schema does not commit Prisma 8 to the old behaviour. Filling is allowed here because the type promises a list, Prisma 6 left the key out by design and told nobody, and it ends when the project leaves the Prisma 6 schema. The decision record says so.

What settles it:

- On SQL a codec's `fromWire` already "refuses a value its column's type does not hold" (`RUNTIME.DECODE_FAILED` in the error reference; the codec authoring guide says the same). SQLite is the closest case, because it too stores any value in any column.
- `Date` on MongoDB refuses a stored date with a time "rather than drop its time" (ADR 315). `Json`, `Int64Number` and `Decimal128` refuse what they cannot hold.
- MySQL's `Bool` refuses 2 "rather than read a row as `true` that a filter on `true` does not find" (ADR 322).
- Prisma 6 fails in nearly every one of these cases: P2023 for a wrong type, P2032 for a missing required value, "Inconsistent query result" for a missing required relation ([run](prisma6-probe/output.txt)). So a team that moves loses little that worked. The exceptions are listed under "What changes for a team moving from Prisma 6".
- "Accepting an old schema means its documents read as they did": the same value or a failure (planning decisions, 2026-12-24).

**Considered and rejected**

- *Return the value and widen every type.* Every field would be `T | undefined | unknown`. That is the raw driver, which `db.raw` already offers.
- *Return the value and report it to a log or middleware.* The type stays untrue, and the crash comes later, far from the cause.
- *Coerce where a conversion exists* (`"5"` to `5`). It hides which documents are wrong, and filters disagree with what the read shows.
- *A setting that chooses.* Every type would have to depend on it. A way to read damaged documents exists: leave the field out with `select`, or use `db.raw`.

## Design

### When a missing value is filled

| The document has no value, or `null`, for | Nullable field | Required list | Required field with a literal default | Any other required field |
| --- | --- | --- | --- | --- |
| a collection an earlier Prisma laid out | `null` | `[]` | the default | fails |
| any other collection | `null` | fails | fails | fails |

**"A collection an earlier Prisma laid out"** is one that is `managed`, has no validator in the contract, and is not a time series. Only the Prisma 6 reader writes such a contract. The contract-fields project uses the same condition to decide where its migration writes `[]`. It becomes one function in `@internal/mongo-contract` that both projects call, named after what it promises: a missing list means an empty one.

The condition is an inference, so it is guarded. A test shows that no contract from PSL or TypeScript meets it, whatever the policy or options. The decision record says that a later setting which leaves out a validator must also say what a missing list means. *Considered:* writing "this key may be absent, meaning empty" into the contract. It would let a collection shared with Mongoose fill its lists too, but it adds a key to a format that becomes final at GA, for a case nobody has asked for. It can be added later without breaking anyone, though contracts already read from a Prisma 6 schema would go on relying on the condition.

Why not fill everywhere:

- On a managed collection of a Prisma 8 contract the validator requires the key, and the move from Prisma 6 writes `[]` before it adds the validator. A document without the key got past both, which is a defect that should be seen.
- On a collection Prisma does not manage (`tolerated`, `external`, `observed`), nothing says that a missing list means an empty one. The contract can state it: `tags String[]?` reads `null`. Failing now and filling later breaks nobody; the reverse would.
- For a generated field added in Prisma 8, "10. MongoDB Family" already tells users to backfill, and says that a read "returns the field as `undefined`" until then. The read now fails and says so, for any added required field, and that page is corrected.

Reads keep the answer through the whole move. Until the migration has run, the application uses the contract from the Prisma 6 schema, which fills. The migration writes `[]`, and a literal default, into the documents that lack them (planning decisions, "What a managed collection's validator says"), and the new contract is deployed after it. An application deployed with the new contract before the migration fails on such a document. The order is therefore: Prisma 6 has stopped writing, migrate, deploy. An application that still reads with the old contract in between is unaffected.

One case needs the team's own work: a collection that becomes `tolerated` in the new contract. The migration writes nothing to a collection Prisma does not manage, so its old documents would go from `[]` to an error. The upgrade instructions say to run the update by hand first, or to declare `String[]?`.

Filling happens only in the result. Nothing is written back, and a filter does not see it: `where({ tags: [] })` does not find a document without `tags`. With a default it is easier to miss: the row shows `active: false`, and `where({ active: false })` does not return it. Prisma 6 does the same (#27589). The docs say so, and the guide advises writing the values into the documents early, while Prisma 6 still runs, because it reads them the same and its filters start to find them.

The same rules hold inside a value object and inside each member of a list of them. There Prisma 6 returned `null` for a missing list although its own type says a list ([run](prisma6-probe/output.txt)). We return `[]`, because the type promises it and the migration writes it. A `null` in a list whose elements are required fails.

A literal default reaches the contract as an execution default whose generator holds the value, a shape the Prisma 6 reader project settled. It is filled on read only under the condition above. In a Prisma 8 schema, `@onCreate(false)` applies to a create, and a read of a document without the field fails.

### Several models in one collection

Root models may share a collection without a discriminator, and each then reads every document in it (ADR 324). Reading `Customer` fails as soon as the collection holds a `Person` without a `company`, although that document is correct. The type is untrue there today, so failing is right. Prisma 6 refuses two models with one `@@map`, so a team moving from it does not meet this. The advice differs: nothing is wrong with the document. For such a collection the message says which other models it stores, and names the ways out: a filter that only this model's documents match, a discriminator, or separate collections.

The documentation says two more things. A read that succeeds is no proof: a `Person` that happens to have every field `Customer` requires comes back as a customer. And it shows a filter that a user can write, on a field only one of the models has, with `MongoExistsExpr` until project 3.2 gives it a typed form.

### What each type accepts

Each codec's `fromWire` checks the BSON type it is given, as the SQL codecs do. It names what it expected and what is stored. The walk around the codecs checks what no codec sees: that a list is an array, that an embedded document is a document, that a required value is there.

- `Int` takes a whole number in the 32-bit range, as its write does; SQLite's integer codec has the same rule in both directions. An `$inc` past the range makes MongoDB store a `long`, which a validator refuses and a read of an unvalidated collection now does too. The message names `BigInt(as: number)`. The driver hands over `int`, a small `long` and a whole `double` alike as a number, so they cannot be told apart, and they are the same number.
- `Float` takes any stored `double` or `int`, and a `long` in the safe integer range, as `Int64Number` does.
- A codec accepts every form the driver can give for a BSON type it accepts. An application may pass its own client with `promoteValues`, `promoteLongs` or `useBigInt64` set, and then gets `Int32`, `Double`, `Long` or `bigint` objects.
- A codec the runtime does not know is refused with `RUNTIME.CODEC_DESCRIPTOR_MISSING`, as in a prepared statement, before the command is sent. Otherwise a `create` would be applied and then fail. Today the raw value comes through.
- A field typed by an enum refuses a value that is not a member, because its type is the union of the members. A new member is therefore rolled out in order: deploy the contract that has it everywhere, then write the value. An old instance that still runs would otherwise fail on the first document that holds it. The skill's migration guide and the error reference say so. A field whose values another program extends is a `String`. Prisma 6 refuses it too. The contract keeps members in the form the codec stores in JSON, so the walk compares the decoded value through the codec's own conversion to that form. A discriminator is left to project 1.5, also when an enum types it.
- `Vector(n)` refuses a list of another length, on read and on write, because its type is `Vector<n>`. The runtime holds one codec per id and "a MongoDB client does not use type parameters" (ADR 331), so this needs a new mechanism for both directions, and a slice of its own.
- `Time` takes only the text its write stores, `09:30:00.000`. A stored `09:30` is refused: a filter for that time would not find it, because it looks for the stored text.
- `Bson` takes anything; `Json` stays as it is.

### Embedded models are decoded, and may be absent

An embedded model is decoded like an included document. The ORM creates documents without their embedded models, and the contract cannot say that one is required, so its absence is not a difference from the contract:

- An embedded single model is typed `Cover | null` and reads as `null` when it is absent.
- An embedded list reads as `[]` when it is absent or `null`, on every collection.
- An embedded model that a variant declares is read, and written by `create`, through `variant(...)`. Today the row lacks it, though the type says it is there, and `create` throws `ORM.FIELD_UNKNOWN`. Both use the same list of stored names, which leaves out a variant's embedded models. Until this works, `contract emit` refuses such a contract (prisma/orm#31628). The slice that decodes embedded models lifts that refusal, with a test of the read and of the create on a real server.
- The pipeline builder's rows stay as they are: their type names a model's fields only.

ADR 250 leaves embedded relations out of its nullability rule, so this extends it. The always nullable `rel.hasOne` over a reference is the nearest case. The contract format does not change. A required embedded model can be added later.

This changes the type in the ORM and in `contract.d.ts`, which ADR 250 keeps equal. The second is written by the framework's emitter (`packages/1-framework/3-tooling/emitter/src/model-types-emission.ts`, one line that writes the type of a single embedded relation). It adds no concept. No committed SQL contract has an embedded relation (635 scanned), so no SQL output changes; `pnpm fixtures:check` proves it before the pull request. A contract that is not emitted needs nothing more, because the ORM's row type is the same generic for both. What settles it is ADR 250: the emitted model types and the ORM's row types agree, and this line is where the framework writes the first of them. Its decision 9 types an embedded relation "as the embedded model's member" and says nothing about one that is absent, so it is amended.

A value object that contains itself is decoded only one level deep today; below that, raw values and `undefined` come through. It is decoded at every depth.

### A required relation whose document is gone

`include('author')` on a post whose author was deleted fails when the schema says `author User`. The error names the post, the relation, the model and the key that matched nothing. The type promises an author, and Prisma 6 fails here too. A post read without the include is unaffected.

Prisma 8 never carries out `onDelete` on MongoDB, so this will happen, and a team needs a way to say "the author may be gone" without making `authorId` optional, which would be untrue. **`author User?` over a required `authorId` becomes valid on MongoDB.** The include is then typed `User | null` and reads `null`.

Today that schema is refused in every family, because on SQL the foreign key, where the database has it, guarantees the row. On MongoDB nothing does. Prisma 6 accepts it on MongoDB ([validated](prisma6-probe/output.txt)), so the reader refuses a valid schema for a reason that does not hold there. The rule changes for MongoDB only: in its builder, its PSL and Prisma 6 readers, and `validateMongoStorage`. The other half of the rule stays: a required relation over an optional key is refused. The MongoDB GA coordinator and product manager agreed to this on 2026-12-24. It amends decision 9 of ADR 250, whose reason for making the other side nullable, "nothing in the database guarantees the related row exists", holds for both sides on MongoDB. Mongoose also returns `null` here and keeps the parent.

- The error of a failing include names this fix, `author User?`, beside the document and the relation.
- SQL keeps the refusal. The code of the framework's `resolveToOneRelationNullable` stays as it is, and its comment is corrected; MongoDB's builder accepts its `declared-optional` result.
- PSL, TypeScript's `belongsTo(..., { optional })`, the Prisma 6 reader and `validateMongoStorage` agree.
- The reader's warning about referential actions names the fix for required relations. The Prisma 6 reader project owns that text.
- The upgrade guide says what the `?` does to the running Prisma 6 application ([run](prisma6-probe/optional-relation/output.txt)).

*Considered:* typing every MongoDB include as `T | null`. It is honest and never fails, but every use of every relation needs a check, also where the application never deletes, and the schema's `?` would mean nothing.

### Which reads this covers

Every read that knows its fields: ORM reads, includes, prepared reads, the documents that `create`, `updateFirst`, `updateAll`, `deleteFirst`, `deleteAll` and `upsert` return, and pipeline builder stages that keep a field's shape. `db.raw` stays as it is. A pipeline stage after which the builder no longer knows the fields returns raw values as today; project 1.3 owns that. The fields of a variant read through its base, and a discriminator value no variant declares, belong to project 1.5.

`create`, `updateFirst`, `updateAll`, `deleteFirst` and `upsert` fail after the write has been applied, as with every decode error today. `deleteAll` reads first, so a document that does not fit stops it and nothing is deleted. `updateAndCount` and `deleteAndCount` return no documents, and a `select` that leaves the field out avoids it. The error reference and the skill say this, because repairing a damaged document through the ORM is when it matters.

### The error

`RUNTIME.DECODE_FAILED`, the code every such failure has today, so an application catches one code. It keeps its payload: `collection`, `path`, `documentId`, `codec`, `wirePreview`. On MongoDB it gains `reason`, the word most of our errors use, and the message ends with what to do:

| `reason` | When | Also in the payload |
| --- | --- | --- |
| `missing-value` | A required field has no key | No `wirePreview` |
| `null-value` | A required field, or a member of a list, is `null` | |
| `not-a-list`, `not-a-document` | The structure differs | No `codec` |
| `value-refused` | The codec refused the value | What the codec reports, as today |
| `not-an-enum-member` | | `allowed`, as on a write |
| `related-document-missing` | A required relation matched nothing | `relation`, `relatedModel`, `relatedField`, `key`; no `codec` |

When the read of a write's result fails, the write itself has happened, and code that retries must be able to tell. The payload says so in `write`, and the message in words:

- `write: 'applied'`: the write is stored. Don't repeat it.
- `write: 'in-transaction'`: the write is part of a transaction that is still open. It is kept only if the transaction commits, and an error that leaves the callback rolls it back.

The set may grow, and its type says so (ADR 341). There are no transactions on MongoDB yet. Once there are, `applied` would be false inside one, so whichever merges second, this work or the runtime slice of the transactions project, includes `in-transaction` in the same pull request. The runtime sets it for a command that returns documents, which includes the pipeline builder's `findOneAndUpdate` and `findOneAndDelete`, and the ORM for `updateAll`, which reads after it has written.

The document is named also when `select` leaves out the id: the ORM keeps `_id` in the projection, and a relation's local key for an include, and removes them from the row again. What is kept only for the error is not decoded, so an unusual id does not fail a read that did not ask for it. When the local key itself is missing or `null`, the error is about the key, not the related document.

One document that does not fit fails the whole read, as in Prisma 6, and the error names the first one. The error reference says so, and shows the two ways to go on: leave the field out with `select`, or read the document with `db.raw` and repair it. The error of a `deleteAll` names `deleteAndCount`, which deletes without reading, because the user wants that very document gone.

### The plan's result shape

`resultShape` (ADR 209) tells the runtime how to decode, and the runtime never reads the contract. A position in it gains, where it applies:

- what a missing value becomes: an empty list, or a literal default;
- an enum's members;
- that it is a relation, with its name, model and key;
- the other models of a shared collection, on the root;
- a label on the document node where a value object that contains itself starts, and a node that refers back to an enclosing label by its name, because two value objects can contain each other. Each subtree is then complete in itself and survives being copied into another shape, which a table of definitions at the root would not.

It stays finite plain JSON. A position that needs none of these stays byte for byte as it is.

The migration writer stores the shape of a hand-written transform's query in `ops.json`, where nothing reads it. With the additions, running an unchanged `migration.ts` again would give a new hash after every change on the read side. The migration-values project therefore stops storing the shape. No release may contain the additions without that change.

A dotted key in a builder's `addFields` or `project`, such as `'address.label'`, is recorded today as a field of that literal name. MongoDB writes a nested field, so a correct document would fail. The first segment becomes unknown instead.

## What changes for a team moving from Prisma 6

Prisma 6 reads these and Prisma 8 fails. Each is a failure in place of a value, never another value. A test compares the two versions over every case of the Prisma 6 run, so the list is complete:

| Stored | Prisma 6 | Prisma 8, and what to do |
| --- | --- | --- |
| An `ObjectId` in a `String` without `@db.ObjectId` | its hex text | Fails. Convert the stored values to text. Add `@db.ObjectId` instead only when every stored value is an ObjectId, because it also changes what Prisma 6 writes |
| Text in a `String @db.ObjectId` | the text | Fails, as today. Convert the stored values to ObjectId. Drop `@db.ObjectId` instead only when all are text, for the same reason |
| A fraction in an `Int` | cut off | Fails, as today, with the query that repairs it. For `Int @db.Int` this is new |
| A `long` above 32 bits in an `Int @db.Int` | the number | Fails. Remove `@db.Int`, which makes it a 64-bit integer |
| A `timestamp` in a `DateTime` | a date | Fails. Convert the values |
| `[null]` in a list of composites | `[]` | Fails. Remove the `null` |
| Text or a number in an optional composite | `null` | Fails. Unset the field |
| A value in a `Json` field that is not JSON, such as a date | Extended JSON | Fails, as today. Leave the field out with `select` until the cutover, and declare it `Bson` in the Prisma 8 schema |
| A UUID in a `Bytes` field | its bytes | Fails; the ORM wrong-data project owns it and its instructions |

A Prisma 6 `Int` that holds a `long`, such as a time in milliseconds, reads as before, because the reader maps `Int` to a 64-bit integer.

The composite types of a Prisma 6 schema are value objects here: a missing required one fails, as in Prisma 6. A list missing inside one is the exception to "as in Prisma 6": Prisma 6.19.3 returns `null` for it, though its type says a list, and we return `[]`. Embedded models exist only in TypeScript contracts.

A read-only script finds the documents. It takes the contract and the database, decodes with the client's own shapes and codecs, and prints, for each field, how many documents a read would refuse, why, and some ids. It also counts missing lists and missing defaults, which the cutover writes, and reports what would stop the cutover: fields the schema does not declare, and values the new collection validator refuses. It is the one script for the whole move; the contract-fields project supplies the cutover checks. It is how a team learns of them before it switches, not one error at a time.

The table and the script go into the Prisma 6 upgrade guide in prisma/web, because a team on Prisma 6 never sees our upgrade instructions. The guide has them run it before the first read moves to Prisma 8, and again before the cutover. The upgrade instructions have both for Early Access users, and the `prisma-8` skill names the script for a team that shares a collection with another program.

## A known limit

A relation whose key is stored in another type than the id it refers to finds nothing. `include('posts')` returns `[]` when `authorId` holds text and the author's id is an ObjectId, with no error, because the read never sees the posts it missed. The script finds them, because it decodes `authorId` in `posts`.

## Non-goals

- Checking documents in `db verify` or `db sign`; changing what a filter matches; writing filled values back.
- Fields the contract does not name. The ORM leaves them out of a row, as today. Inside an embedded document they stay in the result, so that writing the document back does not lose them.
- Performing referential actions, or a required embedded model.

## Acceptance criteria

Integration tests run against a real server. Documents are written with the plain driver.

1. For every built-in codec and every BSON type, a table test says whether a read accepts or refuses the value. No case returns a value that the codec's write refuses.
2. Documents written by the real Prisma 6 client without a list, at the top level, in a composite and in a list of composites, read as `[]` with a contract from `prisma6Schema`; so does a stored `null`.
3. The same documents on a Prisma 8 contract's collection, managed or `tolerated`, fail, naming the collection, document and field. `tags String[]?` reads `null`.
4. A required field that is missing or `null` fails in a read, an include, a prepared read, a builder pipeline that keeps the field, and a document a write returns. In the last case the payload says `write: 'applied'` and the message says it in words.
5. An embedded model's fields are decoded at every depth; absent, it reads `null` or `[]`. The emitted types and the ORM's row types are equal and say so. An embedded model that a variant declares is created and read back through `variant(...)` on a real server, and `contract emit` accepts it.
6. A value object that contains itself decodes four levels deep, and so do two that contain each other.
7. `include` of a required relation whose document is gone fails and names it; a related document that does not fit is named by its own collection and `_id`; `include` of an optional relation whose document is gone, over a required or an optional key, reads `null`. PSL, TypeScript and the Prisma 6 reader accept `author User?` over a required key with the same contract; SQL still refuses it.
8. A literal default is read as Prisma 6 reads it, for each type a literal can have, for a missing key and for `null`.
9. The migration files in the repository's stored-format tests keep their bytes and hashes.
10. Each new refusal's test fails when the check is removed.
11. Two models share a collection: reading one fails on the other's document with the message above, and a filter that separates them reads correctly.
12. With `promoteValues: false`, `promoteLongs: false` and `useBigInt64: true`, the values of criterion 1 are accepted and refused alike.
13. A failure after `select('name')` names the document, and the returned rows hold only `name`.
14. A decision record states the policy. "10. MongoDB Family", ADR 209 (with an example of each addition), ADR 250, the error reference, the scalar types page, the `prisma-8` skill, the package READMEs and the upgrade instructions agree with it.
15. On a database that Prisma 6 wrote, the script reports a field the schema does not declare and a value the new validator refuses. When it reports nothing and the missing values have been written, the cutover migration applies.

## Constraints and assumptions

- **Constraint:** nothing in `packages/1-framework` changes except the emitter line and the comment on `resolveToOneRelationNullable`.
- **Constraint:** the Prisma 6 reader may not accept literal defaults before criterion 8 is met.
- **Riskiest assumption:** that real databases hold few documents that do not fit. One is enough to fail a page that works on `8.0.1-ea.0`. The script above finds them first, and the trial upgrade of a real application (project 2.3) tests it.
- **Assumption:** no existing test, example or extension relies on `undefined` for a missing field. Slice 1 finds out first.
- **Assumption:** checking costs little next to the driver's own work. Slice 1 measures reading 10,000 documents of ten fields before and after.
