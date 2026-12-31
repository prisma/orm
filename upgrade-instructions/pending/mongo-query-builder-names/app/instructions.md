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

**The type checker doesn't find every call that has to change.** If a TypeScript contract sets `roots`, an old name can be another model's collection. The call then compiles, and reads, updates or deletes other data. And `from(...)` on a collection that several models share compiles, and throws when it runs. So do step 1 first.

The contract doesn't change, so there is nothing to emit, to migrate or to sign for this. Migrations that you have apply unchanged, because `db migrate` uses their `ops.json`. **If a step changes a `migration.ts`, also if it only writes `mql` for `query`, don't run that file again if a database has applied the migration.** This would write `ops.json` anew, often with another hash, and Prisma would no longer know the migration as applied.

### 1. Make two lists

**The shared collections.** Two models share a collection if both have its name, in `@@map` or in the option `collection`. Variants of one model don't count, and neither do embedded models.

**The names in `roots`.** A Prisma schema can't set them. In a TypeScript contract, they are the option `roots` of `defineContract`. If you have only a `contract.json`, look for a key of its `roots` that differs from the collection of its model. If nothing sets them, each name is the name of a collection already, and this list is empty. Otherwise write down each name, its model, and the collection of the model, and mark two kinds:

- **a name whose model is in a shared collection.** With `roots: { cats: 'Cat', dogs: 'Dog' }` and both models in `animals`, `from('cats')` and `from('dogs')` each had the fields of their model. No name does this any more;
- **a name that is another model's collection.** With `Admin` stored in `admins`, `Customer` in `customers`, and `roots: { customers: 'Admin' }`, running `db.raw.collection('customers').deleteMany({}).build()` deleted the admins. It now deletes the customers.

If both lists are empty, go to step 4.

### 2. Replace `from(...)` on a shared collection by `db.raw`

Do this for each call of `from(...)`, also inside `lookup(...)`, with the name of a shared collection, or with a name from `roots` whose model is in one. Do it before step 3, which would make the two look the same.

```ts
// Before: the name can also be 'animals'
(await db.runtime()).query(db.query.from('dogs').match((f) => f.bark.eq('loud')).build());
// Now
db.query(db.raw.collection('animals').aggregate([{ $match: { bark: 'loud' } }]).build());
```

**This reads and changes the same documents as before, whichever model the call was for.** `from('dogs')` never left out the cats, because nothing in a document says which it is. The rows have the same stored fields under the same names. What differs is the form of their values, which are now the driver's:

- `_id` is an `ObjectId`, where it was a string. So `row._id === id` is false without an error: compare `String(row._id)`. `Decimal`, `BigInt`, `Uuid` and `Bytes` differ, too, and so does every type that the application reads in another form than the driver. A filter needs `new ObjectId(id)`, from `@prisma/orm-mongo/bson`, as it did with `from(...)`.
- A field that a document doesn't have is missing, where it was `null` or `undefined`.
- The rows have no type: give one with `aggregate<Row>(...)`.

The write methods of `db.raw` have MongoDB's names, such as `updateMany` and `deleteMany`. For `upsertOne`, use `findOneAndUpdate(filter, update, { upsert: true })`, which returns a document and no counts.

**Don't replace the call by `db.orm`,** although the error of `from(...)` names it as a way. Its rows leave out every stored field that its model doesn't have, without an error, and have other names, such as `id` for `_id`.

**A join to a shared collection** can stay in the builder: replace `.lookup(...)` by `.pipe<Row>(new MongoLookupStage({ from, localField, foreignField, as }))`, from `@prisma/orm-mongo/query-ast/execution`. Its rows are the same. `Row` gives the joined field its type. For owners with their `dogs`, it is `ModelToDocShape<Db['contract'], 'Owner'> & { readonly dogs: ModelArrayField<'Dog'> }`, with both types from `@prisma/orm-mongo/query-builder`. If the join starts from the shared collection, write it whole with `db.raw`, and its `$lookup` as a stage of `aggregate([...])`.

**In a `migration.ts`,** there is no `db`. Use `rawAggregate`, `rawUpdateMany` and the operation `deleteDocuments`, which need no builder, and for any other command `query.rawCommand(...)` with a raw command, such as `RawInsertManyCommand` from `@prisma/orm-mongo/query-ast/execution`:

```ts
import { dataTransform, rawAggregate, rawUpdateMany } from '@prisma/orm-mongo/migration';

dataTransform('louder', {
  check: { source: () => rawAggregate('animals', [{ $match: { bark: 'loud' } }, { $limit: 1 }]) },
  run: () => rawUpdateMany('animals', { bark: 'loud' }, { $set: { bark: 'LOUD' } }),
});
```

### 3. Replace the other names from `roots`

In `from(...)`, also inside `lookup(...)`, and in `db.raw.collection(...)`, replace each name from the list by the collection of its model. Begin with the names that are another model's collection.

**Search all code for each name itself,** as a word, and not only for `from` and `raw`. Include JavaScript, tests and scripts. `count(db, 'orders')` is such a use if the function calls `db.raw.collection(name)`. For each function that calls `from(...)` or `db.raw.collection(...)` with a variable, go through all its callers. Also look for names in tables and in configuration. A string that is used for `db.orm[name]` too needs two values now, one for each.

**Search for `roots` and for `Object.keys(db.orm)`, too.** A loop that passes each of these names to `db.raw.collection(...)` contains none of them. Loop over `Object.keys(db.contract.storage.namespaces.unbound.entries.collection ?? {})` instead. That list can have collections that no name in `roots` stood for.

For a parameter that takes a collection's name, use the type `CollectionName<Db['contract']>`, with `CollectionName` from `@prisma/orm-mongo/contract-types`, in place of `keyof Contract['roots']`.

**If a name stands for a variant,** `from(...)` with the collection's name gives the fields of the base model. The variant's own fields don't compile any more: filter with `f.rawPath('severity')`. `_id` now has the form that the base model gives it, usually a string, where it was an `ObjectId`.

### 4. Rename the query builder

- `db.query.from(...)` and `db.query.rawCommand(...)` become `db.mql.from(...)` and `db.mql.rawCommand(...)`.
- `query` of `mongoStatic(...)` becomes `mql`. `mongoQuery(...)` keeps its name.
- Look at every place that takes the builder out of the client: `const { query } = db`, `const { query } = mongo(...)`, `{ query: db.query }`, `Db['query']`. They still compile, but `query` now runs a plan. Take `mql` instead.

`(await db.runtime()).query(plan)` still works, and `db.query(plan)` does the same. A prepared statement still needs `await db.runtime()`: passing `db` compiles, and throws.

### 5. Run the type checker until it reports nothing

It reports a wrong collection name only when `db.mql` before it is right. `from(...)` on a shared collection often compiles and throws when it runs, so go by the list from step 1. Don't take an error away by choosing a name that compiles.

**A name in `roots` stands for a model without a collection, or one with an `owner`.** A `contract.json` of an earlier release can have such a name. `from(...)` throws for it, and so does `db.raw.collection(...)` for a model without a collection. The entry `mongo-embedded-model-ownership`, in this same guide, says how to choose the collection.
