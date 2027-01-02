---
changes:
  - id: mongo-embedded-model-ownership
    summary: |
      A MongoDB TypeScript contract is refused when it stores a model in more than one place, or inside itself. A relation written without `{ from, to }`, such as `comments: rel.hasMany('Comment')` on `Post`, embeds its target. `Comment` must now have `owner: 'Post'` and no `collection`, may not be a variant, and may not contain itself. A variant may not embed a model or have an `owner`. A model may not have both an `owner` and a `collection`, and a root or a relation with `{ from, to }` may not name a model without a collection, such as one with an `owner`. `contract emit` fails with `CONTRACT.RELATION_INVALID` or `CONTRACT.COLLECTION_INVALID`. Contracts already emitted, and databases, keep working.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bhas(?:Many|One)\s*\(\s*[^\s,(){}]+\s*,?\s*\)'
        - '\bowner\s*:'
        - '\broots\s*:'
        - '\bfrom\s*:[\s\S]*?\bto\s*:|\bto\s*:[\s\S]*?\bfrom\s*:'
---

## `mongo-embedded-model-ownership`

This applies only to a MongoDB contract written in TypeScript. A Prisma schema cannot embed a model. Run `prisma contract emit`. If it succeeds, there is nothing to do. It reports one problem at a time, so repeat it after each fix.

Each error names the relation or the model. Before you change the contract, find out what the documents hold under the relation's stored name: its entry in `storageRelations`, or its own name. Then choose by what the relation is for.

### The data belongs inside the document

- **Only one model embeds it.** Set that model as the owner, `model('Comment', { owner: 'Post', ... })`. If only the owner was missing, how the documents are stored stays the same. The storage hash then changes only because of `mongo-document-shapes`, and the migration that change asks for has no operations.
- **Several models embed it, it is a copy of a model that has a collection, or the embedded model is a variant.** Replace each relation with a value object field. For `author: rel.hasOne('User')` on `Post`:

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

- **A variant embeds a model.** Replace the relation with a value object field on the variant. The ORM left this data out of the rows it read, without an error; it reads and writes the field. If every document of the base may hold the data, you can declare the relation on the base instead, with the base as `owner`. If several variants embed the same model under the same stored name, one relation on the base covers them all: remove it from every variant.

### The relation was meant to refer to other documents

The documents then hold nothing under its name, or only an id. Give the relation the fields it joins on, one of which holds the other document's id:

- the other documents hold this one's id: `posts: rel.hasMany('Post', { from: '_id', to: 'authorId' })`;
- this document holds the other's id: `author: rel.belongsTo('User', { from: 'authorId', to: '_id' })`. Here `rel.hasOne` is refused when `authorId` is a required field.

The model it refers to needs a collection, as the next section describes. If the model's data is inside this model's documents, leave out `{ from, to }` instead: the relation then embeds it.

### A root or a reference names a model without a collection

**Look in the database before you choose a name.** Until now the ORM stored the documents of such a model in a collection with the name of the model, `Comment` for the model `Comment`, although the contract did not list it. With `collection: 'comments'` the contract emits and migrates, and every query then returns nothing, without an error.

- **The database has a collection `Comment`.** Write `collection: 'Comment'`.
- **The application read or wrote the model through the pipeline query builder, or through the MongoDB driver.** The query builder used the name of the root, so look for a collection `comments` as well. If both hold documents, copy them into one collection first, and name that one.
- **The root or the relation names a variant whose base has no collection,** such as `Bug`, a variant of `Task`. The documents are in a collection `Bug`. A variant is stored in the collection of its base, so write `collection: 'Bug'` on `Task`. If a root or a relation names `Task` too, look for a collection `Task` as well, because those used it. If both hold documents, copy the documents of both into one collection first, and name that one. Do the same if several variants have a collection each.
- **None of these exists in any database.** Choose any name, or remove the root or the relation if nothing uses it.

**Stop everything that writes to these collections before you copy documents from one to the other,** and start it again only with the new contract. Otherwise a document written after the copy stays in the old collection, where no query finds it, and is lost when that collection is dropped.

If the model has an `owner`, remove it when you add the collection. For a variant, give the collection to the base, and remove the base's `owner`.

Then apply the contract. **Where Prisma 8 has only signed a database so far, or an earlier Prisma or another program still changes it, never run `prisma db update` or `prisma db migrate`.** Set the options of the collection by hand there, as the paragraph "If you may not run `db update` on a database" below says, and then take the second case of step 3 of `mongo-document-shapes` in its instruction for applications. This is about such databases only: for the package of your extension, follow `mongo-document-shapes` in its instruction for extensions. On every other database, go on in this order:

1. If you use migrations, run `prisma migration plan`. Do this before `db update`, which moves the `db` ref to a contract no migration ends at, so that `migration plan` stops with `MIGRATION.HASH_NOT_IN_GRAPH`.
2. On each database that already has the collection, run `prisma db update --dry-run` and read what it plans, above all any collection it drops. Then run `prisma db update`. It adds the validator to it. If a document does not fit, it stops before it changes the validator and names the document. Changes it made earlier in the same run, such as another new collection, stay. Correct the document and run it again: it skips what is already done.
3. If you use migrations, run `prisma db migrate` on every database. It creates the collection where there is none, and has nothing left to do on those you updated. `prisma db verify` then passes on all of them.

`db update` can also drop a collection that holds documents and that the contract does not list. By default it asks first. **If the database's data protection policy is `data-loss-permitted`, it drops the collection without asking,** so the dry run is your only warning there. What a drop means:

- **It drops the collection you copied documents from,** such as `comments`. Agree, with `--delete comments`, only after you have checked the copy, and only if nothing else uses that collection.
- **It drops the collection named after the model,** `Comment`. The name in the contract is then wrong. Do not agree and do not apply it; correct the `collection`.

Do not run `db migrate` first on a database that has the collection. Unless the collection already has exactly the validator and options of the contract, it stops with `MIGRATION.PRECHECK_FAILED`, and the first thing the error offers is to drop the collection. **Do not drop it: it holds your documents.** Run `db update` instead, except on a database where you must never run it, as said above.

If you may not run `db update` on a database, set the options by hand in `mongosh`. The `createCollection` call in the plan's `migration.ts` has them. In a project without migrations, don't plan one for this: `prisma db update --dry-run`, which changes nothing, prints them in its `collMod` commands for the collection, of which there can be two. Take only those: the others can drop collections. If the dry run stops with `MIGRATION.DATA_PROTECTION_FORBIDS`, because it would drop another collection and the database's policy forbids that, it prints no commands. The validator, with its level and action, and the other options are then in `contract.json`, in the collection's entry under `storage`, where `capped` and `clusteredIndex` are written differently from the options of `db.createCollection`. The collection needs every option of that call, not only the validator: add the others, such as `changeStreamPreAndPostImages`, to the `collMod` command. Some, such as `capped` or `collation`, cannot be changed on an existing collection; if they differ, change the contract to match the collection. If the collection does not exist yet, `collMod` fails: let the program that owns the database create it first, or create it with `db.createCollection` and every option of that call, and skip `collMod`. In a project without migrations, the dry run prints the command that creates it in place of `collMod`. Otherwise first find the documents that do not fit, and correct them, because `collMod` does not check them:

```js
const schema = { /* the $jsonSchema of the createCollection call */ }
db.getCollection('Comment').find({ $nor: [{ $jsonSchema: schema }] })
db.runCommand({
  collMod: 'Comment',
  validator: { $jsonSchema: schema },
  validationLevel: 'strict',
  validationAction: 'error',
})
```

If you use migrations, then run `prisma db migrate`, except on a database where you must never run it, as said above.

### A model has both an owner and a collection

- **Its documents are in the collection.** Remove the `owner`. If a relation without `{ from, to }` points at the model, change that too, as described above.
- **Its data is inside the owner's documents.** Remove the `collection`. If Prisma manages the collection, which is the default, the next migration drops it with every document in it, so look at what it holds and copy what you need first, with the applications that write to it stopped until they use the new contract.

A variant with an `owner` is stored with its base. Remove the `owner`.

### Keep the names the data is stored under

- **A new field starts with its own name as its stored name.** If the relation had an entry in `storageRelations`, remove the entry and give the field that name: `.mongo({ field: '<stored name>' })`. If you give the field another name than the relation had, give it the relation's stored name in the same way. A relation you move to the base takes its `storageRelations` entry along.
- **The fields inside a value object cannot have a stored name.** If a field of the embedded model has one, such as `text: field.scalar(type.String()).mongo({ field: 't' })`, name the value object's field `t`, as the documents do, and change the code that uses `text`.
- **A variant's field needs a name and a stored name that its base does not use.** If the base stores a field or an embedded model under the relation's stored name, choose another stored name: what the documents hold there is the base's data. If the base had a relation of the same name before this upgrade, choose another name and stored name too, because the validator never allowed the variant's data. If the base only has a field of the same name, stored under another, choose another name for the variant's field and keep the relation's stored name.

### Describe what the documents hold

- **Keep the field that holds the value object `.optional()`,** because documents written without the embedded data do not have it.
- **If nested data has an `_id`, add it:** `_id: field.scalar(type.ObjectId()).optional()`, or without `.optional()` if every nested object has one. The validator refuses fields the value object does not declare.
- **Declare a `type.Date()` field as `type.DateTime()` if documents hold a time of day in it.** The ORM did not check the values of an embedded model, so they can. In a value object, one such value makes every query that returns its document fail with `RUNTIME.DECODE_FAILED`.

### Finish

List each new value object under `valueObjects` in the contract.

Code that uses the data changes in three ways:

- **Values.** The ORM client returns the fields of an embedded model as the MongoDB driver gives them, such as an `ObjectId` object, and those of a value object as the types the contract declares, such as an id as a string. Two reads still return the driver's values: the nested levels inside a value object that contains itself, and a value object field of a variant that is read through the base, `db.orm.tasks.all()`. Read it through the variant, `db.orm.tasks.variant('bug').all()`, to get the declared types.
- **Missing data.** A row had no key for embedded data its document does not hold. With a value object field it has `null`, so change a check such as `row.children !== undefined`. Inside a value object that contains itself, nested data that is missing still has no key.
- **Creating.** TypeScript requires every optional field inside a value object to be written, such as `children: null`.

If you only added a missing `owner`, the only migration you need is the one `mongo-document-shapes` asks for. If you gave a model the collection that already holds its documents, apply the contract in the order given above under "A root or a reference names a model without a collection". For every other change, plan and apply a migration: `prisma migration plan`, then `prisma db migrate`, or run `prisma db update` if the project has changed the database only with `db init` or `db update` so far; for a database that Prisma 8 has only signed so far or that another program changes, see step 3 of `mongo-document-shapes` in its instruction for applications. For the package of your extension, follow `mongo-document-shapes` in its instruction for extensions. Read the plan before you apply it, above all for a collection it drops. The new validator also checks the fields of a nested object that the old one accepted as any object. If existing documents do not fit, the migration stops before it changes the validator and says which ones.

### A contract source of your own

A source that calls `buildMongoContractFromDefinition` from `@prisma/orm-family-mongo/contract-ts/contract-builder` gets these as refusals of the kinds `embeddedModelNotOwned`, `embeddedModelHasCollection`, `embeddedModelContainsItself`, `embeddedModelIsVariant`, `embedRelationOnVariant` and `referenceToModelWithoutCollection`, each with the key of the relation, and `ownedModelHasCollection`, `ownerOnVariant` and `rootWithoutCollection`, each with the key of the model. Add wording for them if the source produces relations without `on`, models with an `owner`, or roots.
