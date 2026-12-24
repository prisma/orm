---
changes:
  - id: mongo-relation-indexes
    summary: |
      In a Prisma 8 schema for MongoDB, each relation written with `fields:` (`rel.belongsTo` in TypeScript) now gets an index on those fields, such as `authorId_1`, unless another index serves it. The contract's storage hash then changes, and `prisma migration plan` creates the index. `index: false` on the relation leaves it out. When an index of yours has the name but does not serve the relation, `prisma contract emit` refuses the schema: rename that index, or write `index: false` on the relation.
    detection:
      glob: "**/prisma.config.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?![\s\S]*\bprisma6Schema\()[\s\S]*orm-mongo/config'
  - id: prisma6-mongo-relation-warning
    summary: |
      For a Prisma 6 MongoDB schema read with `prisma6Schema()`, `prisma contract emit` now warns with `PSL.PRISMA6_MONGO_RELATION_WITHOUT_INDEX` and lists each relation no index serves, with the `@@index` line to add. The contract does not change.
    detection:
      glob: "**/prisma.config.{ts,mts,cts}"
      matches:
        - '\bprisma6Schema\('
---

## `mongo-relation-indexes`

This applies to a Prisma 8 schema for MongoDB, in PSL (a file with `// use prisma-8`) or TypeScript, that has relations. On SQL databases a relation already gets its index.

An index **serves** a relation when it begins with the relation's fields in the same order, has only ascending and descending keys and no wildcard, and is not sparse and has no filter or collation. An index written on a variant holds only that variant's documents, so it serves only that variant's relation. A hashed index on the relation's one field serves it too. A relation that no index serves now gets one, because reading it from the other side, such as `include('posts')`, otherwise reads the whole collection.

1. **Emit the contract:** `prisma contract emit`.

   If it says that a relation "implies the index" and that another index "has that name and does not serve the relation", you have an index such as `@@index([authorId], sparse: true)` with the default name, or a plain one on another variant with the same field. Remove the one on the variant, so that the variants share the relation's index. Otherwise, give that index a name and emit again:

   ```prisma
   @@index([authorId], sparse: true, map: "author_sparse")
   ```

   ```ts
   index({ authorId: 1 }, { sparse: true, name: 'author_sparse' }),
   ```

   The migration then also drops that index and creates it again under the new name, because MongoDB cannot rename an index. To leave it as it is, write `index: false` on the relation instead, as in step 2.

2. **Decide whether to leave an index out.** Keep the new indexes unless you have a reason not to. If nothing reads a relation from the other side, or the collection must keep the indexes it has, write `index: false` on the relation and emit again:

   ```prisma
   author User @relation(fields: [authorId], references: [id], index: false)
   ```

   ```ts
   author: rel.belongsTo(User, { from: 'authorId', to: User.ref('id'), index: false }),
   ```

   With `index: false` on every relation that got an index, the contract stays as it was, and there is nothing to migrate.

   **If the TypeScript contract sets `controlPolicy` or `defaultControlPolicy`:**

   - `external` or `observed` collection: a relation gets no index. There is nothing to do.
   - `tolerated` collection: `prisma contract emit` warns, because Prisma creates the index only together with the collection, and `prisma db verify` fails if the collection exists without it. If it exists without the index, write `index: false`. If it has the index, or does not exist yet, write `index: true`.

3. **Plan the migration:** `prisma migration plan --name add-relation-indexes`. It has one `createIndex` for each index the contract gained, except in a `tolerated` collection that already exists, and a drop and a create for an index you renamed in step 1. Relations on the same fields share one index.

4. **Tell the user which collections get an index before you apply it to a database with a lot of data,** because building an index reads the whole collection. Then apply the migration as you apply any other. A project that uses `prisma db update` instead of migrations skips step 3; `db update` creates the indexes.

You can keep an `@@index([authorId])` you wrote for a relation of the same model: it serves the relation, and nothing changes.

## `prisma6-mongo-relation-warning`

This applies to a project whose config reads a Prisma 6 MongoDB schema with `prisma6Schema()`. If `prisma contract emit` prints no such warning, there is nothing to do.

The warning lists each relation that no index serves. A Prisma 8 `include` from the other side can then read the whole collection for each parent document. To add the indexes while Prisma 6 still manages the database:

1. Add each line the warning gives, such as `@@index([authorId])`, to its model in the Prisma 6 schema.
2. Run Prisma 6's `db push`, which creates the indexes.
3. Run `prisma contract emit` and `prisma db sign`, as after any change to the Prisma 6 schema.

Without these steps everything works as before.
