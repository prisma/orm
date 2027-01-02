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
      Code that builds an include by hand for `compileMongoQuery` (exported from `@prisma/orm-family-mongo/orm`) must give each element of `includes` a new required property, `variantFilter`. In the pipeline of a MongoDB ORM read, the `$lookup` and `$unwind` stages of an include now come after `$sort`, `$skip` and `$limit`, and a `$lookup` can have a `pipeline` and a `let`. A middleware or other code that rebuilds the `$lookup` without them gets wrong documents, with no error.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bMongoLookupStage\b'
        - '\bMongoMiddleware\b'
        - '\$lookup\b'
        - '\.pipeline\b'
---

## `mongo-one-operation-per-field`

This applies only to MongoDB. Look at each callback passed to the ORM's `updateFirst`, `updateAll` or `updateAndCount`, or as `update` to `upsert`, also when it is a function defined elsewhere or builds its list in a loop or with conditions. Find the ones that can return two operations on one field. `u('address.city')` and `u('address.zip')` are two fields. Query builder callbacks (`db.query`) have not changed: they already refused one operator twice on a field.

With the same operator twice, the old code did only the last operation, with no error. So a fix that does what the code says, such as `inc(3)` below, changes what is stored from now on, and existing documents may lack the others. Tell the user which updates these were. With two different operators on one field, MongoDB already refused the update, except in some `upsert` calls, where only one of them took effect.

- **Numbers.** Return one operation with the combined value: `[u.count.inc(1), u.count.inc(2)]` becomes `[u.count.inc(3)]`.
- **`set` twice.** Keep the last one, which is what was stored.
- **Two different changes, such as `push` and `pull`.** Send two updates, one after the other, but not after an `upsert`, because the second one would also change a document that the `upsert` has just inserted: see below. They are separate writes, so another client can read or change the document between them. If you know the whole new list, one `set` does it in one write, but it overwrites what another client added since you read the list.
- **Several items added to a list.** Use the query builder, whose `push` and `addToSet` take `{ $each: [...] }` and add them in one write, as below. Keep `addToSet` where the old code used it.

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

In an `upsert`, return one combined operation where there is one, such as `inc(3)`, or the last of two `set`: the `upsert` then stays one atomic command. When it inserts, it now stores what `create` says and nothing of the operation. Only where there is none, as with several `push` or `addToSet`, or `inc` with `mul`, replace the `upsert`: update the document first, and create it only when there was none. Give `create` the values of the `upsert`'s `create` and those of its `where`, which an `upsert` stores by itself. If you leave out the `id` here, the new document gets another one, and each run creates one more:

```ts
// ORM, refused: db.orm.users.where({ id }).upsert({
//   create: { email, tags: ['new'] },
//   update: (u) => [u.tags.push('returning'), u.tags.push('trial')],
// })
const runtime = await db.runtime();
const [existing] = await runtime.query(
  db.query
    .from('users')
    .match((f) => f._id.eq(new ObjectId(id)))
    .findOneAndUpdate((f) => [f.tags.push({ $each: ['returning', 'trial'] })]),
);
if (existing === undefined) await db.orm.users.create({ id, email, tags: ['new'] });
```

With these two steps, a new document holds what `create` says for the field, as with every `upsert` after this upgrade. Before it, an `upsert` that inserted left that value out and stored the result of the update instead.

`_id` is always unique. When the filter is on another field without a unique index, two callers at once can each create a document. With a unique key, the second `create` fails with the driver's `MongoServerError`, `code` 11000; run both steps again to make the update. Two operations that cannot share one update, such as `inc` and `mul`, need a second update: send it only when there was a document.

The query builder differs from the ORM:

- **It sends each value as it is given**, where the ORM converts it for the field. Give the value MongoDB stores: an `ObjectId`, not its text, or a `Date`. Inside `$each`, wrap one in `new MongoParamRef(...)`, as above, because the type of `$each` accepts no bare `ObjectId`. Items of `String[]`, `Int32[]` and `Bool[]` need neither. For any other type, name the field's codec, which converts the value as the ORM does: `new MongoParamRef(5, { codecId: 'mongo/double@1' })` for a `Double[]`. The ids are in the generated `contract.json`. Give an embedded document as a plain object, with the same rules for each of its values. A `match` on the text of an id finds no document. Text pushed to an `ObjectId[]` is refused by the collection's validator; where the collection has none, as with a contract read from a Prisma 6 schema, it is stored as text, and reading that document through Prisma then fails.
- **It takes stored names**: `f._id` for a field declared `id ObjectId @id @map("_id")`.
- **It fills no generated fields.** Set a field such as `updatedAt` yourself, in the same callback: `f.updatedAt.set(new Date())`.
- **It knows no variants.** After `.variant('bug')`, the ORM changes bugs only. Add the discriminator to `match`, such as `.match((f) => f.kind.eq('bug'))`. Name a field that only the variant declares with `f.rawPath('labels')`: `f.labels` does not compile there.
- **`updateOne` and `updateMany` return no document.** `runtime.execute(...)` gives `{ affectedRows }`; `runtime.query(...)` gives the driver's counts, such as `matchedCount`, instead. Where you use the document that `updateFirst` returns, run `.findOneAndUpdate((f) => [...], { returnDocument: 'after' })` with `runtime.query(...)`; it has stored names. In place of `updateAndCount` or `updateAll`, run `updateMany`, and read the documents afterwards if you need them.

An extension that uses `@prisma/orm-family-mongo` instead of `@prisma/orm-mongo` imports `MongoParamRef` from `@prisma/orm-family-mongo/value` and `ObjectId` from the `mongodb` package.

## `mongo-include-variant-filter`

Collections from `mongoOrm` or `createMongoCollection` need no change. Two kinds of code are affected.

**Code that builds an include by hand** and passes it to `compileMongoQuery`. Add `variantFilter` to each element of `includes`:

```ts
{ relationName: 'bugs', alias: 'bugs', /* … */ variantFilter: MongoFieldFilter.eq('kind', 'bug') }
```

- For a target model that is not a variant, `variantFilter: undefined`.
- For a variant, which shares its collection with its base and the other variants, the condition on the discriminator, under its stored name, as above. `MongoFieldFilter` is in `@prisma/orm-family-mongo/query-ast/execution`. With `undefined`, the include also returns documents of other variants.

`compileMongoQuery` adds the condition on null keys and the limit of a to-one relation itself.

**Code that reads the pipeline of an ORM read with an include**, such as a middleware or a reader of the `plan` of a prepared read (`posts.include('author').prepared.all()`):

- Find the include's `$lookup` by its `as`, and the `$unwind` of a to-one relation directly after it, not by their position in the pipeline. They come directly after `$sort`, `$skip` and `$limit`, and before `$project`, where they used to come before `$sort`.
- Code that copies or rebuilds a `$lookup` must keep its `pipeline` and its `let` (`let_` on a `MongoLookupStage`). They hold the condition that a null key matches nothing, the condition for a variant, and the limit of a to-one relation. Without them the include returns wrong documents, with no error.

Pipelines you write yourself, by hand or with the query builder, are not affected.
