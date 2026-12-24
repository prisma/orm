# The MongoDB contract records each collection's fields

Linear: [MongoDB GA: the contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd)

## Problem

The storage hash says which contract a database matches. Migrations start and end at one, and a saved copy of each contract is filed under it. On MongoDB the hash sees a collection's fields only through the collection's validator. Two kinds of collection have none: one whose control policy is not `managed`, and every collection of a contract read from a Prisma 6 schema. A field change there leaves the hash as it was.

**A team shares a collection with another program,** so its policy is `tolerated`. They change `title String` to `title String @map("t")`. `db update` and `migration plan` report no change, `db verify` passes, and every existing document now reads as having no title (TML-3641).

**A team moves from Prisma 6.** They sign the database, later replace `title` with `headline` in the Prisma 6 schema, and emit and sign again, as the upgrade guide says. The saved copy under the unchanged hash still has `title`. When they move the schema to Prisma 8, `migration plan` asks what to do with `title`, which they removed long ago, and offers to rename it to `headline`.

Both were run on 2026-12-24 for the MongoDB GA inventory. The closed pull request #31278 met the stale copy on its own and listed it as a gap it could not fix.

**A smaller case with the same cause.** Prisma 6's `@ignore` keeps a field out of the client while its values stay in the documents. The contract has nowhere to say so, and the reader drops the field. When the collection then gets its closed validator, documents that hold the field do not fit it. This was read in the code; a run is part of this work.

The fix changes every MongoDB storage hash. After general availability (GA) a release may not do that to a contract nobody changed, so it has to come first. For the same reason, everything the derived validator says by default is settled here too.

## Outcome

- A change to a stored field's name, type or nullability changes the storage hash on every MongoDB collection, as a column change does on SQL.
- On a collection Prisma does not manage, the plan names the change and says that Prisma does not rewrite the documents.
- After a Prisma 6 schema change, emit and sign save a copy that matches the schema, and the move to Prisma 8 asks only about fields the schema really loses.
- What a derived validator says is final.

## Design

### Each collection lists the documents it holds

A collection entry in `storage` gets a `documents` list. Take a `posts` collection of a base model `Post` with a variant `Article`, and an embedded author:

```json
"posts": {
  "kind": "mongo-collection",
  "documents": [
    {
      "fields": {
        "_id":    { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/objectId@1" } },
        "kind":   { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } },
        "t":      { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } },
        "author": {
          "nullable": true,
          "type": {
            "kind": "document",
            "fields": {
              "name": { "nullable": false, "type": { "kind": "scalar", "codecId": "mongo/string@1" } }
            }
          }
        }
      },
      "discriminator": "kind",
      "variants": {
        "article": {
          "fields": {
            "summary": { "nullable": true, "type": { "kind": "scalar", "codecId": "mongo/string@1" } }
          }
        }
      }
    }
  ],
  "validator": { "...": "derived from the same fields" }
}
```

- **Fields are keyed by stored name.** A field has the shape a value object's field already has in `storage` (`nullable`, `type`, `many`, `dict`, `valueSet`), so storage has one way to describe a field. A field typed by an enum refers to the storage value set, and one that holds a value object refers to its storage entry, as they do inside a value object today.
- **An entry is one kind of root document.** `discriminator` is the stored name of the discriminator field, and `variants` holds, by discriminator value, the fields each variant adds. The two are written together or not at all. A field a variant only restates from its base is not repeated.
- **`_id` is always there.** A model that declares none gets the `objectId` field MongoDB adds, as in the validator.
- **The list is a set.** Its entries are sorted by content, and two root models with the same stored shape give one entry. Order and repetition mean nothing to the database, so they do not reach the hash.
- **No model name appears.** Storage may not refer to the domain plane. Renaming a model that keeps its collection name leaves storage and its hash unchanged, as on SQL.

The builder every source calls (`buildMongoContractFromDefinition`) derives `documents` for every collection, whatever its control policy, and derives the validator from the same source. The normal form sorts the list and leaves out `many: false` and an empty `typeParams`, as for value objects. No existing contract holds the key, so the frozen hash rules still give every existing contract its hash.

### Embedded models are written in place

A model embedded in another becomes a field of type `{ "kind": "document", "fields": … }`, with `many` when it is a list. A value object needs a storage entry of its own because it can contain itself. An embedded model cannot: it has exactly one owner, it may not own itself, and a relation may embed only a model its own model owns, so the embedded models below a root form a tree. Written in place, the embedded model's name stays out of storage, and renaming it changes nothing there.

The relation is stored under a name, and that name is the field's key. `nullable` is `true`, because the contract cannot say that an embedded model is required and the ORM writes documents without one. The validator then accepts `null` there, as it does for any nullable field. If an embedded model can be marked required later (TML-3245), such a field says `false`, and contracts that do not use it keep their hash.

The `document` type belongs to the MongoDB family. The framework's field type and value object entry do not change.

### What `db verify` and `db sign` say

MongoDB holds no list of a collection's fields. The most it can hold is a validator, and that is checked on writes, not on the documents already there. So a pass never means "the documents match", on any collection, and this work does not change that:

| Collection | What verify and sign compare |
| --- | --- |
| `managed`, with a validator | That it exists; its indexes, options and validator |
| `managed`, without a validator (Prisma 6 source, time series) | That it exists; its indexes and options |
| `tolerated`, `external`, `observed` | The same, graded by the policy as ADR 224 says |

What changes is the signature: a database signed with a contract whose fields have since changed no longer passes `db verify`, on any collection.

ADR 224 says an `external` object must match in every declared column. MongoDB has nothing to compare a declared field with, so for a collection that rule covers its indexes and options. The ADR already says the MongoDB dispatch works "in terms of existence and index checks rather than column types"; this work adds the sentence about fields.

No command prints a new line. `db verify`'s success message is the CLI's own, "The database's contract signature and schema match the contract", and it is accurate: the schema is what the server holds. The CLI prints only the path of a family's warning, not its text, so a sentence there would need a change in `packages/1-framework/3-tooling/cli/src/orm/db/verify.ts`. We do not make it. The table above goes into the MongoDB family doc and, in user terms, the published skill and the Prisma 6 guide. The place that does read documents is `db migrate`, before it adds a validator.

### What a plan does with a field change

**On a managed collection** nothing changes: the planner asks before losing data and rewrites documents.

**On a collection it does not manage,** the planner works out the same change, leaves it out, and warns with `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, naming the field and the operation it left out. This covers a renamed, removed or retyped field and a new required one. A new optional field needs no change to any document, so it gets no warning. The migration has no operations, `migration plan` reports that as it does for value objects on SQLite, and `db migrate` applies it by moving the signature. ADR 309 accepts such migrations because a change the system cannot see is worse.

**How the planner pairs documents.** When it has both contracts, it pairs models by name and by the `--rename` statements, as today, and never pairs `documents` entries. Only code that compares two validators without their contracts has to pair by shape: `db update` on a database whose saved contract is missing, and the advice after a failed document check. Today it pairs several root models by position, so renaming one can compare the wrong two (TML-4155). It will instead:

1. pair the shapes that are equal;
2. if exactly one is left on each side, pair those two;
3. otherwise pair none of what is left, and make no claim about which field changed. The validator change is still planned, and the check of the documents still runs before it is applied.

So an ambiguous pairing loses a detail in the advice and never picks a wrong model.

### Fields and models marked `@ignore`

ADR 267 says a SQL table may hold columns its model does not map, and leaves MongoDB out because its storage "declares collections and indexes, not fields". With `documents`, that reason is gone, and the decision applies here too:

- The Prisma 6 reader writes an `@ignore` field into the collection's `documents` and gives the model no such field. The ORM and its types never see it.
- It writes the collection of an `@@ignore` model with its documents and indexes, and no model.

At the move to Prisma 8, a field or collection the new schema leaves out is then a removal the plan asks about, named by its stored name (`docs.legacy_key`), instead of a document check that fails while the migration runs. To keep it, the user declares it in the Prisma 8 schema. When the origin's `documents` already hold a field, the planner treats it as existing, not as new.

Prisma 8's own languages still have no way to declare a stored field without a model field. That is the open question ADR 267 records, and it stays open.

### What the derived validator says

| Default | Decision | Reason |
| --- | --- | --- |
| Closed, `strict`, `error` | Kept | It is what makes a managed collection's contract true for every writer. A setting that loosens it can be added later without changing existing hashes |
| Numeric types | Stay exact | Our types are named after the BSON type they store |
| A list | Stays required | The type says it is an array |
| Variants | Written in order of discriminator value | Swapping two variants changes nothing in the database (TML-4003) |
| Several root models | One branch per `documents` entry, in that order | Renaming a model no longer reorders them. Writing model names into the validator, as TML-4155 suggests, would make a rename change the database |
| Time series | No validator | MongoDB refuses one (TML-4131). The fields are still in `documents` |
| Too large for MongoDB | `contract emit` refuses the contract and names the collection and the cause | Today the migration fails on the server (TML-3597) |

The comparison with a live validator ignores the order of its branches, so a database whose validator was written in the old order is not reported as different. Every `kind` key in a stored contract becomes required; Prisma has always written them (TML-4003).

**Lists that Prisma 6 left out.** Prisma 6 stores no key for a list the application did not set, and reads it as `[]`. The validator requires the key, so today the move to Prisma 8 stops on such documents. When a plan adds the first validator to a managed collection, it will first write `[]` into documents that lack a required list. This is an ordinary operation in the plan and in `migration.ts`, labelled with the collection and field, such as "Write an empty list into documents of docs that have no tags". It writes what Prisma 6 already returns for them. A managed collection without a validator comes only from the Prisma 6 reader or is a time series, which gets no validator, so the rule reaches no other case. A collection that moves from `tolerated` to `managed` is not filled, because another program's missing list may not mean an empty one.

Until that migration runs, the ORM has to return `[]` for a missing list. That belongs to the "ORM wrong-data fixes" project.

### The pipeline builder can read fields from storage alone

TML-2961 wants the pipeline builder to take a collection's fields from storage, as the SQL builder does. This work does not build that, but the format has to allow it. For each kind of document it holds every stored name, codec and its parameters, nullability, list and element nullability, the value set, nested documents, and the discriminator with each variant's fields. That is all the builder reads from models today, except the model's name, which it uses to look up an already computed row type. A collection with several entries would give a union of them, where the builder today shows the one model a root names. The emitted `contract.d.ts` writes `documents` as literal types. It does not write value sets for MongoDB today; adding them later changes no `contract.json`.

### Upgrading from Early Access

The key is written by every new emit and may be absent when read. Absent means the file was written before fields were recorded. The planner reads such a contract as it does today, so projects need no script and no change to old files or hashes:

- **A Prisma 8 schema:** `contract emit`, `migration plan`, `db migrate`. The migration goes from the old hash to the new one. It has no operations, except for a collection whose validator changes under the decisions above.
- **A Prisma 6 schema:** `contract emit`, `db sign`, as after any schema change.
- **Prisma's own collections** are a contract space with a committed history, so they get a second migration with no operations, which every command that changes a database applies first.

8.0.1-ea.0 refuses the new `contract.json` and a new snapshot, because its reader rejects unknown keys. A run of the published release proves it. Format version 1 may change this way for MongoDB until GA; the migration-values project records that in ADR 331. Both projects ship in one release, with one set of upgrade instructions.

## Alternatives considered

- **Feed the models' stored names and types into the hash without storing them.** The planner compares storage, so it could not say what changed. ADR 309 rejected the same for value objects.
- **Store the validator's JSON Schema for every collection, marked "not enforced".** It records BSON types and not codecs, repeats a nested value object at every place that uses it, and puts a validator in the contract that no database holds.
- **Replace the saved copy when signing.** A small change with no new hash. It fixes the Prisma 6 case and leaves the shared collection as it is, and a copy filed under a hash would stop being fixed by it (ADR 240).
- **One field map per collection, without the list.** It cannot say which fields appear together when a collection stores several root models or variants, so it could not be the source of the validator.
- **A storage entry per model, keyed by model name.** Renaming a model would change the hash of a database that did not change.
- **A script that rewrites every Early Access project's files,** as release candidate 22 had for value objects. It also needs every database signed again. An ordinary migration does the same work with tools the user knows.

## Contract, adapter and framework impact

- **Contract:** the MongoDB collection entry gains `documents`; `contract.d.ts` prints it. No domain entity changes.
- **Adapters:** MongoDB only. Introspection is unchanged, since a database has no field list to read.
- **Framework:** no file in `packages/1-framework` changes. If one turns out to be needed, work stops and the coordinator is told.
- **Decision records:** a new record for this format. ADR 267 gets the MongoDB case in place of its last consequence, ADR 172 its description of MongoDB's storage section, ADR 224 the sentence about fields.

## Non-goals

- Checking documents in `db verify` or `db sign`.
- A setting that loosens the validator, a way to declare unmapped fields in Prisma 8 schemas, a stored name inside a value object, or a required embedded model.
- Moving the pipeline builder to storage.
- Reading a missing list as `[]` in the ORM.
- Collection options the contract accepts and drops, and index options that never reach it.

## Requirements and acceptance criteria

1. On a `tolerated` collection, adding `@map("t")` to a field changes the storage hash; `migration plan` writes a migration with no operations and a warning that names the field; `db migrate` applies it; `db verify` then passes. The same for a type change.
2. With a Prisma 6 schema: sign, replace `title` with `headline`, emit, sign, move to Prisma 8. The plan mentions neither `title` nor a rename.
3. Renaming a model that keeps its collection name, renaming an embedded model whose field keeps its stored name, and swapping two variants or two models in the schema each leave the storage hash unchanged.
4. PSL and TypeScript give byte-identical contracts for what both can write.
5. A committed fixed-hash test covers every part of `documents`, and every hash in the existing fixed-hash test is unchanged.
6. A Prisma 6 `@ignore` field: a run on `main` shows documents that hold it stopping the migration; after this work the plan asks about the field first, and with it declared in the Prisma 8 schema nothing is lost.
7. Documents written by the real Prisma 6 client without a list field: the plan shows the operation that writes `[]`, and the migration applies.
8. A project and database made by 8.0.1-ea.0 upgrade by the steps above, for a Prisma 8 and a Prisma 6 schema. Files stored by 8.0.1 are still read.
9. The published 8.0.1-ea.0 refuses a new `contract.json` and a new snapshot with an error, and changes nothing.
10. Two root models in one collection, one of them renamed so that their name order changes: no plan or advice names the wrong model. With two shapes changed at once and no contracts, no field change is claimed.
11. A time-series collection is created from a contract, and a second `db update` plans nothing.
12. A contract whose validator would pass MongoDB's document limit is refused at emit, naming the collection.

## Failure states

`contract emit` refuses before it writes a file. A migration that stops at the document check leaves the operations before it done, including any `[]` written, and is finished by running it again, as today.

## Assumptions

- **Every command handles a migration without operations on MongoDB.** The riskiest one, because the upgrade and the unmanaged case rest on it. The first slice tests it end to end.
- **A contract without `documents` stays readable at little cost,** because the planner takes names from models. If a reader turns out to need the key, that reader has to say what absence means.
- **No Early Access project depends on the old order of validator branches.** The order-blind comparison covers databases; a committed migration still applies as written.

## Open questions

None that block the work.
