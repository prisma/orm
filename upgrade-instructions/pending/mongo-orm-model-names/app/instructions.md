---
changes:
  - id: mongo-orm-model-names
    summary: |
      On MongoDB, `db.orm` goes by model name: `db.orm.users` is now `db.orm.User`. The names come from `roots` in the contract, and change when it is next emitted, or with the package if `mongo()` gets a contract written in TypeScript. Names that a TypeScript contract sets in `roots` stay. Most old code stops compiling. If a model has the name of another model's collection, an old name still compiles and reaches the other model, also to update and delete. Take the old names from the contract as it was before the upgrade. This entry also gives the order for the names in the query builder and `db.raw`, which `mongo-query-builder-names` explains.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '@prisma/orm-mongo/(?:runtime|static|orm|query-builder)\b'
        - '\borm\s*\??\s*\.\s*[A-Za-z_$]'
        - '\borm\s*(?:\?\.)?\s*\['
        - '\[\s*["'']orm["'']\s*\]'
        - '\bMongoOrmClient\b'
        - '\{[^}]*\}\s*=\s*[^;]*\borm\b'
        - '\broots\b'
---

## `mongo-orm-model-names`

This applies only to a project that uses `@prisma/orm-mongo`. For a model `User` stored in the collection `users`, `db.orm.users` is now `db.orm.User`.

**Begin here for every name in the MongoDB client,** also if your code uses only the query builder or `db.raw`. What becomes of a name in `from(...)` and `db.raw.collection(...)` stands in the entry `mongo-query-builder-names`. Step 4 sends you there, and you come back for steps 5 and 6.

**From now until step 5 is done, run nothing against data that you need,** and no tests on a shared database. If the new release is already installed, an old name can already mean other data. Deploy nothing before step 6. A clean type check is no sign that you are done.

**An old name can now mean other data, and the type checker doesn't report it:**

- **In `db.orm`,** if the contract doesn't set `roots`. Take a model `Person` stored in the collection `users`, and a model `users` stored in `accounts`. `db.orm.users` was `Person`, and is now the model `users`. So `db.orm.users.where(all()).deleteAll()` deleted the persons, and now deletes the accounts.
- **In `from(...)` and `db.raw.collection(...)`,** if the author of the contract set `roots`, which only a TypeScript contract can. Take `roots: { customers: 'Admin' }`, with `Admin` stored in `admins`, and `Customer` in `customers`. `db.raw.collection('customers').deleteMany({})` deleted the admins, and now deletes the customers.

No hash in the contract changes, so there is nothing to migrate or to sign. Leave the contracts under `migrations/snapshots` as they are.

### 1. Stop what emits the contract, and save the old names

First stop everything that emits the contract by itself, such as a `prebuild` script or the Vite plugin. Otherwise the next build can change what a name means. Then save the old names:

- **If the package is already upgraded,** take `roots` from `contract.json` in the last commit before the upgrade. Don't take the file as it is now, because another entry of this guide can have had it emitted anew.
- **If it isn't,** take `roots` from `contract.json`, or print `db.contract.roots`.
- **If there is no such file,** the old names are the option `roots` of `defineContract`, or without it the names of the collections. That of a collection with several models stood for one of them: the last one written in the schema, or in `models` of `defineContract`, that is neither a variant of another model nor embedded in one. Don't look for it in `contract.json`, which sorts the models by name.

### 2. Upgrade and emit

Upgrade the package, and run `prisma contract emit` if the project emits its contract. The new names in `db.orm` exist only from then on, also where another entry of this guide already writes `db.orm.User`.

### 3. Make one table of the names

Make a line for each old name: its model, the name that this model has in the new `roots`, and its collection. The new `roots` are in the emitted `contract.json` or in `db.contract.roots`. Note two things beside it. A model can be a variant of another. And a collection is shared if several models are stored in it, not counting variants and embedded models. For the first example above, with `Cat` and `Dog` both stored in `animals`:

| Old name | Model | In `db.orm` now | In `from(...)` and `db.raw` now: the collection |
| --- | --- | --- | --- |
| `users` | `Person` | `Person` | `users` |
| `accounts` | `users` | `users` | `accounts` |
| `animals` | `Dog` | `Dog` | `animals`, shared |

And for a TypeScript contract that sets `roots`, with `Bug` a variant of `Task`:

| Old name | Model | In `db.orm` now | In `from(...)` and `db.raw` now: the collection |
| --- | --- | --- | --- |
| `customers` | `Admin` | `customers` | `admins` |
| `admins` | `Customer` | `admins` | `customers` |
| `bugs` | `Bug`, a variant of `Task` | `bugs` | `tasks` |

**If the new `roots` are the same as the old ones, make sure that this is right.** It is if a TypeScript contract sets `roots`, if the collection of each model in `roots` has the name of the model, or if you get `contract.json` from somebody else and don't emit it. Then no name in `db.orm` changes, but those in `from(...)` and `db.raw` still can. In any other case, the contract wasn't emitted anew, so repeat step 2, or what you saved was already new, so repeat step 1.

A model that only the new `roots` have, here `Cat`, is new in `db.orm`. Nothing in a document says to which of the two models it belongs. So a query on one of them also finds, updates and deletes the documents of the other: `db.orm.Cat.where(all()).deleteAll()` deletes every dog, too.

### 4. List every place, then change each once

If each old name is also the name in the third column and in the last one, no collection is shared and no model is a variant, then no name changes. Go on with the section "Rename the query builder" of `mongo-query-builder-names`, and then with step 5.

**First list all places, before you change any.** Search for:

- each old name itself, as a word, in all code, with JavaScript, tests, scripts, tables and configuration. `count(db, 'customers')` is such a place if the function calls `db.raw.collection(name)`;
- `orm`, `roots`, `from(` and `raw.collection(`. If a call takes a variable, list all callers of its function that pass a name.

**Then go from one place to the next, and look the old name up in the table. Don't replace one name after another in all the code:** a name that you have just written can be the old name in another line, and a second replacement would send the call to other data. What a place becomes depends on where its name goes:

- **To `db.orm` or `contract.roots`:** the name in the third column. This is so for `db.orm.users`, `db.orm[name]`, `const { users } = db.orm` and types such as `Db['orm']['users']`. If it is the same as the old one, change nothing.
- **To `from(...)`, also inside `lookup(...)`, or to `db.raw.collection(...)`:** the collection in the last column. **Follow the entry `mongo-query-builder-names` for each of them,** because a shared collection and a variant need more than another name.
- **To the MongoDB driver:** nothing changes.
- **To both `db.orm` and a collection:** the place needs two values now.
- **It leaves the code or comes in from outside,** as in a link, a request, a queued job, a stored setting or an exported file: **outside the code, it stays the old name, and is translated only where it comes in.** So a name that was stored before the upgrade stays right, too, and none is translated twice.
  - **Where it comes in,** as in `db.orm[request.params.name]` or `db.raw.collection(request.params.name)`, look it up in a fixed map, and refuse every other name. For `db.orm`, the map leads from the old names to those in the third column, and for `from(...)` and `db.raw`, to the collections in the last one.
  - **Where it goes out,** leave the old name, as in `enqueue('users')`. A loop that makes links or jobs, or writes a file, goes over the old names, and looks each up in the map only for its own query. If an admin page made its buttons from the new names, the button of the model `users` would send `users`, the map would make `Person` of it, and the button would delete the persons.
- **A loop over `Object.keys(db.orm)` or `contract.roots`** gets the new names. If it also sends them out or stores them, change it as the point above says. Otherwise, what it needs depends on what it does with them:
  - **It uses `db.orm[name]`.** Go over the names in the third column, and leave out the models that only the new `roots` have. With `Cat` beside `Dog`, the loop would handle the documents in `animals` twice. With `Cat` in place of `Dog`, each row would lack the field `bark`, without an error.
  - **It needs collections,** for `db.raw`, the driver or `from(...)`. Take that of each model:

    ```ts
    const { roots, domain } = db.contract;
    const collections = new Set(
      Object.values(roots).map(({ model }) => domain.namespaces.unbound.models[model].storage.collection),
    );
    ```

    These are the same collections as before. `from(...)` throws at a shared one, so use `db.raw` in such a loop.

When every place on the list is done, follow the section "Rename the query builder" of `mongo-query-builder-names`, too.

### 5. Check

Now that the places of both entries are changed, run the type checker until it reports nothing. Don't take an error away by choosing a name that compiles, also not one that TypeScript suggests: use the table. The type checker doesn't find a call that now means other data, or `from(...)` on a shared collection, so also go through your list and make sure that each place on it is done.

Then print `Object.keys(db.orm)` in the application as it will run, but with a test database. It has to list the names in the new `roots`. If it lists other ones, the application doesn't load the contract that you emitted.

### 6. Deploy the code and the contract together

Deploy them in one step. If one of them is still the old one, most calls of `db.orm` fail, because the name isn't there. But a name that stands for different models in the two contracts reaches the wrong one, and nothing reports it, because `roots` is in no hash. Then turn on again what emits the contract.
