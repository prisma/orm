---
changes:
  - id: mongo-relation-indexes
    summary: |
      In a Prisma 8 schema for MongoDB, each relation written with `fields:` (`rel.belongsTo` in TypeScript) now gets an index on those fields, such as `authorId_1`, unless another index serves it. The contract's storage hash then changes, and `prisma migration plan` creates the index. `index: false` on the relation leaves it out. When an index of yours has the default name, such as `authorId_1`, but does not serve the relation, `prisma contract emit` refuses the schema and says what to write.
    detection:
      glob: "**/prisma.config.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?![\s\S]*\bprisma6Schema\()[\s\S]*orm-mongo/config'
        - '(?<![\s\S])[\s\S]*orm-family-mongo/contract-ts(?:/config-types)?[\x27"]'
  - id: mongo-config-default-control-policy
    summary: |
      `typescriptContract` and `typescriptContractFromPath` from `@prisma/orm-family-mongo/contract-ts` or `@prisma/orm-family-mongo/contract-ts/config-types` refuse a `defaultControlPolicy` other than `managed` when the contract sets no default itself, with `CONTRACT.ARGUMENT_INVALID`. Write `defaultControlPolicy` in `defineContract` instead.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*orm-family-mongo/contract-ts(?:/config-types)?[\x27"])[\s\S]*\bdefaultControlPolicy\b'
  - id: prisma6-mongo-relation-warning
    summary: |
      For a Prisma 6 MongoDB schema read with `prisma6Schema()`, `prisma contract emit` now warns with `PSL.PRISMA6_MONGO_RELATION_WITHOUT_INDEX` and lists the `@@index` lines to add, each with the relations it serves. The contract does not change.
    detection:
      glob: "**/prisma.config.{ts,mts,cts}"
      matches:
        - '\bprisma6Schema\('
---

## `mongo-relation-indexes`

This applies to a Prisma 8 schema for MongoDB, in PSL (a file with `// use prisma-8`) or TypeScript, that has relations. On SQL databases a relation already gets its index.

Before you change anything, copy the current `contract.json`: step 3 compares it with the new one. Then, if the config gives `defaultControlPolicy` to `typescriptContract` or `typescriptContractFromPath`, do `mongo-config-default-control-policy` below, because the contract does not emit until then. It only moves the option. The emit and the migration for both changes are in the steps here.

Take a `Post` with `author User @relation(fields: [authorId], references: [id])`. Reading it from the side without `fields:`, as `include('posts')` on users does, looks up posts by `authorId`, and without an index MongoDB reads the whole collection. So a relation that no index serves now gets one, except when its only field is stored as `_id`, or when a document can hold two of its fields as lists. An index **serves** a relation when all of these hold:

- it begins with the relation's fields, in the same order, and all its keys are ascending or descending, with no wildcard. A hashed index on the relation's one field counts too;
- it is not sparse and has no filter;
- it has no collation, or the same one as its collection.

A **variant** is a model with `@@base`, stored in the collection of its base model. An index you write on a variant holds only that variant's documents, so it serves only that variant's relation.

You can keep an `@@index([authorId])` you wrote for a relation of the same model: it serves the relation, and nothing changes.

**If a TypeScript contract sets a default collation** (`collectionOptions: { collation }`) on one of the two collections and not the same one on the other, and the relation joins on text, the new index does not speed up the include. MongoDB compares by the collation of the collection the include starts from, here `users`. If the include has to be fast, keep the relation's index and add a second one with the collation of `users`, or `simple` when `users` has none: `index({ authorId: 1 }, { name: 'authorId_include', collation: { locale: 'simple' } })`.

1. **Emit the contract:** `prisma contract emit`. If it refuses a relation with `PSL_INVALID_INDEX` or `CONTRACT.NAME_DUPLICATE`, saying that the relation "implies the index" and that another index "has that name and does not serve the relation", find that index here, make the change and emit again:

   | The index that has the name | What to write | What the migration does |
   | --- | --- | --- |
   | Not unique, such as `@@index([authorId], sparse: true)` | Give it a name: `@@index([authorId], sparse: true, map: "author_sparse")`, or `index({ authorId: 1 }, { sparse: true, name: 'author_sparse' })` | Drops it, creates it again under the new name, and creates `authorId_1` |
   | Unique, such as `@@unique([authorId], sparse: true)` or `@@unique([authorId], filter: "…")` | Leave it as it is, without a `map`, and add the line the message gives: `@@index([authorId], map: "authorId_lookup")`, or `index({ authorId: 1 }, { name: 'authorId_lookup' })` | Creates `authorId_lookup` |
   | A plain `@@index([authorId])` on another variant that has the same field | Remove that `@@index`. The variants then share the index the relation gets | Replaces it with an `authorId_1` that covers the whole collection |

   Don't rename a unique index. Nothing would refuse a repeated value between the drop and the create, and one written in that time makes the create fail with the old index already gone.

   To leave the database as it is in any of these cases, write `index: false` on the relation, as in step 2. Do that too when the collection is `tolerated` (see step 2), because a migration changes nothing in one that exists.

2. **Decide whether to leave an index out.** Keep the new indexes unless the user has a reason not to. If nothing reads a relation from the other side, or the user says that the collection must not get another index, write `index: false` on the relation and emit again:

   ```prisma
   author User @relation(fields: [authorId], references: [id], index: false)
   ```

   ```ts
   author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id'), index: false }),
   ```

   If step 1 changed nothing, every relation that got an index now says `index: false`, and you did not move `defaultControlPolicy` into the contract, then the contract is as it was. There is nothing to migrate, so skip the other steps.

   **If a TypeScript contract sets `controlPolicy` or `defaultControlPolicy`** to anything but `managed`, do "Collections Prisma does not manage" below now, before you plan. A MongoDB PSL schema cannot set them, so all its collections are managed.

3. **Look for an index that somebody built by hand.** Compare the old and the new `contract.json` to see which collections gained which index. Then list the indexes those collections have in each database the migration will run on, for example with `db.posts.getIndexes()` in `mongosh`. If you cannot reach one of them, such as production, ask the user to run that command there and give you the result.

   This table is for managed collections, which is every collection unless the contract sets a control policy:

   In a collection with a default collation, `getIndexes()` prints a `collation` with every option for each index. `db.getCollectionInfos({ name: 'posts' })` shows the collection's own. When the two are equal, the index has no collation of its own: count it as "no other options" in the table, and don't copy the collation into the schema. An index that is printed without a `collation` there has the `simple` one, which does count as another option.

   | What the database has | What to do |
   | --- | --- |
   | No index that begins with `authorId` | Nothing |
   | `{ authorId: 1 }`, named `authorId_1`, no other options | Nothing. The migration skips the index |
   | `{ authorId: 1 }`, another name such as `posts_author`, no other options | Write it in the schema with its name: `@@index([authorId], map: "posts_author")`, or `index({ authorId: 1 }, { name: 'posts_author' })` |
   | `{ authorId: 1 }`, named `authorId_1`, `unique` and no other option | Write `@@unique([authorId])`, or `index({ authorId: 1 }, { unique: true })`. It serves the relation. The migration then creates this unique index in every other database too: that fails where values repeat, and refuses repeats from then on. If only some databases have it, ask the user whether values must be unique. If not, write `index: false` on the relation instead |
   | The name `authorId_1`, but it does not serve the relation, such as a `sparse` index | Write it in the schema as it is, and add an index with a name of its own for the relation: `@@index([authorId], sparse: true)` and `@@index([authorId], map: "authorId_lookup")`. Or write only `index: false` on the relation. Don't rename it as step 1 says: that is for an index the old contract had. The migration would not drop this one, and would stop |
   | A longer index that would serve the relation, such as `{ authorId: 1, createdAt: -1 }`, or a hashed one, `{ authorId: 'hashed' }` | Write it in the schema with its keys and name. The relation then gets no index of its own. If you leave it out, the migration creates `authorId_1` beside it, which only costs space and writes |
   | Any other index under another name, such as a sparse `author_sparse` | Nothing. The migration creates `authorId_1` beside it |

   After a change, emit again. The migration has a `createIndex` for each index you added to the schema, and `prisma db migrate` skips it when the database has that index. Without the change, a migration stops at an index that has the same name, or the same keys and options.

   **With `prisma db update`,** write every index of a managed collection that you want to keep in the schema first, whatever the table says. It compares the schema with the database itself, and drops an index the schema does not have.

   **On a variant, with migrations,** a plain index with the default name, such as `ownerId_1`, needs nothing, as in the table. Don't write any other index the table names in the schema: it would get the variant's condition and not be the index the database has, and the migration would stop. If that index serves the relation and covers the whole collection, write `index: false` on each relation that uses the field. The index keeps serving them. If it has the default name and does not serve the relation, write `index: false` too, and tell the user that an include then reads the whole collection.

   The other way out on a variant is to drop the index by hand just before the migration, which then creates the default one. Until that is built, each include reads the whole collection, so on a database people use this can be slow for as long as the build takes. Ask the user before you drop an index there.

   **On a variant, with `prisma db update`,** don't write `index: false` for a hand-built index: `db update` would drop that index and build none in its place. Without `index: false`, it drops the hand-built index and creates the default one. Ask the user first, because each include reads the whole collection until that is built.

4. **Plan the migration:** `prisma migration plan --name add-relation-indexes`. (A project that uses `prisma db update` instead of migrations skips this step; `db update` creates the indexes.) The plan lists one `createIndex` for each index the contract gained, and a drop for each one that step 1 renamed or removed. For collections Prisma does not manage, see the section below. Relations on the same fields share one index.

5. **Tell the user which collections get an index before you apply it to a database with a lot of data,** because building an index reads the whole collection. As an example, not a promise: with 2 million posts of about 700 bytes, on one local MongoDB 8.3 server under a light load, the build took 3 to 4 seconds, and reads and writes went on meanwhile.

   For a large collection in production, the user can have the index built beforehand, with the name and keys the plan shows, such as `db.posts.createIndex({ authorId: 1 }, { name: 'authorId_1' })`. When the build has ended, `prisma db migrate` skips that index.

   Then apply the migration as you apply any other.

   **If `prisma db migrate` is interrupted while an index is being built,** MongoDB goes on building it. Wait until the build has ended before you run `prisma db migrate` again. A second run takes the unfinished index for a finished one and signs the database, although the build can still fail. In `mongosh`, this lists the builds that are running, and an empty list means that there are none. It needs a database user with the `inprog` privilege, which the role `clusterMonitor` has and `readWrite` and `dbAdmin` do not. If it fails with "not authorized", ask the user to run it with such a user:

   ```js
   db.getSiblingDB('admin').aggregate([
     { $currentOp: { allUsers: true, idleConnections: true } },
     { $match: { $or: [{ 'command.createIndexes': { $exists: true } }, { msg: /^Index Build/ }] } },
   ])
   ```

   Then run `prisma db migrate` again, and `prisma db verify` to check that the index is there.

### Collections Prisma does not manage

A control policy says how much of a collection Prisma manages. A TypeScript contract sets it with `controlPolicy` on a model or `defaultControlPolicy` in `defineContract`. In a collection that exists, Prisma creates, changes and drops nothing under any of these three:

- **`external`, `observed`:** a relation gets no index. For its indexes, there is nothing to do.
- **`tolerated`:** Prisma creates the collection, with its indexes, only where it is missing. A relation gets an index in the contract, and `prisma contract emit` warns, because `prisma db verify` fails in each database where the collection exists without that index.

**Indexes of a `tolerated` collection.** List the indexes in each database, as step 3 says. Write an index in the schema only if every database that has the collection has it, with the same name, keys and options. Then:

| Every database that has the collection has | What to write |
| --- | --- |
| The index the contract gained, such as a plain `authorId_1` | `index: true` on the relation, which stops the warning |
| Another index that serves the relation, such as `posts_author` or a unique `authorId_1` | That index, with its name and options. The relation then gets none of its own |
| Neither | `index: false` on the relation |

Tell the user what `index: false` costs: where no index serves the relation, an include reads the whole collection. Offer the other way: they build `authorId_1` by hand in each database, with `db.posts.createIndex({ authorId: 1 }, { name: 'authorId_1' })`, and the relation says `index: true`.

If a database has another index with the name `authorId_1`, such as a sparse one, MongoDB refuses that command. Keep that index. The user then builds the new one under a free name in each database, `db.posts.createIndex({ authorId: 1 }, { name: 'authorId_lookup' })`, and you write it in the schema, `index({ authorId: 1 }, { name: 'authorId_lookup' })`, in place of `index: true` or `index: false`.

Emit again, then go on.

**Validators.** Do this only if you moved `defaultControlPolicy` into the contract. A validator is the schema by which MongoDB checks each document a collection takes. Prisma derives one only for a managed collection. The old contract had validators for the others too, because the policy came too late, and the new one does not. Compare the two `contract.json` files, tell the user which collections lost theirs, and say what that means:

- The database keeps its validators, and MongoDB goes on applying them.
- `prisma db verify` no longer asks for them. It reports one that is still in the database as something the contract does not list: nothing under `external`, a warning under `observed` and `tolerated`. With `--strict` it fails under `tolerated`, so tell a user whose project runs `--strict`, such as in CI.

Ask whether Prisma should manage one of these collections after all. If so, set `controlPolicy: 'managed'` on its model, emit again and repeat steps 1 to 3, because its relations then get their indexes. Under a default of `external` that has no effect, because `external` governs every collection.

**The plan.** If a collection lost its validator or gained an index in the contract, the storage hash changes, and a migration is needed even if it has nothing to do. A migration without operations, with warnings about what it left out, is then the expected result. Apply it. Where the project signs its databases instead, run `prisma db sign`.

## `mongo-config-default-control-policy`

This applies to a config that calls `typescriptContract` or `typescriptContractFromPath` with `defaultControlPolicy`. If the contract sets its own `defaultControlPolicy`, or the option says `managed`, the option changes nothing: remove it, and go on with step 1 of `mongo-relation-indexes`. Otherwise the emit is refused with `CONTRACT.ARGUMENT_INVALID`. Move the option into the contract:

```ts
// Before, in the config
typescriptContractFromPath('./contract.ts', undefined, { defaultControlPolicy: 'external' });

// After, in the config
typescriptContractFromPath('./contract.ts');

// After, in contract.ts
export const contract = defineContract({ defaultControlPolicy: 'external', models: { User, Post } });
```

Then go on with step 1 of `mongo-relation-indexes`: one emit and one migration cover both changes.

The new contract can lose validators that the old one had. "Collections Prisma does not manage" above, to which step 2 sends you, says what to tell the user.

## `prisma6-mongo-relation-warning`

This applies to a project whose config reads a Prisma 6 MongoDB schema with `prisma6Schema()`. If `prisma contract emit` prints no such warning, there is nothing to do.

The warning lists the indexes that relations need and the schema does not have, each with the relations it serves. Without them, a Prisma 8 `include` from the side without `fields:` can read the whole collection for each parent document. Everything else works as before, and the warning appears at each emit until the lines are in the schema.

Tell the user about the warning and offer these steps. Don't take them unasked: they change the Prisma 6 schema and build indexes in the database.

1. Add each line the warning gives, such as `@@index([authorId])`, to its model in the Prisma 6 schema.
2. Run Prisma 6's `db push`, which creates the indexes.
3. Run `prisma contract emit` and `prisma db sign`, as after any change to the Prisma 6 schema.
