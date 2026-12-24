---
changes:
  - id: mongo-update-count-is-the-documents-matched
    summary: |
      On MongoDB, `updateAndCount`, and `affectedRows` from running an update plan with `execute`, count the documents that matched. Before, they counted the documents that changed. The code still compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.updateAndCount\s*\('
        - '\baffectedRows\b'
  - id: mongo-orm-goes-by-model-name
    summary: |
      On MongoDB, `db.orm` goes by model name: `db.orm.users` is now `db.orm.User`. A project meets this at its next `prisma contract emit`, or at once if it passes a contract written in TypeScript to `mongo()`. In some projects an old name still compiles and means another model.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\borm\s*\??\s*\.\s*[A-Za-z_$]'
        - '\borm\s*(?:\?\.)?\s*\['
        - '\{[^}]*\}\s*=\s*[^;]*\borm\b'
        - '\bmongoOrm\s*[<(]'
        - '\.roots\b'
  - id: mongo-query-builder-is-mql
    summary: |
      On MongoDB, the query builder is `db.mql`. `db.query(plan)` and `db.execute(plan)` run a plan.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.query\s*\.\s*(?:from|rawCommand)\b'
        - '\bmongoStatic\s*[<(]'
        - '@prisma/orm-mongo/runtime'
  - id: mongo-from-takes-a-collection-name
    summary: |
      On MongoDB, `from(...)` in the query builder and in `lookup`, and `db.raw.collection(...)`, take a collection's name in the database and no longer a name from the contract's `roots`. In a contract that names its own `roots`, some calls still compile and use another collection.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\braw\s*\.\s*collection\s*\('
        - '\bmongoQuery\s*[<(]'
        - '\.lookup\s*\('
        - '\broots\s*:'
---

This applies only to a project that uses `@prisma/orm-mongo`. The names on the client now mean what they mean on PostgreSQL. For a model `User` stored in the collection `users`:

| | Before | Now |
| --- | --- | --- |
| The ORM | `db.orm.users` | `db.orm.User` |
| Building a plan | `db.query.from('users')` | `db.mql.from('users')` |
| Running a plan | `(await db.runtime()).query(plan)` | `db.query(plan)` |

Go through the first section by reading the code: the type checker finds nothing there. It finds the rest.

## Code that still compiles and means something else

### `mongo-update-count-is-the-documents-matched`

These now count the documents an update matched, whether or not it changed them, as on PostgreSQL:

- `updateAndCount(...)` of `db.orm`;
- `affectedRows` from `execute(plan)` with an update, on `db`, on the runtime and on a prepared statement.

Before, they counted only the documents that changed. An update that inserts a document because of `upsert: true` now counts it as 1; before, it counted 0. Counts of deletes do not change.

Look at what each call does with the number:

- **`count === 0` means "not found":** nothing to do. This was wrong before for a document that already had the new values.
- **The number is reported or compared as "how many changed":** run the update as a plan with `db.query(plan)`, which gives one row with `matchedCount`, `modifiedCount` and `upsertedCount`, and use `modifiedCount`. Or add the old value to the filter, so that only documents that will change match.
- **A loop runs until the count is 0:** it now runs forever if its filter still matches the documents it updated. Change the filter so that an updated document no longer matches, or use `modifiedCount`.

### A model has the name of another model's collection

For example, a model `users` beside a model `Person` stored in `users`. `db.orm.users` was `Person` and is now the model `users`. Compare the names of the models with the names of the collections (`@@map`, or `collection` in TypeScript). For each name in both that is not the same model, change every use of `db.orm.<name>` before you emit the contract.

### The contract names its own `roots`

Only a contract written in TypeScript can. `db.orm` keeps those names. But `db.raw.collection(...)`, `mongoQuery(...).from(...)`, `db.mql.from(...)` and `from(...)` inside `lookup(...)` now take collection names. With `roots: { users: 'Admin' }`, where `Admin` is stored in `admins` and another model in `users`, `db.raw.collection('users')` used `admins` and now uses `users`, **also to update and delete**. Replace each root name in such a call with the name of the collection its model is stored in. A root that named a variant gave that variant's fields; the collection's name gives the base model's.

### Code reads the names in `roots`

`Object.keys(contract.roots)` and `Object.keys(db.orm)` were usually the collection names, and are now the model names. Code that passes them to the driver, for example to empty every collection between tests, now works on collections that do not exist. Use `Object.keys(contract.storage.namespaces.unbound.entries.collection)`.

## Code that stops compiling

### `mongo-query-builder-is-mql`

Rename at once, with the upgrade:

- `db.query.from(...)` and `db.query.rawCommand(...)` to `db.mql.from(...)` and `db.mql.rawCommand(...)`;
- `query` of `mongoStatic(...)` to `mql`, also where it is destructured: `const { mql } = mongoStatic({ contract })`.

`db.query(plan)` and `db.execute(plan)` now run a plan and connect if needed. Replace `(await db.runtime()).query(plan)` and `const runtime = await db.runtime(); runtime.query(plan)` with `db.query(plan)`, and the same for `execute`. The old form still works. A prepared statement still takes `await db.runtime()`: passing `db` compiles, and fails when it runs.

`mongoQuery(...)` keeps its name.

### `mongo-orm-goes-by-model-name`

`db.orm.<name>` takes the model's name, exactly as the contract writes it. What decides when:

- **The project emits its contract, and `mongo()` gets `contract.json`:** the names change when you run `prisma contract emit`. Until then the old `contract.json` loads and `db.orm` keeps its old names, while everything else on this page has changed already. Emit now, so that the code changes once.
- **`mongo()` gets a contract written in TypeScript:** the names change with the upgrade.
- **The contract names its own `roots`:** nothing changes.

After emitting, run the type checker and change each `db.orm.<collection>` it reports to `db.orm.<Model>`. The keys of `roots` in the new `contract.json` are the names `db.orm` has. Search as well for uses it cannot check: JavaScript, `db.orm[name]` with a computed name, and names in strings.

The hashes in `contract.json` do not change, so there is nothing to migrate or sign. Leave the contracts under `migrations/snapshots` as they are.

Several models stored in one collection are now all in `db.orm`. Before, only the last one was.

### `mongo-from-takes-a-collection-name`

For a contract that does not name its `roots`, these calls take the same names as before, with one exception: `from(...)`, also inside `lookup(...)`, refuses a collection that stores several root models, because nothing in its documents tells the models apart. Before, it silently used one model's fields. The compiler reports `CollectionStoresSeveralModels` with the models' names, and the call throws `ORM.OPERATION_UNSUPPORTED`. Instead:

- query each model through `db.orm`;
- for a command, use `db.raw.collection(...)`, or `rawCommand(...)` of the builder;
- for a join, add the stage yourself: `.pipe(new MongoLookupStage({ from, localField, foreignField, as }))`, from `@prisma/orm-mongo/query-ast/execution`.

Migrations that were written earlier apply unchanged, because applying one uses its recorded operations. Running an old `migration.ts` again calls `mongoQuery(...).from(...)`, so it now throws if it uses a name from `roots` that is no collection, or a collection that stores several root models.
