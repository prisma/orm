---
changes:
  - id: mongo-relation-indexes
    summary: |
      In a Prisma 8 schema for MongoDB, each relation written with `fields:` (`rel.belongsTo` in TypeScript) now gets an index on those fields, such as `authorId_1`, unless another index serves it. The contract's storage hash then changes, and `prisma migration plan` creates the index. `index: false` on the relation leaves it out. When an index of yours has the default name, such as `authorId_1`, but does not serve the relation, `prisma contract emit` refuses the schema and says what to write.
    detection:
      glob: "**/prisma.config.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?![\s\S]*\bprisma6Schema\()[\s\S]*orm-mongo/config'
  - id: mongo-config-default-control-policy
    summary: |
      `typescriptContract` and `typescriptContractFromPath` from `@prisma/orm-family-mongo/contract-ts/config-types` refuse a `defaultControlPolicy` other than `managed` when the contract sets no default itself, with `CONTRACT.ARGUMENT_INVALID`. Write `defaultControlPolicy` in `defineContract` instead.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*orm-family-mongo/contract-ts/config-types)[\s\S]*\bdefaultControlPolicy\b'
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

Take a `Post` with `author User @relation(fields: [authorId], references: [id])`. Reading it from the side without `fields:`, as `include('posts')` on users does, looks up posts by `authorId`, and without an index MongoDB reads the whole collection. So a relation that no index serves now gets one. An index **serves** a relation when all of these hold:

- it begins with the relation's fields, in the same order;
- all its keys are ascending or descending, and none is a wildcard, or it is a hashed index on the relation's one field;
- it is not sparse and has no filter;
- it has no collation, or the same one as its collection.

A **variant** is a model with `@@base`, stored in the collection of its base model. An index you write on a variant holds only that variant's documents, so it serves only that variant's relation.

1. **Emit the contract:** keep a copy of the old `contract.json`, then run `prisma contract emit`. If it refuses a relation with `PSL_INVALID_INDEX` or `CONTRACT.NAME_DUPLICATE`, saying that the relation "implies the index" and that another index "has that name and does not serve the relation", find that index here, make the change and emit again:

   | The index that has the name | What to write | What the migration does |
   | --- | --- | --- |
   | Not unique, such as `@@index([authorId], sparse: true)` | Give it a name: `@@index([authorId], sparse: true, map: "author_sparse")`, or `index({ authorId: 1 }, { sparse: true, name: 'author_sparse' })` | Drops it, creates it again under the new name, and creates `authorId_1` |
   | Unique, such as `@@unique([authorId], sparse: true)` | Leave it as it is, and add the line the message gives: `@@index([authorId], map: "authorId_lookup")`, or `index({ authorId: 1 }, { name: 'authorId_lookup' })` | Creates `authorId_lookup` |
   | A plain `@@index([authorId])` on another variant that has the same field | Remove that `@@index`. The variants then share the index the relation gets | Replaces it with an `authorId_1` that covers the whole collection |

   Don't rename a unique index. Nothing would refuse a repeated value between the drop and the create, and one written in that time makes the create fail with the old index already gone.

   To leave the database as it is in any of these cases, write `index: false` on the relation, as in step 2.

2. **Decide whether to leave an index out.** Keep the new indexes unless the user has a reason not to. If nothing reads a relation from the other side, or the user says that the collection must not get another index, write `index: false` on the relation and emit again:

   ```prisma
   author User @relation(fields: [authorId], references: [id], index: false)
   ```

   ```ts
   author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id'), index: false }),
   ```

   If step 1 changed nothing and every relation that got an index now says `index: false`, the contract is as it was and there is nothing to migrate.

   **If a TypeScript contract sets `controlPolicy` or `defaultControlPolicy`,** which say how much of a collection Prisma manages (a MongoDB PSL schema cannot set them):

   - `external` or `observed` (Prisma changes nothing in the collection): a relation gets no index. There is nothing to do.
   - `tolerated` (Prisma creates the collection when it is missing, and otherwise leaves it as it is): `prisma contract emit` warns, because `prisma db verify` fails in each database where the collection exists without the index. If that is so in any of them, write `index: false`. If they all have the index, or none has the collection yet, write `index: true`.

3. **Look for an index that somebody built by hand.** Compare the old and the new `contract.json` to see which collections gained which index. Then list the indexes those collections have in each database the migration will run on, for example with `db.posts.getIndexes()` in `mongosh`. If you cannot reach one of them, such as production, ask the user to run that command there and give you the result.

   | What the database has | What to do |
   | --- | --- |
   | No index that begins with `authorId` | Nothing |
   | `{ authorId: 1 }`, named `authorId_1`, no other options | Nothing. The migration skips the index |
   | `{ authorId: 1 }`, another name such as `posts_author`, no other options | Write it in the schema with its name: `@@index([authorId], map: "posts_author")`, or `index({ authorId: 1 }, { name: 'posts_author' })` |
   | The name `authorId_1`, but other keys or options, such as `unique` or `sparse` | Write it in the schema as it is, such as `@@unique([authorId])`. If the emit then refuses the relation, follow step 1 |
   | A longer index that would serve the relation, such as `{ authorId: 1, createdAt: -1 }` | Write it in the schema with its keys and name. The relation then gets no index of its own. If you leave it out, the migration creates `authorId_1` beside it, which only costs space and writes |

   After a change, emit again. The migration has a `createIndex` for each index you wrote this way, and `prisma db migrate` skips it because the index is there. Without the change, a migration stops at an index that has the same name, or the same keys and options.

   **On a variant,** don't write such an index in the schema: it would get the variant's condition and not be the index the database has, and the migration would stop. If the database has an index on the relation's field that covers the whole collection, write `index: false` on each relation that uses the field. The index keeps serving them.

   The other way out on a variant is to drop the index by hand just before the migration, which then creates the default one. Until that is built, each include reads the whole collection, so on a database people use this can be slow for as long as the build takes. Ask the user before you drop an index there.

4. **Plan the migration:** `prisma migration plan --name add-relation-indexes`. It lists one `createIndex` for each index the contract gained, and a drop for each one that step 1 renamed or removed. It lists none for a `tolerated` collection that the previous contract already had. Relations on the same fields share one index.

5. **Tell the user which collections get an index before you apply it to a database with a lot of data,** because building an index reads the whole collection. As an example, not a promise: with 2 million posts of about 700 bytes, on one local MongoDB 8.3 server under a light load, the build took 3 to 4 seconds, and reads and writes went on meanwhile.

   For a large collection in production, the user can have the index built beforehand, with the name and keys the plan shows, such as `db.posts.createIndex({ authorId: 1 }, { name: 'authorId_1' })`. When the build has ended, `prisma db migrate` skips that index.

   Then apply the migration as you apply any other. A project that uses `prisma db update` instead of migrations skips step 4; `db update` creates the indexes.

   **If `prisma db migrate` is interrupted while an index is being built,** MongoDB goes on building it. Wait until the build has ended before you run `prisma db migrate` again. A second run takes the unfinished index for a finished one and signs the database, although the build can still fail. In `mongosh`, this lists the builds that are running, and an empty list means that there are none:

   ```js
   db.getSiblingDB('admin').aggregate([
     { $currentOp: { allUsers: true, idleConnections: true } },
     { $match: { $or: [{ 'command.createIndexes': { $exists: true } }, { msg: /^Index Build/ }] } },
   ])
   ```

   Then run `prisma db migrate` again, and `prisma db verify` to check that the index is there.

You can keep an `@@index([authorId])` you wrote for a relation of the same model: it serves the relation, and nothing changes.

## `mongo-config-default-control-policy`

This applies to a config that calls `typescriptContract` or `typescriptContractFromPath` with `defaultControlPolicy`. Move the option into the contract:

```ts
// Before, in the config
typescriptContractFromPath('./contract.ts', undefined, { defaultControlPolicy: 'external' });

// After, in the config
typescriptContractFromPath('./contract.ts');

// After, in contract.ts
export const contract = defineContract({ defaultControlPolicy: 'external', models: { User, Post } });
```

Then emit the contract. It can lose validators that the old one had: under `external`, `observed` and `tolerated` a collection gets none.

## `prisma6-mongo-relation-warning`

This applies to a project whose config reads a Prisma 6 MongoDB schema with `prisma6Schema()`. If `prisma contract emit` prints no such warning, there is nothing to do.

The warning lists the indexes that relations need and the schema does not have, each with the relations it serves. Without them, a Prisma 8 `include` from the side without `fields:` can read the whole collection for each parent document. Everything else works as before, and the warning appears at each emit until the indexes are there.

Tell the user about the warning and offer these steps. Don't take them unasked: they change the Prisma 6 schema and build indexes in the database.

1. Add each line the warning gives, such as `@@index([authorId])`, to its model in the Prisma 6 schema.
2. Run Prisma 6's `db push`, which creates the indexes.
3. Run `prisma contract emit` and `prisma db sign`, as after any change to the Prisma 6 schema.
