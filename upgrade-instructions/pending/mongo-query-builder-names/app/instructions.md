---
changes:
  - id: mongo-query-builder-names
    summary: |
      On MongoDB, the query builder is `db.mql`, and `db.query(plan)` runs a plan. `from(...)` and `db.raw.collection(...)` take a collection's name, and no longer a name from the contract's `roots`. `from(...)` refuses a collection that stores several root models. Most old code stops compiling. If a TypeScript contract sets `roots`, an old name can still compile and reach another collection, also to update and delete.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '@prisma/orm-mongo/(?:runtime|static|query-builder)\b'
        - '\bquery\s*\.\s*(?:from|rawCommand)\b'
        - '\{[^}]*\bquery\b[^}]*\}\s*='
        - '\[\s*["'']query["'']\s*\]'
        - '\braw\s*\.\s*collection\s*\('
        - '\.lookup\s*\('
        - '\broots\b'
---

## `mongo-query-builder-names`

This applies only to a project that uses `@prisma/orm-mongo`, and there to the query builder and `db.raw`. For a model `User` stored in the collection `users`:

| | Before | Now |
| --- | --- | --- |
| Building a plan | `db.query.from('users')` | `db.mql.from('users')` |
| Running a plan | `(await db.runtime()).query(plan)` | `db.query(plan)` |

**Begin with the entry `mongo-orm-model-names` in this same guide, and come here from its step 4,** also if your code doesn't use `db.orm`. It has you save the old names, make a table of them and list every place. This entry only says what a call of the query builder or `db.raw` becomes. **Until step 5 there is done, run nothing against data that you need, and deploy nothing.**

**The type checker doesn't find every call that has to change.** If the author of the contract set `roots`, an old name can be another model's collection. The call then compiles, and reads, updates or deletes other data. And `from(...)` on a collection that several models share often compiles, and throws when it runs.

There is nothing to migrate or to sign. Migrations that you have apply unchanged, because `db migrate` uses their `ops.json`. **If a step changes a `migration.ts`, also if it only writes `mql` for `query`, don't run that file again if a database has applied the migration.** This would write `ops.json` anew, often with another hash, and Prisma would no longer know the migration as applied.

### The name in `from(...)` and `db.raw.collection(...)`

Until now, it was always a name from the contract's `roots`, also where a collection has the same name. Now it is the collection's name. Look each name up in the table of `mongo-orm-model-names`, step 3:

- **The collection isn't shared, or the call is `db.raw.collection(...)`:** write the collection's name. With the second table there, `db.raw.collection('customers').deleteMany({}).build()` deleted the admins, so it becomes `db.raw.collection('admins')`. For `from(...)`, write `db.mql` for `db.query` at the same time.
- **The call is `from(...)`, and the collection is shared:** replace the call as the next section says.
- **The old name stood for a variant:** `from(...)` with the collection's name gives the fields of the base model. The variant's own fields don't compile any more. Filter with `f.rawPath('severity')`, and in place of `project('severity')` use `.pipe(new MongoProjectStage({ severity: 1 }))`, from `@prisma/orm-mongo/query-ast/execution`. The type of the row stays that of the base model. The calls reach the same documents, but the values in the rows are now converted by the base model's fields, also after `project(...)` and `findOneAndUpdate`. `_id` is usually a string, where it was an `ObjectId`. The variant's own fields have the driver's values, where they were converted: an `ObjectId` for a string, a `Decimal128` for a `BigNumber`, a `Long` for a `bigint`, a `Binary` for a `Uint8Array`, and a missing field for `null`. So change the code that uses them, as "The values in the rows are the driver's" says below.
- **The name comes from outside the code,** as in `db.raw.collection(request.params.name)`: look it up in a fixed map from the old names to the collections, and refuse every other name. Otherwise a request with an old name can delete another model's documents. Where your code sends such a name out or stores it, leave the old one, as step 4 there says.
- **The model has no collection, or has an `owner`:** `from(...)` no longer works for it. A `contract.json` of an earlier release can have such a model. First choose its collection, as the entry `mongo-embedded-model-ownership` in this same guide says.

**A name that goes to `db.orm` or `contract.roots` isn't changed by this entry,** also if it is in the table with another collection.

### `from(...)` on a shared collection

It never left out the documents of the other models, because nothing in a document says to which model it belongs. So these replacements reach the same documents as before, whichever model the call was for. `filter` and `update` are MongoDB's own, such as `{ bark: 'loud' }` and `{ $inc: { visits: 1 } }`. In the table, `Cat` and `Dog` are both stored in `animals`, and `dogs` was the name of `Dog` in `roots`.

| After `db.query.from('dogs')` | Now |
| --- | --- |
| a read that ends in `.build()` | `db.raw.collection('animals').aggregate([{ $match: filter }]).build()`, with each further step as a stage |
| `insertOne`, `insertMany`, `updateOne`, `updateMany`, `deleteOne`, `deleteMany` | the same method of `db.raw.collection('animals')`, with `.build()` |
| `updateAll`, `deleteAll` | `updateMany({}, update)` and `deleteMany({})` of `db.raw.collection('animals')`, with `.build()` |
| `findOneAndUpdate` | `db.mql.rawCommand(new RawFindOneAndUpdateCommand('animals', filter, update, upsert, sort, 'after'))` |
| `findOneAndDelete` | `db.mql.rawCommand(new RawFindOneAndDeleteCommand('animals', filter, sort))` |
| `upsertOne` | `db.mql.rawCommand(new UpdateOneCommand('animals', MongoFieldFilter.eq('bark', 'loud'), update, true))` |
| a join to `animals` from another collection | `.pipe<Row>(new MongoLookupStage({ from: 'animals', localField, foreignField, as }))` in place of `.lookup(...)` |

The commands, the filter and the stages are from `@prisma/orm-mongo/query-ast/execution`. So is `MongoAndExpr.of([...])`, for an `upsertOne` with several conditions.

- **Don't use `db.raw` for `findOneAndUpdate`.** It returns the document from before the update, where `from(...)` returned the one after it, and it takes no `sort`, so it can change another document. If the call had `returnDocument: 'before'`, write `'before'` for `'after'`.
- **Don't put `db.orm` in place of such a call,** although the error of `from(...)` offers it for those of the models that `roots` names. Its rows leave out every stored field that its model doesn't have, without an error, and have other names, such as `id` for `_id`.
- **The values in the rows are the driver's.** `_id` is an `ObjectId`, where it was a string. So `row._id === id` is false without an error: compare `String(row._id)`. `Decimal`, `BigInt`, `Uuid` and `Bytes` differ, too, and so does every type that the application reads in another form than the driver. A field that a document doesn't have is missing, where it was `null` or `undefined`. The rows have no type: give one with `aggregate<Row>(...)`.
- **The values that you give must be the driver's, too,** in filters and in what you store. An id is `new ObjectId(id)`, from `@prisma/orm-mongo/bson`. A `new MongoParamRef(value, { codecId })` compiles in `db.raw` and in a `Raw...Command`, but isn't converted: a filter then finds nothing, and an insert can store a wrong value. The commands without `Raw` in their name, such as `UpdateOneCommand`, do convert it, and their types refuse an `ObjectId`: give them `new MongoParamRef(id, { codecId: 'mongo/objectId@1' })`, from `@prisma/orm-mongo/value`.
- **A placeholder of a prepared statement throws `RUNTIME.PREPARE_RAW_PLACEHOLDER` there.** The commands without `Raw` in their name take one. For a read, that is `db.mql.rawCommand(new AggregateCommand('animals', [new MongoMatchStage(MongoFieldFilter.eq('bark', p.bark))]))`.
- **The rows of a join are the same as before.** `Row` gives the joined field its type. For owners with their `dogs`, it is `ModelToDocShape<Db['contract'], 'Owner'> & { readonly dogs: ModelArrayField<'Dog'> }`, with both types from `@prisma/orm-mongo/query-builder`. If the join starts from the shared collection, its `$lookup` is a stage of `aggregate([...])`.

**In a `migration.ts`,** there is no `db`. Use `rawAggregate`, `rawUpdateMany` and the operation `deleteDocuments`, which need no builder, and for any other command `rawCommand(...)` of the builder that `mongoQuery(...)` gives, with one of the commands above or another, such as `RawInsertManyCommand`:

```ts
import { dataTransform, rawAggregate, rawUpdateMany } from '@prisma/orm-mongo/migration';

dataTransform('louder', {
  check: { source: () => rawAggregate('animals', [{ $match: { bark: 'loud' } }, { $limit: 1 }]) },
  run: () => rawUpdateMany('animals', { bark: 'loud' }, { $set: { bark: 'LOUD' } }),
});
```

### Rename the query builder

- `db.query.from(...)` and `db.query.rawCommand(...)` become `db.mql.from(...)` and `db.mql.rawCommand(...)`.
- `query` of `mongoStatic(...)` becomes `mql`. `mongoQuery(...)` keeps its name.
- Look at every place that takes the builder out of the client: `const { query } = db`, `const { query } = mongo(...)`, `{ query: db.query }`, `Db['query']`. They still compile, but `query` now runs a plan. Take `mql` instead.
- **A parameter that takes a collection's name** gets the type `CollectionName<Db['contract']>`, with `CollectionName` from `@prisma/orm-mongo/contract-types`, in place of `keyof Contract['roots']`.

`(await db.runtime()).query(plan)` still works, and `db.query(plan)` does the same. A prepared statement still needs `await db.runtime()`: passing `db` compiles, and throws.

The type checker reports a wrong collection name only when `db.mql` before it is right. When all calls are changed, go on with step 5 of `mongo-orm-model-names`.
