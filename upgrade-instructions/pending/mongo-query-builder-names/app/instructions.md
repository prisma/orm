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

**If a TypeScript contract sets `roots`, the type checker doesn't find every call that has to change.** An old name can be another model's collection. The call then compiles, and reads, updates or deletes other data. So look for the old names yourself, as steps 1 and 2 say.

The contract doesn't change, so there is nothing to emit, to migrate or to sign for this. Migrations that you have apply unchanged.

### 1. List the names in `roots`

Find out whether the contract sets `roots`: in a TypeScript contract, the option `roots` of `defineContract`; if you have only a `contract.json`, a key of its `roots` that differs from the collection of its model. **If nothing sets it, each name in `roots` is the name of a collection already, and stays. Go to step 3.**

Otherwise write down three things for each name in `roots`: the name, its model, and the collection of the model. **Mark each name that is another model's collection.** With `Admin` stored in `admins`, `Customer` in `customers`, and `roots: { customers: 'Admin' }`, running `db.raw.collection('customers').deleteMany({}).build()` deleted the admins. It now deletes the customers.

### 2. Replace the names from `roots`, the marked ones first

In `from(...)`, also inside `lookup(...)`, and in `db.raw.collection(...)`, replace each name by the collection of its model.

**Search all code for each name itself,** as a word, and not only for `from` and `raw`. Include JavaScript, tests and scripts. `count(db, 'orders')` is such a use if the function calls `db.raw.collection(name)`. For each function that calls `from(...)` or `db.raw.collection(...)` with a variable, go through all its callers. Also look for names in tables and in configuration. A string that is used for `db.orm[name]` too needs two values now, one for each.

For a parameter that takes a collection's name, use the type `CollectionName<Db['contract']>`, with `CollectionName` from `@prisma/orm-mongo/contract-types`, in place of `keyof Contract['roots']`.

If a name in `roots` stands for a variant, `from(...)` with it gave the fields of the variant. With the collection's name, it gives those of the base model.

### 3. Rename the query builder

- `db.query.from(...)` and `db.query.rawCommand(...)` become `db.mql.from(...)` and `db.mql.rawCommand(...)`.
- `query` of `mongoStatic(...)` becomes `mql`. `mongoQuery(...)` keeps its name.
- Look at every place that takes the builder out of the client: `const { query } = db`, `const { query } = mongo(...)`, `{ query: db.query }`, `Db['query']`. They still compile, but `query` now runs a plan. Take `mql` instead.

`(await db.runtime()).query(plan)` still works, and `db.query(plan)` does the same. A prepared statement still needs `await db.runtime()`: passing `db` compiles, and throws.

### 4. Run the type checker until it reports nothing

It reports a wrong collection name only when `db.mql` before it is right. Errors from `from(...)` on a collection that stores several models can need step 5. Don't take an error away by choosing a name that compiles: use the list from step 1.

### 5. Look at these cases

**Several models are stored in one collection** (`@@map`, or `collection` in TypeScript). Variants of one model don't count, and neither do embedded models. `from(...)` on this collection throws `ORM.OPERATION_UNSUPPORTED`, also inside `lookup(...)`, and often compiles. Before, it used the fields of one of them: the model that `roots` in your `contract.json` names for this collection. Don't go by the order of the models in that file, because it is sorted. Without a `contract.json`, it was the model that your list from step 1 has for the name, or, if nothing sets `roots`, the one that stands last in `models` of `defineContract`. Replace every such call:

- with `db.raw.collection(...)`. **The values in its rows are the driver's.** `_id` is an `ObjectId`, where `from(...)` gave a string, so `row._id === id` is false without an error: compare `String(row._id)`. `Decimal`, `BigInt`, `Uuid` and `Bytes` differ, too, and so does every type that the application reads in another form than the driver. A filter needs `new ObjectId(id)`, from `@prisma/orm-mongo/bson`, as it did with `from(...)`. The rows have no type, and a field that a document doesn't have is missing, where `from(...)` gave `null`;
- or with `db.orm`, if it has the model. Its rows have the names of the fields, so `id` where `from(...)` gave `_id`. An update or a delete gives what its method returns, such as a number from `updateAndCount()`, where the plan gave `{ affectedRows }`. **Nothing in a document says to which model it belongs, so the ORM also finds, updates and deletes the documents of the other models,** as `from(...)` did;
- for a join, with `.pipe<Row>(new MongoLookupStage({ from, localField, foreignField, as }))`, from `@prisma/orm-mongo/query-ast/execution`. The rows are the same. `Row` gives the joined field its type. For owners with their `dogs`, it is `ModelToDocShape<Db['contract'], 'Owner'> & { readonly dogs: ModelArrayField<'Dog'> }`, with both types from `@prisma/orm-mongo/query-builder`.

**A `migration.ts` uses the builder with a name from `roots` or on a collection that stores several models.** Change it as above, so that it compiles and names the right collection. **Don't run it again if a database has applied the migration.** `db migrate` uses `ops.json`. Running the file writes this anew, and with another hash if the migration reads with the query builder, because `ops.json` no longer holds the shape of its rows. For a collection with several models, use `rawAggregate`, `rawUpdateMany` and the operation `deleteDocuments`, which need no builder, and for any other command `query.rawCommand(...)` with a raw command, such as `RawInsertManyCommand` from `@prisma/orm-mongo/query-ast/execution`:

```ts
import { dataTransform, rawAggregate, rawUpdateMany } from '@prisma/orm-mongo/migration';

dataTransform('louder', {
  check: { source: () => rawAggregate('animals', [{ $match: { bark: 'loud' } }, { $limit: 1 }]) },
  run: () => rawUpdateMany('animals', { bark: 'loud' }, { $set: { bark: 'LOUD' } }),
});
```

**A name in `roots` stands for a model without a collection, or one with an `owner`.** A `contract.json` of an earlier release can have such a name. `from(...)` throws for it, and so does `db.raw.collection(...)` for a model without a collection. The entry `mongo-embedded-model-ownership`, in this same guide, says how to choose the collection.
