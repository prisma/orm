# The Prisma 6 MongoDB reader translates all that Prisma 8 can describe

**Linear project:** [MongoDB GA: the Prisma 6 reader translates all that Prisma 8 can describe](https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654)

## Problem

A team that runs Prisma 6 on MongoDB adopts Prisma 8 by pointing it at the `schema.prisma` it already has: `contract: prisma6Schema('prisma/schema.prisma')`. Prisma 6 keeps running the application while calls move over. `prisma contract emit` stops on every construct the reader does not accept, and the only way on is to edit the schema the production application depends on.

Several of those refusals have no reason left. All of these are valid Prisma 6 (checked with Prisma 6.19.3), and Prisma 8 can describe the database each one builds:

```prisma
model Post {
  id        String    @id @default(uuid()) @map("_id") // PSL.PRISMA6_MONGO_ID_NOT_OBJECTID
  updatedAt DateTime? @updatedAt                       // PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED
  tagIDs    String[]
  tags      Tag[]     @relation(fields: [tagIDs], references: [id]) // PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED
}
```

The guide's remedy for the first is to rewrite every id in the database, every field that refers to one, and every id stored elsewhere, such as in a URL.

## Outcome

`contract emit` accepts each construct below, `db sign` and `db verify --strict` accept the database Prisma 6 built from it with no findings, and the Prisma 8 client loads the documents and relations the Prisma 6 client wrote. What stays refused is refused because the contract has no form for it, and the message is true and gives an edit Prisma 6 accepts.

In 180 public Prisma schemas for MongoDB ([how they were counted](prisma6-probe/README.md#how-common-each-construct-is)), 128 are refused today. 45% have a literal default such as `@default(false)`, and 36% have an `onDelete` or `onUpdate`, so those two decide whether most teams can start without editing the schema of a running application.

## Rules this follows

- An earlier version's schema is a contract source ([ADR 252](../../docs/architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)): each construct is described exactly or refused with the edit to make, except two things on MongoDB, which are left out with a warning: `onDelete` and `onUpdate`, and a relation between two fields that MongoDB never finds equal. "A construct Prisma 8 cannot express is a reason to build the feature", on its own terms, never inside the reader.
- The contract holds only what Prisma 8 honours. An old way of writing something never adds a concept to the contract or the framework. `packages/1-framework` changes only in that its Vite plugin prints the warnings that `contract emit` already prints.
- The Prisma 7 reader is the model.

## Design

### Translated by the reader alone

| Prisma 6 | Contract |
| --- | --- |
| `@id @map("_id")` of any type the MongoDB builder accepts for `_id`: `String`, `Int`, `BigInt`, `DateTime`, `Bytes`, `Float`, `Boolean`, an enum | The field with its ordinary codec, stored as `_id` |
| `@id DateTime @default(now())`, and `@default(now())` or `@updatedAt` on an optional field | The `now` generator, as on a required field. MongoDB PSL and TypeScript already accept it |
| An `Unsupported("...")` field, on a model or in a composite type | A field of type `Bson` |

**Ids.** The reader has a rule of its own that an id must be an ObjectId. The contract builder has the real rule (`documentIdRefusalOf`: MongoDB refuses an array, a regular expression or `undefined` as `_id`, and every document has one). The reader drops the ObjectId condition and `objectIdCodecId` from the target binding, keeps its check that `@id` is stored as `_id`, and words the builder's refusal, which it reports today as a bug in the reader. `Json @id` is valid in Prisma 6 and stays refused, by the builder's rule. A composite type as `@id` passes `prisma validate`, but the Prisma 6 engine crashes on every create and read (run), so no database has one and the docs don't offer it. A `Bytes` id is accepted too: Prisma 6 writes one as plain binary, subtype 0 (checked). An id that another program wrote as a UUID, subtype 4, is refused on read, as in any `Bytes` field. `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID` is no longer true for what remains, so the code becomes `PSL.PRISMA6_MONGO_ID_INVALID`. MongoDB is at Early Access, so a code can still change.

**A client defect this would expose.** `create()` types the field stored as `_id` as optional whatever its type, because MongoDB fills a missing `_id`. It fills it with an ObjectId. So `db.orm.IntId.create({ v: 'x' })` compiles for an `Int` id and stores a document the contract does not describe. Prisma 8 schemas have this defect today. It narrows a type, so it must land before GA.

- `@internal/mongo-contract` gets one constant and one predicate, beside `documentIdRefusalOf`: MongoDB fills the document's id when no field is stored as `_id` or that field's codec is ObjectId.
- In the types, the id is optional only when that holds or the contract generates it. This covers `create`, `createAll`, `createAndCount` and the `create` half of `upsert`, on base models and variants.
- At run time, those methods refuse a document that would be sent without such an id, before anything is sent.
- **Upsert by id.** An equality on the id that every match must satisfy (`where({ id: 'x' })`, an `$in` with one value, or an `$or` with one branch, but not a range or several values; run on MongoDB 7.0, 8.3 and 9.0) fixes the `_id` of the inserted document, because MongoDB copies it there. So no id is generated then: MongoDB refuses an upsert that sets a different `_id`. An id nothing fills must still be in `create`, as on SQL. When `create` names another id than the filter, MongoDB refuses the write; Prisma 6 inserts the one in `create`, which one MongoDB operation cannot do.
- **A variant can't declare the id,** and `@onUpdate` can't fill it. The builder refuses both. All variants share the base's collection and its one `_id`, so an id only a variant declares can't be required by a create on the base, and in a managed collection the derived validator asks for an ObjectId and the variant's type at once. An id that every update sets makes every update fail, because `_id` can't change.
- `createAll` with an `@onCreate(now())` id gives every document one time and so fails on a duplicate id. Prisma 6's `createMany` fails in the same way (P2002, checked).

**`Unsupported`.** Prisma 6 accepts the type on MongoDB for a value it has no type for, keeps the field out of its client, and refuses `@ignore` on it. MongoDB in Prisma 8 has a type for any BSON value, `Bson`, so the contract can say exactly what is stored. Leaving the field out, as `@ignore` does, was the first idea and is worse: a required field would be missing from new documents without a word, a composite value written back would lose the key, and the closed validators added at cutover would refuse every document that holds it. The reader matches the name `Unsupported` itself; any other type written with arguments stays an error. `Bson` reads a BSON long or a whole double as a plain number, which is written back as an int, so the guide says to leave such a field out of updates.

**What has no effect is read.** `@@id([code])` on one field means the same as `@id` on it, and `type: BTree` and `ops` change nothing about an index on MongoDB (run). The contract can describe all three, so the reader reads them. A refusal whose message says "removing it changes nothing" is a refusal without a reason.

### Many-to-many by id lists

```prisma
model Post {
  id     String   @id @default(auto()) @map("_id") @db.ObjectId
  tagIDs String[] @db.ObjectId
  tags   Tag[]    @relation(fields: [tagIDs], references: [id])
}
model Tag {
  id      String   @id @default(auto()) @map("_id") @db.ObjectId
  postIDs String[] @db.ObjectId
  posts   Post[]   @relation(fields: [postIDs], references: [id])
}
```

Each side becomes its list field and an ordinary to-many reference relation from that list:

```json
"tags": { "to": { "namespace": "unbound", "model": "Tag" }, "cardinality": "1:N", "on": { "localFields": ["tagIDs"], "targetFields": ["id"] } }
```

This is a form the contract has today: `rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })` in TypeScript already writes it. `include('tags')` compiles to a `$lookup`, and MongoDB matches each element when the local field is an array. A document with no `tagIDs` key, which is what Prisma 6 stores when the list is left out, loads no tags.

- **What `1:N` says.** ADR 178 says a relation's cardinality has "bidirectional semantics", by which `1:N` on `Post.tags` would claim that a tag has one post. ADR 174 says a list of ids "doesn't fit cleanly into `reference` or `embed`" and leaves it undesigned. This project corrects both records in place: `1:N` promises that this side loads a list, not that a target has one parent. The side whose joined field is a list holds the keys, and a tool that writes or draws relations reads that from the field's `many`. The framework's `N:M` requires a join table (`through`), so using it would change what the framework means; a marker on the relation would repeat `many` and could disagree with it. Each side of the Prisma 6 pair is its own declaration, because each has its own stored list and they can disagree.
- **The builder holds the rules, for every source** ([ADR 306](../../docs/architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)). TypeScript can write `rel.belongsTo('Tag', { from: 'tagIDs', to: 'id' })` today. In 8.0.1 an include through it returns the parent once per match, and since prisma/orm#31619 any one of the matches. After GA such a stored contract could not be refused. The builder refuses: a to-one relation with a list on either side; a list on both sides; a list beside another joined field, which is not supported yet, as no include over several fields is; and joined fields whose values can never be equal (next point). An optional field on the other side of a list is accepted: since prisma/orm#31619 a null or missing key matches nothing in an include. It also refuses a joined field a model only inherits from its base: the stored contract and the framework's PSL parser both look for it on the model itself, so the message says to repeat the field in the variant. The rules run when a contract is built, not when a stored one is read, so existing migration snapshots still load. Prisma 6 refuses a list whose type differs from the id it refers to (checked), so the reader meets none of these for lists. Prisma 6 does accept a single relation field over a list in a schema, but its client can neither connect nor include through one ([run](prisma6-probe/id-lists/output.txt)), so the reader refuses it.
- **Joined fields must be able to match, single keys included** (TML-4458). `levelId String` beside an ObjectId `id` is accepted today, and `$lookup` never matches text with an ObjectId, so `include` finds nothing with no error. The builder refuses a relation, in PSL and TypeScript, when no value of one field can equal a value of the other: their BSON types have none in common and are not both numbers, or both are binary with different subtypes. That is the case for `Uuid` (subtype 4) and `Bytes` (subtype 0). A `Bytes` field refuses subtype 4 on read, so no relation that works is refused, and a codec that names no subtype is accepted. A codec that can store an array, `Json` included, is accepted, because `$lookup` matches the elements and the codec doesn't declare their types. MongoDB matches int, long, double and decimal with each other (checked), so an `Int32` key to an `Int64` id stays valid.
- **The Prisma 6 reader leaves such a relation out, on both sides, and warns.** In Prisma 6.19.3 it works in both directions, because its client converts the key to the type of the id, and only `prisma validate` warns ([run](prisma6-probe/key-types/output.txt)). 11 of 180 public schemas have one, often `userId` on a sign-in library's `Session`. A refusal would ask the team to convert stored ids in a running application, where some lookups find nothing until it is done, before it has moved a single call. The client also performs the referential actions of such a relation, so the warning about them lists it. The two fields stay in the contract. The warning appears on every emit, names the relation on both sides, says that Prisma 6 goes on loading it, and shows the two queries that replace the include. The repair comes after Prisma 6 has stopped writing ([upgrade-order.md](upgrade-order.md)). `contract print` must not print the relation, since a Prisma 8 schema refuses it, but leave a comment in its place; project 2.2 knows.

  This is the second exception that ADR 252 names, after `onDelete` and `onUpdate` on MongoDB. Everything that a reader leaves out with a warning must meet its four conditions: the database does not hold it; the user is told on every emit where Prisma 8 behaves differently; what stays in the contract is still true; and Prisma 8 has decided not to do it, in an ADR. The record itself holds that decision for this relation: on MongoDB, Prisma 8 never converts a key in a relation. A left-out relation is a name missing in the client, which does not compile.
- **MongoDB PSL accepts the same line.** Today it reads it as a back-reference and ignores `fields` and `references`. Without this, a team that ports its schema at cutover loses `include('tags')`, and TypeScript can write a relation PSL cannot. A list of references is a common MongoDB pattern, so Prisma 8 users need it too. It agrees with "Prisma 8 never derives a back-reference" ([ADR 319](../../docs/architecture%20docs/adrs/ADR%20319%20-%20Prisma%208%20never%20derives%20a%20back-reference.md)): the side with `fields` and `references` states the join. MongoDB PSL refuses a list relation whose `fields` names no list, such as `posts Post[] @relation(fields: [id], references: [authorId])`, because that would be a second way to write a back-reference. SQL PSL keeps refusing every list relation with `fields`, since a SQL foreign key cannot be a list. ADR 319 gets a sentence for each.
- **A bare list pairs with an id list.** Prisma 8 users often store ids on one side only. `posts Post[]` on `Tag` then pairs with `Post.tags` and loads through `on: { localFields: ["id"], targetFields: ["tagIDs"] }`. A bare single field (`post Post?`) is refused, because nothing makes it unique.
- **Prisma 8 does not keep the two lists in step.** Prisma 6 updates both on `connect`. The guide says so and shows both writes. Prisma 6 does not remove a deleted document's id from the other side's list either (checked), so stale ids are already possible and `include` ignores them.
- **One warning lists the id lists,** once per emit, except a relation with an ignored side, which the Prisma 6 client lacks on both sides (run): Prisma 6 updated the list on both sides, and Prisma 8 updates only the one you write. While both clients run, Prisma 6 code that reads the other side misses the link in silence.
- **A mapped id list is refused.** For `tagIDs String[] @map("tag_ids")`, Prisma 6.19.3 writes the ids of `connect` to `tagIDs` and reads them from there, but reads and writes the scalar field at `tag_ids`. One document can hold both. No contract describes that, so the reader refuses it, under the new code `PSL.PRISMA6_MONGO_MAPPED_ID_LIST_UNSUPPORTED`. The message says where Prisma 6 keeps the ids; the guide says how to find the documents where the two disagree and bring them together. `PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED` goes.

### Generated ids on MongoDB

MongoDB registers the generator functions SQL has: `uuid()`, `uuid(7)`, `cuid(2)`, `ulid()`, `nanoid()`, `nanoid(n)` and `ksuid()`, for `mongo/string@1`, and `uuid()` and `uuid(7)` for `mongo/uuid@1` once that type is on `main`, with the same names, arguments, refusals and run-time generators. This follows [ADR 275](../../docs/architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md), whose list of functions is "every text-like codec of the target". PSL writes `@onCreate(uuid())`, TypeScript `.onCreate(gen.uuid())`. The contract's `execution` section already has the shape.

The generators exist in `@internal/ids`. The SQL family's bindings refuse a column too short for the identifier, a concern MongoDB does not have, and depending on the SQL family would pull it into every MongoDB application. So `@internal/target-mongo`, which owns the MongoDB codecs and already declares `now`, declares the signatures, bindings and descriptors, and `@internal/adapter-mongo` registers the run-time generators, as the PostgreSQL and SQLite adapters do. Sharing the SQL family's code would mean moving it into `packages/1-framework`, which the repository's framework rule refuses for code that moves only to be shared; what ADR 256 keeps single, the registry, the check and the apply loop, stays the framework's. The argument limits come from `@internal/ids`, and a test resolves the same calls on both families and compares the results.

Upsert by id generates none, by the rule above.

The Prisma 6 reader then reads `@default(uuid())`, `uuid(4)`, `uuid(7)`, `cuid()`, `cuid(2)`, `ulid()`, `nanoid()` and `nanoid(n)` as `onCreate`. `cuid()` with no argument becomes `cuid(2)`, as the Prisma 7 reader does it: Prisma 6 writes a version 1 id there. The two look different and do not sort together, so the guide says so and shows how to keep version 1 by passing the id.

### Referential actions are read, and one warning lists them

`onDelete` and `onUpdate`, `NoAction` included, are accepted and add nothing to the contract. A reader describes the database the old version built. MongoDB has no foreign keys, so that database holds no action: Prisma 6 performs them in its client. The contract therefore makes no promise it does not keep, and Prisma 8 does not imitate foreign keys in the client ([ADR 301](../../docs/architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)). One-to-many self-relations, on which Prisma 6 requires `NoAction`, are then read too. `NoAction` protects as well: on MongoDB the Prisma 6 client refuses the delete or key change with P2014, exactly as for `Restrict`, on every kind of relation (run with 6.19.3). So the warning lists it, on self-relations too.

The loss must not be silent, so `contract emit` gives one warning that lists every relation Prisma 6 protects and Prisma 8 does not, with what Prisma 6 does for it. Relations with no action written are in the list, because Prisma 6 applies `Restrict` when any field of the key is required and `SetNull` when all are optional. Relation fields and models marked `@ignore` are in it, because the Prisma 6 client performs their actions too (run), although the contract leaves them out. Two things are not in it. Many-to-many relations, because Prisma 6 allows no action on them. And `onUpdate` on a relation to an `_id`, even when written, because an `_id` can never change, so nothing is lost.

For the default action, the key's fields decide, not the `?` on the relation: with `author Author?` over a required `authorId`, Prisma 6.19.3 still refuses to delete an author who has posts (run by the project on document reads). The reader's comment and the error reference say otherwise today and get corrected.

For a required relation the warning also says: "If the related document can be deleted, make the relation optional (`author User?`) and keep the key required: an include then returns null for a missing document, where a required relation fails." The project on document reads makes the reader accept that form, so the sentence ships after it. Within each event, such as the delete of a user, actions the user wrote come first and defaults after them, or the few `Cascade` lines disappear in a large schema. The `prisma-8` skill says the same where it teaches deletes, and its example checks every `Restrict` first, also for the documents a `Cascade` will delete, before it changes anything. No text promises that a transaction replaces `onDelete`: it keeps the writes together, but a document added at the same moment can still be left behind, for `Cascade`, `SetNull` and `Restrict` alike. Nothing in Prisma 8 prevents that today, and the texts name it as what can't be prevented. The PostgreSQL reader gets the same rule for `relationMode = "prisma"` in another project, and both use the same wording.

### Literal defaults on create

`active Boolean @default(false)` works on PostgreSQL because the database fills it. MongoDB has no database defaults, so the client fills it, as it does `now()`. It is a feature of its own, for every MongoDB user, and the reader translates Prisma 6's literal defaults to it. `@default` keeps meaning a database default, so the literal belongs with `@onCreate`. An execution default already has the shape `{ kind: 'generator', id, params }`, so a MongoDB generator that returns the value in its params needs no framework change. It is written `@onCreate(false)`. [ADR 275](../../docs/architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md) decides which attribute: it "names who writes the value: `@default` is the database, `@onCreate` and `@onUpdate` are the client". `@default(false)` in a MongoDB schema stays refused, with the exact replacement in the message. Other databases don't change, because there the database fills it.

Prisma 6 also fills a literal default when it **reads** a document that lacks the field ([run](prisma6-probe/missing-fields/output.txt)): a required field that is not a list gets it, an optional one reads as null, and a list as `[]`. It never writes it back, and a filter on the default does not find the document. Prisma 8 returns `undefined` there today. The project "reads tell the truth when a document differs from the contract" does the same on read, and the slice that accepts literals must not merge before it.

### Indexes on a field inside an embedded document

`@@index([address.city])` is refused by the reader, by PSL and by TypeScript (TML-4397). An index key in the contract is already `{ field: string, direction }`, so MongoDB's dotted path fits the stored format. It covers a field inside a list of embedded documents (`items.sku`), a deeper path, and unique and text indexes, all of which Prisma 6 has. In a Prisma 8 schema, a unique index on an optional field gets a filter, so that any number of documents may lack the value; a nested field counts as optional when any part of its path is. That is section 2 of `projects/mongo-implied-indexes/spec.md`, and it changes the storage hash, so it must be right before GA. An index read from a Prisma 6 schema stays plain, as Prisma 6 built it. Its slice starts with its own spec and architect review: how a path is checked against value objects and embedded models, what renaming or removing a nested field does to an index on it, and whether PSL can read a path without changing the framework's parser. If it cannot, that goes to the coordinator first.

### Still refused

| Construct | Why |
| --- | --- |
| `@default(null)`, `map` on a relation | Prisma 6 refuses them too (checked) |
| `dbgenerated()` | It names an expression of the database, and MongoDB has none |
| Any default on a field of a composite type | A generated value is recorded for a collection's field, not for one inside a value object. The message says to write the values into old documents first: without the default, Prisma 6 fails on a document that lacks the field |
| A generated default on a list field | A list cannot generate a value, on SQL or MongoDB |
| `@map` on a composite type's field, `@db.Timestamp`, `@@id` on several fields, `view` | The contract has no form for them |
| `@ignore` on an id that is not an ObjectId | Prisma 8 would create documents with an ObjectId `_id`. An ignored ObjectId id is read, as a model without an id field |
| `Json @id` | MongoDB refuses an array as `_id`, and `Json` can hold one |
| `@map` on an id list | Prisma 6 stores the ids under two keys |

**Two models with one `@@map`** are refused by Prisma 6, so no database has them. The reader doesn't look for them. It refuses only what the builder can't put in one collection, and the message then gives the edit Prisma 6 needs too, another `@@map`.

A many-to-many self-relation (`following` and `followers`) is read: Prisma 6 allows no referential action on it.

## Acceptance criteria

1. Every "translated" construct above is accepted, and each emitted contract is asserted in a fixture.
2. For a database laid out as Prisma 6.19.3 lays it out, `contract emit`, `db sign` and `db verify --strict` succeed with no findings, for ids of each accepted type, id lists, generated ids and nested indexes.
3. `include` over id lists is tested on documents captured from the real Prisma 6 client and committed as a fixture: several ids, no ids, no key at all, an id whose document is gone, and a self-relation.
4. Every create method requires an id that is neither an ObjectId nor generated, in the types and at run time. Upsert by id is tested for an id nothing fills and a generated one.
5. The same contract with generated ids, literal defaults, id lists and nested indexes can be written in PSL and TypeScript with byte-identical results (the parity suite), and each builder refusal is tested from both.
6. Every refusal that remains has a fixture. Its message and error-reference entry are true, give an edit Prisma 6 accepts, and say what the edit does to the running Prisma 6 application. One `contract emit` reports them all. The warnings about referential actions and id lists each appear once and list every relation concerned.
7. `packages/1-framework` changes in one place: the Vite plugin prints the warnings that `contract emit` already prints, with no new export or concept.
8. The error reference, the package READMEs, "10. MongoDB Family", the decision records named above and the `prisma-8` skill describe the result. The guide in prisma/web follows [upgrade-order.md](upgrade-order.md), the one list of steps for the whole move, and gives, for each remaining refusal, what it did in Prisma 6, what to deploy first and what to change, and it says how to update both id lists together.
9. The finished reader is run over the 180 public schemas, and what it still refuses is reported with the reason for each.

## Non-goals

- Performing referential actions in the client, and `@map` in a value object.
- Keeping id lists in step, `connect`, or filters across a relation.
- An `_id` generator for ObjectId: MongoDB already fills it.
- How a missing list reads. Prisma 6 stores no key for a list that was left out, and Prisma 8 reads that as `undefined` where the type says an array, for id lists too. The project "reads tell the truth when a document differs from the contract" owns it. `include` does not depend on it.
- `include` on a null key, owned by the project on ORM wrong data.

## Assumptions

- **Riskiest, now confirmed:** `include` works unchanged over an array of ids, in both directions ([run](prisma8-probe/README.md)). Slice 3 repeats it on documents the real Prisma 6 client wrote.
- The project that records each collection's fields (`projects/mongo-contract-fields`) also changes the reader: it records an `@ignore` field as a stored field with no model field. That part is its own. Fields this project adds reach its new `documents` list through the shared builder, as any field does.
- The project that fixes ORM wrong-data defects will change `include` for null keys. It must keep matching each element of an array.
