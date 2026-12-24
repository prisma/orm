---
changes:
  - id: mongo-embedded-model-ownership
    summary: |
      A MongoDB TypeScript contract is refused when it embeds a model that does not belong to the model embedding it. A relation written without `{ from, to }`, such as `comments: rel.hasMany('Comment')` on `Post`, embeds its target. `Comment` must now have `owner: 'Post'` and no `collection`, may not be a variant, and may not contain itself. A variant may no longer embed a model through a relation that has the name of a relation of its base. `contract emit` fails with `CONTRACT.RELATION_INVALID` or `CONTRACT.NAME_DUPLICATE`. Contracts already emitted, and databases, keep working.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bhas(?:Many|One)\s*\(\s*[^\s,(){}]+\s*,?\s*\)'
---

## `mongo-embedded-model-ownership`

This applies only to a MongoDB contract written in TypeScript. A Prisma schema cannot embed a model. Run `prisma contract emit`. If it succeeds, there is nothing to do. It reports one relation at a time, so repeat it after each fix.

Each error names the relation. Find out what the documents hold under it, then choose:

- **The embedded model has no `owner` and no `collection`.** Add the model that embeds it: `model('Comment', { owner: 'Post', ... })`. The storage hash stays the same, so the database needs no migration.
- **The documents hold only an id, and the relation was meant to refer to another collection.** Give the relation the fields it joins on: `posts: rel.hasMany('Post', { from: '_id', to: 'authorId' })`.
- **The documents hold a copy of a model that has a collection, or several models embed the same one.** Replace the relation with a value object field. For `author: rel.hasOne('User')` on `Post`:

  ```ts
  const PostAuthor = valueObject('PostAuthor', {
    fields: { _id: field.scalar(type.ObjectId()), email: field.scalar(type.String()) },
  });
  // in the fields of Post, in place of the relation `author`
  author: field.valueObject(PostAuthor).optional(),
  ```

- **A model embeds itself, or two models embed each other.** Use a value object, which may contain itself. For `children: rel.hasMany('Node')` on `Node`:

  ```ts
  const ChildNode = valueObject('ChildNode', {
    fields: {
      label: field.scalar(type.String()),
      children: field.valueObject('ChildNode').many().optional(),
    },
  });
  // in the fields of Node, in place of the relation `children`
  children: field.valueObject(ChildNode).many().optional(),
  ```

- **The embedded model is a variant.** Embed a value object with the fields the documents hold, or a separate model with `owner`.
- **A variant's relation has the name of a relation of its base.** Give it another name. Until now the collection's validator described only the base's relation, so MongoDB refused documents that fit the variant's.

List each new value object under `valueObjects` in the contract. If the relation had an entry in `storageRelations`, remove the entry and give the new field that stored name: `.mongo({ field: '<stored name>' })`. Keep the value object fields `.optional()`, because documents written without the embedded data do not have them.

Queries read a value object differently. The ORM client returns the fields of an embedded model as the MongoDB driver gives them, such as an `ObjectId` object, and those of a value object as the types the contract declares, such as an id as a string. Update code that uses these values. Inside a value object that contains itself, the nested levels are still returned as the driver gives them.

A value object or a renamed relation changes the collection's validator, so plan and apply a migration: `prisma migration plan`, then `prisma db migrate`, or `prisma db update`. The new validator also checks the fields of a nested object that the old one accepted as any object. If existing documents do not fit, the migration stops before it changes the validator and says which ones.

### A contract source of your own

A source that calls `buildMongoContractFromDefinition` from `@prisma/orm-family-mongo/contract-ts/contract-builder` gets these as refusals of the kinds `embeddedModelNotOwned`, `embeddedModelContainsItself`, `embeddedModelIsVariant` and `embedRelationSharedWithBase`, each with the key of the relation. Add wording for them if the source produces relations without `on`.
