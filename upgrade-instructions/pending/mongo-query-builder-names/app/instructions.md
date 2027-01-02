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

**The type checker doesn't find every call that has to change.** If a TypeScript contract sets `roots`, an old name can be another model's collection. The call then compiles, and reads, updates or deletes other data. And `from(...)` on a collection that several models share compiles, and throws when it runs.

The contract doesn't change, so there is nothing to emit, to migrate or to sign for this. Migrations that you have apply unchanged, because `db migrate` uses their `ops.json`. **If a step changes a `migration.ts`, also if it only writes `mql` for `query`, don't run that file again if a database has applied the migration.** This would write `ops.json` anew, often with another hash, and Prisma would no longer know the migration as applied.

### 1. Write down what each name meant

Until now, a name in `from(...)` and `db.raw.collection(...)` was always a name from the contract's `roots`, also where a collection has the same name. Make a table with a line for each name in `roots`: the name, its model, whether that is a variant of another model, the collection, and whether that collection is shared.

- **The names** are the keys of `roots` in `contract.json`. If you have none, they are the option `roots` of `defineContract`, or without this option the names of the collections. A Prisma schema can't set them, so there, too, each name is that of a collection.
- **A collection is shared** if several models have its name, in `@@map` or in the option `collection`. Variants of one model don't count, and neither do embedded models.

For example, with `Admin` stored in `admins`, `Customer` in `customers`, both `Cat` and `Dog` in `animals`, and `Task` with its variant `Bug` in `tasks`:

| Name in `roots` | Model | Variant? | Collection | Shared? |
| --- | --- | --- | --- | --- |
| `customers` | `Admin` | no | `admins` | no |
| `dogs` | `Dog` | no | `animals` | yes |
| `bugs` | `Bug` | of `Task` | `tasks` | no |

If a model in the table has no collection, has an `owner`, or is a variant that isn't stored with its base, `from(...)` no longer works for it. A `contract.json` of an earlier release can have such a model. First choose its collection, as the entry `mongo-embedded-model-ownership` in this same guide says.

**If there is no such model, each name is the name of its collection, no collection is shared, and no name stands for a variant, go to step 4.**

### 2. List every place that uses such a name, before you change any

- Calls of `from(...)`, also inside `lookup(...)`, and of `db.raw.collection(...)`. If one takes a variable, list all callers of its function that pass a name.
- **Each name itself,** searched as a word in all code, with JavaScript, tests and scripts, and in tables and configuration. `count(db, 'customers')` is such a place if the function calls `db.raw.collection(name)`.
- `roots` and `Object.keys(db.orm)`. A loop over them can pass on each name without containing one.

### 3. Change each place on the list once

Go from place to place, and look the name up in the table of step 1. **Don't replace one name after another in all the code.** A collection's name that you have just written can be another line's old name, and a second replacement would send the call to other data.

- **The collection isn't shared, or the call is `db.raw.collection(...)`:** write the collection's name. With the table above, `db.raw.collection('customers').deleteMany({}).build()` deleted the admins, so it becomes `db.raw.collection('admins')`. For `from(...)`, write `db.mql` for `db.query` at the same time.
- **The call is `from(...)`, and the collection is shared:** replace the call as the next section says.
- **The name stands for a variant:** `from(...)` with the collection's name gives the fields of the base model. The variant's own fields don't compile any more. Filter with `f.rawPath('severity')`, and in place of `project('severity')` use `.pipe(new MongoProjectStage({ severity: 1 }))`, from `@prisma/orm-mongo/query-ast/execution`. The calls reach the same documents, but the values in the rows are now converted by the base model's fields, also after `project(...)` and `findOneAndUpdate`. `_id` is usually a string, where it was an `ObjectId`. The variant's own fields have the driver's values, where they were converted: an `ObjectId` for a string, a `Decimal128` for a `BigNumber`, a `Long` for a `bigint`, a `Binary` for a `Uint8Array`, and a missing field for `null`. So change the code that uses them, as "The values in the rows are the driver's" says below. The type of the row stays that of the base model, so give the rows a type with these values yourself: `(await db.query(plan)) as unknown as { _id: string; ownerId: ObjectId }[]`. Don't do it with `.pipe<Shape>(...)` and the `codecId` of the field: this gives `ownerId` the type `string`, but converts nothing, so `row.ownerId === id` compiles and is false.
- **A string that is also used for `db.orm[name]`** needs two values now: `db.orm` keeps the old name.
- **A loop over `roots`** that calls `db.raw.collection(...)` or `from(...)` goes over the collections of the models in `roots` instead:

  ```ts
  const { roots, domain } = db.contract;
  const collections = new Set(
    Object.values(roots).map(({ model }) => domain.namespaces.unbound.models[model].storage.collection),
  );
  ```

  These are the same collections as before, each once. Don't take the keys of `storage.namespaces.unbound.entries.collection`: they can include collections that no name in `roots` stood for, and a loop that deletes would empty these, too. `from(...)` throws at a shared collection, so use `db.raw` in such a loop.
- **A parameter that takes such a name** gets the type `CollectionName<Db['contract']>`, with `CollectionName` from `@prisma/orm-mongo/contract-types`, in place of `keyof Contract['roots']`.

#### `from(...)` on a shared collection

It never left out the documents of the other models, because nothing in a document says to which model it belongs. So these replacements reach the same documents as before, whichever model the call was for. `filter` and `update` are MongoDB's own, such as `{ bark: 'loud' }` and `{ $inc: { visits: 1 } }`.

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
- **Don't use `db.orm`,** although the error of `from(...)` names it as a way. Its rows leave out every stored field that its model doesn't have, without an error, and have other names, such as `id` for `_id`.
- **The values in the rows are the driver's.** An `_id` that is stored as an `ObjectId` is one in the row, where it was a string. So `row._id === id` is false without an error: compare `String(row._id)`. `Decimal`, `BigInt`, `Uuid` and `Bytes` differ, too, and so does every type that the application reads in another form than the driver. A field that a document doesn't have is missing, where it was `null` or `undefined`. The rows have no type: give one with `aggregate<Row>(...)`.
- **The values that you give must be the driver's, too,** in filters and in what you store. An id that is stored as an `ObjectId` is `new ObjectId(id)`, from `@prisma/orm-mongo/bson`. A `new MongoParamRef(value, { codecId })` compiles in `db.raw` and in a `Raw...Command`, but isn't converted: a filter then finds nothing, and an insert can store a wrong value. The commands without `Raw` in their name, such as `UpdateOneCommand`, do convert it, and their types refuse an `ObjectId`: give them `new MongoParamRef(id, { codecId: 'mongo/objectId@1' })`, from `@prisma/orm-mongo/value`.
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

### 4. Rename the query builder

- `db.query.from(...)` and `db.query.rawCommand(...)` become `db.mql.from(...)` and `db.mql.rawCommand(...)`.
- `query` of `mongoStatic(...)` becomes `mql`. `mongoQuery(...)` keeps its name.
- Look at every place that takes the builder out of the client: `const { query } = db`, `const { query } = mongo(...)`, `{ query: db.query }`, `Db['query']`. They still compile, but `query` now runs a plan. Take `mql` instead.

`(await db.runtime()).query(plan)` still works, and `db.query(plan)` does the same. A prepared statement still needs `await db.runtime()`: passing `db` compiles, and throws.

### 5. Run the type checker until it reports nothing

It reports a wrong collection name only when `db.mql` before it is right. `from(...)` on a shared collection often compiles and throws when it runs, so go by the list from step 2. Don't take an error away by choosing a name that compiles: use the table from step 1.
