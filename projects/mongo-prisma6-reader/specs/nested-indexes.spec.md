# An index on a field inside an embedded document

Ticket TML-4397. Part of [the project](../spec.md). Decided by neville-65; the mechanism is open to challenge with evidence.

## The problem

A shop has an address, and the application looks shops up by city. In MongoDB that is an ordinary index:

```js
db.shops.createIndex({ 'address.city': 1 })
```

No Prisma 8 schema can say this. `@@index([address.city])` is refused in PSL, in TypeScript and by the Prisma 6 reader, although Prisma 6 has it. An index made by hand is worse off: `db verify --strict` fails and advises `db update`, which drops the index without asking. Embedding is how MongoDB data is modelled, so these indexes belong in the schema.

## What it looks like

```prisma
type Address {
  city   String
  street String?
}

type Item {
  sku String
}

model Shop {
  id      ObjectId @id @map("_id")
  name    String
  address Address  @map("addr")
  items   Item[]

  @@index([address.city])
  @@index([sort(address.street, Desc), name])
  @@unique([items.sku])
  @@textIndex([name, address.city])
}
```

In TypeScript: `index({ 'address.city': 1 })`.

The contract needs no new form. A key is already `{ field, direction }`, and the field is the path as MongoDB stores it:

```json
{ "keys": [{ "direction": 1, "field": "addr.city" }], "kind": "mongo-index", "name": "addr.city_1" }
```

## Rules

1. **A path names fields as the schema does,** and the contract holds their stored names, as for a top-level field. Each part but the last is an embedded document: a value object (`type` in PSL), or, in TypeScript only, a relation to a model stored inside this one; PSL has no such models. A list on the way needs no extra syntax, as in MongoDB. Only a model's fields and relations can have another stored name: `@map` inside a `type` stays refused, by the project's spec.
2. **The path may end at an embedded document** (`address.geo`), as an index on `address` may today. An index on an embedded model itself, `index({ cover: 1 })`, is refused today and becomes valid with `cover.title`.
3. **A path into a `Json` or `Bson` field is refused.** Nothing can check it, so a typing error would build an index that no query uses. The message offers a `type`, and in an `@@index` without a `type:` argument also `wildcard(address.meta)`. It can be allowed later without breaking anybody.
4. **It works wherever an index names a field:** `@@index`, `@@unique`, `sort(...)`, `@@textIndex` and the scope of `wildcard(...)`. Filters, weights and wildcard projections keep taking stored names, paths included, as today.
5. **The refusal names the part that is wrong:** "`Address` has no field `town`" or "`name` is not an embedded document". Two mistakes a Prisma user will make get their own message. For `address.city(sort: Desc)`, Prisma 6's form: write `sort(address.city, Desc)`. For `author.name` on an ordinary relation: `author` is stored in another collection, so the index belongs on that model.
6. **Default names** are MongoDB's: `addr.city_1`.
7. **On a variant** the path starts at one of the variant's own fields, and the index gets the variant's condition, as today.
8. **A renamed or removed nested field** changes the key, so the plan drops the old index and creates the new one, as for a top-level field.

### Unique indexes

On MongoDB 7.0, 8.3 and 9.0 the results are the same ([run](../server-probe/nested-indexes/output-8.txt)):

| Two documents with | Plain unique index | With the filter `{ $gte: "" }` |
| --- | --- | --- |
| no address, `null`, no city, or a `null` city | the second is refused | both stored |
| no items, or an empty list | the second is refused | both stored |
| an item without `sku` and nothing else | the second is refused | both stored |
| `[{ sku: "a" }, {}]` and `[{ sku: "b" }, {}]` | the second is refused | **the second is refused** |

In a Prisma 8 schema a unique index on an optional field or a list will get that filter (`projects/mongo-implied-indexes/spec.md`, section 2). For a path:

- **It counts as optional when any part may have no value, or is a list.** An empty list has no value to index, so two shops without items would conflict. A single embedded model always counts as optional, because the contract can't say that it is required.
- **From the first list on, every part must always have a value.** Otherwise the unique index is refused: an optional field (`sku String?`), an optional embedded document (`detail Detail?`), a second list (`orders.items.sku`), or a list whose elements may be null (`Item?[]`, `tags String?[]`). In each case MongoDB indexes a document that has a value in one element and none in another, with both, and two such documents conflict with the filter too (run). The message names the part, and offers to make it required, or `nullsDistinct: false` for the plain index. The rule holds for each key of a compound index.
- **These two rules belong to the step that adds the filter,** which only PSL and `defineContract` call, not to the builder. The reader uses the builder too, and Prisma 6 accepts and builds such an index.
- The filter helps equality and `in`, also through a list, but not `$elemMatch`. The skill says so.

A unique index covers documents, not one list: a single shop may hold the same `sku` twice (run). The skill says that too.

### Read from a Prisma 6 schema

Every index Prisma 6 accepts is read and stays as Prisma 6 built it, without a filter, those that the rules above refuse included. `@map` inside a composite type is still refused. An index's name comes from the stored path with `_` for the dot, for `@@fulltext` too ([run](../prisma6-probe/nested-indexes/output.txt)):

| Prisma 6 | Name |
| --- | --- |
| `@@index([address.city])` | `Shop_addr_city_idx` |
| `@@index([address.city(sort: Desc), name])` | `Shop_addr_city_name_idx` |
| `@@unique([address.geo.lng])` | `Shop_addr_geo_lng_key` |
| `@@fulltext([items.note, name])` | `Shop_items_note_name_idx` |

`PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED` goes.

### An index on the id alone

`@@index([id])` is accepted today by every source, and can never exist: MongoDB always has the index `_id_`. It ignores `{ _id: 1 }` under any name and refuses `{ _id: -1 }` and any option (run), so `db verify` reports it missing for ever, and a migration that creates it fails its own check afterwards.

- **PSL and TypeScript refuse it,** and `@@unique([id])` and `@id @unique` with it: an index whose only key is the stored `_id`, ascending or descending, with any options. The message says that MongoDB has that index already, so the line can go. No contract that ever passed a migration stops building. Dropping the line instead would need a second rule for a descending index and for one with options, which are not the index MongoDB has.
- **The Prisma 6 reader leaves it out, without a warning.** Prisma 6's `validate` accepts `@@index([id])`, and its `db push` fails on it. The database doesn't hold it, and nothing behaves differently without it, so ADR 252 allows that, and a refusal would ask a team to edit a running application's schema for nothing. The reader's README says so.
- **A time-series collection is different** (run): it has no index on `_id`, and MongoDB creates `{ _id: 1 }` and `{ _id: -1 }` there. The descending one is accepted, because it works today. The ascending one is refused, because introspection leaves out every index with that key.
- **The rule compares the stored key.** `id.region` on a value object stored as `_id`, `items._id`, a hashed index on the id and an index with more fields are real indexes and stay accepted.

## Where it goes

- **The builder** (`@internal/mongo-contract-ts`) resolves a path against the definition, for every source: `findMissingIndexField` and `storedIndexKey` in `build-collections.ts` become one function that returns the parts of the path or the part that is wrong. The parts carry what the filter needs: optional, list, nullable elements, type. It looks in a model's fields and in its embed relations, whose stored names are in `storageRelations`. `checkModelIndexes`, `indexSignature`, `defaultIndexNameOf`, `nameIndexes` and `mergeRedundantIndexes` get only the model's fields today and need the value objects and other models as well. `nameIndexes` runs before anything is refused, so a path that doesn't resolve gets the name it is written with.
- **PSL** (`contract-psl`) parses the path itself, and `packages/1-framework` doesn't change. The framework's parser already reads `address.city` as a path expression, and `nestedIndexPath` in `interpreter.ts` finds it only to refuse it. An argument type is a plain object, so this package defines its own, **with `kind: 'fieldRef'`** and a `parse` that takes a path and otherwise looks a single name up as `fieldRef()` does. The binder switches on the kind: with `fieldRef` it goes on reporting an unknown single name and completing field names, and reports nothing for a path. A second alternative of kind `identifier` in the `oneOf` would hide "Cannot find field". The scope of `wildcard(...)` uses the unrestricted `identifier` kind. A refusal points at the path, so an index site needs a position for each key, and a nested field whose type is already reported must not be reported twice.
- **The reader** (`contract-prisma6/src/indexes.ts`) passes the path on.
- **The planner needs one change.** A plan fills a new required list with `[]`, unless a unique index covers it. That check compares whole keys (`mongo-field-fills.ts`, `mongo-stored-key-fills.ts`), so it doesn't see that `items.sku` covers `items`, and building the index then fails on the second document. A key also counts when it starts with the field's name and a dot. Pairing, verifying, introspection and the order of steps work on the stored key string and need nothing.

**What the editor doesn't do with a path:** complete it, rename it with its field, or go to its definition, and inside `sort(address.city, Desc)` it shows no help for `sort` and `Desc`. That needs the framework, which this project doesn't change. It gets a ticket.

## Two pull requests

1. **Paths and the id rule.** It waits for nobody. PSL and TypeScript refuse a unique index on a path that counts as optional: "not supported yet: make each part of the path required". A `filter` or `sparse: true` the user writes is kept as written and is a way out. The message offers `sparse: true` only where it leaves out every document without a value: an index on one path whose last part is required and not a list, and not on a variant, whose index has a filter (run). It says that no filter helps when a part below a list may have no value, and names that part. Accepting it as a plain index would refuse the second shop without an address at run time, and the second pull request would then have to change every such index, its name and the storage hash.
2. **The filter for a path,** after slice 2b of the implied-indexes project. It replaces that refusal. Its function takes from the caller whether each part is optional, a list, or has nullable elements. The planner's check on `[]` then skips an index whose filter leaves an empty list out, and the plan's order depends on every part of a path: `address Address?` that becomes required replaces the index on `addr.city`. Since it only accepts more, it doesn't have to be in the same release.

## Not included

- Paths into `Json` and `Bson` (rule 3).
- An index over two different lists. MongoDB creates it and then refuses a document that fills both (error 171). Two top-level lists behave the same and are accepted today. The skill gets one sentence. (A hashed index on a list, or on a path through one, is refused, a top-level list too: MongoDB refuses every document that holds a list there, an empty one included, with error 16766 (run).)
- Relations over nested fields.

## Acceptance criteria

1. PSL and TypeScript give byte-identical contracts for each form under "What it looks like" that the first pull request accepts, with a model field stored under another name, two levels, a list and a variant. An embedded model, and an index on one, is tested from TypeScript.
2. `db init`, `db verify --strict` and a second plan report no difference for each, on a real server, and `explain` shows a query on the nested field using the index.
3. Each refusal is tested from every source, names the wrong part, and points at the path in PSL.
4. A Prisma 6 database with each index in the table, pushed by the real Prisma 6, signs and verifies strictly without findings. So does one with a unique index on an optional field below a list.
5. Renaming a nested field with `--rename`, and removing one with `--delete`, gives a plan that applies to a database with data and ends with the right indexes. A new required list under a unique index on a path is not filled with `[]` without a word: the plan does what it does for `tags String[] @unique`.
6. A hand-made `address.city_1` can be adopted: after `@@index([address.city])` is added, `db verify --strict` passes and the plan changes nothing.
7. An index on the id alone is refused by PSL and TypeScript, and left out by the reader, whose contract then signs without findings. Hashed and compound ones, `id.region` and `items._id` are accepted.
8. (Second pull request) The table under "Unique indexes" holds for a Prisma 8 schema on 7.0, 8.x and 9.0, and equality uses the index. Each case the rule on lists refuses is refused, and `nullsDistinct: false` gives the plain index. Making `address` required replaces the index.
9. The skill, the error reference, "10. MongoDB Family" and the upgrade instructions describe the result. The instructions cover a schema that has an index on the id alone.
