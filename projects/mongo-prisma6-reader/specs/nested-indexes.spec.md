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
  street String? @map("street_name")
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

1. **A path names fields as the schema does,** and the contract holds their stored names, as for a top-level field. Each part but the last is an embedded document: a value object (`type` in PSL), or a relation to a model stored inside this one. A list on the way needs no extra syntax, as in MongoDB.
2. **The path may end at an embedded document** (`address.geo`), as an index on `address` may today.
3. **A path into a `Json` or `Bson` field is refused.** Nothing can check it, so a typing error would build an index that no query uses. The message offers `wildcard(<field>)` or a `type`. It can be allowed later without breaking anybody.
4. **It works wherever an index names a field:** `@@index`, `@@unique`, `sort(...)`, `@@textIndex` and the scope of `wildcard(...)`. Filters, weights and wildcard projections keep taking stored names, paths included, as today.
5. **The refusal names the part that is wrong:** "`Address` has no field `town`" or "`name` is not an embedded document".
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

In a Prisma 8 schema a unique index on an optional field will get that filter (`projects/mongo-implied-indexes/spec.md`, section 2). For a path:

- **It counts as optional when any part may have no value, or is a list.** An empty list has no value to index, so two shops without items would conflict.
- **An optional field below a list is refused** in a unique index: `@@unique([items.sku])` with `sku String?`. As the last row shows, no filter keeps two documents with such an item apart. The message offers a required field, or `nullsDistinct: false` for the plain index.
- The filter helps equality and `in`, also through a list, but not `$elemMatch`. The skill says so.

A unique index covers documents, not one list: a single shop may hold the same `sku` twice (run). The skill says that too.

### Read from a Prisma 6 schema

The index stays as Prisma 6 built it, without a filter. Its name comes from the stored path with `_` for the dot, for `@@fulltext` too ([run](../prisma6-probe/nested-indexes/output.txt)):

| Prisma 6 | Name |
| --- | --- |
| `@@index([address.city])` | `Shop_addr_city_idx` |
| `@@index([address.city(sort: Desc), name])` | `Shop_addr_city_name_idx` |
| `@@unique([address.geo.lng])`, `lng` stored as `longitude` | `Shop_addr_geo_longitude_key` |
| `@@fulltext([items.note, name])` | `Shop_items_note_name_idx` |

`PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED` goes.

### An index on the id alone

`@@index([id])` is accepted today by every source, and can never exist: MongoDB always has the index `_id_`. It ignores `{ _id: 1 }` under any name and refuses `{ _id: -1 }` and any option (run), so `db verify` reports it missing for ever. Prisma 6's `validate` accepts it and its `db push` fails. The builder refuses an index or unique index whose only key is the document id, ascending or descending, and says that MongoDB has that index already, so the line can go. A hashed one, and one with more fields, are real indexes and stay accepted.

## Where it goes

- **The builder** (`@internal/mongo-contract-ts`) resolves a path against the definition, for every source: `findMissingIndexField` and `storedIndexKey` in `build-collections.ts` become one function that returns the parts of the path or the part that is wrong. The parts carry what the filter needs: optional, list, type.
- **PSL** (`contract-psl`) parses the path itself. The framework's parser already reads `address.city` as a path expression, and `nestedIndexPath` in `interpreter.ts` finds it only to refuse it. The framework's `fieldRef()` accepts a single name, but an attribute argument is a plain object with a `parse` function, so this package can define its own. `packages/1-framework` doesn't change. The editor will not complete the parts of a path; that is a framework feature for later.
- **The reader** (`contract-prisma6/src/indexes.ts`) passes the path on.
- **The planner, the verifier and introspection** compare stored key strings and should need nothing. The tests show it.

## Two pull requests

1. **Paths and the id rule,** independent of the implied-indexes project. Until its filter exists, a unique index on a path is plain, as one on a top-level field is.
2. **The filter for a path,** after slice 2b of that project. Both must be released before GA, because the filter changes the storage hash.

## Not included

- Paths into `Json` and `Bson` (rule 3).
- An index over two different lists. MongoDB creates it and then refuses a document that fills both (error 171), and refuses a list under a hashed index (16766). Two top-level lists behave the same and are accepted today. The error reference doesn't change; the skill gets one sentence.
- Relations over nested fields.

## Acceptance criteria

1. PSL and TypeScript give byte-identical contracts for each form under "What it looks like", with a mapped part, two levels, a list, an embedded model and a variant.
2. `db init`, `db verify --strict` and a second plan report no difference for each, on a real server, and `explain` shows a query on the nested field using the index.
3. Each refusal is tested from every source, names the wrong part, and points at the path in PSL.
4. A Prisma 6 database with each index in the table, pushed by the real Prisma 6, signs and verifies strictly without findings.
5. Renaming a nested field with `--rename`, and removing one with `--delete`, gives a plan that applies to a database with data and ends with the right indexes.
6. A hand-made `address.city_1` can be adopted: after `@@index([address.city])` is added, `db verify --strict` passes and the plan changes nothing.
7. An index on the id alone is refused by PSL, TypeScript and the reader. Hashed and compound ones are accepted.
8. (Second pull request) The table under "Unique indexes" holds for a Prisma 8 schema on 7.0, 8.x and 9.0, and equality uses the index.
9. The skill, the error reference, "10. MongoDB Family" and the upgrade instructions describe the result. The instructions cover a schema that has an index on the id alone.
