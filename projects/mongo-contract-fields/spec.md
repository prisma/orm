# The MongoDB contract records each collection's fields

Linear: [MongoDB GA: the contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd)

## Problem

The storage hash says which contract a database matches. Migrations start and end at one, and a saved copy of each contract is filed under it. On MongoDB the hash sees a collection's fields only through the collection's validator. Two kinds of collection have none: one whose control policy is not `managed`, and every collection of a contract read from a Prisma 6 schema. A field change there leaves the hash as it was.

**A team shares a collection with another program,** so its policy is `tolerated`. They change `title String` to `title String @map("t")`. `db update` and `migration plan` report no change, `db verify` passes, and every existing document now reads as having no title (TML-3641).

**A team moves from Prisma 6.** They sign the database, later replace `title` with `headline` in the Prisma 6 schema, and emit and sign again, as the upgrade guide says. The saved copy under the unchanged hash still has `title`. When they move the schema to Prisma 8, `migration plan` asks what to do with `title`, which they removed long ago, and offers to rename it to `headline`.

Both were run on 2026-12-24 ([what the runs showed](spikes/2026-12-24-reproductions.md)). The closed pull request #31278 met the stale copy on its own and listed it as a gap it could not fix.

**A smaller case with the same cause.** Prisma 6's `@ignore` keeps a field out of the client while its values stay in the documents. The contract has nowhere to say so, and the reader drops the field. When the collection then gets its closed validator, documents that hold the field do not fit it. A run confirmed it.

The fix changes every MongoDB storage hash. After general availability (GA) a release may not do that to a contract nobody changed, so it has to come first. For the same reason, everything the derived validator says by default is settled here too.

## Outcome

- A change to a stored field's name, type or nullability changes the storage hash on every MongoDB collection, as a column change does on SQL. In a collection of several root models, a rename or a replaced model in the same step can hide it.
- On a collection Prisma does not manage, the plan names the change and says that Prisma does not rewrite the documents.
- After a Prisma 6 schema change, emit and sign save a copy that matches the schema, and the move to Prisma 8 asks only about fields the schema really loses.
- What a derived validator says is final.

**What a team moving from Prisma 6 will notice**

- Each change to a stored field needs `contract emit` and `db sign` on every database before `db verify` passes again, as the guide already asks. Running applications are not affected, because the MongoDB client does not compare signatures. So only `db verify` notices a database that was not signed again, and a deploy should run it.
- The project keeps its Prisma 6 schema as the contract source until Prisma 6 has stopped writing. Only then does it move to Prisma 8's schema language. The guide says this before its first step. From then on every managed collection has a closed validator, and MongoDB refuses a write that does not fit it, whichever program makes it. Prisma 6 leaves out a list the application did not set, so some of its writes would be refused. Another program that writes fields the schema does not name must be described in the schema, or its collection must not be `managed`. A control policy can be set only in a TypeScript contract today. Setting one in a Prisma schema is a condition for the MongoDB GA release.
- Documents that still hold a field the schema dropped long ago stop that migration before the validator is added. One script lists all of them beforehand, so that they can be removed first.
- Nothing can be left "as it is" in a managed collection: a stored field is declared or removed, or the collection becomes `tolerated`.

## Design

### Each collection lists the documents it holds

A collection entry in `storage` gets a `documentShapes` list. Take a `posts` collection of a base model `Post` with a variant `Article`, and an embedded author:

```json
"posts": {
  "kind": "mongo-collection",
  "documentShapes": [
    {
      "fields": {
        "_id":    { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/objectId@1", "dataType": "mongo/objectid" } },
        "kind":   { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } },
        "t":      { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } },
        "author": {
          "nullable": true,
          "type": {
            "kind": "document",
            "fields": {
              "name": { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } }
            }
          }
        }
      },
      "discriminator": "kind",
      "variants": {
        "article": {
          "fields": {
            "summary": { "nullable": true, "type": { "kind": "scalar", "codecId": "mongo/string@1", "dataType": "mongo/string" } }
          }
        }
      }
    }
  ],
  "validator": { "...": "describes the same fields" }
}
```

- **The key is `documentShapes`,** not `documents`: in a MongoDB collection, documents are the data, as rows are in a table, and this list describes their shape. The code already uses the word (`ValidatorDocumentShape`).
- **Every scalar records its data type beside its codec.** The codec says how the application sees a value, and the data type what the database stores. `mongo/date@1` and `mongo/date-instant@1` both store `mongo/date`. SQL columns record both for the same reasons (ADR 254): the hash covers what the database stores, and code without the codecs can read it, also when the extension that brought a codec is gone. It stands inside `type`, at every depth and in the members of value objects, because MongoDB stores each of them with a type of its own. Only `storage` has it: a model's fields name the codec alone. It is written from the codec, so the pairs of the built-in codecs are final at GA.
- **Fields are keyed by stored name.** A field has the shape a value object's field already has in `storage` (`nullable`, `type`, `many`, `dict`, `valueSet`), so storage has one way to describe a field. A field typed by an enum refers to the storage value set, and one that holds a value object refers to its storage entry, as they do inside a value object today.
- **An entry describes the documents of one root model.** `discriminator` is the stored name of the discriminator field, and `variants` holds, by discriminator value, the fields each variant adds. The two are written together or not at all. A field a variant only restates from its base is not repeated.
- **`_id` is always there.** A model that declares none gets the `objectId` field MongoDB adds, as in the validator. An embedded model may be stored as `_id`, and is then not nullable. A list of embedded models or a value object that is a list, stored as `_id`, has no document that fits, and is written as it is. Refusing such schemas is on TML-4709.
- **The order says which root model an entry belongs to.** The list has one entry for each root model of the collection, in the order of the models' names, also when two are equal. So as long as the models keep their names, every change to what one of them stores changes the list or the value object it names. A sorted set would hide a change of one model if another already stores the same.
- **No model name appears.** Storage may not refer to the domain plane. In a collection with one root model, renaming the model leaves the list unchanged. In one with several, it changes the list if it changes the order of the names and the entries that move differ. What stays hidden is a change made together with a rename, or with one model replaced by another.

The builder every source calls (`buildMongoContractFromDefinition`) derives `documentShapes` for every collection, whatever its control policy. The validator is derived from the models separately, with one branch for each root model in the same order, and a test compares the field names of branch *n* and entry *n*. Deriving it from the list would change nothing a user sees. The normal form leaves out `many: false` and an empty `typeParams`, as for value objects. No existing contract holds the key, so the frozen hash rules still give every existing contract its hash.

### Embedded models are written in place

A model embedded in another becomes a field of type `{ "kind": "document", "fields": … }`, with `many` when it is a list. Its key is the name the relation is stored under. Its own name stays out of storage, so renaming it changes nothing there.

This works only if an embedded model cannot contain itself, and today it can: TypeScript accepts `Node` with `children: rel.hasMany('Node')` and no `owner`. That contradicts the family's principle that each model has one storage location, either its own collection or its owner's documents. So the builder will refuse an embed relation unless the target's `owner` is the model that embeds it, and refuse one whose target is a base or a variant. It refuses two models that each own and embed the other. It refuses a model that has both an `owner` and a collection of its own, even when no relation points at it, because such a collection would record no fields; and a root, or a relation with `{ from, to }`, to a model without a collection, which the ORM would look for in a collection that does not exist. It also refuses every embed relation on a variant: the ORM reads and writes only the embedded models of the base, so one on a variant is accepted and then lost, and the contract holds only what Prisma 8 honours. Allowing it once the ORM supports it is an addition. Project 1.6 may lift the refusal, in the slice that decodes embedded models, if both reading and creating through `variant(...)` then work, each tested on a real server. With these rules the embedded models below a root form a tree. A schema that relied on the gap adds `owner`, which leaves the storage hash as it is, or uses a value object, which may contain itself.

`nullable` is `true`, because the contract cannot say that an embedded model is required and the ORM writes documents without one. In this family `nullable` means "may be absent or null", so the validator now accepts `null` there too. The ORM's type already says such a field is always present; TML-3245 covers that. A required embedded model, added later, would say `false`.

An entry and a `document` type share one definition: `fields`, and optionally `discriminator` with `variants`. The builder refuses the last two on an embedded model today, and allowing them later needs no second way to write them. The `document` type belongs to the MongoDB family. The framework's field type and its schema for value objects do not change: MongoDB gets a schema of its own for value objects, as SQL has, which also holds the data type.

### The normal form and what a reader checks

Both are kept for all of Prisma 8, so they are complete from the start.

**Normal form, in this order:** leave out `many: false` and an empty `typeParams` at every depth, variants included; sort the keys as ADR 010, step 5, says. The entries keep their order, and equal ones stay, because the order has a meaning. The builder is responsible for it, and a reader can't see that it is wrong. `nullable` is always written. A collection with no root document writes `"documentShapes": []`, because an absent key means an old file. The validator's branches have the same order.

**What a reader checks** is the structure of the file and what the list can answer by itself. Without the key it checks nothing new, so files from 8.0.1 still load:

1. if one collection of the contract has the key, all have it;
2. `discriminator` and `variants` are written together or not at all, the discriminator is one of the entry's fields, and no variant repeats a field of its entry;
3. each value object and value set that a field names is in storage, at any depth;
4. no field is both a list and a dictionary;
5. every scalar in `storage` has its `dataType`, also in value objects. Commands, which have the codecs, also check that a registered codec stores that type.

The list is not compared with the models. No release writes a list that contradicts them, because the one builder derives it, and nothing reads the list yet that could be misled. `docs/design/subjects/data-contract.md` says that whoever reads a stored contract checks only its structure. A check against the models can be added at any time, for the application's own contract.

A field of a union type is refused for now, because no source writes one and the validator cannot describe it. Allowing it later is an addition.

### What `db verify` and `db sign` say

MongoDB holds no list of a collection's fields. The most it can hold is a validator, which is checked on writes, not on the documents already there. So a pass never means "the documents match", on any collection. Neither command starts reading documents:

| Collection | Compared | A validator only the database has |
| --- | --- | --- |
| `managed`, with a validator in the contract | That it exists; its indexes, options and validator | Not possible |
| `managed`, without one (Prisma 6 source, time series) | That it exists; its indexes and options | A warning; fails with `--strict` |
| `tolerated` | The same | A warning; fails with `--strict` |
| `external` | The same | Ignored |
| `observed` | The same, as warnings | A warning |

What changes is the signature: a database signed with a contract whose fields have since changed no longer passes `db verify`, on any collection.

ADR 224 says an `external` object must match in every declared column. MongoDB has nothing to compare a declared field with, so for a collection the rule covers its indexes and options. The ADR already describes the MongoDB checks as "existence and index checks rather than column types"; it gets a sentence about fields.

`db sign` moves a signature without looking at documents. Someone who renames a stored field on a shared collection and runs only `db sign` never sees the plan's warning. The reference documentation, the published skill and the Prisma 6 guide say: after a field change on a collection Prisma does not manage, run `migration plan` or `db update`, and sign only when the documents already have the new shape.

The commands print no new line. A family can hand the CLI only the path of a finding, so a sentence would need a framework change.

### What a plan does with a field change

**On a managed collection** the planner asks before losing data and rewrites documents, as today. One thing is new: storage now holds a field's codec and data type, not only its BSON type. Changing `BigInt` to `BigInt(as: number)` stores the same values, and now gives a new hash and a migration with no operations. SQL and value objects already behave this way (ADR 309).

**A field is retyped when its data type changes,** not only when its BSON type does. `BigInt` and `BigInt(as: number)` are two codecs of one data type, so every stored value stays valid. `DateTime` and `Date` are two data types that share the BSON date, and `Date` refuses to read a value that is not at midnight. A plan that changed nothing would leave documents that fail on read. So the planner compares the data types, which `storage` records: a changed one goes through the same questions, casts and `--convert` as a changed BSON type, on managed collections, inside embedded documents and value objects, and in the warning for collections Prisma does not manage. For most types the document check cannot find such values, because the validator names BSON types only, and then no message may say that it will. For `Time` and `Duration` it can, by their patterns. Until A5, a change from `String` to `Time` asks nothing and plans no cast, and only that check stops it.

**A data type says which values of its BSON type it does not hold,** as a condition on one value that MongoDB can run: a `Date` not at midnight, a binary value that is not a UUID in a `Uuid` field, and any binary subtype but 0 in a `Bytes` field, which stops reading them in the same release. The planner uses it for a field, for the elements of a list and inside a value object. The planner leaves out `null` and missing values itself. A condition may be incomplete, and then its declaration says so: MongoDB 7.0 cannot test the subtype of a binary value of unknown length, so the one for `Bytes` finds 16-byte values only, which covers everything a `Uuid` field can read. A change to a type that declares none, such as `Date` to `DateTime`, needs nothing, because the new type holds every value of the BSON type. What a plan does with a change to a type that declares one:

- **Without a statement** it is refused, as every change without a cast is today. The message names `--convert` and never offers to delete the values.
- **With `--convert`,** where MongoDB can rewrite the values, as from `DateTime` to `Date`, it writes a data transform whose check is filled in and whose update the user writes.
- **With `--convert`, where MongoDB cannot,** as between `Bytes` and `Uuid` in either direction, it writes an operation that only checks. There is nothing for the user to fill in, so a project whose values all fit can apply it as it is. Otherwise the migration stops before it changes anything in that collection's field, and says to rewrite the values with a driver first.
- **For `_id`,** which cannot be rewritten in place, no statement is needed: the plan holds the same check and warns. Today a changed `_id` type plans nothing.

**On a collection it does not manage,** the planner works out the same change, leaves it out, and warns with `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`. This covers a renamed, removed or retyped field and a new required one. The warning says which field, that existing documents will read as missing it (or no longer fit its type), that Prisma does not rewrite documents of this collection, and the two ways out: rewrite them yourself, or keep the old stored name or type. The generated `migration.ts` carries the same text as a comment, so a reviewer sees it as well as the person who planned. There is no warning about a field no model maps in either contract, such as an `@ignore` field on a collection that becomes `tolerated`, because the application never read it. Nor is there one when no document needs a change: a new optional field, or another codec of the same data type.

The migration has no operations. `migration plan` reports that as it does for value objects on SQLite, and `db migrate` applies it by moving the signature. ADR 309 accepts such migrations because a change the system cannot see is worse.

**The order of a plan** was agreed on 2026-12-24 with the implied-indexes project, which also changes it and builds it, and stands in both specs:

1. rename collections, then create new ones;
2. drop indexes, except a unique index that another one replaces;
3. create the unique indexes that only gain the filter for optional fields, then drop those they replace;
4. rewrite documents, the writes of `[]` and of Prisma 6's literal defaults among them;
5. create the other unique indexes that replace one, then drop those they replace;
6. create all other indexes;
7. change validators, after checking the documents, then the other collection options;
8. drop collections.

An index that only gains the filter holds fewer documents than the one it replaces, so it can be built on any data the old one allowed. It comes before the rewrites because the old index can refuse a write that the new one accepts. A run showed this for a compound index over an optional field and a field that gets its default.

A write in step 4 can still make two documents equal in a unique index that stays: one document lacks `active`, another holds `false`, and the rest of the key is the same. Prisma 6 reads both as `false`, so they are repeated values under the new contract too. The migration stops there, and the error has to name the index and both documents' key.

**How the planner pairs documents of two contracts**

1. Models pair by statement, then by name, then by where they are stored, as they do today (ADR 324, "The same coordinate is the same object").
2. The entry of a collection's *n*th root model, by name, is entry *n*. In a collection with one root model it may also hold `@ignore` fields.
3. Several root models of one collection may have been renamed in an earlier change that left the hash alone, so that the saved contract still has their old names. Entries that no pair of models accounts for then pair if they are equal.
4. In a pair of entries, stored fields that no model maps are compared by stored name. This finds an `@ignore` field.
5. If entries of an unmanaged collection still do not pair, the plan warns that its fields changed and names the collection.

**How two validators are compared without their contracts,** as `db update` does when the saved contract is missing. A validator names no model, so branches of root models pair by position, which is the order of the models' names, and variants pair by their discriminator value. If the branches of a collection with several root models then differ in the type of a field that they share, the plan is refused. Either two models have exchanged their types, or a rename has changed the order of the names, and nothing in the database says which. The refusal on `main` is right, but its advice is not (TML-4155).

If the numbers of branches differ, because a root model was added or removed in the same update, `main` compares nothing. Whether that is refused is open, and slice B3 decides it.

`validateMongoStorage` names a model by the position of its branch. That stays right, because the branches keep the order of the names.

### Fields marked `@ignore`

ADR 267 says a SQL table may hold columns its model does not map, and leaves MongoDB out because its storage "declares collections and indexes, not fields". With `documentShapes` that reason is gone, and the decision applies to MongoDB fields:

- The Prisma 6 reader puts an `@ignore` field into `ContractDefinition` as a stored field without a model field, as ADR 267 does for a column, and the shared builder writes it into `documentShapes`. The ORM and its types never see it.
- **Nothing in the list marks such a field.** In a collection with one root model its name needs no record of its own: the unmapped names are those that the list has and the model doesn't map. The planner leaves the values of these fields alone.
- **In a collection with several root models, or on a model that has variants or is one, the builder refuses an unmapped field,** because no document says which root model it belongs to, so a plan couldn't leave the field alone in the documents of one model only. The same holds for a model that has variants, because a plan compares a variant only with its own fields. Only the Prisma 6 reader writes such fields, and Prisma 6.19.3 refuses two models with one `@@map`, so no schema that works today is refused. The builder also refuses one from a source that writes validators, because the validator would refuse the documents that hold it. A later release can lift this by recording the names, which changes no hash.
- A default or a generated value on an ignored field says nothing about storage and is not read. An ignored relation field stores nothing.
- **A type that Prisma 8 can't read is recorded as `mongo/bson@1`, any value.** `DateTime @db.Timestamp` is the only one that Prisma 6 accepts. This stays so for the whole of Prisma 8, also once a codec for it exists, because the hash covers it. A test fixes the list of these types. A type that Prisma 6 itself refuses, such as a misspelled one, is refused.
- Removing `@ignore` from a field leaves storage unchanged, unless the field is recorded as any value. Then the storage can change, without an operation.

At the move to Prisma 8, a schema that leaves the field out gives a question before the migration instead of a stop during it. The question names the field by its stored name (`docs.legacy_key`) and says three answers in full: delete the values from the documents; declare the field, which makes it visible to the application; or, when another program uses the field, make the collection `tolerated`, so that Prisma no longer manages the shape of its documents. On a collection that stays managed the field cannot simply be left, because the validator is closed and Prisma 8's own languages cannot declare a stored field without a model field. ADR 267 records that as an open question for SQL too. When the new schema declares the field, the planner treats it as existing.

**A model marked `@@ignore` stays out of the contract,** as today. A field needs recording because it shares its documents, and their closed validator, with a model. An ignored model's collection shares nothing: a plan from one contract to the next leaves it alone, and recording it would turn that into a question about dropping it. `db update` compares with the database itself, so it asks about dropping any collection the contract does not name, an ignored model's among them, as it does today. The guide says so. ADR 267 records this difference from SQL, which is final for Prisma 8.

### What the derived validator says

The defaults are in the hash of every managed collection, so each is final at GA. A new setting that loosens one for a collection can be added later without changing existing hashes, but the default itself cannot change. A setting that leaves the validator out would also have to say what a missing list means, because a managed collection without a validator is how a contract read from a Prisma 6 schema is recognised, both here and when a document is read. The rows about closed validators and lists describe today's behaviour; those about numbers, `Time` and `Duration` change it. Three documents support that. The user promise says validators exist so that "writes that bypass Prisma 8 are checked too". "10. MongoDB Family" describes them as closed at every level. ADR 252 expects a project "to convert its schema to Prisma 8's language when it stops running" the earlier version, and a Prisma 6 schema gives no validators, so a team that keeps it until Prisma 6 has stopped writing meets none of the cost below through Prisma 6. A new decision record holds them.

| Default | Decision | Reason | Cost |
| --- | --- | --- | --- |
| Closed, `strict`, `error` | Kept | It makes a managed collection's contract true for every writer. | Another program that writes an undeclared field is refused |
| Numeric types | `Int`, `BigInt` and `Float` accept an `int`, a `long` or a `double` if the field's type holds the value exactly. `Decimal` accepts only `decimal`. Prisma still writes only its own type | A program often can't tell which number type it writes. The JavaScript driver stores 5 as an `int`, and 5.5 and 3000000000 as a `double`, and Java and Go store their 64-bit integers as `long`. So another program was refused for a value that is equal | A number keeps the type that another program gave it until Prisma sets the field |
| A list | Stays required | The type promises an array, and a filter for `[]` does not find a missing key | Documents without the key need `[]` written first |
| `Time` | A `pattern` for the one form Prisma stores, `09:30:00.000` | Any other string is stored today and fails on read (TML-3821). A filter does not find another spelling of a time, `09:30`, and it sorts wrongly, because the strings are compared as text. So a read refuses it too, by the rule of project 1.6 that a value a filter would not find is refused. That can be loosened after GA | Old documents with another spelling stop the migration until they are rewritten, although they read today |
| `Duration` | A `pattern` for every ISO 8601 duration Prisma reads | As above. A duration keeps the spelling it was written in, so there is no one form to require | Only documents that already fail on read stop the migration |
| An embedded model | May now be `null` | `nullable` has one meaning | None known |
| Variants | Written in order of discriminator value | Swapping two variants changes nothing in the database (TML-4003) | |
| Several root models | One branch for each entry of `documentShapes`, in the same order, also when two are equal | Without the saved contract, the order is the only sign that two models have exchanged their types. Model names in the validator, as TML-4155 suggests, would show it too, but then every rename would change the database | Renaming a model changes the hash if it changes the order of the names |
| Time series | No validator | MongoDB refuses one (TML-4131). The fields are still in `documentShapes` | |
| Too large for MongoDB | `contract emit` refuses the contract and names the collection and the cause | Today the migration fails on the server (TML-3597) | |

**Accepted numbers.** A data type declares, beside the BSON type it writes, the other values it accepts: a BSON type, and where not every value of it fits, the range and whether it has to be whole. So extensions can use the same rule. `Int` takes whole numbers in the 32-bit range, `BigInt` every `int` and `long` and a whole `double` up to 2^53 - 1 in size, and `Float` every `int` and `double` and a `long` up to 2^53 - 1 in size. The first branch of the validator's `anyOf` names the type that Prisma writes. Type changes go by it, so the wider list is never a type change. A cast reaches every value that the old validator accepted, and gives each number the result that it has in the type Prisma writes. An accepted type that an `_id` can't have is refused at emit, like a written one. An earlier run on MongoDB 8.0, with a validator that accepted only an `int` beside the written type, showed that `Float`, `BigInt` and `Int64Number` read an `int` correctly at the top level, in lists and in a value object; that filters and sorts work across the two types in the ORM and the pipeline builder; that a unique index treats them as equal; and that moving a database to the wider validator plans one validator change and nothing else.

**Patterns.** A data type stored as a string may declare the pattern of its stored form, and the validator writes it for a field, for the elements of a list and inside a value object. The text of a pattern is in the hash, so it is written out as a fixed value with a test, and does not follow later changes to the code that reads such text. In MongoDB `$` also matches before a final line break, so each pattern excludes one. A calendar `Date` and a binary subtype cannot be described: JSON Schema in MongoDB has no keyword for them, so a wrong one still fails on read.

Comparing two validators ignores the order of variants, whether the other validator comes from a database or from a contract. So a database or a saved contract with the old order of variants is not reported as different. The order of root models' branches counts as a difference, in a plan and in `db verify`. A validator that an old contract gives a time-series collection is ignored, since no database can hold it.

**The first validator on an existing collection is announced.** The plan warns, and `migration.ts` says in a comment, that once it is applied MongoDB refuses writes that do not fit, from any program, and to go on only when Prisma 6 has stopped writing.

**Lists that Prisma 6 left out.** Prisma 6 stores no key for a list the application did not set, and reads it as `[]`. The validator requires the key, so today the move to Prisma 8 stops on such documents. The plan will first write `[]` into them. This is an ordinary operation in the plan and in `migration.ts`, labelled with collection and field, such as "Write an empty list into documents of docs that have no tags". Its check counts the documents it will change. It changes only documents where the list is missing or `null`, runs again safely, and writes what Prisma 6 already returns for them. The reads of project 1.6 follow the same rule, so a document that read well during the move does not stop its last step.

It is planned only when the origin contract shows a managed collection that has no validator and is not a time series, and only for a list that contract already holds, at the top level or inside a composite type, in a list of them too. Below the point where a composite type contains itself, nothing is filled and the plan is not refused; the validator accepts any object there. Only the Prisma 6 reader writes such a contract. Without an origin contract, or from a `tolerated` collection, a missing list may mean something else, so it is not filled; the document check then stops and names it. A collection the Prisma 6 schema has and the new contract declares `tolerated` or `external` is not filled either, since Prisma does not change its documents. Its missing lists stop reading as `[]`, and the upgrade instructions of project 1.6 say what to do.

**Literal defaults of Prisma 6.** Prisma 6 also fills a required field's literal default when it reads a document without the field. A team that added `active Boolean @default(false)` last year has old documents without it. The same operation writes the literal into documents where the field is missing or `null`. A run by the Prisma 6 reader project showed what Prisma 6 reads, and the fill follows it: `[]` for every list that is missing or `null`, also one with a default; the literal for a required field that is not a list; nothing for an optional field, which reads as `null`. A required field with no default, or with a generated one, fails in Prisma 6 too, so it is not filled, and the document check names it.

Prisma 6 fills these values only in its results, and a filter there does not find them. After the fill, a filter for `false` or `[]` finds documents it did not find before. That is right, and the plan's output and the guide say it.

**Who builds it.** The Prisma 6 reader project makes the reader accept literal defaults and record them in the contract; this project builds the operation for lists and literals alike, under the same conditions.

Until that migration runs, a read has to return `[]` for a missing list. That belongs to project 1.6, "Reads tell the truth when a document differs from the contract".

### The pipeline builder can read fields from storage alone

TML-2961 wants the pipeline builder to take a collection's fields from storage, as the SQL builder does. This work does not build that, but the format allows it. An entry holds every stored name, codec and its parameters, nullability, list and element nullability, the value set, nested documents, and the discriminator with each variant's fields. Reading storage alone, `from()` would have to take a collection name where it now takes a root name. A collection with several entries would give a union of them, and two root models with the same stored shape cannot be told apart, which is right for storage.

`contract.d.ts` does not print `documentShapes`. Measured on 2026-12-24 with TypeScript 5.9 and `skipLibCheck`, printing it as literal types costs the retail store nothing, but makes checking a contract of 500 models 48% slower (0.60 s to 0.89 s, and 23% of the whole run) and its declarations 40% larger. Nothing reads the types yet, and printing them later is a compatible addition.

### Upgrading from Early Access

Every new emit writes the key; it may be absent when read. Absent means the file was written before fields were recorded, and the planner reads such a contract as it does today. No 8.0.1 file holds the key, so each keeps its hash, and projects need no script and no change to old files. The instructions, in order:

1. Upgrade the whole team together. 8.0.1-ea.0 refuses the new files.
2. **A project with migrations:** `contract emit`, `migration plan`, `db migrate` on each database. The migration goes from the old hash to the new one. It may change validators, under the decisions above, and create and replace indexes, by the implied-indexes project, which ships in the same release. Where a schema has neither, it has no operations. The two projects write one text that lists both, so that a team can tell from it every operation its plan shows.
3. **A project that has changed its database only with `db init` or `db update` so far:** `contract emit`, `db update`.
4. **A project whose database Prisma 8 has only signed so far, or Prisma 6 or another program still changes:** `contract emit` and `db sign`, with a Prisma 6 schema *before* moving it to Prisma 8. The saved copy may be stale, and this replaces it with one that has the fields. Signing does not look at documents, so if a stored name or type in the schema changed since the last signature, the team first checks that the documents follow it. A project whose database Prisma 8 changes by migrations takes step 2: signing a contract that no migration leads to yet would stop its next `db migrate`. If Prisma 6 is still in use to change the database of a project that has migrations, somebody has to say which of the two does it.
5. `db verify` fails until step 2, 3 or 4 has run on that database. Prisma's own collections keep the contract and the validators that 8.0.1 released, as ADR 339 asks, so nothing changes in them.
6. The first plan on a collection Prisma does not manage may warn about a change made long ago, because it compares with a stale copy.

7. A colleague with an open branch merges, emits and plans their migration again.

**One script finds what stops the move.** Fixing one document after another, each time a migration stops, is not workable for a collection with years of old fields, or with the `__v` that Mongoose writes into every document. Project 1.6 builds a read-only script that lists, for each field, the documents a read would refuse. It will also list fields the schema does not declare and whatever the new contract's validator refuses, with counts and some ids. The guide has the team run it before the move, in place of queries of our own, and says that the `[]` writes are not undone.

To go back, a team restores the project's files and signs each database with the old contract. A run showed that 8.0.1-ea.0 works on a database whose own collections have a state it does not know.

8.0.1-ea.0 refuses the new `contract.json` and a new snapshot because its reader rejects unknown keys. A run of the published release confirmed it, and that it writes nothing. Format version 1 may change this way for MongoDB until GA; the migration-values project records that in ADR 331. Both projects ship in one release, with one set of upgrade instructions.

## How BSON values are written in `contract.json`

`documentShapes` holds names, types and settings, never a value. Other projects add places that hold values JSON has no type for, such as an ObjectId in an index filter. There are two kinds of place, and each has one written form, because the text is in the hash:

| Place | Form |
| --- | --- |
| **A value of a field's type:** an enum member, a value set, a literal default | The form the field's data type defines, as today. For `mongo/date` that is `"2024-01-01T00:00:00.000Z"`, for `mongo/int64` the text `"7"`, and for `mongo/bson` canonical Extended JSON |
| **A MongoDB document that Prisma passes on:** an index's `partialFilterExpression` | The form the migration-values project's converter writes. Text, booleans, `null` and ordinary numbers are plain JSON, as today. A date from 1970 to 9999 is `{ "$date": "2024-01-01T00:00:00Z" }`. Every other BSON value is canonical Extended JSON |

A filter is not a value of a field, so no data type decides its form. It is one document that appears in three places: the schema a person writes, `contract.json`, and the `createIndex` operation in `ops.json`. All three hold the same text. A reader refuses any other spelling of the same value, because two spellings would give one index two hashes.

## Alternatives considered

- **Canonical Extended JSON in an index filter,** as `mongo/bson@1` writes it. It would not give the file one form: canonical writes `18` as `{ "$numberInt": "18" }`, so plain numbers, which filters hold today, would need an exception, and `mongo/bson@1` refuses a bare number. What would remain is dates as milliseconds since 1970, which a person has to write in the schema and cannot check in a review, and which would differ from the same filter in `ops.json`.

- **Feed the models' stored names and types into the hash without storing them.** The hash is computed from `storage` alone, and commands compute it again from the file. So this needs a change to the framework, and nobody could tell a file of 8.0.1 from a new one. ADR 309 rejected the same for value objects.
- **Store one digest of the fields for each collection.** The derivation and its normal form would be as final as now. The names of `@ignore` fields would be lost, a review would not show what changed, and the pipeline builder could never read fields from storage.
- **Record the codec alone, without the data type.** Everything works as long as every codec is registered. But a plan could not tell what a removed extension's codec stored, and adding the data type after GA would change every hash. A table from codec to data type in `storage` was the second choice: a change would show at the codec and not at the field.
- **A key on the model that names its unmapped fields.** It is needed only where several models share a collection, and no source can write that case. It can be added later without a new hash.
- **Store the validator's JSON Schema for every collection, marked "not enforced".** It records BSON types and not codecs, repeats a nested value object at every place that uses it, and puts a validator in the contract that no database holds.
- **Replace the saved copy when signing.** A small change with no new hash. It fixes the Prisma 6 case and leaves the shared collection as it is, and a copy filed under a hash would stop being fixed by it (ADR 240).
- **Write `documentShapes` only where there is no validator.** Most managed collections would keep their hash. But a change from `DateTime` to `Date` would keep the hash where there is a validator, since both are BSON dates, and `migration plan` stops at equal hashes. Changing a collection's policy would also move its fields.
- **An embedded model as its own storage entry.** It needs a name, and the only one there is belongs to the domain.
- **One field map per collection, without the list.** It cannot say which fields appear together when a collection stores several root models or variants, so it could not be the source of the validator.
- **A storage entry per model, keyed by model name.** Renaming a model would change the hash of a database that did not change.
- **A script that rewrites every Early Access project's files,** as release candidate 22 had for value objects. It also needs every database signed again. An ordinary migration does the same work with tools the user knows.

## Contract, adapter and framework impact

- **Contract:** the MongoDB collection entry gains `documentShapes`, and a scalar in a MongoDB contract's `storage` gains `dataType`; `contract.d.ts` prints neither. No domain entity changes.
- **Adapters:** MongoDB only. Introspection is unchanged, since a database has no field list to read.
- **Framework:** no file in `packages/1-framework` changes. If one turns out to be needed, work stops and the coordinator is told.
- **Decision records:** a new record for this format. ADR 267 gets the MongoDB case in place of its last consequence, ADR 172 its description of MongoDB's storage section, ADR 224 the sentence about fields, ADR 010 its table of defaults and sorted lists, and ADR 309 the managed case in its list of changes without operations, and that each family has its own schema for value objects. The user promise page says which collections have no validator and what a signature does not cover.

## Non-goals

- Checking documents in `db verify` or `db sign`.
- A setting that loosens the validator, a way to declare unmapped fields in Prisma 8 schemas, a stored name inside a value object, or a required embedded model.
- Moving the pipeline builder to storage.
- Reading a missing list as `[]` in the ORM.
- Collection options the contract accepts and drops, index options that never reach it, and using a time-series collection beyond creating it (project 1.9).
- A validator in the database that holds no `$jsonSchema`, or more than one (TML-4138): the migration-values project owns both.
- BSON values in `contract.json`, such as a date in a partial filter or an `ObjectId` enum member (TML-3470). `documentShapes` holds names, types and settings, never a value. "How BSON values are written in `contract.json`" gives the form for whoever adds them.
- Reading an index over an `@ignore` field, which the Prisma 6 reader refuses today.
- Letting Prisma 6 keep writing after the move to Prisma 8's schema.

## Requirements and acceptance criteria

1. On a `tolerated` collection, adding `@map("t")` to a field changes the storage hash; `migration plan` writes a migration with no operations, and warns, in the output and in `migration.ts`, that existing documents will read as missing the field; `db migrate` applies it; `db verify` then passes. `db update` gives the same warning. The same for a type change. Another codec of the same data type gives no warning.
2. With a Prisma 6 schema: sign, replace `title` with `headline`, emit, sign, move to Prisma 8. The plan mentions neither `title` nor a rename. Where documents still hold `title`, `db migrate` stops before the validator, names `title`. The script lists it beforehand, and once it is removed, the migration applies.
3. Renaming a model that keeps its collection name, renaming an embedded model whose field keeps its stored name, and swapping two variants or two models in the schema each leave the storage hash unchanged. One exception: in a collection with several root models, a rename that changes the order of their names changes the hash if the entries that move differ. Slice B1 gives this for `documentShapes`, and B3 for the validators of managed collections.
4. PSL and TypeScript give byte-identical contracts for what both can write.
5. A committed fixed-hash test covers every part of `documentShapes`, a value object with its data types, and names that are numbers, and every hash in the existing fixed-hash test is unchanged.
6. A Prisma 6 `@ignore` field: a run on `main` shows documents that hold it stopping the migration; after this work the plan asks about the field first and names the three answers, and with it declared in the Prisma 8 schema nothing is lost. From slice B1 on, adding `@ignore` to a field leaves the hash alone, and no plan removes the values of a field that the new contract still lists. Every Prisma 6 schema the reader accepts on `main` is still accepted, except two that Prisma 6 refuses itself: an ignored field in a collection of several models, and an ignored field with a type that Prisma 6 doesn't have. `migration plan` never mentions the collection of an `@@ignore` model.
7. Documents written by the real Prisma 6 client without a list field, and documents that hold `null` there, at the top level, in a composite, in a list of composites and in a composite that contains itself: the plan shows the operations that write `[]`, and the migration applies. A document Prisma 6 writes between the fill and the check stops the migration, and running it again finishes it. The plan's output and `migration.ts` announce the first validator. A run shows what happens to a Prisma 6 write afterwards, and the guide says it.
8. A project and database made by 8.0.1-ea.0 upgrade by the steps above, for a project with migrations, one with `db update` only, and a Prisma 6 schema whose saved copy was stale. Files stored by 8.0.1 are still read, and new samples of stored files are saved together with the migration-values project's.
9. The published 8.0.1-ea.0 refuses a new `contract.json` and a new snapshot with an error, and changes nothing. The same run records what it says about a database the new release has changed.
10. Two root models in one collection, one of them renamed so that their name order changes: no plan or advice names the wrong model. If two root models exchange the types of a field, the hash changes. In a managed collection, if Prisma writes the two types as different BSON types, `migration plan` and `db update` refuse or ask, with and without the saved contract. Without it, whatever looks the same is refused too, such as a rename, or one root model removed while another is added, and the message names the collection and the field, not a model. In a collection that Prisma doesn't manage, `migration plan` and `db update` with the saved contract warn of the exchange. With both root models renamed in an earlier change, a later field change on a `tolerated` collection still warns. When one root model's fields are part of another's, a change to either is never read as a change to the other.
11. A time-series collection is created from a contract.
12. A contract whose validator would pass MongoDB's document limit is refused at emit, naming the collection. The schemas whose `_id` no document can fit are on TML-4709.
13. A model that embeds itself, two models that embed each other, a relation that embeds a model with its own collection, a variant with an embed relation, a model with both an owner and a collection, and a reference to a model without a collection are each refused at emit, with the way out. An 8.0.1 file that holds one still loads.
14. `DateTime` to `Date` on a managed collection: the plan does not pass it off as a change without operations, `--convert` is accepted, and no message says the document check will catch values that do not fit. The same field in an embedded document and in a value object. On a `tolerated` collection the plan warns. `Bytes` to `Uuid` is refused without `--convert`; with it, the migration applies when every value fits, with nothing filled in, and stops when one does not. `Uuid` to `Bytes` behaves the same. `Date` to `DateTime` asks nothing. The same change on `_id` warns and is checked.
15. On a managed collection, another program can write a number as an `int`, a `long` or a `double` to an `Int`, a `BigInt` and a `Float` field if the field's type holds it exactly, and the ORM reads, filters and sorts them. A number that the type can't hold, such as 2.5 in a `BigInt` field or 3000000000 in an `Int` field, and a `decimal` in any of the three are refused. No plan reads the wider list as a type change.
16. Documents written by the real Prisma 6 client before a required field with a literal default existed, or that hold `null` in it, get that literal when the collection gets its first validator. An optional field with a default stays absent, and a missing list with a default gets `[]`. The plan says that filters now find these values. When a fill meets a unique index that another document already satisfies, the migration stops with an error that names the index and the repeated key, and running it again after the repair finishes it.
17. Another program cannot write `garbage`, `09:30` or a time with a final line break to a `Time` field, nor `garbage` to a `Duration`, in a field, a list and a value object. A read refuses the same values. Every form the `Duration` codec reads is accepted. A migration that adds the pattern stops on old documents that do not match, naming the field and how to find them.

## Failure states

`contract emit` refuses before it writes a file. A migration that stops at the document check leaves the operations before it done, including any `[]` written, and is finished by running it again, as today.

## Assumptions

- **Every command handles a migration without operations on MongoDB.** The riskiest one, because the upgrade and the unmanaged case rest on it. A run with the published packages showed that it holds.
- **A contract without `documentShapes` stays readable at little cost,** because the planner takes names from models. If a reader turns out to need the key, that reader has to say what absence means.

## Open questions

None that block slice B1. Slice B3 decides whether `db update` without the saved contract refuses when a root model is added or removed in a collection of several and a field that the models share differs in type.
