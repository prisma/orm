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

`contract emit` accepts each construct below, `db sign` and `db verify --strict` accept the database Prisma 6 built from it with no findings, and the Prisma 8 client reads and writes the same documents the Prisma 6 client does. What stays refused is refused because the contract has no form for it, and the message is true.

## Rules this follows

- An earlier version's schema is a contract source ([ADR 252](../../docs/architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)): each construct is described exactly or refused with the edit to make. "A construct Prisma 8 cannot express is a reason to build the feature", on its own terms, never inside the reader.
- The contract holds only what Prisma 8 honours. An old way of writing something never adds a concept to the contract or the framework. `packages/1-framework` does not change.
- The Prisma 7 reader is the model.

## Design

### Translated by the reader alone

| Prisma 6 | Contract |
| --- | --- |
| `@id @map("_id")` of any type the MongoDB builder accepts for `_id`: `String`, `Int`, `BigInt`, `DateTime`, `Bytes`, `Float`, `Boolean`, an enum | The field with its ordinary codec, stored as `_id` |
| `@id DateTime @default(now())`, and `@default(now())` or `@updatedAt` on an optional field | The `now` generator, as on a required field. MongoDB PSL and TypeScript already accept it |
| A model's `Unsupported("...")` field | Left out of the contract, as an `@ignore` field is |

**Ids.** The reader has a rule of its own that an id must be an ObjectId. The contract builder has the real rule (`documentIdRefusalOf`: MongoDB refuses an array, a regular expression or `undefined` as `_id`, and every document has one). The reader drops its rule and reports the builder's refusal. `Json @id` is valid in Prisma 6 and stays refused, by that rule. The code `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID` is false for what remains, so it becomes `PSL.PRISMA6_MONGO_ID_INVALID`. MongoDB is at Early Access, so a code can still change.

**A client defect this would expose.** `create()` types the field stored as `_id` as optional whatever its type, because MongoDB fills a missing `_id`. It fills it with an ObjectId. So `db.orm.IntId.create({ v: 'x' })` compiles for an `Int` id and stores a document the contract does not describe. The field is optional only when its codec is ObjectId or the contract generates it. At run time, a create without such an id is refused before it is sent. Prisma 8 schemas have this defect today. It narrows a type, so it must land before GA.

**`Unsupported` on a model.** Prisma 6 says of these fields "They are already treated as ignored by the client due to their type" and refuses `@ignore` on them. The reader already leaves `@ignore` fields out, so refusing this one asks for an edit that Prisma 6 does not allow. The Prisma 7 reader likewise keeps an `Unsupported` column as storage with no field. In a composite type it stays refused: replacing a composite value would silently delete the key.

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

- **Cardinality.** `1:N` here means what every reader uses it for: this side loads a list. The framework's `N:M` requires a join table (`through`), and giving it a second meaning would change the framework. Each side of the pair is an independent declaration, because each has its own stored list, and they can disagree. ADR 174 leaves this case open ("a third strategy or a way to express it … not yet designed"); this project records the answer there.
- **No back-reference pairing.** A list relation with `fields` and `references` states its own join, so neither side is paired with the other. A list without them is still a back-reference.
- **MongoDB PSL accepts the same line.** Today it treats it as a back-reference with no match. Without this, a team that ports its schema at cutover loses `include('tags')`, and TypeScript can write a relation PSL cannot. An array of references is a common MongoDB pattern, so Prisma 8 users need it too. PSL checks that the one local field is a list and that its element type is the target field's type.
- **Prisma 8 does not keep the two lists in step.** Prisma 6 updates both on `connect`. The guide says so and shows both writes. Prisma 6 does not remove a deleted document's id from the other side's list either (checked), so stale ids are already possible and `include` ignores them.
- **A mapped id list is refused.** For `tagIDs String[] @map("tag_ids")`, Prisma 6.19.3 writes the ids of `connect` to `tagIDs` and reads them from there, but reads and writes the scalar field at `tag_ids`. One document can hold both. No contract describes that, so the reader refuses it with a new message that says where Prisma 6 keeps the ids and how to bring them together. `PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED` keeps this case.

### Generated ids on MongoDB

MongoDB registers the generator functions SQL has: `uuid()`, `uuid(7)`, `cuid(2)`, `ulid()`, `nanoid()`, `nanoid(n)` and `ksuid()`, for `mongo/string@1`, with the same names, arguments, refusals and run-time generators. This follows [ADR 275](../../docs/architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md), whose list of functions is "every text-like codec of the target". PSL writes `@onCreate(uuid())`, TypeScript `.onCreate(gen.uuid())`. The contract's `execution` section already has the shape.

The generators exist in `@internal/ids`. The SQL family's bindings refuse a column too short for the identifier, a concern MongoDB does not have, so the MongoDB family has its own bindings over the framework's types.

The Prisma 6 reader then reads `@default(uuid())`, `uuid(4)`, `uuid(7)`, `cuid()`, `cuid(2)`, `ulid()`, `nanoid()` and `nanoid(n)` as `onCreate`. `cuid()` with no argument becomes `cuid(2)`, as the Prisma 7 reader does it: Prisma 6 wrote a version 1 id there, and both are opaque strings.

### Indexes on a field inside an embedded document

`@@index([address.city])` is refused by the reader, by PSL and by TypeScript, so no contract can describe such an index, a strict verify always fails, and `db update` plans to drop it. Embedding is MongoDB's main modelling pattern and indexing into it is ordinary, so this is a Prisma 8 feature in its own right. An index key in the contract is already `{ field: string, direction }`, so MongoDB's own dotted path (`address.city`) fits the stored format.

Its design is a slice of its own, with its own architect review: how a path is checked against value objects, what a rename or removal of a nested field does to an index on it, and whether PSL can read a path without changing the framework's parser. If it cannot, that goes to the coordinator before anything is built.

### Still refused

| Construct | Why |
| --- | --- |
| Literal defaults, `dbgenerated()` | `@default` means a database default, and MongoDB has none. `@onCreate` takes a function |
| Any default on a field of a composite type | A generated value is recorded for a collection's field, not for one inside a value object |
| A generated default on a list field | A list cannot generate a value, on SQL or MongoDB |
| `onDelete`, `onUpdate`, `NoAction` included, so also one-to-many self-relations | Prisma 8 does not imitate foreign keys in the client ([ADR 301](../../docs/architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)). Prisma 6 treats `NoAction` as `Restrict`, so accepting it would drop a protection |
| `@map` on a composite type's field, `@db.Timestamp`, `@@id`, `view` | The contract has no form for them |

A many-to-many self-relation (`following` and `followers`) is read: Prisma 6 allows no referential action on it.

## Acceptance criteria

1. Every "translated" construct above is accepted, and each emitted contract is asserted in a fixture.
2. For a database laid out as Prisma 6.19.3 lays it out, `contract emit`, `db sign` and `db verify --strict` succeed with no findings, for ids of each accepted type, id lists, generated ids and nested indexes.
3. Documents written by Prisma 6 are read correctly through the ORM, `include` over id lists included: several ids, no ids, no key at all, an id whose document is gone, and a self-relation.
4. `create` requires an id that is neither an ObjectId nor generated, in the types and at run time.
5. The same generated-id, id-list and nested-index contract can be written in PSL and TypeScript with byte-identical results (the parity suite).
6. Every refusal that remains has a fixture, and its message and error-reference entry are true.
7. `packages/1-framework` is unchanged.
8. The error reference, the package READMEs, "10. MongoDB Family", ADR 174 and the `prisma-8` skill describe the result. The guide in prisma/web gives, for each remaining refusal, what it did in Prisma 6 and what to change, the `Restrict` or `SetNull` that Prisma 6 applies to a relation with no action written, and that the two id lists are not kept in step.

## Non-goals

- Referential actions, literal defaults, `@map` in a value object: decided for MongoDB GA, not in this project.
- Keeping id lists in step, `connect`, or filters across a relation.
- An `_id` generator for ObjectId: MongoDB already fills it.
- Changes to how reads treat a missing list, or an `include` on a null key. Other projects own them.

## Assumptions

- **Riskiest:** `include` works unchanged over an array of ids. Tested first, on documents the real Prisma 6 client wrote.
- The project that records each collection's fields in storage may change what an emitted contract contains. The reader builds through the shared builder, so it should inherit the change; a mapped or left-out field may need a decision there.
- The project that fixes ORM wrong-data defects will change `include` for null keys. It must keep matching each element of an array.
