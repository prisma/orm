# The indexes a MongoDB schema implies are the ones it gets

Linear: [MongoDB GA: the indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/P-TML-1223), in the initiative MongoDB GA.

## Problem

Three schemas mean one thing on PostgreSQL and another on MongoDB.

1. **A relation has no index.** `author User @relation(fields: [authorId], references: [id])` gets an index on `authorId` on PostgreSQL and none on MongoDB. `include('posts')` then makes MongoDB read the whole `posts` collection, on 7.0 once for every user in the result. Slow reads are the loudest complaint in the older MongoDB issues (#16916, #14871, #22878, #29000).
2. **`email String? @unique` allows one document without an email.** MongoDB indexes a missing value as null, so the second one fails with a duplicate key. PostgreSQL allows any number. `sparse: true` doesn't help when the field holds an explicit `null` (#3419, #13444, #17689, #20217).
3. **A one-to-one relation whose key isn't unique is accepted** (TML-4385). Two profiles can then belong to one user, and an include returns one of them without saying so. SQL refuses the schema. Requiring `@unique` first would push every optional one-to-one into case 2.

An index is part of the storage hash, and refusing a schema breaks whoever wrote it, so all three are settled before GA.

## Outcome

A person or agent who knows how Prisma behaves on PostgreSQL writes the same relation and the same `@unique` on MongoDB and gets the same meaning. Everything implied is written out in `contract.json` and in the migration, where it can be read and refused.

## Design

### 1. A relation gets an index

For each relation written with `fields:` on a model that has a collection, a Prisma 8 schema, in PSL or TypeScript, gets an ordinary ascending index on the stored names of those fields, in the order written. It has MongoDB's default name, such as `authorId_1` (ADR 317: "No written name. The index gets the name MongoDB gives an index created without one").

**Why this isn't magic.** The vision says code is "explicit and unambiguous, never magical". ADR 161 settled the same question for SQL: the schema is short, and the contract states each index as an entry of its own with its name. That holds here. The case is stronger on MongoDB, because without the index an include reads the whole collection.

**When none is added:**

- The relation says `index: false`.
- The relation's only local field is stored as `_id`, which MongoDB always indexes.
- Another index already serves it: its first keys are the relation's fields, in any order and in either direction, and it holds every document the include can look for. So it has no filter, isn't sparse and has no collation of its own. A unique index with the filter of section 2 counts when that filter is only on the relation's own fields, because an include looks up a value that is there. The exception is a relation to an optional field, such as `references: [email]`: for each parent without a value, MongoDB reads the collection and finds nothing. We accept that, because the relation's own index would need another name than the unique one. `@@unique([authorId, slug])` with an optional `slug` doesn't count: it leaves out documents with an `authorId` and no `slug`.

PostgreSQL drops its own index only when another one is on exactly the same columns, and otherwise lets the relation name the index that serves it. On MongoDB the relation has no foreign key entry in which to record a name, and MongoDB's own advice is to drop an index that is the beginning of another. So a longer index is enough here. If the user later removes the longer index, the next plan creates the relation's own.

**`index:` on a relation** takes `true` or `false`. A name, which SQL accepts, is refused with a message that says why: the contract has no place for it, and an index that serves the relation is found without it. It is refused on the side without `fields:`, as on SQL. TypeScript writes the same option on `belongsTo`.

**A variant's relation** gets an index over the whole collection, as on SQL, where it goes on the base table. An index a variant writes itself is limited to the variant's documents. If the relation's were too, two variants with a relation on `authorId` would give two different indexes named `authorId_1`, and the schema would be refused over indexes nobody wrote. Covering the collection, they share one. An index the variant writes itself does serve that variant's relation, because an include names the variant once TML-4378 is in (run with the include as that fix sends it, on 7.0 and 9.0).

**A list of ids** (`tagIds`, once the Prisma 6 reader project's relation over a list is in) gets the same index. MongoDB indexes each element and an include uses it.

**Where it happens.** In a step of its own in `@internal/mongo-contract-ts`, which PSL and `defineContract` call before `mergeRedundantIndexes`. Not in the builder: the Prisma 6 reader uses the builder, and ADR 252 names "deriving an index for a foreign key" as something no builder step may do to its contract.

### 2. `@unique` on an optional field ignores documents without a value

A unique index over one or more optional fields gets a filter: each optional field must hold a value. For `email String? @unique` the contract has:

```json
{ "keys": [{ "direction": 1, "field": "email" }], "kind": "mongo-index", "name": "email_1", "partialFilterExpression": { "email": { "$gte": "" } }, "unique": true }
```

`{ "$gte": <the lowest value of the type> }` matches every value of that type and neither `null` nor a missing field. The obvious forms don't work (run on 7.0.50 and 9.0.9, scripts in [evidence](evidence/)):

| Filter | Two documents without a value | Used for `where({ email })` |
| --- | --- | --- |
| `{ $type: 'string' }` | allowed | no, reads the whole collection |
| `{ $exists: true }` | refused when they hold `null` | yes |
| `{ $gte: '' }` | allowed | yes |

The last form behaved the same for text, `int`, `long`, `double`, `decimal`, ObjectId, date, UUID and bool. MongoDB uses the index for equality, `in`, `>`, `upsert`, update, delete and an include, on both versions.

- **What it isn't used for:** a sort by the field, `<`, and "is not null". A full index serves these. Who needs one writes `@@index([email], map: "email_sort")` beside it. Without a name both would be `email_1`, which is refused today with a message that asks for a name.
- **Several fields.** `@@unique([orgId, email])` with an optional `email` filters on `email`: as on PostgreSQL, a document without a value in any of the fields never conflicts.
- **The lowest value** comes from the BSON type of the field's data type: `""`, `false`, minus infinity for the four number types, the zero ObjectId, the earliest JavaScript date, empty binary. Two `NaN`s are allowed, which PostgreSQL refuses; nothing covers `NaN` and the numbers with one bound.
- **A type without one lowest value,** such as `Json` or `Bson`, is refused as an optional unique field. The message says to make the field required or to write the filter.
- **A filter or `sparse` the user writes** is kept as written, and nothing is added.
- **A variant's unique index** has the variant's condition as well, as today.
- **Values JSON can't hold** (ObjectId, date, binary, minus infinity) are written in `contract.json` as Extended JSON, with the converter of the migration-values project, and read back before the planner, verify and the server see them. The contract-fields project leaves this to "whoever adds such values". `partialFilterExpression` is the only place that gets it. A key such as `$oid` there has no working meaning today, so no marker is needed inside the filter. An older release would misread it, so this ships in the release in which the contract format changes, which older releases refuse.

### 3. A one-to-one relation needs a unique key

A one-to-one relation is refused unless its key on the other model is `_id` or has a unique index on exactly those fields. The index may have the filter of section 2, or the variant's condition when the relation is to that variant. An index with a filter the user wrote doesn't count. PSL reports `PSL_NON_UNIQUE_BACKRELATION` with SQL's wording; TypeScript reports the matching contract error.

## What an existing project sees

- **Prisma 8 schema.** `contract emit` changes the storage hash when a relation or an optional unique field is affected. `migration plan` creates the relation indexes, and drops and creates each optional unique index, because MongoDB can't change one in place. Between the two, nothing enforces the uniqueness.
- **Prisma 6 schema.** Nothing changes (ADR 252). When the team moves to a Prisma 8 schema, its first plan creates the relation indexes and replaces the optional unique ones.
- **Large collections.** Building an index takes time and load in proportion to the collection. The upgrade instructions and the migration page of the skill say so, name `index: false`, and say how to build the index beforehand under the same name.
- **`contract print`** (project 2.2) writes `index: false` on a relation nothing serves, and has to keep a plain unique index on an optional field as it is. The second needs a way to write "a unique index without the filter"; see Open questions.

## Non-goals

- Indexes on fields inside embedded documents (project 2.1).
- An `index: "<name>"` that is checked but not stored.
- Relation indexes for the Prisma 6 reader.
- Two null keys that join each other in an include. The ORM wrong-data project fixes it (TML-4378).
- Any change in `packages/1-framework`.

## Acceptance criteria

1. A relation in PSL and the same one in TypeScript give byte-identical contracts with the index `authorId_1`. `index: false` leaves it out in both.
2. No index is added for each case listed under "When none is added", and one is added beside an index that is filtered, sparse, has its own collation, or has the relation's field as a later key.
3. On a real server, `include` of a to-many relation, of a relation on a variant and of an optional one-to-one uses an index, shown by `explain`.
4. For each supported type, an optional unique field accepts several documents with `null` and several without the field, refuses a repeated value, and `where` by equality, `in` and `upsert` use the index. Tested on the oldest and newest server CI runs.
5. The same for a compound unique index with one optional field, and for a variant's.
6. `db init`, `db verify --strict` and a second plan report no difference for a database with these indexes, for every type in criterion 4.
7. An optional unique `Json` field, a name given to `index:`, and `index:` on the side without `fields:` are refused, each with a message that says what to write.
8. A one-to-one relation without a unique key is refused in PSL and TypeScript, and accepted for each form in section 3.
9. A contract read from a Prisma 6 schema is byte-identical before and after.
10. A plan from 8.0.1's contract to the new one applies to a database with data. The skill, the upgrade instructions, "10. MongoDB Family" and a decision record describe the behaviour.

## Constraints and assumptions

- Constraint: no change to the framework. `mergeRedundantIndexes`, index naming and the planner's pairing stay as ADR 317 describes them.
- Constraint: section 2 needs the migration-values project's converter and ships with the contract-fields project's format change. Section 1 needs neither. Section 3 comes after section 2.
- Riskiest assumption: MongoDB goes on using a `$gte` filter for equality. It follows from the documented rule that a partial index is used when the query selects a subset of what the filter selects. A test with `explain` in CI, on the oldest and newest server, guards it.

## Alternatives rejected

- **Only warn about a missing relation index.** It leaves the slow read in place for everyone who doesn't read warnings, and can't become an index after GA.
- **Skip a relation index only for an index on exactly the same fields,** as on SQL. It would build `authorId_1` beside `authorId_1_createdAt_-1`, which serves the same lookups.
- **Refuse `@unique` on an optional field.** It was the fallback if no filter worked. One does.
- **`sparse: true`.** It still holds an explicit `null`, and the ORM stores `null` when it is given one.

## Open questions

- **How a Prisma 8 schema states a plain unique index on an optional field.** `contract print` needs it for a database Prisma 6 built, and a team needs it to avoid the replacement. Proposal: `@unique(nullsDistinct: false)`, also on `@@unique` and in TypeScript, after PostgreSQL's `NULLS NOT DISTINCT`. It means that at most one document may be without a value, and gives the index without the filter. It is refused where no field is optional, because it would change nothing.
