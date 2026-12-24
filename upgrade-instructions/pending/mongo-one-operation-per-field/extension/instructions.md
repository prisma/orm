---
changes:
  - id: mongo-one-operation-per-field
    summary: |
      On MongoDB, an update callback that returns more than one operation on the same field, such as `[u.tags.push('a'), u.tags.push('b')]`, throws `ORM.ARGUMENT_INVALID` before anything is sent. With the same operator twice, only the last operation used to take effect, with no error. This applies to `updateFirst`, `updateAll`, `updateAndCount` and `upsert`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bupdate(?:First|All|AndCount)\s*\(\s*[^\s{)]'
        - '\bupsert\s*\('
  - id: mongo-include-variant-filter
    summary: |
      Each element of `includes` in the state that `compileMongoQuery` (exported from `@prisma/orm-family-mongo/orm`) takes has a new required property `variantFilter`. In the pipeline of a MongoDB read, the `$lookup` and `$unwind` stages of an include now come after `$sort`, `$skip` and `$limit`, and a `$lookup` can have a `pipeline` and a `let`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bMongoLookupStage\b'
        - '\bMongoMiddleware\b'
        - '\$lookup\b'
---

## `mongo-one-operation-per-field`

This applies only to MongoDB. Look at each callback passed to `updateFirst`, `updateAll` or `updateAndCount`, or as `update` to `upsert`, also when it is a function defined elsewhere or builds its list in a loop or with conditions. Find the ones that can return two operations on one field. `u.tags` and `u('tags')` are the same field; `u('address.city')` and `u('address.zip')` are not.

First decide what the update should do. With the same operator twice, the old code did only the last operation, so the stored data may lack the others. With two different operators on one field, MongoDB already refused the update, except in some `upsert` calls, where the last one took effect.

- **Numbers.** Return one operation with the combined value: `[u.count.inc(1), u.count.inc(2)]` becomes `[u.count.inc(3)]`.
- **`set` twice.** Keep the last one, which is what was stored.
- **Several items added to a list, in an `upsert`.** Keep one `push` or `addToSet` in the `upsert` and add the other items in a second update, or `set` the whole list. Do not replace the `upsert` with the query builder's `updateOne`, which never inserts.
- **Several items added to a list, elsewhere.** Use the query builder, which adds them in one write:

```ts
// Before
await db.orm.teams
  .where({ id: teamId })
  .updateFirst((u) => [u.memberIds.push(firstId), u.memberIds.push(secondId)]);

// After
import { ObjectId } from '@prisma/orm-mongo/bson';
import { MongoParamRef } from '@prisma/orm-mongo/value';

const items = [firstId, secondId].map((id) => new MongoParamRef(new ObjectId(id)));
const runtime = await db.runtime();
await runtime.execute(
  db.query
    .from('teams')
    .match((f) => f._id.eq(new ObjectId(teamId)))
    .updateOne((f) => [f.memberIds.push({ $each: items })]),
);
```

  The query builder differs from the ORM in ways that give no error:
  - It sends values as they are stored. Text given for an `ObjectId` is stored as text, and a `match` on it finds no document. A list of strings or numbers needs no wrapping: `f.tags.push({ $each: ['a', 'b'] })`. It does not check enum values.
  - It takes the names fields are stored under, such as `f._id`.
  - It fills no field generated on update. Set `updatedAt` yourself in the same callback.
  - It adds no condition for `.variant(...)`. Add the discriminator to `match`.
  - `updateOne` returns no document. Where the code used the document `updateFirst` returned, run `.findOneAndUpdate((f) => [...], { returnDocument: 'after' })` with `runtime.query(...)`. For `updateAll` and `updateAndCount`, use `updateMany`.
- **Any other pair, such as `push` and `pull`.** Send two updates, one after the other. They are separate writes, so another client can read or change the document between them. If you know the whole new list, one `set` does it in one write.

## `mongo-include-variant-filter`

Two kinds of code are affected. Collections from `mongoOrm` or `createMongoCollection` need no change.

**Code that builds an include by hand** and passes it to `compileMongoQuery`. Add `variantFilter` to each element of `includes`:

- For a target model that is not a variant, `variantFilter: undefined`.
- For a variant, which shares its collection with its base and the other variants, the condition on the discriminator, under its stored name: `variantFilter: MongoFieldFilter.eq('kind', 'bug')`, with `MongoFieldFilter` from `@prisma/orm-family-mongo/query-ast/execution`. With `undefined`, the include also returns documents of other variants.

**Code that reads the pipeline of an ORM read with an include**, such as a middleware or a reader of a prepared read's `plan`.

- Find the include's stages by their kind and `as`, not by their position: they are no longer before `$sort`, `$skip` and `$limit`, but directly after them and before `$project`.
- Code that copies a `$lookup` must keep its `pipeline` and `let`, which hold the variant's condition, the condition that a null key matches nothing, and the limit of a to-one relation.
